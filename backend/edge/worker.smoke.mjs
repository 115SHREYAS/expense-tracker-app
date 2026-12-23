import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, Response } from "miniflare";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { readFileSync, readdirSync } from "node:fs";

test("Wrangler bundle runs Express with validated Access identities and local D1", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
  const team = "ledger-test.cloudflareaccess.com",
    origin = "https://expenses.example.com";
  const config = JSON.parse(readFileSync("wrangler.json", "utf8"));
  const mf = new Miniflare({
    modules: true,
    scriptPath: ".wrangler/bundle/worker.js",
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    d1Databases: ["DB"],
    bindings: { ACCESS_TEAM: team, ACCESS_AUD: "ledger", APP_ORIGIN: origin, SIGNUP_MODE: "email-otp" },
    ratelimits: { API_LIMIT: { namespace_id: "7101", simple: { limit: 240, period: 60 } } },
    outboundService: async (req) => {
      assert.equal(req.url, "https://" + team + "/cdn-cgi/access/certs");
      return Response.json({ keys: [key] });
    },
  });
  try {
    const db = await mf.getD1Database("DB");
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      const sql = readFileSync("migrations/" + file, "utf8").replace(/^--.*$/gm, "");
      await db.batch(
        sql
          .split(/;\s*(?=CREATE |INSERT |$)/)
          .filter((s) => s.trim())
          .map((s) => db.prepare(s)),
      );
    }
    const token = ({
      aud = "ledger",
      email = "test@example.com",
      exp = "5m",
      iss = "https://" + team,
      sub = "subject",
      claims = {},
    } = {}) =>
      new SignJWT({ email, type: "app", ...claims })
        .setProtectedHeader({ alg: "RS256", kid: "test" })
        .setIssuer(iss)
        .setSubject(sub)
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime(exp)
        .sign(privateKey);
    const get = (value) =>
      mf.dispatchFetch(origin + "/api/auth/me", { headers: value ? { "Cf-Access-Jwt-Assertion": value } : {} });
    const start = (value, body = {}, from = origin) =>
      mf.dispatchFetch(origin + "/api/auth/session", {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": value, origin: from, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    assert.equal((await get()).status, 401);
    assert.equal((await get(await token({ aud: "elsewhere" }))).status, 401);
    assert.equal((await get(await token({ exp: "-5m" }))).status, 401);
    assert.equal((await get(await token({ iss: "https://wrong.invalid" }))).status, 401);
    const first = await token();
    assert.equal((await get(first)).status, 403);
    assert.equal((await start("invalid")).status, 401);
    assert.equal((await start(await token({ email: "bad-address" }))).status, 401);
    assert.equal((await start(await token({ claims: { email_verified: false } }))).status, 401);
    assert.equal((await start(first, { email: "other@example.com" })).status, 400);
    assert.equal((await start(first, {}, "https://bad.invalid")).status, 403);
    const count = async () => db.prepare("SELECT count(*) n FROM users").first("n");
    assert.equal(await count(), 0);
    const logins = await Promise.all([start(first), start(first)]);
    const sessions = await Promise.all(
      logins.map(async (r) => {
        assert.equal(r.status, 200);
        return (await r.json()).user;
      }),
    );
    assert.equal(sessions[0].id, sessions[1].id);
    assert.equal(sessions[0].email, "test@example.com");
    assert.equal(await count(), 1);
    const repeated = await start(await token({ email: "TEST@example.com" }));
    assert.equal((await repeated.json()).user.id, sessions[0].id);
    assert.equal((await start(await token({ email: "changed@example.com" }))).status, 403);
    assert.equal((await start(await token({ sub: "new-subject" }))).status, 403);
    await db.prepare("INSERT INTO users(id,email) VALUES('legacy','legacy@example.com')").run();
    assert.equal((await start(await token({ email: "legacy@example.com", sub: "legacy-sub" }))).status, 403);
    const res = await get(await token());
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.id, sessions[0].id);
    const headers = { "Cf-Access-Jwt-Assertion": await token(), origin, "Content-Type": "application/json" };
    const post = (path, data) =>
      mf.dispatchFetch(origin + "/api/" + path, { method: "POST", headers, body: JSON.stringify(data) });
    const r = await post("transactions", {
      description: "Tea",
      amount: 30,
      date: "2026-01-10",
      type: "DEBIT",
      action: { kind: "EXPENSE", claims: [{ person: "Friend", amount: 15 }] },
    });
    const saved = await r.text();
    assert.equal(r.status, 201, saved);
    assert.equal(JSON.parse(saved).personalAmount, 15);
    const dashboard = await mf.dispatchFetch(origin + "/api/analytics/overview", { headers });
    assert.equal((await dashboard.json()).summary.totalExpense, 15);
    const second = await token({ email: "other+ledger@example.com", sub: "other" });
    const another = await start(second);
    assert.equal(another.status, 200);
    assert.notEqual((await another.json()).user.id, sessions[0].id);
    const otherHeaders = { "Cf-Access-Jwt-Assertion": second };
    const empty = await mf.dispatchFetch(origin + "/api/analytics/overview", { headers: otherHeaders });
    assert.equal((await empty.json()).summary.transactionCount, 0);
    const otherLookup = await mf.dispatchFetch(origin + "/api/transactions?id=" + JSON.parse(saved).id, {
      headers: otherHeaders,
    });
    assert.equal((await otherLookup.json()).total, 0);
    assert.equal(await count(), 3);
  } finally {
    await mf.dispose();
  }
});
