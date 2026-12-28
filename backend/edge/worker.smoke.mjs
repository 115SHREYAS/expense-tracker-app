import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare, Response } from "miniflare";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { checkMcp } from "./mcp.smoke.mjs";

async function withWorker(run) {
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
    durableObjects: {
      PASSWORDS: { className: "PasswordHasher", useSQLite: true },
    },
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
    await run({ mf, db, origin, inbox, getNotices: () => notices });
  } finally {
    await mf.dispose();
  }
}

test("packaged Worker serves MCP dashboards, consent, drafts and durable tasks to modern and legacy clients", () => withWorker(checkMcp));

test("packaged Worker uses private password RPC, scoped email codes, isolated ledgers and revocable cookies", () =>
  withWorker(async ({ mf, db, origin, inbox, getNotices }) => {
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
      assert.deepEqual(await r.json(), {
        purpose: flow === "signup" ? "signup" : "reset",
      });
      assert.equal(r.headers.getSetCookie().length, 1);
      const grant = cookieFor(r, "verification");
      assert.equal((await api("ledger", null, grant)).status, 401);
      return grant;
    }
    async function signedIn(r) {
      const result = await r.json();
      assert.equal(r.status, 200, JSON.stringify(result));
      assert.match(r.headers.get("set-cookie"), /Max-Age=86400\b/);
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
    assert.equal(
      (
        await api("auth/signup/verify", {
          ...challenge,
          email: "x@example.com",
        })
      ).status,
      401,
    );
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
    const mobile = (path, token, body, headers = {}, method = body ? "POST" : "GET") =>
      mf.dispatchFetch(origin + "/api/" + path, {
        method,
        headers: {
          "X-Expense-Client": "android",
          "CF-Connecting-IP": "192.0.2.51",
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...headers,
        },
        body: body && JSON.stringify(body),
      });
    const signIn = async () => {
      const response = await mobile("auth/mobile/login", null, {
        identifier: first,
        password,
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.has("set-cookie"), false);
      const session = await response.json();
      assert.equal(session.user.id, user.id);
      assert.equal(session.expiresIn, 30 * 86400);
      const remaining = await db
        .prepare("SELECT expiresAt-unixepoch() AS remaining FROM login_sessions WHERE digest=?")
        .bind(createHash("sha256").update("mobile:" + session.token).digest("hex"))
        .first("remaining");
      assert.ok(remaining > session.expiresIn - 60 && remaining <= session.expiresIn);
      return session.token;
    };
    const token = await signIn();
    const snapshot = async () => (await mobile("auth/me", token)).json();
    const initial = await snapshot();
    assert.equal(initial.syncProtocol, 1);
    assert.equal(initial.user.id, user.id);
    assert.ok(Number.isInteger(initial.ledgerVersion));
    assert.equal((await (await api("auth/me", null, returning.cookie)).json()).syncProtocol, undefined);
    assert.equal((await mobile("ledger", returning.cookie.split("=")[1])).status, 401);
    assert.equal((await api("ledger", null, "__Host-expense_session=" + token)).status, 401);
    assert.equal((await mobile("transactions", token, {}, { cookie: returning.cookie })).status, 403);
    assert.equal((await mobile("transactions", token, {}, { origin })).status, 403);
    assert.equal((await mobile("auth/login", null, {})).status, 403);
    assert.equal((await mobile("transactions", token, {})).status, 400);
    const bank = await mobile("ledger/accounts", token, {
      name: "Dining",
      type: "BANK",
      opening: "1000.01",
      openedOn: "2026-01-01",
    });
    const dinner = {
      description: "Kaveri Restaurant",
      date: "2026-01-12",
      amount: "600.01",
      type: "DEBIT",
      accountId: (await bank.json()).id,
      paymentMode: "UPI",
      app: "Samsung Wallet",
      reference: "00075918",
      requestId: crypto.randomUUID(),
      action: {
        kind: "EXPENSE",
        claims: [{ person: "Asha", amount: "300.00" }],
      },
    };
    const bill = await (await mobile("transactions", token, dinner)).json();
    assert.equal(bill.personalAmount, 300.01);
    const updatedState = await snapshot();
    assert.ok(updatedState.ledgerVersion > initial.ledgerVersion);
    assert.equal((await (await mobile("transactions", token)).json()).ledgerVersion, updatedState.ledgerVersion);
    assert.equal((await (await mobile("transactions", token, dinner)).json()).id, bill.id);
    const ledger = await (await api("ledger", null, returning.cookie)).json();
    assert.equal(ledger.accounts[0].balance, 400);
    assert.equal(ledger.toCollect, 315);
    assert.equal(
      (await (await api("transactions?id=" + bill.id, null, returning.cookie)).json()).transactions[0]
        .reference,
      "00075918",
    );
    assert.equal((await (await api("transactions?id=" + bill.id, null, second.cookie)).json()).total, 0);
    const patch = (data) => mobile("transactions/" + bill.id, token, data, {}, "PATCH");
    assert.equal((await patch({ app: "PhonePe" })).status, 400);
    assert.equal((await patch({ revision: bill.revision, app: "PhonePe" })).status, 200);
    assert.equal((await patch({ revision: bill.revision, app: "Google Pay" })).status, 409);
    const upload = { source: "HDFC", accountId: dinner.accountId, total: 1 };
    assert.equal((await mobile("imports", token, upload, { origin })).status, 403);
    assert.equal((await mobile("imports", token, upload, { cookie: returning.cookie })).status, 403);
    assert.equal((await mobile("imports", token, upload, { "Sec-Fetch-Site": "same-origin" })).status, 403);
    assert.equal((await mobile("transactions/export", null)).status, 401);
    const { batch } = await (await mobile("imports", token, upload)).json();
    const chunk = {
      offset: 0,
      rows: [
        {
          description: "Bank posting",
          date: dinner.date,
          amount: 600.01,
          type: dinner.type,
          reference: dinner.reference,
        },
      ],
    };
    assert.equal((await api("imports/" + batch + "/rows", chunk, second.cookie)).status, 404);
    const preview = await (await mobile("imports/" + batch + "/rows", token, chunk)).json();
    assert.equal(preview.duplicates, 1);
    assert.equal((await mobile("imports/" + batch + "/commit", token, {})).status, 200);
    const after = await (await api("ledger", null, returning.cookie)).json();
    assert.equal(after.toCollect, ledger.toCollect);
    assert.equal(after.accounts[0].balance, 400);
    assert.match(await (await mobile("transactions/export", token)).text(), /00075918/);
    assert.doesNotMatch(await (await api("transactions/export", null, second.cookie)).text(), /00075918/);
    const revoked = await signIn();
    assert.equal((await mobile("auth/mobile/logout", revoked, {})).status, 204);
    assert.equal((await mobile("ledger", revoked)).status, 401);
    const expiring = await signIn();
    await db
      .prepare("UPDATE login_sessions SET expiresAt=unixepoch()-1 WHERE digest=?")
      .bind(
        createHash("sha256")
          .update("mobile:" + expiring)
          .digest("hex"),
      )
      .run();
    assert.equal((await mobile("ledger", expiring)).status, 401);
    assert.equal((await mobile("ledger", token)).status, 200);
    assert.equal(inbox.size, 2);
    await db.prepare("UPDATE email_codes SET issuedAt=issuedAt-61").run();
    const recovery = await request(first, "recovery");
    const grant = await verify(recovery, "recovery");
    const changed = randomBytes(18).toString("hex");
    const body = {
      email: first,
      challengeId: recovery.challengeId,
      password: changed,
    };
    const response = await api("auth/reset/complete", body, grant);
    assert.equal(response.status, 204);
    assert.equal((await mobile("ledger", token)).status, 401);
    assert.equal((await api("auth/me", null, returning.cookie)).status, 401);
    assert.equal((await api("auth/me", null, second.cookie)).status, 200);
    const incorrect = await api("auth/login", { identifier: first, password });
    // Consume the Miniflare response before dispatching the next login.
    assert.equal(incorrect.status, 401);
    const incorrectBody = await incorrect.json();
    const unknown = await api("auth/login", {
      identifier: "missing@example.com",
      password,
    });
    assert.equal(unknown.status, 401);
    assert.deepEqual(incorrectBody, await unknown.json());
    const reset = await signedIn(await api("auth/login", { identifier: first, password: changed }));
    assert.equal(reset.user.id, user.id);
    assert.equal(inbox.size, 3);
    for (let i = 0; i < 100 && !getNotices(); i++) await delay(40);
    assert.equal(getNotices(), 1);
    assert.equal(await count(), 2);
    const ignored = await api("auth/recovery/request", {
      email: "unknown@example.com",
    });
    assert.equal(ignored.status, 200);
    assert.deepEqual(Object.keys(await ignored.json()).sort(), ["challengeId", "expiresIn", "resendAfter"]);
  }));
