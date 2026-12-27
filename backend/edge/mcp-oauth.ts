import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  OAuthClientMetadataSchema,
  OAuthMetadataSchema,
  OAuthProtectedResourceMetadataSchema,
} from "@modelcontextprotocol/core";
import { Invalid } from "../src/services/domain";
import type { Ledger } from "./db";

const scope = "spending:read";
const supported = [scope, "expenses:create", "splits:create", "recurring:create"];
const permissions = z
  .string()
  .max(128)
  .refine((value) => {
    const parts = value.split(" ");
    return (
      parts.includes(scope) &&
      parts.every((p) => supported.includes(p)) &&
      new Set(parts).size === parts.length &&
      (!parts.includes("splits:create") || parts.includes("expenses:create"))
    );
  })
  .transform((value) => supported.filter((p) => value.split(" ").includes(p)).join(" "));
const accessSeconds = 3600;
const grantSeconds = 30 * 86400;
const secret = (prefix: string) => prefix + randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const metadataPath = "/.well-known/oauth-protected-resource/mcp";

function parameters(raw: string) {
  const params = new URLSearchParams(raw);
  const fields = Object.fromEntries(params);
  if (params.size !== Object.keys(fields).length) throw new Invalid("Duplicate parameter");
  return fields;
}

function validCallback(value: string) {
  if (!URL.canParse(value) || value.length > 1024 || /[#\\\s]/.test(value)) return false;
  const url = new URL(value);
  if (url.username || url.password || ["code", "state", "iss", "error"].some((k) => url.searchParams.has(k)))
    return false;
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))
  );
}

const registration = OAuthClientMetadataSchema.extend({
  client_name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .default("Unnamed client"),
  redirect_uris: z.array(z.string().refine(validCallback)).min(1).max(5),
  token_endpoint_auth_method: z.literal("none").default("none"),
  response_types: z.tuple([z.literal("code")]).default(["code"]),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .max(2)
    .refine((types) => types.includes("authorization_code"))
    .default(["authorization_code"]),
  scope: permissions.default(scope),
});

async function register(db: D1Database, raw: string) {
  const client = registration.safeParse(JSON.parse(raw));
  if (!client.success) return failure("invalid_client_metadata");
  const { client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method } = client.data;
  const client_id = crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM mcp_grants WHERE expiresAt<=unixepoch()"),
    db.prepare(
      "DELETE FROM mcp_clients WHERE createdAt<unixepoch()-7776000 AND NOT EXISTS (SELECT 1 FROM mcp_grants WHERE clientId=mcp_clients.id)",
    ),
    db
      .prepare("INSERT INTO mcp_clients(id,name,redirects,refresh) VALUES(?,?,?,?)")
      .bind(
        client_id,
        client_name,
        JSON.stringify(redirect_uris),
        Number(grant_types.includes("refresh_token")),
      ),
  ]);
  return Response.json(
    {
      client_id,
      client_name,
      redirect_uris,
      grant_types,
      response_types,
      token_endpoint_auth_method,
      scope: client.data.scope,
    },
    { status: 201 },
  );
}

async function authorization(db: D1Database, origin: string, raw: string) {
  const args = z
    .object({
      client_id: z.uuid(),
      redirect_uri: z.string(),
      response_type: z.literal("code"),
      resource: z.literal(origin + "/mcp"),
      scope: permissions.default(scope),
      code_challenge_method: z.literal("S256"),
      code_challenge: z.string().regex(/^[\w-]{43}$/),
      state: z.string().max(2048).optional(),
    })
    .parse(parameters(raw));
  const client = await db
    .prepare(
      "SELECT name,refresh FROM mcp_clients WHERE id=? AND ? IN (SELECT value FROM json_each(redirects))",
    )
    .bind(args.client_id, args.redirect_uri)
    .first<{ name: string; refresh: number }>();
  if (!client) throw new Invalid("Unknown client or callback");
  return { args, client };
}

