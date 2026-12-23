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
    bindings: { ACCESS_TEAM: team, ACCESS_AUD: "ledger", APP_ORIGIN: origin },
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
    await db.prepare("INSERT INTO users(id,email) VALUES('u','test@example.com')").run();
    const token = (aud = "ledger", email = "test@example.com", exp = "5m", iss = "https://" + team) =>
      new SignJWT({ email, type: "app" })
        .setProtectedHeader({ alg: "RS256", kid: "test" })
        .setIssuer(iss)
        .setSubject("subject")
        .setAudience(aud)
        .setIssuedAt()
        .setExpirationTime(exp)
        .sign(privateKey);
    const get = (value) =>
      mf.dispatchFetch(origin + "/api/auth/me", { headers: value ? { "Cf-Access-Jwt-Assertion": value } : {} });
    assert.equal((await get()).status, 401);
    assert.equal((await get(await token("elsewhere"))).status, 401);
    assert.equal((await get(await token(undefined, undefined, "-5m"))).status, 401);
    assert.equal(
      (await get(await token(undefined, undefined, undefined, "https://wrong.invalid"))).status,
      401,
    );
    assert.equal((await get(await token(undefined, "other@example.com"))).status, 403);
    const res = await get(await token());
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.id, "u");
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
  } finally {
    await mf.dispose();
  }
});
