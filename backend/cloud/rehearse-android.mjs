// Run from backend with Node 24 --import tsx. Both inputs must be trusted local bundles.
// Switch the actual Worker code over a single disposable D1, with no external mail.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";
import passwordHash from "../edge/password-hash.ts";

assert.equal(process.argv.length, 3, "Supply the path to the trusted pre-mobile worker.js");
const old = resolve(process.argv[2]);
const candidate = resolve(".wrangler/bundle/worker.js");
assert.notEqual(old, candidate);
const config = JSON.parse(readFileSync("wrangler.json", "utf8"));
const origin = "https://expenses.example.test";
const options = {
  modules: true, compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  d1Databases: ["DB"],
  durableObjects: { PASSWORDS: { className: "PasswordHasher", useSQLite: true } },
  bindings: {
    APP_ORIGIN: origin, SIGNUP_MODE: "email-otp", EMAIL_FROM: "login@example.test",
    RESEND_API_KEY: "unused", OTP_SECRET: randomBytes(32).toString("hex"),
  },
  ratelimits: Object.fromEntries(config.ratelimits.map(({ name, ...spec }) => [name, spec])),
  outboundService: () => { throw new Error("No outbound requests permitted"); },
};
const previous = { ...options, script: readFileSync(old, "utf8") };
const next = { ...options, script: readFileSync(candidate, "utf8") };
const mf = new Miniflare(previous);
const request = (path, headers, body) => mf.dispatchFetch(origin + "/api/" + path, {
  method: body ? "POST" : "GET",
  headers: { "Content-Type": "application/json", ...headers },
  body: body && JSON.stringify(body),
});
// Use exactly the two signed-out requests from the hosted rollout checklist.
async function checkProbes(mixedStatus) {
  for (const [headers, status] of [[{}, 401], [{ "X-Expense-Client": "android", origin }, mixedStatus]]) {
    const response = await request("auth/me", headers);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    await response.text();
  }
}
try {
  const apply = async (file) => {
    // setOptions invalidates previously acquired D1 handles.
    const db = await mf.getD1Database("DB");
    const sql = readFileSync("migrations/" + file, "utf8").replace(/^--.*$/gm, "");
    await db.batch(sql.split(/;\s*(?=CREATE |INSERT |ALTER |DROP |$)/)
      .filter((s) => s.trim()).map((s) => db.prepare(s)));
  };
  for (const file of readdirSync("migrations").sort().filter((f) => /^000[1-8]_.*\.sql$/.test(f)))
    await apply(file);
  const credentials = { identifier: "diner", password: randomBytes(20).toString("hex") };
  const db = await mf.getD1Database("DB");
  await db.batch([
    db.prepare("INSERT INTO users(id,email,emailVerifiedAt) VALUES('a','diner@example.test',1)"),
    db.prepare("INSERT INTO user_credentials(userId,username,passwordHash) VALUES('a','diner',?)")
      .bind(passwordHash.hashPassword(credentials.password)),
    db.prepare("INSERT INTO accounts(id,userId,name,type) VALUES('bank','a','Bank','BANK')"),
  ]);
  const login = await request("auth/login", { origin }, credentials);
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find((s) => s.startsWith("__Host-expense_session=")).split(";")[0];
  await login.text();
  const web = { cookie, origin };
  const dinner = {
    accountId: "bank", description: "Dinner", date: "2026-03-01", amount: "600.00", type: "DEBIT",
    requestId: randomUUID(), reference: "00075918", action: { kind: "EXPENSE", claims: [{ person: "Asha", amount: 300 }] },
  };
  const bill = await (await request("transactions", web, dinner)).json();
  assert.equal(bill.personalAmount, 300);
  const checkWeb = async () => {
    assert.equal((await (await request("ledger", web)).json()).toCollect, 300);
    const list = await (await request("transactions", web)).json();
    assert.equal(list.total, 1);
    assert.equal(list.transactions[0].id, bill.id);
    assert.deepEqual(list.transactions[0].claims, bill.claims);
  };
  await checkWeb();
  await checkProbes(401);
  // An early Worker switch must not tell the phone to start draining its queue.
  await mf.setOptions(next);
  await checkProbes(403);
  const native = { "X-Expense-Client": "android" };
  const early = await request("auth/mobile/login", native, credentials);
  assert.equal(early.status, 200);
  const beforeMigration = await request("auth/me", {
    ...native, Authorization: "Bearer " + (await early.json()).token,
  });
  assert.equal(beforeMigration.status, 503);
  assert.equal((await beforeMigration.json()).syncProtocol, undefined);
  await mf.setOptions(previous);
  await apply("0009_capture_requests.sql");
  await checkWeb();
  await mf.setOptions(next);
  await checkProbes(403);
  await checkWeb();
  const android = { ...native };
  const session = await (await request("auth/mobile/login", android, credentials)).json();
  android.Authorization = "Bearer " + session.token;
  assert.equal((await (await request("auth/me", android)).json()).syncProtocol, 1);
  const approve = { ...dinner, captured: true, requestId: randomUUID() };
  assert.equal((await (await request("transactions", android, approve)).json()).id, bill.id);
  await mf.setOptions(previous);
  await checkProbes(401);
  await checkWeb();
  assert.equal((await request("auth/me", android)).status, 401);
  await mf.setOptions(next);
  await checkProbes(403);
  assert.equal((await (await request("transactions", android, approve)).json()).id, bill.id);
  await checkWeb();
  console.log("Passed signed-out probes, 0008 sync refusal, 0009 mobile match, web rollback and forward retry on disposable D1");
} finally {
  await mf.dispose();
}