// This router is mounted *after* browser session and same-origin checks.
// Revalidate the entire request on approval. The owner always comes from the cookie.
export function connectedApps(origin: string) {
  const router = Router();
  router.post("/consent", async (req, res) => {
    const ledger: Ledger = res.locals.ledger;
    const { request, decision, owner, allowScopes } = z
      .strictObject({
        request: z.string().max(8192),
        decision: z.enum(["preview", "allow", "deny"]),
        owner: z.string(),
        allowScopes: permissions.default(scope),
      })
      .parse(req.body);
    if (owner !== ledger.user) throw new Invalid("Account changed. Start again.", 403);
    const { args, client } = await authorization(ledger.db, origin, request);
    const callback = new URL(args.redirect_uri);
    if (decision === "preview") {
      res.json({
        name: client.name,
        callback: callback.origin,
        scope: args.scope,
        seconds: client.refresh ? grantSeconds : accessSeconds,
      });
      return;
    }
    if (args.state !== undefined) callback.searchParams.set("state", args.state);
    callback.searchParams.set("iss", origin);
    if (decision === "deny") callback.searchParams.set("error", "access_denied");
    else {
      if (!allowScopes.split(" ").every((p) => args.scope.split(" ").includes(p)))
        throw new Invalid("Permission not requested");
      const code = secret("mc_");
      await ledger
        .sql(
          "INSERT INTO mcp_grants(id,userId,clientId,redirect,resource,scope,challenge,codeHash,approved,expiresAt) VALUES(?,?,?,?,?,?,?,?,?,unixepoch()+120)",
          crypto.randomUUID(),
          ledger.user,
          args.client_id,
          args.redirect_uri,
          args.resource,
          scope,
          args.code_challenge,
          digest(code),
          allowScopes,
        )
        .run();
      callback.searchParams.set("code", code);
    }
    res.json({ redirect: callback.href });
  });
  router.get("/", async (_, res) => {
    const ledger: Ledger = res.locals.ledger;
    const rows = await ledger.rows<{ redirect: string }>(
      "SELECT g.id,c.name,g.redirect,g.approved scope,g.createdAt,g.expiresAt,g.lastUsedAt,coalesce(g.recentTool,g.lastTool) lastTool FROM mcp_grants g JOIN mcp_clients c ON c.id=g.clientId WHERE g.userId=? AND g.expiresAt>unixepoch() ORDER BY g.createdAt DESC",
      ledger.user,
    );
    res.json(rows.map(({ redirect, ...row }) => ({ ...row, callback: new URL(redirect).origin })));
  });
  router.post("/:id/permissions", async (req, res) => {
    const l: Ledger = res.locals.ledger;
    const input = z.strictObject({ owner: z.literal(l.user), scope: permissions }).parse(req.body);
    const updated = await l.one(
      `UPDATE mcp_grants SET approved=? WHERE id=? AND userId=? AND expiresAt>unixepoch()
      AND NOT EXISTS(SELECT 1 FROM json_each(?) WHERE instr(' '||approved||' ',' '||value||' ')=0) RETURNING id`,
      input.scope,
      req.params.id,
      l.user,
      JSON.stringify(input.scope.split(" ")),
    );
    if (!updated) throw new Invalid("Reconnect and review requested access to add permissions.", 403);
    res.sendStatus(204);
  });
  router.delete("/:id", async (req, res) => {
    const ledger: Ledger = res.locals.ledger;
    await ledger.sql("DELETE FROM mcp_grants WHERE id=? AND userId=?", req.params.id, ledger.user).run();
    res.sendStatus(204);
  });
  return router;
}

function failure(error: string) {
  return Response.json({ error }, { status: 400 });
}

async function exchange(db: D1Database, resource: string, raw: string) {
  const fields = parameters(raw);
  if (fields.resource !== resource) return failure("invalid_target");
  const requested = fields.scope === undefined ? null : permissions.safeParse(fields.scope);
  if (requested && !requested.success) return failure("invalid_scope");
  const { client_id, grant_type } = fields;
  if (!client_id || fields.client_secret !== undefined) return failure("invalid_client");
  const refresh = grant_type === "refresh_token";
  if (!refresh && grant_type !== "authorization_code") return failure("unsupported_grant_type");
  const token = refresh ? fields.refresh_token : fields.code;
  if (!token || (!refresh && !/^[A-Za-z0-9._~-]{43,128}$/.test(fields.code_verifier ?? "")))
    return failure("invalid_request");

  const hash = digest(token);
  const access_token = secret("ma_"),
    refresh_token = secret("mr_");
  // Revoke on a valid replay and issue credentials in one D1 transaction.
  // OAuth 2.1 clients may omit redirect_uri at exchange. Older clients must
  // match the exact URI bound to the code if they include it.
  const codeBinding = `clientId=? AND resource=? AND scope=? AND codeHash=?
    AND challenge=? AND redirect=coalesce(?,redirect)`;
  const codeArgs = refresh
    ? []
    : [client_id, resource, scope, hash, digest(fields.code_verifier), fields.redirect_uri ?? null];
  const revokeReplay = refresh
    ? db
        .prepare(
          `DELETE FROM mcp_grants WHERE clientId=? AND resource=?
      AND id=(SELECT grantId FROM mcp_used_refresh WHERE digest=?)`,
        )
        .bind(client_id, resource, hash)
    : db.prepare(`DELETE FROM mcp_grants WHERE accessHash IS NOT NULL AND ${codeBinding}`).bind(...codeArgs);
  const returning = `RETURNING approved, refreshHash IS NOT NULL AS renewable,
    min(accessExpiresAt,expiresAt)-unixepoch() AS expiresIn`;
  const issue = refresh
    ? db
        .prepare(
          `UPDATE mcp_grants SET accessHash=?,refreshHash=?,accessExpiresAt=unixepoch()+?
      WHERE clientId=? AND resource=? AND scope=? AND refreshHash=? AND approved=coalesce(?,approved) AND expiresAt>unixepoch() ${returning}`,
        )
        .bind(
          digest(access_token),
          digest(refresh_token),
          accessSeconds,
          client_id,
          resource,
          scope,
          hash,
          requested?.data ?? null,
        )
    : db
        .prepare(
          `UPDATE mcp_grants SET accessHash=?,accessExpiresAt=unixepoch()+?,
        refreshHash=CASE WHEN c.refresh THEN ? END,
        expiresAt=unixepoch()+CASE WHEN c.refresh THEN ? ELSE ? END
      FROM mcp_clients c WHERE c.id=mcp_grants.clientId AND accessHash IS NULL
        AND expiresAt>unixepoch() AND approved=coalesce(?,approved) AND ${codeBinding} ${returning}`,
        )
        .bind(
          digest(access_token),
          accessSeconds,
          digest(refresh_token),
          grantSeconds,
          accessSeconds,
          requested?.data ?? null,
          ...codeArgs,
        );
  const [, issued] = await db.batch<{ renewable: number; expiresIn: number; approved: string }>([
    revokeReplay,
    issue,
  ]);
  const grant = issued.results[0];
  if (!grant) return failure("invalid_grant");
  return Response.json({
    token_type: "Bearer",
    access_token,
    expires_in: grant.expiresIn,
    scope: grant.approved,
    ...(grant.renewable ? { refresh_token } : {}),
  });
}

