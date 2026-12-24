import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, Response } from "miniflare";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

test("packaged Worker verifies Resend codes, separates ledgers and revokes cookie sessions", async () => {
  const origin = "https://expenses.example.com",
    from = "login@auth.example.com";
  const inbox = new Map();
  const config = JSON.parse(readFileSync("wrangler.json", "utf8"));
  const mf = new Miniflare({
    modules: true,
    scriptPath: ".wrangler/bundle/worker.js",
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    d1Databases: ["DB"],
    durableObjects: { PASSWORDS: { className: "PasswordHasher", useSQLite: true } },
    bindings: {
      APP_ORIGIN: origin,
      SIGNUP_MODE: "email-otp",
      EMAIL_FROM: from,
      RESEND_API_KEY: "mock-api-key",
      OTP_SECRET: randomBytes(32).toString("hex"),
    },
    ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...limit }) => [name, limit])),
    outboundService: async (req) => {
      assert.equal(req.url, "https://api.resend.com/emails");
      assert.equal(req.method, "POST");
      assert.equal(req.headers.get("Authorization"), "Bearer mock-api-key");
      const payload = await req.json();
      assert.equal(payload.from, "Expense Tracker <" + from + ">");
      const id = req.headers.get("idempotency-key").slice("login-".length);
      const code = payload.text.match(/\b\d{6}\b/)[0];
      assert.equal(payload.to.length, 1);
      assert.ok(!payload.subject.includes(code));
      inbox.set(id, { code, to: payload.to[0] });
      return Response.json({ id: "mock" });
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
          .split(/;\s*(?=CREATE |INSERT |ALTER |$)/)
          .filter((s) => s.trim())
          .map((s) => db.prepare(s)),
      );
    }
    const api = (path, body, cookie = "", site = origin) =>
      mf.dispatchFetch(origin + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          origin: site,
          cookie,
          "Content-Type": "application/json",
          "Cf-Access-Jwt-Assertion": "ignored",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    const count = () => db.prepare("SELECT count(*) n FROM users").first("n");
    assert.equal((await api("auth/me")).status, 401);
    assert.equal((await api("ledger")).status, 401);
    assert.equal((await api("auth/request", { email: "invalid" })).status, 400);
    const first = "test@example.com";
    assert.equal((await api("auth/request", { email: first }, "", "https://another.invalid")).status, 403);
    assert.equal(inbox.size, 0);
    async function request(email) {
      const r = await api("auth/request", { email });
      const text = await r.text();
      assert.equal(r.status, 200, text);
      const response = JSON.parse(text);
      assert.deepEqual(Object.keys(response).sort(), ["challengeId", "expiresIn", "resendAfter"]);
      const { challengeId } = response;
      const message = inbox.get(challengeId);
      assert.equal(message.to, email.toLowerCase());
      return { email, challengeId, code: message.code };
    }
    async function signIn(challenge) {
      const r = await api("auth/verify", challenge);
      const text = await r.text();
      assert.equal(r.status, 200, text);
      const raw = r.headers.get("set-cookie");
      assert.match(raw, /^__Host-expense_session=[0-9a-f]{64};/);
      for (const field of ["HttpOnly", "Secure", "Path=/", "SameSite=Strict"]) assert.ok(raw.includes(field));
      assert.ok(!raw.includes("Domain="));
      assert.equal(r.headers.get("cache-control"), "private, no-store");
      const result = JSON.parse(text);
      assert.deepEqual(Object.keys(result), ["user"]);
      return { user: result.user, cookie: raw.split(";")[0] };
    }
    const challenge = await request(first.toUpperCase());
    assert.equal(await count(), 0);
    assert.equal((await api("auth/request", { email: first })).status, 429);
    assert.equal((await api("auth/verify", { ...challenge, email: "x@example.com" })).status, 401);
    const { user, cookie } = await signIn(challenge);
    assert.equal(user.email, first);
    assert.equal((await api("auth/verify", challenge)).status, 401);
    assert.equal((await api("auth/demo-mail", { challengeId: challenge.challengeId })).status, 401);
    assert.equal((await (await api("auth/me", null, cookie)).json()).user.id, user.id);
    const r = await api(
      "transactions",
      {
        description: "Tea",
        amount: 30,
        date: "2026-01-10",
        type: "DEBIT",
        action: { kind: "EXPENSE", claims: [{ person: "Friend", amount: 15 }] },
      },
      cookie,
    );
    assert.equal(r.status, 201);
    const saved = await r.json();
    assert.equal(saved.personalAmount, 15);
    const second = await signIn(await request("other+ledger@example.com"));
    assert.notEqual(user.id, second.user.id);
    assert.equal((await (await api("transactions?id=" + saved.id, null, second.cookie)).json()).total, 0);
    assert.equal((await api("auth/logout", {}, cookie, "https://another.invalid")).status, 403);
    assert.equal((await api("auth/logout", {}, cookie)).status, 204);
    assert.equal((await api("ledger", null, cookie)).status, 401);
    await db.prepare("UPDATE email_codes SET issuedAt=issuedAt-61").run();
    const returning = await signIn(await request(first));
    assert.equal(returning.user.id, user.id);
    assert.notEqual(returning.cookie, cookie);
    const summary = await api("analytics/summary", null, returning.cookie);
    assert.equal((await summary.json()).totalExpense, 15);
    assert.equal(await count(), 2);
  } finally {
    await mf.dispose();
  }
});
