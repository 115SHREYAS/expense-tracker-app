import { randomUUID } from "node:crypto";
import { dictionary } from "@zxcvbn-ts/language-common";
import { z } from "zod";
import { Invalid } from "../src/services/domain";
import { address, digest, emailCodes, newToken, type EmailOptions } from "./email-codes";

export interface AuthOptions extends EmailOptions {
  passwords: {
    hash(password: string): Promise<string>;
    matches(password: string, hash: string | null): Promise<boolean>;
  };
}
export type LoginUser = {
  id: string;
  email: string;
  createdAt: string;
  username: string | null;
};
export const sessionSeconds = 24 * 60 * 60;
export const mobileSessionSeconds = 30 * sessionSeconds;

const username = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_]{3,24}$/, "Use 3–24 letters, numbers or underscores.");
const password = z
  .string()
  .normalize()
  .refine((value) => {
    const length = Array.from(value).length;
    return length >= 8 && length <= 128 && !/[\uD800-\uDFFF]/u.test(value);
  }, "Use 8–128 characters for your password.");
export const credentials = z.strictObject({
  identifier: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().max(512).normalize(),
});
const common = new Set(dictionary["passwords-common"]);
const replacement = password.refine((value) => {
  const lower = value.trim().toLowerCase();
  return (
    !common.has(lower) &&
    !/^(?:expensetracker|password|qwerty|letmein)[\d\W_]*$/.test(lower) &&
    !/^(.{1,8})\1+$/u.test(lower) &&
    lower.length > 0
  );
}, "This password is easy to guess. Try a longer, unique passphrase.");
const fields = { email: address, challengeId: z.uuid(), password: replacement };
export const enrollment = z.strictObject({ ...fields, username });
export const reset = z.strictObject(fields);
type Completion =
  | { purpose: "signup" | "setup"; data: z.infer<typeof enrollment> }
  | { purpose: "reset"; data: z.infer<typeof reset> };

