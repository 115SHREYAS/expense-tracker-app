import { z } from "zod";
import { Invalid, dateKey, open, paise, postings, sum, today } from "../src/services/domain";
import { Ledger } from "./db";
import { cycleFor } from "../src/services/cycle";
import { startDay } from "./planning";
import { filter, period, searchPage } from "./entries";

export const dates = z.strictObject({
  cycle: z
    .enum(["current", "previous"])
    .optional()
    .describe(
      "Owner financial month. Omit dates for this cycle through today, or choose previous for the full previous cycle.",
    ),
  startDate: z.iso.date().optional().describe("First ledger date, inclusive"),
  endDate: z.iso.date().optional().describe("Last ledger date, inclusive. Maximum 366 days."),
  accountId: z.string().min(1).max(128).optional().describe("Account ID returned by find_payments"),
  accountName: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .optional()
    .describe("Exact account name instead of accountId"),
});
export const search = dates.extend({
  merchant: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("Literal substring of the payment description"),
  limit: z.int().min(1).max(25).default(10),
});
type Range = z.infer<typeof dates>;

export async function resolve(
  ledger: Ledger,
  { startDate, endDate, accountId, accountName, cycle }: Range,
  asOf = today(),
) {
  if (startDate === undefined && endDate === undefined) {
    const dates = cycleFor(asOf, await startDay(ledger), cycle === "previous" ? -1 : 0);
    startDate = dates.startDate;
    endDate = cycle === "previous" ? dates.endDate : asOf;
  } else if (!startDate || !endDate || cycle)
    throw new Invalid("Supply both dates or choose a financial cycle.");
  const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
  if (days < 0 || days >= 366) throw new Invalid("Choose an inclusive range of 1 to 366 days.");
  if (accountName) {
    if (accountId) throw new Invalid("Supply either accountName or accountId.");
    const matches = await ledger.rows<{ id: string }>(
      "SELECT id FROM accounts WHERE userId=? AND name=? COLLATE NOCASE LIMIT 2",
      ledger.user,
      accountName,
    );
    if (matches.length !== 1) throw new Invalid("No unique matching account. Use an account ID.");
    accountId = matches[0].id;
  } else if (accountId) await ledger.account(accountId);
  return { startDate, endDate, ...(accountId ? { accountId } : {}) };
}

const totals = z.object({
  grossPaidPaise: z.int(),
  grossRefundedPaise: z.int(),
  bankChangePaise: z.int(),
  repaymentsReceivedPaise: z.int(),
  outstandingReceivableNowPaise: z.int(),
  pendingCount: z.int(),
  reviewCount: z.int(),
});
const category = z.object({ categoryId: z.string().nullable(), name: z.string(), personalPaise: z.int() });

export async function summary(ledger: Ledger, origin: string, input: Range, withIds = false) {
  const range = await resolve(ledger, input);
  const activityUrl = origin + "/transactions?" + new URLSearchParams(range);
  const args = [ledger.user, ...period(range), ...(range.accountId ? [range.accountId] : [])];
  const where = "userId=? AND date>=? AND date<?" + (range.accountId ? " AND accountId=?" : "");
  const f = filter(range);
  // Keep the parent payment totals separate from the one-to-many spending
  // allocations. D1 batches both reads in the same transaction.
  const [payments, categories] = await ledger.db.batch([
    ledger.sql(
      `SELECT
      coalesce(sum(CASE WHEN t.kind='EXPENSE' THEN t.amount ELSE 0 END),0) grossPaidPaise,
      coalesce(sum(CASE WHEN t.kind='REFUND' THEN t.amount ELSE 0 END),0) grossRefundedPaise,
      coalesce(sum(CASE WHEN t.kind='SETTLEMENT' AND t.type='CREDIT' THEN t.amount ELSE 0 END),0) repaymentsReceivedPaise,
      coalesce(sum(CASE WHEN t.kind='EXPENSE' THEN
        (SELECT sum(c.amount-coalesce((SELECT sum(amount) FROM settlements WHERE claimId=c.id),0))
          FROM claims c WHERE c.transactionId=t.id) END),0) outstandingReceivableNowPaise,
      count(*) FILTER (WHERE t.kind='PENDING') pendingCount,
      count(*) FILTER (WHERE t.kind='REVIEW') reviewCount,
      (SELECT coalesce(sum(value),0) FROM movements WHERE ${where}
        AND accountId IN (SELECT id FROM accounts WHERE userId=? AND type='BANK')) bankChangePaise
      FROM transactions t WHERE ${f.where}`,
      ...args,
      ledger.user,
      ledger.user,
      ...f.params,
    ),
    ledger.sql(
      `SELECT s.categoryId,coalesce(c.name,'Uncategorized') name,sum(s.value) personalPaise
      FROM spending s JOIN transactions t ON t.userId=s.userId AND t.id=s.id
      LEFT JOIN categories c ON c.id=s.categoryId AND c.scope IN ('system',s.userId)
      WHERE ${f.where} AND s.value<>0 GROUP BY s.categoryId ORDER BY personalPaise DESC,s.categoryId`,
      ledger.user,
      ...f.params,
    ),
  ]);
  const breakdown = categories.results.map((row) => {
    const { categoryId, ...amount } = category.parse(row);
    return {
      ...amount,
      ...(withIds ? { categoryId } : {}),
      activityUrl:
        activityUrl +
        (categoryId ? "&scope=spending&category=" + encodeURIComponent(categoryId) : "&scope=uncategorized"),
    };
  });
  return {
    ...range,
    currency: "INR",
    activityUrl,
    ...totals.parse(payments.results[0]),
    personalPaise: z.int().parse(sum(breakdown, (c) => c.personalPaise)),
    categories: breakdown,
  };
}

export async function find(ledger: Ledger, origin: string, input: z.infer<typeof search>) {
  const range = await resolve(ledger, input);
  const query = { ...range, ...(input.merchant ? { merchant: input.merchant } : {}) };
  const { rows, totals } = await searchPage(ledger, query, input.limit);
  return {
    ...query,
    currency: "INR",
    activityUrl: origin + "/transactions?" + new URLSearchParams(query),
    totals,
    hasMore: totals.count > input.limit,
    payments: rows.map((t) => {
      const allocations = postings(t).filter((p) => p.kind === "expense");
      return {
        date: dateKey(t.date),
        description: t.description,
        kind: t.kind,
        direction: t.type,
        account: t.account,
        counterAccount: t.counter,
        grossPaise: paise(t.amount),
        personalPaise: sum(allocations, (p) => p.value),
        categories: allocations.map((p) => ({
          name: p.category?.name ?? "Uncategorized",
          personalPaise: p.value,
        })),
        outstandingReceivableNowPaise: t.kind === "EXPENSE" ? sum(t.claims, open) : 0,
        activityUrl: origin + "/transactions?id=" + encodeURIComponent(t.id),
      };
    }),
  };
}
