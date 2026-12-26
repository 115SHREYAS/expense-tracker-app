import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { dateKey, Invalid, label, paise } from "../src/services/domain";
import { categorize } from "../src/services/merchant";
import {
  acceptsAccount,
  accountForImport,
  bankHash,
  bankRow,
  bankSource,
  checkNearby,
  paymentDetails,
  source,
  storedSource,
} from "../src/services/imports";
import { bankRange, type BankRow } from "../src/services/reconciliation";
import { reliable } from "./payment";
import { Ledger } from "./db";
import { rules } from "./entries";

const row = bankRow.extend({
  app: z.string().trim().max(128).optional(),
});
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
type Feed = z.infer<typeof source>;
type Item = z.infer<typeof row>;
function rowHash(feed: Feed, r: Item) {
  // Preserve the previous statement identifiers, including the CSV key order.
  const { date, description, amount, type, reference } = r;
  if (feed === "CARD" || feed === "GPAY" || feed === "UPI")
    return digest(
      JSON.stringify({
        Date: date,
        Description: description,
        Amount: amount,
        Type: type,
        Reference: reference,
      }),
    );
  return bankHash(r);
}
interface Job {
  id: string;
  userId: string;
  accountId: string | null;
  source: Feed;
  total: number;
  received: number;
  committed: number;
  version: number;
  current: number;
}
async function load(l: Ledger, id: string) {
  const job = await l.one<Job>(
    `SELECT i.*,u.version current FROM imports i JOIN users u ON u.id=i.userId
 WHERE i.id=? AND i.userId=? AND i.created>unixepoch()-3600`,
    id,
    l.user,
  );
  if (!job) throw new Invalid("Preview expired. Preview this statement again.", 404);
  if (!job.committed && job.version !== job.current)
    throw new Invalid("Activity changed. Preview this statement again.", 409);
  return job;
}
export const imports = Router();
imports.post("/", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const total = z.number().int().min(1).max(5000);
  const d = z
    .union([
      z.strictObject({ source, accountId: label, total }),
      z.strictObject({
        source: bankSource,
        newAccount: z.literal(true),
        total,
      }),
    ])
    .parse(req.body);
  const accountId = "accountId" in d ? d.accountId : null;
  if (accountId) {
    const a = await l.one<{ type: string }>(
      "SELECT type FROM accounts WHERE id=? AND userId=?",
      accountId,
      l.user,
    );
    if (!a || !acceptsAccount(d.source, a.type))
      throw new Invalid("Choose the account that funded this payment");
  }
  const id = crypto.randomUUID();
  await l.db.batch([
    l.sql("DELETE FROM imports WHERE created<=unixepoch()-3600"),
    l.sql(
      "INSERT INTO imports(id,userId,accountId,source,version,total) SELECT ?,id,?,?,version,? FROM users WHERE id=?",
      id,
      accountId,
      d.source,
      d.total,
      l.user,
    ),
  ]);
  res.json({ batch: id });
});

