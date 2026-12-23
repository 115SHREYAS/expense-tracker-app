import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { emailLogin, sessionDigest } from "../email-login";
import { database } from "./database";

test("email login limits attempts and delivers one revocable session per challenge", async () => {
  const { db, close } = await database();
  try {
    const inbox = new Map<string, string>();
    const options = {
      db,
      secret: randomBytes(32).toString("hex"),
      publicSignup: true,
      deliver: async (_email: string, code: string, id: string) => {
        inbox.set(id, code);
      },
    };
    const auth = emailLogin(options);
    const email = "new@example.com";
    const send = async (address = email) => {
      const { challengeId } = await auth.request(address, "192.0.2.4");
      return { challengeId, code: inbox.get(challengeId)!, email: address };
    };
    const retry = async () => {
      await db.prepare("UPDATE email_codes SET issuedAt=issuedAt-61").run();
    };
    const count = async (table: string) => db.prepare("SELECT count(*) n FROM " + table).first("n");
    const issued = await Promise.allSettled([send(), send()]);
    assert.equal(issued.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(inbox.size, 1);
    const first = issued.find((x) => x.status === "fulfilled")!.value;
    await assert.rejects(auth.verify({ ...first, email: "other@example.com" }), /invalid or expired/);
    const wrong = first.code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++)
      await assert.rejects(auth.verify({ ...first, code: wrong }), /invalid or expired/);
    await assert.rejects(auth.verify(first), /invalid or expired/);
    assert.equal(await count("users"), 0);
    await retry();
    const second = await send();
    await retry();
    const third = await send();
    await assert.rejects(auth.verify(second), /invalid or expired/);
    const attempts = await Promise.allSettled([auth.verify(third), auth.verify(third)]);
    assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
    const login = attempts.find((x) => x.status === "fulfilled")!.value;
    assert.equal(await count("users"), 1);
    assert.equal(await count("login_sessions"), 1);
    assert.equal(
      await db.prepare("SELECT digest FROM login_sessions").first("digest"),
      sessionDigest(login.token),
    );
    assert.equal((await auth.current(login.token))?.email, email);
    await auth.logout(login.token);
    assert.equal(await auth.current(login.token), null);
    await retry();
    const fourth = await send();
    await db
      .prepare("UPDATE email_codes SET issuedAt=unixepoch()-601 WHERE id=?")
      .bind(fourth.challengeId)
      .run();
    await assert.rejects(auth.verify(fourth), /invalid or expired/);
    const returning = await auth.verify(await send());
    assert.equal(returning.user.id, login.user.id);
    await db.prepare("UPDATE login_sessions SET expiresAt=unixepoch()-1").run();
    assert.equal(await auth.current(returning.token), null);
    await retry();
    await assert.rejects(send(), /Too many/);

    const failed = emailLogin({
      ...options,
      deliver: async () => {
        throw new Error("private provider error");
      },
    });
    await assert.rejects(failed.request("failed@example.com", "192.0.2.5"), /couldn't send/);
    const rejected = await db
      .prepare("SELECT count(*) n FROM email_codes WHERE delivered=0 AND proof IS NOT NULL")
      .first("n");
    assert.equal(rejected, 0);
    const legacy = emailLogin({ ...options, publicSignup: false });
    await assert.rejects(legacy.verify(await send("stranger@example.com")), /invalid or expired/);
    await db.prepare("INSERT INTO users(id,email) VALUES('legacy','legacy@example.com')").run();
    const old = await send("legacy@example.com");
    await assert.rejects(auth.verify(old), /invalid or expired/);

    await retry();
    assert.equal((await legacy.verify(await send("legacy@example.com"))).user.id, "legacy");
    await db
      .prepare(
        "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<90) INSERT INTO email_codes(id,recipient,network) SELECT 'limit-'||n,'test','test' FROM seq",
      )
      .run();
    await assert.rejects(auth.request("limit@example.com", "192.0.2.6"), /Too many/);
  } finally {
    await close();
  }
});
