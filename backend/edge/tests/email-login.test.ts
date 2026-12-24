import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { emailLogin, enrollment, reset, credentials, type AuthOptions } from "../email-login";
import { digest, emailCodes, type Flow, type Message } from "../email-codes";
import { hashPassword, matchesPassword } from "../password-hash";
import { database } from "./database";

const email = "user@example.com";
const ip = "192.0.2.4";
const password = randomBytes(18).toString("hex");
const replacement = randomBytes(18).toString("hex");
const username = "Owner_1";

async function fixture(t: TestContext) {
  const { db, close } = await database();
  t.after(close);
  const inbox = new Map<string, Message>();
  const options: AuthOptions = {
    db,
    secret: randomBytes(32).toString("hex"),
    publicSignup: true,
    deliver: async (_email, message, id) => {
      inbox.set(id, message);
    },
    passwords: {
      hash: async (password) => hashPassword(password),
      matches: async (password, hash) => matchesPassword(password, hash),
    },
  };
  const auth = emailLogin(options);
  const send = async (flow: Flow = "signup", address = email, service = auth) => {
    const { challengeId } = await service.request(flow, address, ip);
    const message = inbox.get(challengeId);
    assert.ok(message && message.kind !== "notice");
    return { challengeId, code: message.code, email: address };
  };
  const start = async (flow: Flow = "signup", address = email, service = auth) => {
    const challenge = await send(flow, address, service);
    const proof = await service.verify(flow, challenge);
    const data = { email: address, challengeId: challenge.challengeId, password, username };
    return { ...proof, data };
  };
  const count = (table: string) => db.prepare("SELECT count(*) n FROM " + table).first("n");
  const retry = () => db.prepare("UPDATE email_codes SET issuedAt=issuedAt-61").run();
  return { db, options, auth, inbox, send, start, count, retry };
}

