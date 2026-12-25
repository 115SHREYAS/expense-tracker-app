import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, Response } from "miniflare";
import { setTimeout as delay } from "node:timers/promises";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

test("packaged Worker uses private password RPC, scoped email codes, isolated ledgers and revocable cookies", async () => {
  const origin = "https://expenses.example.com",
    from = "login@auth.example.com";
  const inbox = new Map();
  let notices = 0;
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
      const key = req.headers.get("idempotency-key");
      const id = key.slice(key.indexOf("-") + 1);
      assert.equal(payload.to.length, 1);
      assert.ok(!/\b\d{6}\b/.test(payload.subject));
      if (key.startsWith("notice-")) {
        assert.match(payload.subject, /password was changed/);
        assert.doesNotMatch(payload.text, /\b\d{6}\b/);
        notices++;
      } else {
        const code = payload.text.match(/\b\d{6}\b/)[0];
        inbox.set(id, { code, to: payload.to[0], subject: payload.subject });
      }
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
          .split(/;\s*(?=CREATE |INSERT |ALTER |DROP |$)/)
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
    const first = "test@example.com";
    const password = randomBytes(18).toString("hex");
    assert.equal((await api("auth/request", { email: first })).status, 401);
    assert.equal((await api("auth/verify", {})).status, 401);
    assert.equal((await api("auth/signup/request", { email: "invalid" })).status, 400);
    assert.equal(
      (await api("auth/signup/request", { email: first }, "", "https://another.invalid")).status,
      403,
    );
    assert.equal(inbox.size, 0);
    async function request(email, flow = "signup") {
      const r = await api("auth/" + flow + "/request", { email });
      assert.equal(r.status, 200);
      const response = await r.json();
      assert.deepEqual(Object.keys(response).sort(), ["challengeId", "expiresIn", "resendAfter"]);
      const { challengeId } = response;
      // Mail delivery runs in waitUntil, after the generic response.
      for (let i = 0; i < 100; i++) {
        if (
          await db
            .prepare("SELECT delivered FROM email_codes WHERE id=?")
            .bind(challengeId)
            .first("delivered")
        )
          break;
        await delay(40);
      }
      const message = inbox.get(challengeId);
      assert.ok(message, "expected simulated delivery");
      assert.equal(message.to, email.toLowerCase());
      assert.match(message.subject, flow === "signup" ? /Verify/ : /Reset/);
      return { email, challengeId, code: message.code };
    }
    function cookieFor(r, name) {
      const raw = r.headers.getSetCookie().find((c) => c.startsWith("__Host-expense_" + name + "="));
      assert.ok(raw);
      assert.match(raw, /=[0-9a-f]{64};/);
      for (const field of ["HttpOnly", "Secure", "Path=/", "SameSite=Strict"]) assert.ok(raw.includes(field));
      assert.ok(!raw.includes("Domain="));
      assert.equal(r.headers.get("cache-control"), "private, no-store");
      return raw.split(";")[0];
    }
    async function verify(challenge, flow = "signup") {
      const r = await api("auth/" + flow + "/verify", challenge);
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { purpose: flow === "signup" ? "signup" : "reset" });
      assert.equal(r.headers.getSetCookie().length, 1);
      const grant = cookieFor(r, "verification");
      assert.equal((await api("ledger", null, grant)).status, 401);
      return grant;
    }
    async function signedIn(r) {
      const result = await r.json();
      assert.equal(r.status, 200, JSON.stringify(result));
      assert.deepEqual(Object.keys(result), ["user"]);
      assert.deepEqual(Object.keys(result.user).sort(), ["createdAt", "email", "id", "username"]);
      return { user: result.user, cookie: cookieFor(r, "session") };
    }
    async function signup(challenge, username) {
      const grant = await verify(challenge);
      const { email, challengeId } = challenge;
      const data = { email, challengeId, username, password };
      assert.equal((await api("auth/signup/complete", data)).status, 401);
      return signedIn(await api("auth/signup/complete", data, grant));
    }
    const challenge = await request(first.toUpperCase());
    assert.equal(await count(), 0);
    assert.equal((await api("auth/signup/verify", { ...challenge, email: "x@example.com" })).status, 401);
    const { user, cookie } = await signup(challenge, "first_user");
    assert.equal(user.email, first);
    assert.equal((await api("auth/signup/verify", challenge)).status, 401);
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
    const second = await signup(await request("other+ledger@example.com"), "second_user");
    assert.notEqual(user.id, second.user.id);
    assert.equal((await (await api("transactions?id=" + saved.id, null, second.cookie)).json()).total, 0);
    assert.equal((await api("auth/logout", {}, cookie, "https://another.invalid")).status, 403);
    assert.equal((await api("auth/logout", {}, cookie)).status, 204);
    assert.equal((await api("ledger", null, cookie)).status, 401);
    const returning = await signedIn(await api("auth/login", { identifier: "FIRST_user", password }));
    assert.equal(returning.user.id, user.id);
    assert.notEqual(returning.cookie, cookie);
    const summary = await api("analytics/summary", null, returning.cookie);
    assert.equal((await summary.json()).totalExpense, 15);
    assert.equal(inbox.size, 2);
    await db.prepare("UPDATE email_codes SET issuedAt=issuedAt-61").run();
    const recovery = await request(first, "recovery");
    const grant = await verify(recovery, "recovery");
    const changed = randomBytes(18).toString("hex");
    const body = { email: first, challengeId: recovery.challengeId, password: changed };
    const response = await api("auth/reset/complete", body, grant);
    assert.equal(response.status, 204);
    assert.equal((await api("auth/me", null, returning.cookie)).status, 401);
    assert.equal((await api("auth/me", null, second.cookie)).status, 200);
    const incorrect = await api("auth/login", { identifier: first, password });
    const unknown = await api("auth/login", { identifier: "missing@example.com", password });
    assert.equal(incorrect.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(await incorrect.json(), await unknown.json());
    const reset = await signedIn(await api("auth/login", { identifier: first, password: changed }));
    assert.equal(reset.user.id, user.id);
    assert.equal(inbox.size, 3);
    for (let i = 0; i < 100 && !notices; i++) await delay(40);
    assert.equal(notices, 1);
    assert.equal(await count(), 2);
    const ignored = await api("auth/recovery/request", { email: "unknown@example.com" });
    assert.equal(ignored.status, 200);
    assert.deepEqual(Object.keys(await ignored.json()).sort(), ["challengeId", "expiresIn", "resendAfter"]);
  } finally {
    await mf.dispose();
  }
});