export async function oauth(request: Request, db: D1Database, origin: string) {
  const url = new URL(request.url);
  const resource = origin + "/mcp";
  const path = url.pathname;
  if (request.method === "GET") {
    if (path === metadataPath || path === "/.well-known/oauth-protected-resource")
      return Response.json(
        OAuthProtectedResourceMetadataSchema.parse({
          resource,
          authorization_servers: [origin],
          scopes_supported: [scope],
          bearer_methods_supported: ["header"],
        }),
      );
    if (path === "/.well-known/oauth-authorization-server")
      return Response.json(
        OAuthMetadataSchema.parse({
          issuer: origin,
          authorization_endpoint: origin + "/oauth/authorize",
          token_endpoint: origin + "/oauth/token",
          registration_endpoint: origin + "/oauth/register",
          revocation_endpoint: origin + "/oauth/revoke",
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          revocation_endpoint_auth_methods_supported: ["none"],
          scopes_supported: supported,
          code_challenge_methods_supported: ["S256"],
          authorization_response_iss_parameter_supported: true,
        }),
      );
    if (path === "/oauth/authorize" && url.search.length <= 8192) {
      await authorization(db, origin, url.search);
      return new Response(null, {
        status: 302,
        headers: { Location: origin + "/connect#" + url.searchParams.toString() },
      });
    }
  }
  if (request.method !== "POST") return new Response(null, { status: 404 });
  const reader = request.body?.getReader();
  if (!reader) return failure("invalid_request");
  const bytes = new Uint8Array(16384);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > bytes.length) {
      await reader.cancel();
      return new Response(null, { status: 413 });
    }
    bytes.set(value, size);
    size += value.length;
  }
  const raw = new TextDecoder().decode(bytes.subarray(0, size));
  const type = request.headers.get("content-type")?.split(";")[0].trim();
  if (path === "/oauth/register" && type === "application/json") return register(db, raw);
  if (type !== "application/x-www-form-urlencoded" || request.headers.has("authorization"))
    return failure("invalid_request");
  if (path === "/oauth/token") return exchange(db, resource, raw);
  if (path === "/oauth/revoke") {
    const { token, client_id } = parameters(raw);
    if (!token || !client_id) return failure("invalid_request");
    const hash = digest(token);
    await db
      .prepare("DELETE FROM mcp_grants WHERE clientId=? AND (accessHash=? OR refreshHash=?)")
      .bind(client_id, hash, hash)
      .run();
    return new Response(null, { status: 200 });
  }
  return new Response(null, { status: 404 });
}

export async function authenticate(request: Request, db: D1Database, origin: string) {
  const header = request.headers.get("authorization");
  const token = /^Bearer (ma_[\w-]{43})$/i.exec(header ?? "")?.[1];
  const grant =
    token &&
    (await db
      .prepare(
        "SELECT userId,id,approved,clientId FROM mcp_grants WHERE accessHash=? AND resource=? AND scope=? AND expiresAt>unixepoch() AND accessExpiresAt>unixepoch()",
      )
      .bind(digest(token), origin + "/mcp", scope)
      .first<{ userId: string; id: string; approved: string; clientId: string }>());
  if (grant) return grant;
  const challenge = 'Bearer resource_metadata="' + origin + metadataPath + '", scope="' + scope + '"';
  return new Response(null, {
    status: 401,
    headers: { "WWW-Authenticate": challenge + (header ? ', error="invalid_token"' : "") },
  });
}
