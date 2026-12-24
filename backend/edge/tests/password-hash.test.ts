import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { hashPassword, matchesPassword } from "../password-hash";
import { database } from "./database";

test("a pre-upgrade Worker cannot start an OTP session for an upgraded user", async (t) => {
  const { db, close } = await database();
  t.after(close);
  await db
    .prepare("INSERT INTO users(id,email,emailVerifiedAt) VALUES('old','old@example.com',unixepoch())")
    .run();
  const session = db.prepare(
    "INSERT INTO login_sessions(digest,userId,expiresAt) VALUES(?,'old',unixepoch()+60)",
  );
  await session.bind("previous").run();
  await db
    .prepare("INSERT INTO user_credentials(userId,username,passwordHash) VALUES('old','owner','fixture')")
    .run();
  await assert.rejects(session.bind("stale").run(), /stale_login/);
});

test("Argon2id hashes use independent salts and reject unsupported costs", () => {
  const password = randomBytes(20).toString("hex") + " ✨";
  const hash = hashPassword(password);
  assert.match(hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.notEqual(hashPassword(password), hash);
  assert.equal(matchesPassword(password, hash), true);
  assert.equal(matchesPassword(password + "!", hash), false);
  assert.equal(matchesPassword(password, hash.replace("19456", "1")), false);
  assert.equal(matchesPassword(password, null), false);
});
