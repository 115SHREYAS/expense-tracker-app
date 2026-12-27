import { createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { Invalid } from "../src/services/domain";
import { Ledger } from "./db";
import { authenticate, oauth } from "./mcp-oauth";
import { spendingServer } from "./mcp-tools";

export async function integration(
  request: Request,
  db: D1Database,
  origin: string,
  limit: (key: string, auth: boolean) => Promise<boolean>,
) {
  const url = new URL(request.url);
  const mcp = url.pathname === "/mcp";
  if (!mcp && !url.pathname.startsWith("/oauth/") && !url.pathname.startsWith("/.well-known/oauth-")) return;
  const source = request.headers.get("origin");
  if (url.origin !== origin || (source !== null && source !== origin))
    return new Response(null, { status: 403 });
  const network = request.headers.get("cf-connecting-ip") ?? "unknown";
  async function route() {
    if (!(await limit("mcp:" + network, !mcp && request.method === "POST")))
      return new Response(null, { status: 429 });
    if (!mcp) return oauth(request, db, origin);
    if (url.searchParams.has("access_token")) return new Response(null, { status: 400 });
    const grant = await authenticate(request, db, origin);
    if (grant instanceof Response) return grant;
    if (!(await limit("ledger:" + grant.userId, false))) return new Response(null, { status: 429 });
    const ledger = new Ledger(db, grant.userId);
    return createMcpHandler(() => spendingServer(ledger, origin, grant.id, grant.approved), {
      legacy: "stateless",
      responseMode: "json",
      maxRequestBodySize: 32768,
      logger: {},
    }).fetch(request, {
      authInfo: {
        token: request.headers.get("authorization")!.slice(7),
        clientId: grant.clientId,
        scopes: grant.approved.split(" "),
        resource: new URL(origin + "/mcp"),
      },
    });
  }
  try {
    const response = await route();
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "private, no-store");
    result.headers.set("Referrer-Policy", "no-referrer");
    result.headers.set("X-Content-Type-Options", "nosniff");
    return result;
  } catch (error) {
    const invalid = error instanceof Invalid || error instanceof z.ZodError || error instanceof SyntaxError;
    return Response.json(
      { error: invalid ? "invalid_request" : "server_error" },
      { status: invalid ? 400 : 500 },
    );
  }
}
