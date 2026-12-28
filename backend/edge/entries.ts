import { z } from "zod";
import { Invalid, amount, dateKey, paise, range, rupees, type Entry } from "../src/services/domain";
import { Ledger } from "./db";

// Page first, then hydrate just that page. Each subquery is indexed by its parent.
const category = (c: string) =>
  `json_object('id',${c}.id,'name',${c}.name,'icon',${c}.icon,'scope',${c}.scope,'isCustom',json(CASE WHEN ${c}.isCustom THEN 'true' ELSE 'false' END))`;
const receipts = `(SELECT json_group_array(json_object('transactionId',r.transactionId,'claimId',r.claimId,'amount',r.amount/100.0)) FROM settlements r WHERE r.claimId=c.id)`;
const columns = `SELECT t.*,
 CASE WHEN cat.id IS NOT NULL THEN ${category("cat")} END category,
 CASE WHEN a.id IS NOT NULL THEN json_object('id',a.id,'type',a.type,'name',a.name) END account,
 CASE WHEN b.id IS NOT NULL THEN json_object('id',b.id,'type',b.type,'name',b.name) END counter,
 CASE WHEN l.id IS NOT NULL THEN json_object('id',l.id,'description',l.description) END linked,
 (SELECT json_object('goalId',goalId) FROM goal_contributions WHERE transactionId=t.id) contribution,
 (SELECT json_group_array(json_object('id',x.id,'description',x.description,'amount',x.amount/100.0,'kind',x.kind,'type',x.type))
  FROM transactions x WHERE x.linkedId=t.id AND x.userId=t.userId) related,
 (SELECT json_group_array(json_object('id',s.id,'categoryId',s.categoryId,'transactionId',s.transactionId,'amount',s.amount/100.0,'category',${category("k")}))
  FROM transaction_splits s JOIN categories k ON k.id=s.categoryId WHERE s.transactionId=t.id) splits,
 (SELECT json_group_array(json_object('id',c.id,'person',c.person,'transactionId',c.transactionId,'amount',c.amount/100.0,'settlements',json(${receipts})))
  FROM claims c WHERE c.transactionId=t.id) claims,
 (SELECT json_group_array(json_object('transactionId',p.transactionId,'claimId',p.claimId,'amount',p.amount/100.0,
 'claim',json_object('id',c.id,'person',c.person,'transactionId',c.transactionId,'amount',c.amount/100.0,'transaction',json_object('kind',x.kind,'description',x.description))))
 FROM settlements p JOIN claims c ON c.id=p.claimId JOIN transactions x ON x.id=c.transactionId
 WHERE p.transactionId=t.id AND x.userId=t.userId) allocations
 FROM transactions t
 LEFT JOIN accounts a ON t.accountId=a.id LEFT JOIN accounts b ON t.counterId=b.id
 LEFT JOIN categories cat ON t.categoryId=cat.id LEFT JOIN transactions l ON t.linkedId=l.id`;

type Stored = Omit<
  Entry,
  | "date"
  | "createdAt"
  | "amount"
  | "balance"
  | "isSplit"
  | "category"
  | "account"
  | "counter"
  | "linked"
  | "contribution"
  | "related"
  | "claims"
  | "allocations"
  | "splits"
> & {
  date: string;
  createdAt: string;
  amount: number;
  balance: number | null;
  isSplit: number;
  category: string | null;
  account: string | null;
  counter: string | null;
  linked: string | null;
  contribution: string | null;
  related: string;
  claims: string;
  allocations: string;
  splits: string;
};
function decode(r: Stored): Entry {
  return {
    ...r,
    date: new Date(r.date),
    createdAt: new Date(r.createdAt),
    amount: rupees(r.amount),
    balance: r.balance == null ? null : rupees(r.balance),
    isSplit: Boolean(r.isSplit),
    account: r.account && JSON.parse(r.account),
    counter: r.counter && JSON.parse(r.counter),
    category: r.category && JSON.parse(r.category),
    linked: r.linked && JSON.parse(r.linked),
    contribution: r.contribution && JSON.parse(r.contribution),
    related: JSON.parse(r.related),
    claims: JSON.parse(r.claims),
    allocations: JSON.parse(r.allocations),
    splits: JSON.parse(r.splits),
  };
}