test("verification limits guesses, isolates purposes and issues no ledger session", async (t) => {
  const { db, auth, inbox, send, retry, count } = await fixture(t);
  const attempts = await Promise.all([auth.request("signup", email, ip), auth.request("signup", email, ip)]);
  assert.equal(inbox.size, 1);
  const first = attempts.find((a) => inbox.has(a.challengeId))!;
  const message = inbox.get(first.challengeId)!;
  assert.ok(message.kind === "signup");
  const original = { email, challengeId: first.challengeId, code: message.code };
  await assert.rejects(auth.verify("recovery", original), /invalid or expired/);
  await assert.rejects(
    auth.verify("signup", { ...original, email: "another@example.com" }),
    /invalid or expired/,
  );
  for (let i = 0; i < 5; i++)
    await assert.rejects(
      auth.verify("signup", { ...original, code: message.code === "123456" ? "654321" : "123456" }),
      /invalid or expired/,
    );
  await assert.rejects(auth.verify("signup", original), /invalid or expired/);
  await retry();
  const second = await send();
  await retry();
  const third = await send();
  await assert.rejects(auth.verify("signup", second), /invalid or expired/);
  const results = await Promise.allSettled([auth.verify("signup", third), auth.verify("signup", third)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const proof = results.find((r) => r.status === "fulfilled")!.value;
  const data = { email, challengeId: third.challengeId, username, password };
  await assert.rejects(auth.complete({ purpose: "setup", data }, proof.grant), /expired/);
  await assert.rejects(auth.complete({ purpose: "reset", data }, proof.grant), /expired/);
  await assert.rejects(
    auth.complete({ purpose: "signup", data: { ...data, email: "other@example.com" } }, proof.grant),
    /expired/,
  );
  await db.prepare("UPDATE email_codes SET grantExpiresAt=unixepoch()-1").run();
  await assert.rejects(auth.complete({ purpose: "signup", data }, proof.grant), /expired/);
  await retry();
  const expired = await send();
  await db.prepare("UPDATE email_codes SET issuedAt=unixepoch()-601").run();
  await assert.rejects(auth.verify("signup", expired), /invalid or expired/);
  assert.equal(await count("users"), 0);
  assert.equal(await count("login_sessions"), 0);
  await send();
  await retry();
  const limited = await auth.request("signup", email, ip);
  assert.equal(inbox.has(limited.challengeId), false);
});

test("one signup per grant, duplicate names roll back fully and can be retried", async (t) => {
  const { auth, db, count, start, retry, inbox } = await fixture(t);
  const a = await start();
  const complete = () => auth.complete({ purpose: "signup", data: a.data }, a.grant);
  const results = await Promise.allSettled([complete(), complete()]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const login = results.find((r) => r.status === "fulfilled")!.value!;
  assert.equal(await db.prepare("SELECT digest FROM login_sessions").first("digest"), digest(login.token));
  assert.equal(await count("login_sessions"), 1);
  await retry();
  const existing = await auth.request("signup", email, ip);
  assert.equal(inbox.has(existing.challengeId), false);
  const other = await start("signup", "other@example.com");
  await assert.rejects(
    auth.complete(
      { purpose: "signup", data: { ...other.data, username: username.toLowerCase() } },
      other.grant,
    ),
    /username is taken/,
  );
  assert.equal(await count("users"), 1);
  const created = await auth.complete(
    { purpose: "signup", data: { ...other.data, username: "other" } },
    other.grant,
  );
  assert.notEqual(created!.user.id, login.user.id);
  await auth.logout(created!.token);
  assert.equal(await auth.current(created!.token), null);
  await db.prepare("UPDATE login_sessions SET expiresAt=unixepoch()-1").run();
  assert.equal(await auth.current(login.token), null);
});

test("legacy setup preserves ledger ownership, reset revokes sessions and blocks stale logins", async (t) => {
  const { options, auth, db, count, start, retry, inbox } = await fixture(t);
  await db.batch([
    db
      .prepare("INSERT INTO users(id,email,emailVerifiedAt,version) VALUES('owner',?,unixepoch(),7)")
      .bind(email),
    db.prepare("INSERT INTO accounts(id,userId,name,type) VALUES('bank','owner','Bank','BANK')"),
    db
      .prepare("INSERT INTO login_sessions(digest,userId,expiresAt) VALUES(?,'owner',unixepoch()+600)")
      .bind(digest("previous")),
  ]);
  assert.equal((await auth.current("previous"))?.username, null);
  assert.equal(inbox.has((await auth.request("signup", email, ip)).challengeId), false);
  const setup = await start("recovery");
  assert.equal(setup.purpose, "setup");
  await assert.rejects(auth.complete({ purpose: "reset", data: setup.data }, setup.grant), /expired/);
  const session = await auth.complete({ purpose: "setup", data: setup.data }, setup.grant);
  assert.equal(session?.user.id, "owner");
  assert.equal(await auth.current("previous"), null);
  assert.equal(await count("users"), 1);
  assert.equal(
    await db
      .prepare("SELECT version FROM users JOIN accounts ON users.id=accounts.userId WHERE accounts.id='bank'")
      .first("version"),
    7,
  );
  const other = await auth.login(credentials.parse({ identifier: " OWNER_1 ", password }), ip);
  assert.equal(other.user.id, "owner");
  await retry();
  const resetProof = await start("recovery");
  assert.equal(resetProof.purpose, "reset");
  await assert.rejects(
    auth.complete({ purpose: "setup", data: resetProof.data }, resetProof.grant),
    /expired/,
  );
  const input = { purpose: "reset" as const, data: { ...resetProof.data, password: replacement } };
  // Simulate a successful password check that finishes after a concurrent reset.
  const delayed = emailLogin({
    ...options,
    passwords: {
      ...options.passwords,
      matches: async () => {
        assert.equal(await auth.complete(input, resetProof.grant), null);
        return true;
      },
    },
  });
  await assert.rejects(delayed.login({ identifier: email, password }, ip), /Incorrect/);
  await assert.rejects(auth.complete(input, resetProof.grant), /expired/);
  assert.equal(await count("login_sessions"), 0);
  assert.equal(await auth.current(other.token), null);
  assert.ok([...inbox.values()].some((m) => m.kind === "notice"));
  await assert.rejects(auth.login({ identifier: email, password }, ip), /Incorrect/);
  const signedIn = await auth.login({ identifier: email, password: replacement }, ip);
  assert.equal(signedIn.user.username, username);
  assert.equal(signedIn.user.id, "owner");
});

test("private owners can enroll, public signup and recovery cannot claim protected ledgers", async (t) => {
  const { db, options, auth, start, inbox } = await fixture(t);
  await db
    .prepare(
      "INSERT INTO users(id,email,accessSubject) VALUES('old',?,NULL),('bound','access@example.com','protected')",
    )
    .bind(email)
    .run();
  const privateAuth = emailLogin({ ...options, publicSignup: false });
  for (const service of [auth, privateAuth]) {
    await service.request("signup", email, ip);
    await service.request("recovery", "missing@example.com", ip);
    await service.request("recovery", "access@example.com", ip);
  }
  await auth.request("recovery", email, ip);
  await privateAuth.request("signup", "missing@example.com", ip);
  assert.equal(inbox.size, 0);
  const setup = await start("recovery", email, privateAuth);
  const session = await privateAuth.complete({ purpose: "setup", data: setup.data }, setup.grant);
  assert.equal(session?.user.id, "old");
});

test("login throttles both aliases together, expires, and leaves recovery available", async (t) => {
  const { db, options, auth, start, retry } = await fixture(t);
  const a = await start();
  await auth.complete({ purpose: "signup", data: a.data }, a.grant);
  let checks = 0;
  const throttled = emailLogin({
    ...options,
    passwords: {
      ...options.passwords,
      matches: async () => {
        checks++;
        return false;
      },
    },
  });
  for (let i = 0; i < 20; i++) {
    const network = "192.0.2." + Math.floor(i / 5);
    await assert.rejects(
      throttled.login({ identifier: i % 2 ? email : username, password }, network),
      /Incorrect/,
    );
    if (i === 4)
      await assert.rejects(throttled.login({ identifier: username, password }, network), /15 minutes/);
  }
  await assert.rejects(throttled.login({ identifier: email, password }, ip), /15 minutes/);
  assert.equal(checks, 20);
  await retry();
  assert.equal((await start("recovery")).purpose, "reset");
  await db.prepare("UPDATE login_attempts SET attemptedAt=unixepoch()-901").run();
  assert.equal((await auth.login({ identifier: email, password }, ip)).user.username, username);
  assert.equal(await db.prepare("SELECT count(*) n FROM login_attempts").first("n"), 0);
});

test("provider failures leave the prior code valid and shared quotas reserve recovery capacity", async (t) => {
  const { db, options, auth, inbox, send, retry } = await fixture(t);
  const prior = await send();
  await retry();
  const failing = emailLogin({
    ...options,
    deliver: async () => {
      throw new Error("private provider error");
    },
  });
  await failing.request("signup", email, ip);
  assert.equal(
    await db.prepare("SELECT count(*) n FROM email_codes WHERE delivered=0 AND proof IS NOT NULL").first("n"),
    0,
  );
  assert.equal((await auth.verify("signup", prior)).purpose, "signup");
  await db
    .prepare(
      "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<60) INSERT INTO email_codes(id,recipient,network,purpose) SELECT 'limit-'||n,'test','test','signup' FROM seq",
    )
    .run();
  await auth.request("signup", "new@example.com", ip);
  assert.equal(inbox.size, 1);
  await db
    .prepare("INSERT INTO users(id,email,emailVerifiedAt) VALUES('old','old@example.com',unixepoch())")
    .run();
  await send("recovery", "old@example.com");
  assert.equal(inbox.size, 2);
});

test("signup, setup and reset accept 8–128 Unicode characters inclusive", () => {
  const challengeId = crypto.randomUUID();
  const sample = "🌱" + "abcdefghijklmnopqrstuvwxyz".repeat(5);
  for (const length of [7, 8, 14, 15, 128, 129]) {
    const data = { email, challengeId, password: Array.from(sample).slice(0, length).join("") };
    const accepted = length >= 8 && length <= 128;
    assert.equal(enrollment.safeParse({ ...data, username }).success, accepted);
    assert.equal(reset.safeParse(data).success, accepted);
  }
});

test("credential validation keeps spaces, normalizes Unicode and rejects weak passwords and ambiguous aliases", () => {
  const data = { email, username, password, challengeId: crypto.randomUUID() };
  for (const name of ["ab", "with spaces", "@example", "a".repeat(25)])
    assert.equal(enrollment.safeParse({ ...data, username: name }).success, false);
  for (const value of ["a".repeat(8), "password", "password12345678", " ".repeat(16)])
    assert.equal(enrollment.safeParse({ ...data, password: value }).success, false);
  assert.equal(enrollment.parse({ ...data, password: " " + password + " " }).password, " " + password + " ");
  assert.equal(credentials.parse({ identifier: " USER@Example.com ", password: "e\u0301" }).password, "é");
  assert.equal(reset.safeParse(data).success, false);
});

test("a delivered resend retires the previous grant without creating an account", async (t) => {
  const { auth, start, retry, count } = await fixture(t);
  const a = await start();
  await retry();
  const b = await start();
  await assert.rejects(auth.complete({ purpose: "signup", data: a.data }, a.grant), /expired/);
  await assert.rejects(auth.complete({ purpose: "signup", data: b.data }, a.grant), /expired/);
  assert.equal(await count("users"), 0);
});

test("network and global delivery limits count failures and leave space for reset notices", async (t) => {
  const { db, auth, inbox, send, options } = await fixture(t);
  for (let i = 0; i < 12; i++) await send("signup", "address" + i + "@example.com");
  await auth.request("signup", "limited@example.com", ip);
  assert.equal(inbox.size, 12);
  await db
    .prepare(
      "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<68) INSERT INTO email_codes(id,recipient,network,purpose) SELECT 'failed-'||n,'test','test','reset' FROM seq",
    )
    .run();
  await db
    .prepare("INSERT INTO users(id,email,emailVerifiedAt) VALUES('owner',?,unixepoch())")
    .bind(email)
    .run();
  await auth.request("recovery", email, "192.0.2.8");
  assert.equal(inbox.size, 12);
  const { notifyReset } = emailCodes(options);
  for (let i = 0; i < 11; i++) await notifyReset(email);
  assert.equal([...inbox.values()].filter((m) => m.kind === "notice").length, 10);
});
