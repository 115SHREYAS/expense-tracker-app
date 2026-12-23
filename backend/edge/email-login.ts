import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { Invalid } from "../src/services/domain";

export const address = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const verification = z.strictObject({
  email: address,
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/, "Enter the six digits from the email."),
});
export type LoginUser = { id: string; email: string; createdAt: string };
export type Deliver = (email: string, code: string, challengeId: string) => Promise<void>;
export interface EmailOptions {
  db: D1Database;
  secret: string;
  deliver: Deliver;
  publicSignup: boolean;
}
export const sessionSeconds = 24 * 60 * 60;
export const sessionDigest = (token: string) => createHash("sha256").update(token).digest("hex");

export function emailLogin({ db, secret, deliver, publicSignup }: EmailOptions) {
  function keyed(kind: string, ...parts: string[]) {
    if (!secret || secret.length < 32) throw new Invalid("Email sign-in is not configured.", 503);
    return createHmac("sha256", secret)
      .update(JSON.stringify([kind, ...parts]))
      .digest("hex");
  }
  async function request(email: string, ip: string) {
    const challengeId = randomUUID();
    const recipient = keyed("email", email),
      network = keyed("ip", ip);
    const code = String(randomInt(1000000)).padStart(6, "0");
    const proof = keyed("code", challengeId, email, code);

    // Reserve before sending, in a single statement. Concurrent requests cannot
    // both use the remaining quota. Failed deliveries count toward the limits.
    const reserved = await db
      .prepare(
        `INSERT INTO email_codes(id,recipient,network,proof)
      SELECT ?1,?2,?3,?4
      WHERE NOT EXISTS (SELECT 1 FROM email_codes WHERE recipient=?2 AND issuedAt>unixepoch()-60)
        AND (SELECT count(*) FROM email_codes WHERE recipient=?2 AND issuedAt>unixepoch()-3600)<5
        AND (SELECT count(*) FROM email_codes WHERE network=?3 AND issuedAt>unixepoch()-3600)<12
        AND (SELECT count(*) FROM email_codes WHERE issuedAt>unixepoch()-86400)<90
      RETURNING id`,
      )
      .bind(challengeId, recipient, network, proof)
      .first();
    if (!reserved)
      throw new Invalid("Too many code requests. Wait at least a minute before trying again.", 429);

    try {
      await deliver(email, code, challengeId);
    } catch {
      await db.prepare("UPDATE email_codes SET proof=NULL WHERE id=?").bind(challengeId).run();
      throw new Invalid("We couldn't send the email. Try again in a minute.", 503);
    }

    // Only invalidate a previous code after the new one has been sent.
    await db.batch([
      db
        .prepare(
          "UPDATE email_codes SET proof=NULL WHERE recipient=? AND id<>? AND proof IS NOT NULL AND issuedAt<(SELECT issuedAt FROM email_codes WHERE id=?)",
        )
        .bind(recipient, challengeId, challengeId),
      db.prepare("UPDATE email_codes SET delivered=1 WHERE id=?").bind(challengeId),
      db.prepare("DELETE FROM email_codes WHERE issuedAt<=unixepoch()-86400"),
      db.prepare("DELETE FROM login_sessions WHERE expiresAt<=unixepoch()"),
    ]);
    return { challengeId, resendAfter: 60, expiresIn: 600 };
  }

  async function verify({ email, challengeId, code }: z.infer<typeof verification>) {
    const proof = keyed("code", challengeId, email, code);
    const token = randomBytes(32).toString("hex");
    const digest = sessionDigest(token);
    // Exactly one batch can consume a live code. Subsequent statements require
    // that batch's random session digest, including when two tabs submit together.
    const consumed = "EXISTS (SELECT 1 FROM email_codes WHERE id=? AND consumedBy=?)";
    const queries = [
      db
        .prepare(
          `UPDATE email_codes SET remaining=remaining-1,
          consumedBy=CASE WHEN proof=?1 THEN ?2 END,
          proof=CASE WHEN proof=?1 OR remaining=1 THEN NULL ELSE proof END
        WHERE id=?3 AND recipient=?4 AND delivered=1 AND issuedAt>unixepoch()-600
          AND remaining>0 AND proof IS NOT NULL AND consumedBy IS NULL`,
        )
        .bind(proof, digest, challengeId, keyed("email", email)),
    ];
    if (publicSignup) {
      queries.push(
        db
          .prepare(
            `INSERT INTO users(id,email,emailVerifiedAt)
        SELECT ?,?,unixepoch() WHERE ${consumed} ON CONFLICT(email) DO NOTHING`,
          )
          .bind(randomUUID(), email, challengeId, digest),
      );
    } else {
      queries.push(
        db
          .prepare(
            `UPDATE users SET emailVerifiedAt=unixepoch()
        WHERE email=? AND accessSubject IS NULL AND ${consumed}`,
          )
          .bind(email, challengeId, digest),
      );
    }
    queries.push(
      db
        .prepare(
          `INSERT INTO login_sessions(digest,userId,expiresAt)
        SELECT ?,id,unixepoch()+? FROM users WHERE email=? AND accessSubject IS NULL
          AND emailVerifiedAt IS NOT NULL AND ${consumed}`,
        )
        .bind(digest, sessionSeconds, email, challengeId, digest),
      sessionQuery(digest),
    );
    const result = await db.batch<LoginUser>(queries);
    const user = result[result.length - 1].results[0];
    if (!user)
      throw new Invalid("That code is invalid or expired. Check your newest email or request a new code.", 401);
    return { user, token };
  }
  function sessionQuery(digest: string) {
    return db
      .prepare(
        `SELECT u.id,u.email,u.createdAt FROM users u JOIN login_sessions s ON u.id=s.userId
      WHERE s.digest=? AND s.expiresAt>unixepoch() AND u.emailVerifiedAt IS NOT NULL`,
      )
      .bind(digest);
  }
  function current(token: string) {
    return sessionQuery(sessionDigest(token)).first<LoginUser>();
  }
  async function logout(token: string) {
    await db.prepare("DELETE FROM login_sessions WHERE digest=?").bind(sessionDigest(token)).run();
  }
  return { request, verify, current, logout };
}