export function period(query: Record<string, unknown>) {
  const { gte, lt } = range(query);
  return [gte ? dateKey(gte) : "", lt && lt.getUTCFullYear() <= 9999 ? dateKey(lt) : "9999-99-99"];
}
export function filter(query: Record<string, unknown>) {
  const [start, end] = period(query);
  const where = ["t.userId=?", "t.date>=?", "t.date<?"],
    params: (string | number)[] = [start, end];
  function and(clause: string, ...values: (string | number)[]) {
    where.push(clause);
    params.push(...values);
  }
  for (const key of ["id", "kind", "batch", "paymentMode", "type"]) {
    if (query[key]) and("t." + key + "=?", z.string().parse(query[key]));
  }
  if (query.matchAmount) and("t.amount=?", paise(amount.parse(query.matchAmount)));
  if (query.scope === "spending") and("t.kind IN ('EXPENSE','REFUND','FRIEND')");
  if (query.scope === "uncategorized")
    and("t.kind IN ('EXPENSE','REFUND','FRIEND') AND t.isSplit=0 AND t.categoryId IS NULL");
  if (query.scope === "unassigned") and("t.accountId IS NULL AND t.kind NOT IN ('FRIEND','MATCHED')");
  if (query.scope === "bank")
    and(
      "t.kind NOT IN ('FRIEND','PENDING','MATCHED') AND EXISTS(SELECT 1 FROM accounts a WHERE a.type='BANK' AND a.id IN (t.accountId,t.counterId))",
    );
  if (query.category) {
    const id = z.string().parse(query.category);
    and(
      "((t.isSplit=0 AND t.categoryId=?) OR EXISTS(SELECT 1 FROM transaction_splits s WHERE s.transactionId=t.id AND s.categoryId=?))",
      id,
      id,
    );
  }
  if (query.accountId) {
    const id = z.string().parse(query.accountId);
    and("(t.accountId=? OR t.counterId=?)", id, id);
  }
  if (query.merchant) {
    and("instr(lower(t.description),?)", z.string().max(120).parse(query.merchant).toLowerCase());
  }
  if (query.search) {
    const term = z.string().max(500).parse(query.search).toLowerCase();
    and(
      "(instr(lower(t.description),?) OR instr(lower(t.app),?) OR instr(lower(t.reference),?) OR instr(lower(t.externalBill),?) OR EXISTS(SELECT 1 FROM claims c WHERE c.transactionId=t.id AND instr(lower(c.person),?)))",
      term,
      term,
      term,
      term,
      term,
    );
  }
  return { where: where.join(" AND "), params };
}

function entryPage(l: Ledger, f: ReturnType<typeof filter>, limit: number, offset: number) {
  return l.sql(
    columns + " WHERE " + f.where + " ORDER BY t.date DESC,t.createdAt DESC,t.id DESC LIMIT ? OFFSET ?",
    l.user,
    ...f.params,
    limit,
    offset,
  );
}
export async function entries(l: Ledger, f: ReturnType<typeof filter>, limit: number, offset = 0) {
  const rows = await entryPage(l, f, limit, offset).all<Stored>();
  return rows.results.map(decode);
}
export async function entry(l: Ledger, id: string) {
  const row = await l.one<Stored>(columns + " WHERE t.userId=? AND t.id=?", l.user, id);
  if (!row) throw new Invalid("Transaction not found", 404);
  return decode(row);
}
export async function claimsFor(l: Ledger, ids: string[]) {
  const claims = await l.rows<{
    id: string;
    transactionId: string;
    person: string;
    amount: number;
    settlements: string;
    kind: Entry["kind"];
  }>(
    `SELECT c.*,t.kind,${receipts} settlements FROM claims c JOIN transactions t ON t.id=c.transactionId
 WHERE t.userId=? AND c.id IN (SELECT value FROM json_each(?))`,
    l.user,
    JSON.stringify(ids),
  );
  return claims.map((c) => ({
    ...c,
    amount: rupees(c.amount),
    settlements: JSON.parse(c.settlements),
    transaction: { kind: c.kind },
  }));
}
export function rules(l: Ledger) {
  return l.rows<{ keyword: string; categoryId: string; name: string }>(
    `SELECT r.keyword,r.categoryId,c.name FROM categorization_rules r JOIN categories c ON r.categoryId=c.id
 WHERE r.scope IN (?, 'system') AND c.scope IN (?,'system') ORDER BY r.confidence DESC,r.scope=? DESC`,
    l.user,
    l.user,
    l.user,
  );
}

// Sum each matching parent exactly once. Category filters restrict the personal
// allocations only. A transfer has two opposite account legs but one face value.
export async function searchPage(l: Ledger, query: Record<string, unknown>, limit: number, offset = 0) {
  const f = filter(query);
  const account = query.accountId ? z.string().parse(query.accountId) : null;
  const category = query.category ? z.string().parse(query.category) : null;
  const bankOnly = query.scope === "bank" && !account;
  const [page, summary] = await l.db.batch([
    entryPage(l, f, limit, offset),
    l.sql(
      `
    WITH matches AS MATERIALIZED (SELECT t.id,t.amount,t.userId FROM transactions t WHERE ${f.where})
    SELECT count(*) count,coalesce(sum(amount),0) grossPaise,
      (SELECT coalesce(sum(s.value),0) FROM matches m JOIN spending s ON m.id=s.id AND m.userId=s.userId
       WHERE (? IS NULL OR s.categoryId=?)) personalPaise,
      (SELECT coalesce(sum(a.value),0) FROM matches m JOIN movements a ON m.id=a.id AND m.userId=a.userId
       WHERE (? IS NULL OR a.accountId=?) AND (?=0 OR EXISTS(
         SELECT 1 FROM accounts b WHERE b.userId=m.userId AND b.id=a.accountId AND b.type='BANK'))) movementPaise
    FROM matches`,
      l.user,
      ...f.params,
      category,
      category,
      account,
      account,
      Number(bankOnly),
    ),
  ]);
  const totals = z
    .object({ count: z.int(), grossPaise: z.int(), personalPaise: z.int(), movementPaise: z.int() })
    .parse(summary.results[0]);
  return { rows: (page.results as Stored[]).map(decode), totals };
}
