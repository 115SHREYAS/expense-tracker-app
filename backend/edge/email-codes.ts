import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { Invalid } from "../src/services/domain";

export const address = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const verification = z.strictObject({
  email: address,
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/, "Enter the six digits from the email."),
});
export type Flow = "signup" | "recovery";
export type Purpose = "signup" | "setup" | "reset";
export type Message = { kind: Purpose; code: string } | { kind: "notice" };
export type Deliver = (email: string, message: Message, id: string) => Promise<void>;
export interface EmailOptions {
  db: D1Database;
  secret: string;
  deliver: Deliver;
  publicSignup: boolean;
  defer?: (task: Promise<void>) => void;
}
export const digest = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("hex");

export function emailCodes({ db, secret, deliver, publicSignup, defer }: EmailOptions) {
  function keyed(kind: string, ...parts: string[]) {
    if (!secret || secret.length < 32) throw new Invalid("Verification is unavailable.", 503);
    return createHmac("sha256", secret)
      .update(JSON.stringify([kind, ...parts]))
      .digest("hex");
  }
  async function dispatch(email: string, network: string, id: string, flow: Flow | "notice") {
    const recipient = keyed("email", email);
    const user = await db
      .prepare(
        `SELECT u.id,u.emailVerifiedAt,u.accessSubject,c.revision FROM users u
       LEFT JOIN user_credentials c ON c.userId=u.id WHERE u.email=?`,
      )
      .bind(email)
      .first<{
        id: string;
        emailVerifiedAt: number | null;
        accessSubject: string | null;
        revision: number | null;
      }>();
    if (flow === "signup") {
      if (!publicSignup || user) return;
    } else if (!user || user.accessSubject !== null || (publicSignup && user.emailVerifiedAt === null)) {
      return;
    }
    const kind = flow === "recovery" ? (user?.revision ? "reset" : "setup") : flow;
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const proof = kind === "notice" ? null : keyed("code", kind, id, email, code);

    // Reserve atomically before delivery, including failures. Protect recovery
    // capacity from public signups and leave room for reset confirmations.
    const reserved = await db
      .prepare(
        `INSERT INTO email_codes(id,recipient,network,proof,purpose,targetId,targetRevision)
       SELECT ?1,?2,?3,?4,?5,?6,?7 WHERE
        (SELECT count(*) FROM email_codes WHERE issuedAt>unixepoch()-86400) < CASE WHEN ?5='notice' THEN 90 ELSE 80 END
        AND (?5<>'signup' OR (SELECT count(*) FROM email_codes WHERE purpose='signup' AND issuedAt>unixepoch()-86400)<60)
        AND (?5='notice' OR (
          NOT EXISTS (SELECT 1 FROM email_codes WHERE recipient=?2 AND purpose<>'notice' AND issuedAt>unixepoch()-60)
          AND (SELECT count(*) FROM email_codes WHERE recipient=?2 AND purpose<>'notice' AND issuedAt>unixepoch()-3600)<5
          AND (SELECT count(*) FROM email_codes WHERE network=?3 AND purpose<>'notice' AND issuedAt>unixepoch()-3600)<12))
       RETURNING id`,
      )
      .bind(id, recipient, network, proof, kind, user?.id ?? null, user?.revision ?? 0)
      .first();
    if (!reserved) return;
    try {
      await deliver(email, kind === "notice" ? { kind } : { kind, code }, id);
    } catch {
      await db.prepare("UPDATE email_codes SET proof=NULL WHERE id=?").bind(id).run();
      throw new Error("Delivery failed");
    }
    // Only a successfully delivered replacement may retire earlier codes or grants.
    await db.batch([
      db
        .prepare(
          `UPDATE email_codes SET proof=NULL,grantExpiresAt=NULL
        WHERE recipient=? AND purpose=? AND issuedAt<(SELECT issuedAt FROM email_codes WHERE id=?)`,
        )
        .bind(recipient, kind, id),
      db.prepare("UPDATE email_codes SET delivered=1 WHERE id=?").bind(id),
      db.prepare("DELETE FROM email_codes WHERE issuedAt<=unixepoch()-86400"),
      db.prepare("DELETE FROM login_sessions WHERE expiresAt<=unixepoch()"),
    ]);
  }

  // Queue the eligibility lookup as well as the send. No account-dependent
  // errors or provider latency should be visible to the caller.
  async function send(email: string, network: string, id: string, flow: Flow | "notice") {
    const task = dispatch(email, network, id, flow).catch(() => {
      console.error("Authentication email could not be sent");
    });
    if (defer) defer(task);
    else await task;
  }
  async function request(flow: Flow, email: string, ip: string) {
    const challengeId = randomUUID();
    await send(email, keyed("ip", ip), challengeId, flow);
    return { challengeId, resendAfter: 60, expiresIn: 600 };
  }
  async function notifyReset(email: string) {
    await send(email, "notice", randomUUID(), "notice");
  }

  async function verify(flow: Flow, { email, challengeId, code }: z.infer<typeof verification>) {
    const grant = newToken();
    const grantDigest = digest(grant);
    const invalid = new Invalid(
      "That code is invalid or expired. Check your latest email or request a new code.",
      401,
    );
    // Use the same round trip for unknown and real challenges. Recovery only
    // reveals whether the account needs initial setup after the code succeeds.
    const first = flow === "signup" ? "signup" : "setup";
    const second = flow === "signup" ? "signup" : "reset";
    const matches = "proof=CASE WHEN purpose=?1 THEN ?2 ELSE ?3 END";
    const row = await db
      .prepare(
        `UPDATE email_codes SET remaining=remaining-1,
        consumedBy=CASE WHEN ${matches} THEN ?4 END,
        grantExpiresAt=CASE WHEN ${matches} THEN unixepoch()+600 END,
        proof=CASE WHEN ${matches} OR remaining=1 THEN NULL ELSE proof END
      WHERE id=?5 AND recipient=?6 AND purpose IN (?1,?7) AND delivered=1 AND issuedAt>unixepoch()-600
        AND remaining>0 AND proof IS NOT NULL AND consumedBy IS NULL RETURNING consumedBy,purpose`,
      )
      .bind(
        first,
        keyed("code", first, challengeId, email, code),
        keyed("code", second, challengeId, email, code),
        grantDigest,
        challengeId,
        keyed("email", email),
        second,
      )
      .first<{ consumedBy: string | null; purpose: Purpose }>();
    if (row?.consumedBy !== grantDigest) throw invalid;
    return { grant, purpose: row.purpose };
  }
  return { request, verify, notifyReset, keyed };
}