type Existing = {
  kind: string;
  hash: string;
  reference: string | null;
  type: string;
  amount: number;
  date: string;
  description: string;
  accountId: string | null;
  counterId: string | null;
  source: string;
};
imports.post("/:id/rows", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const { offset, rows } = z
    .strictObject({
      offset: z.number().int().nonnegative(),
      rows: z.array(row).min(1).max(50),
    })
    .parse(req.body);
  const job = await load(l, label.parse(req.params.id));
  const { source, id } = job;
  const accountId = job.accountId ?? id;
  const fingerprint = digest(JSON.stringify(rows));
  if (offset !== job.received) {
    const prior = await l.one<{ result: string }>(
      "SELECT result FROM import_chunks WHERE job=? AND offset=? AND digest=?",
      id,
      offset,
      fingerprint,
    );
    if (!prior) throw new Invalid("Preview chunks must arrive in sequence", 409);
    res.json(JSON.parse(prior.result));
    return;
  }
  if (job.committed || offset + rows.length > job.total) throw new Invalid("Too many payments", 409);
  const input = rows.map((r) => ({
    ...r,
    raw: rowHash(source, r),
    date: dateKey(r.date),
    amount: paise(r.amount),
  }));
  const previous = await l.rows<{
    raw: string;
    reference: string;
    amount: number;
    type: string;
    n: number;
  }>(
    `
 SELECT value->>'raw' raw,value->>'reference' reference,value->>'amount' amount,value->>'type' type,count(*) n
 FROM import_chunks k,json_each(k.rows) WHERE k.job=? AND
 (value->>'raw' IN (SELECT value->>'raw' FROM json_each(?)) OR
 upper(value->>'reference') IN (SELECT upper(value) FROM json_each(?))) GROUP BY 1,2,3,4`,
    id,
    JSON.stringify(input),
    JSON.stringify(input.map((i) => i.reference).filter(Boolean)),
  );
  const occurrences = new Map(previous.map((r) => [r.raw, r.n]));
  const keys = input.map((r) => {
    const n = occurrences.get(r.raw) ?? 0;
    occurrences.set(r.raw, n + 1);
    return { hash: digest([accountId, source, r.raw, n].join("|")), n };
  });
  const existing = await l.rows<Existing>(
    `WITH incoming AS (SELECT value->>'date' d,value->>'amount' a,value->>'reference' ref FROM json_each(?))
 SELECT hash,kind,reference,type,amount,date,description,accountId,counterId,source FROM transactions t WHERE userId=?
 AND (hash IN (SELECT value FROM json_each(?)) OR
 ((accountId=? OR accountId IS NULL OR counterId=?) AND
 (upper(trim(reference)) IN (SELECT upper(ref) FROM incoming WHERE ref<>'') OR
 (date IN (SELECT d FROM incoming UNION SELECT date(d,'-1 day') FROM incoming UNION SELECT date(d,'+1 day') FROM incoming) AND amount IN (SELECT a FROM incoming)))))`,
    JSON.stringify(input),
    l.user,
    JSON.stringify([...keys.map((k) => k.hash), ...input.map((i) => i.raw)]),
    accountId,
    accountId,
  );
  const hashes = new Set(existing.map((e) => e.hash));
  const ref = (r: { reference: string | null; type: string; amount: number }) =>
    [reliable(r.reference) ?? r.reference, r.type, r.amount].join("|");
  const seen = new Set([...existing, ...previous].filter((e) => e.reference).map(ref));
  // All chunks of a job target one account. A repeat within the file has no
  // committed row yet, so track the same evidence across chunk boundaries.
  const stagedKeys = new Set(previous.filter((e) => reliable(e.reference)).map(ref));
  const stagedTokens = new Set(previous.map((e) => [reliable(e.reference), e.type].join("|")));
  const merchants = await rules(l);
  const staged = input.map((r, i) => {
    const { hash, n } = keys[i];
    // load() rejects stale previews, and the commit batch checks the version again.
    // Leave the original row, claims and allocations intact, even across sources.
    const token = reliable(r.reference);
    const same = existing.filter(
      (e) =>
        token &&
        e.accountId === accountId &&
        e.type === r.type &&
        e.kind !== "MATCHED" &&
        reliable(e.reference) === token,
    );
    const tokenKey = [token, r.type].join("|");
    const duplicate =
      hashes.has(hash) ||
      Boolean(token && stagedKeys.has(ref(r))) ||
      (same.length === 1 && same[0].amount === r.amount && same[0].kind !== "PENDING");
    const possible =
      Boolean(token && stagedTokens.has(tokenKey)) ||
      same.length > 0 ||
      n > 0 ||
      hashes.has(r.raw) ||
      Boolean(r.reference && seen.has(ref(r))) ||
      existing.some((e) => {
        if (r.amount !== e.amount || Math.abs(Date.parse(e.date) - Date.parse(r.date)) > 86400000)
          return false;
        if (e.counterId === accountId) return e.type !== r.type;
        if (e.type !== r.type) return false;
        if (token && reliable(e.reference) && token !== reliable(e.reference)) return false;
        if (e.accountId === accountId && checkNearby(source, e.source)) return true;
        return (
          e.date === r.date &&
          e.description.trim().toLowerCase() === r.description.toLowerCase() &&
          (!r.reference || !e.reference || !e.accountId || e.source !== source)
        );
      });
    if (r.reference) seen.add(ref(r));
    if (token) {
      stagedKeys.add(ref(r));
      stagedTokens.add(tokenKey);
    }
    const match = categorize(r.description, merchants);
    const { paymentMode, app } = paymentDetails(source, r.description, r.app);
    const review =
      /REVERS|REFUND|CARD PAYMENT|BILLPAY|CASHBACK|SETTLE|REIMBURS|ATM|CASH WDL|CASH WITHDRAWAL/i.test(
        r.description,
      ) ||
      ["ATM Withdrawal", "Investment", "Transfer"].includes(match?.name ?? "") ||
      (paymentMode === "UPI" && !match);
    const kind = possible
      ? "PENDING"
      : review
        ? "REVIEW"
        : r.type === "CREDIT"
          ? match?.name === "Salary"
            ? "INCOME"
            : "REVIEW"
          : "EXPENSE";
    return {
      ...r,
      balance: r.balance == null ? null : paise(r.balance),
      hash,
      duplicate,
      id: crypto.randomUUID(),
      kind,
      paymentMode,
      app,
      categoryId: match?.categoryId ?? null,
    };
  });
  const fresh = staged.filter((r) => !r.duplicate);
  let range = null;
  if ((source === "HDFC" || source === "SBI") && offset + rows.length === job.total) {
    const earlier = await l.rows<BankRow>(
      `SELECT value->>'date' date,value->>'amount' amount,value->>'balance' balance,
       value->>'type' type,value->>'reference' reference,value->>'description' description
       FROM import_chunks k,json_each(k.rows) j WHERE k.job=? ORDER BY k.offset,j.key`,
      id,
    );
    range = bankRange(accountId, source, [...earlier, ...staged]);
  }
  const result = {
    range,
    total: rows.length,
    imported: fresh.length,
    duplicates: rows.length - fresh.length,
    possible: fresh.filter((r) => r.kind === "PENDING").length,
    review: fresh.filter((r) => r.kind === "REVIEW").length,
    sample: fresh
      .slice(0, 8)
      .map(({ amount, description, kind, type, paymentMode, app, date, reference }) => ({
        amount: amount / 100,
        description,
        kind,
        type,
        paymentMode,
        app,
        date,
        reference,
      })),
  };
  await l.db.batch([
    l.sql(
      "INSERT INTO import_chunks(job,offset,digest,rows,result) VALUES(?,?,?,?,?)",
      id,
      offset,
      fingerprint,
      JSON.stringify(staged),
      JSON.stringify(result),
    ),
    l.sql("UPDATE imports SET received=received+? WHERE id=?", rows.length, id),
  ]);
  res.json(result);
});
imports.post("/:id/commit", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id);
  await l.change(async (queue) => {
    const job = await load(l, id);
    if (job.committed) return;
    if (job.received !== job.total) throw new Invalid("Finish previewing the statement first", 409);
    if (job.accountId === null) {
      const range = await l.one<{ first: string; last: string; count: number }>(
        `SELECT min(value->>'date') first,max(value->>'date') last,count(*) count
         FROM import_chunks k,json_each(k.rows) WHERE k.job=?`,
        id,
      );
      if (!range || range.count !== job.total) throw new Invalid("Preview expired. Preview again.", 409);
      const account = accountForImport(req.body, range.first, range.last);
      queue(
        l.sql(
          "INSERT INTO accounts(id,userId,name,type,opening,openedOn) VALUES(?,?,?,'BANK',?,?)",
          id,
          l.user,
          account.name,
          paise(account.opening),
          dateKey(account.openedOn),
        ),
      );
    }
    queue(
      l.sql(
        `INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,categoryId,kind,accountId,app,reference,batch,balance)
    SELECT value->>'id',?,value->>'date',value->>'description',value->>'amount',value->>'type',value->>'paymentMode',?,value->>'hash',
    value->>'categoryId',value->>'kind',?,coalesce(value->>'app',?),nullif(value->>'reference',''),?,value->>'balance'
    FROM import_chunks k,json_each(k.rows) WHERE k.job=? AND (value->>'duplicate')=0`,
        l.user,
        storedSource(job.source),
        job.accountId ?? id,
        job.source === "GPAY" ? "Google Pay" : null,
        id,
        id,
      ),
    );
    queue(
      l.sql(
        `INSERT INTO bank_ranges(id,accountId,source,firstDay,lastDay,opening,balance)
       SELECT result->>'$.range.id',?,?,result->>'$.range.firstDay',result->>'$.range.lastDay',
        CAST(round((result->>'$.range.opening')*100) AS INTEGER),
        CAST(round((result->>'$.range.balance')*100) AS INTEGER)
       FROM import_chunks WHERE job=? AND result->>'$.range.id' IS NOT NULL ON CONFLICT(id) DO NOTHING`,
        job.accountId ?? id,
        job.source,
        id,
      ),
    );
    queue(l.sql("UPDATE imports SET committed=1 WHERE id=?", id));
    queue(l.sql("DELETE FROM import_chunks WHERE job=?", id));
  });
  res.json({ batch: id });
});