export function emailLogin(options: AuthOptions) {
  const { db, passwords, publicSignup } = options;
  const { keyed, request, verify, notifyReset } = emailCodes(options);
  function sessionQuery(hash: string) {
    return db
      .prepare(
        `SELECT u.id,u.email,u.createdAt,c.username FROM users u JOIN login_sessions s ON u.id=s.userId
       LEFT JOIN user_credentials c ON c.userId=u.id
       WHERE s.digest=? AND s.expiresAt>unixepoch() AND u.emailVerifiedAt IS NOT NULL
        AND u.accessSubject IS NULL AND s.credentialRevision=coalesce(c.revision,0)`,
      )
      .bind(hash);
  }
  function current(token: string) {
    return sessionQuery(digest(token)).first<LoginUser>();
  }
  async function logout(token: string) {
    await db.prepare("DELETE FROM login_sessions WHERE digest=?").bind(digest(token)).run();
  }

  async function login({ identifier, password }: z.infer<typeof credentials>, ip: string, mobile = false) {
    const invalid = new Invalid("Incorrect email, username or password.", 401);
    const account = await db
      .prepare(
        `SELECT u.id,c.passwordHash,c.revision FROM users u JOIN user_credentials c ON c.userId=u.id
       WHERE u.emailVerifiedAt IS NOT NULL AND u.accessSubject IS NULL AND ${identifier.includes("@") ? "u.email" : "c.username"}=?`,
      )
      .bind(identifier)
      .first<{ id: string; passwordHash: string; revision: number }>();
    // Both aliases share one quota. Reserve before hashing, including concurrent requests.
    const key = account ? keyed("account", account.id) : keyed("unknown", identifier);
    const network = keyed("ip", ip);
    const attempt = randomUUID();
    const [, reserved] = await db.batch([
      db.prepare("DELETE FROM login_attempts WHERE attemptedAt<=unixepoch()-900"),
      db
        .prepare(
          `INSERT INTO login_attempts(id,account,network)
        SELECT ?1,?2,?3 WHERE
          (SELECT count(*) FROM login_attempts WHERE account=?2 AND network=?3)<5 AND
          (SELECT count(*) FROM login_attempts WHERE account=?2)<20 RETURNING id`,
        )
        .bind(attempt, key, network),
    ]);
    if (!reserved.results.length) throw new Invalid("Too many attempts. Try again in 15 minutes.", 429);
    let valid: boolean;
    try {
      valid = await passwords.matches(password, account?.passwordHash ?? null);
    } catch {
      await db.prepare("DELETE FROM login_attempts WHERE id=?").bind(attempt).run();
      throw new Invalid("Could not check your password. Try again shortly.", 503);
    }
    if (!account || !valid) throw invalid;
    const token = newToken();
    // Separate namespaces prevent exchanging a cookie for a bearer or vice versa.
    const hash = digest(mobile ? "mobile:" + token : token);
    // If a reset raced the hash computation, the old revision cannot start a session.
    const result = await db.batch<LoginUser>([
      db
        .prepare(
          `INSERT INTO login_sessions(digest,userId,expiresAt,credentialRevision)
        SELECT ?,userId,unixepoch()+?,revision FROM user_credentials WHERE userId=? AND revision=?`,
        )
        .bind(hash, mobile ? mobileSessionSeconds : sessionSeconds, account.id, account.revision),
      db.prepare("DELETE FROM login_attempts WHERE account=? AND network=?").bind(key, network),
      db.prepare("DELETE FROM login_sessions WHERE expiresAt<=unixepoch()"),
      sessionQuery(hash),
    ]);
    const user = result.at(-1)?.results[0];
    if (!user) throw invalid;
    return { user, token };
  }

  async function complete(input: Completion, grant: string) {
    const { email, challengeId, password } = input.data;
    const { purpose } = input;
    const invalid = new Invalid("Verification expired. Request a new code and try again.", 401);
    if (!grant || (purpose === "signup" && !publicSignup)) throw invalid;
    const recipient = keyed("email", email);
    const where = "id=? AND recipient=? AND purpose=? AND consumedBy=? AND grantExpiresAt>unixepoch()";
    const args = [challengeId, recipient, purpose, digest(grant)];
    const challenge = await db
      .prepare("SELECT targetId,targetRevision FROM email_codes WHERE " + where)
      .bind(...args)
      .first<{ targetId: string | null; targetRevision: number }>();
    if (!challenge) throw invalid;
    const id = challenge.targetId ?? randomUUID();
    const revision = challenge.targetRevision;
    const passwordHash = await passwords.hash(password);
    const receipt = newToken();
    const token = newToken();
    const session = digest(token);
    // Claim the grant once, rechecking ownership, expiry and the credential revision
    // after hashing. Every following write requires this batch's unique receipt.
    const eligible =
      purpose === "signup"
        ? "NOT EXISTS(SELECT 1 FROM users WHERE email=?)"
        : `EXISTS(SELECT 1 FROM users u LEFT JOIN user_credentials c ON c.userId=u.id
          WHERE u.email=? AND u.id=email_codes.targetId AND u.accessSubject IS NULL
            AND (u.emailVerifiedAt IS NOT NULL OR ${publicSignup ? "0" : "1"})
            AND coalesce(c.revision,0)=email_codes.targetRevision)`;
    const claimed = "EXISTS(SELECT 1 FROM email_codes WHERE id=? AND consumedBy=?)";
    const claim = [challengeId, receipt];
    const queries = [
      db
        .prepare(
          `UPDATE email_codes SET consumedBy=?,grantExpiresAt=NULL WHERE ${where} AND ${eligible} RETURNING id`,
        )
        .bind(receipt, ...args, email),
    ];
    if (purpose === "signup") {
      queries.push(
        db
          .prepare(`INSERT INTO users(id,email,emailVerifiedAt) SELECT ?,?,unixepoch() WHERE ${claimed}`)
          .bind(id, email, ...claim),
      );
    } else if (purpose === "setup" && !publicSignup) {
      // Private deployments pre-provision the owners before they verify their email.
      queries.push(
        db
          .prepare(
            `UPDATE users SET emailVerifiedAt=coalesce(emailVerifiedAt,unixepoch()) WHERE id=? AND ${claimed}`,
          )
          .bind(id, ...claim),
      );
    }
    if (input.purpose === "reset") {
      queries.push(
        db
          .prepare(
            `UPDATE user_credentials SET passwordHash=?,revision=revision+1 WHERE userId=? AND revision=? AND ${claimed}`,
          )
          .bind(passwordHash, id, revision, ...claim),
      );
    } else {
      queries.push(
        db
          .prepare(`INSERT INTO user_credentials(userId,username,passwordHash) SELECT ?,?,? WHERE ${claimed}`)
          .bind(id, input.data.username, passwordHash, ...claim),
      );
    }
    queries.push(
      db.prepare(`DELETE FROM login_sessions WHERE userId=? AND ${claimed}`).bind(id, ...claim),
      db
        .prepare(`DELETE FROM login_attempts WHERE account=? AND ${claimed}`)
        .bind(keyed("account", id), ...claim),
      db
        .prepare(`UPDATE email_codes SET proof=NULL,grantExpiresAt=NULL WHERE recipient=? AND ${claimed}`)
        .bind(recipient, ...claim),
    );
    if (purpose !== "reset") {
      queries.push(
        db
          .prepare(
            `INSERT INTO login_sessions(digest,userId,expiresAt,credentialRevision)
          SELECT ?,?,unixepoch()+?,1 WHERE ${claimed}`,
          )
          .bind(session, id, sessionSeconds, ...claim),
        sessionQuery(session),
      );
    }
    const result = await db.batch<LoginUser>(queries).catch((err: unknown) => {
      if (err instanceof Error && /UNIQUE constraint failed: user_credentials.username/i.test(err.message))
        throw new Invalid("That username is taken. Choose another one.", 409);
      throw err;
    });
    if (!result[0].results.length) throw invalid;
    if (purpose === "reset") {
      await notifyReset(email);
      return null;
    }
    const user = result.at(-1)?.results[0];
    if (!user) throw invalid;
    return { user, token };
  }
  return { request, verify, complete, login, current, logout };
}
