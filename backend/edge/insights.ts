import { z } from "zod";
import { cycleFor, budgetPace, shift } from "../src/services/cycle";
import { startDay } from "./planning";
import { Invalid, today } from "../src/services/domain";
import type { Ledger } from "./db";
import { dates, resolve, summary } from "./mcp-read";

export const dashboardInput = dates.extend({ categoryId: z.string().min(1).max(128).nullable().optional() });
export { shift };
export const activity = (origin: string, id: string) => origin + "/transactions?id=" + encodeURIComponent(id);

// Plans are owner-wide. A matched month consumes that occurrence, even when posted early.
// Generate calendar months first so Jan 31 becomes Feb 28 and then Mar 31.
export async function bills(l: Ledger, origin: string, asOf: string, through: string, account?: string) {
  const rows = await l.rows<{ id: string; name: string; due: string; remainingPaise: number; kind: string }>(
    `
 WITH months(m) AS (SELECT date(?,'start of month') UNION ALL SELECT date(m,'+1 month') FROM months WHERE date(m,'+1 month')<=?),
 planned AS (SELECT s.id,s.name,s.amount, min(date(m,'+1 month','-1 day'),m.y || substr(s.start,9)) due
 FROM schedules s JOIN (SELECT m,substr(m,1,8) y FROM months) m
 WHERE s.userId=? AND ? IS NULL AND m.m>=date(s.start,'start of month')
 AND (s.months IS NULL OR m.m<date(s.start,'start of month','+'||s.months||' months'))
 AND NOT EXISTS(SELECT 1 FROM transactions t WHERE t.scheduleId=s.id AND t.userId=s.userId AND substr(t.date,1,7)=substr(m.m,1,7) AND t.kind IN ('EXPENSE','TRANSFER'))),
 cards AS (SELECT s.id,a.name,s.due,s.total-coalesce((SELECT sum(value) FROM movements WHERE userId=a.userId AND accountId=a.id AND date>s.closing AND date<=? AND kind='TRANSFER' AND value>0),0) remaining
 FROM card_statements s JOIN accounts a ON a.id=s.accountId WHERE a.userId=? AND a.id=coalesce(?,a.id)
 AND s.closing=(SELECT max(closing) FROM card_statements WHERE accountId=a.id AND closing<=?))
 SELECT id,name,due,amount remainingPaise,'plan' kind FROM planned WHERE due BETWEEN ? AND ?
 UNION ALL SELECT id,name,due,remaining,'card' FROM cards WHERE remaining>0 AND due BETWEEN ? AND ? ORDER BY due,id LIMIT 25`,
    asOf,
    through,
    l.user,
    account ?? null,
    asOf,
    l.user,
    account ?? null,
    asOf,
    asOf,
    through,
    asOf,
    through,
  );
  return rows.map((r) => ({ ...r, url: origin + (r.kind === "plan" ? "/schedules" : "/accounts") }));
}

// The baseline excludes the selected period. Refunds, repayments and transfers
// cannot create a signal. Compare personal cost after sharing.
export async function unusual(l: Ledger, origin: string, start: string, end: string, account?: string) {
  const rows = await l.rows<{
    id: string;
    date: string;
    description: string;
    personalPaise: number;
    baselinePaise: number;
    sample: number;
  }>(
    `
 WITH expenses AS (SELECT t.id,t.date,t.description,sum(s.value) cost FROM transactions t
 JOIN spending s ON s.id=t.id AND s.userId=t.userId WHERE t.userId=? AND t.kind='EXPENSE'
 AND t.date BETWEEN ? AND ? AND (? IS NULL OR t.accountId=?) GROUP BY t.id HAVING sum(s.value)>0),
 base AS (SELECT count(*) sample,round(avg(cost)) average FROM expenses WHERE date<?)
 SELECT id,date,substr(description,1,120) description,cost personalPaise,cast(average as integer) baselinePaise,sample
 FROM expenses,base WHERE date>=? AND sample>=3 AND cost>=2*average ORDER BY cost DESC,id LIMIT 10`,
    l.user,
    shift(start, -90),
    end,
    account ?? null,
    account ?? null,
    start,
    start,
  );
  return rows.map(({ id, ...r }) => ({ ...r, activityUrl: activity(origin, id) }));
}
export async function dashboard(
  l: Ledger,
  origin: string,
  input: z.infer<typeof dashboardInput>,
  asOf = today(),
) {
  const range = await resolve(l, input, asOf);
  const { startDate: start, endDate: end, accountId } = range;
  if (start < "1001-01-01") throw new Invalid("Choose a more recent comparison period.");
  const before = {
    ...range,
    startDate: shift(start, -1 - (Date.parse(end) - Date.parse(start)) / 86400000),
    endDate: shift(start, -1),
  };
  const current = await summary(l, origin, range, true);
  const prior = await summary(l, origin, before, true);
  const ids = new Set([...current.categories, ...prior.categories].map((c) => c.categoryId ?? null));
  const changes = Array.from(ids, (id) => {
    const now = current.categories.find((c) => c.categoryId === id);
    const was = prior.categories.find((c) => c.categoryId === id);
    const currentPaise = now?.personalPaise ?? 0,
      previousPaise = was?.personalPaise ?? 0;
    return {
      categoryId: id,
      name: (now ?? was)!.name,
      currentPaise,
      previousPaise,
      deltaPaise: currentPaise - previousPaise,
      currentUrl: now?.activityUrl,
      priorUrl: was?.activityUrl,
    };
  }).sort((a, b) => Math.abs(b.deltaPaise) - Math.abs(a.deltaPaise));
  const selected = input.categoryId;
  if (selected !== undefined && !ids.has(selected)) throw new Invalid("Choose a category from this report.");
  const scope = [l.user, start, end, accountId ?? null, accountId ?? null] as const;
  const where = "t.userId=? AND t.date BETWEEN ? AND ? AND (? IS NULL OR t.accountId=?)";
  const withLinks = <T extends { id: string }>(rows: T[]) =>
    rows.map(({ id, ...r }) => ({ ...r, activityUrl: activity(origin, id) }));
  const pattern = await l.rows<{
    id: string;
    description: string;
    grossPaise: number;
    occurrences: number;
    firstDate: string;
    lastDate: string;
  }>(
    `
 WITH charges AS (SELECT t.*,lag(date) OVER(PARTITION BY accountId,lower(trim(description)),amount ORDER BY date,id) prev FROM transactions t WHERE ${where} AND kind='EXPENSE')
 SELECT id,substr(description,1,120) description,amount grossPaise,count(*) occurrences,min(date) firstDate,max(date) lastDate
 FROM charges GROUP BY accountId,lower(trim(charges.description)),amount HAVING count(*)>=3 AND min(julianday(date)-julianday(prev))>=26 AND max(julianday(date)-julianday(prev))<=35
 ORDER BY occurrences DESC,lastDate DESC LIMIT 10`,
    ...scope,
  );
  const payments = withLinks(
    await l.rows<{
      id: string;
      date: string;
      description: string;
      grossPaise: number;
      allocatedPaise: number;
    }>(
      `
 SELECT t.id,t.date,substr(t.description,1,120) description,t.amount grossPaise,sum(s.value) allocatedPaise FROM transactions t JOIN spending s ON s.userId=t.userId AND s.id=t.id
 WHERE ${where} AND (? OR s.categoryId IS ?) AND s.value<>0 GROUP BY t.id ORDER BY abs(sum(s.value)) DESC,t.date DESC,t.id LIMIT 10`,
      ...scope,
      Number(selected === undefined),
      selected ?? null,
    ),
  );
  const shares = withLinks(
    await l.rows<{ id: string; date: string; direction: string; remainingPaise: number }>(
      `
 SELECT t.id,t.date,CASE t.kind WHEN 'EXPENSE' THEN 'collect' ELSE 'pay' END direction,sum(c.amount-coalesce((SELECT sum(amount) FROM settlements WHERE claimId=c.id),0)) remainingPaise
 FROM transactions t JOIN claims c ON c.transactionId=t.id WHERE ${where} GROUP BY t.id HAVING remainingPaise>0 ORDER BY remainingPaise DESC LIMIT 10`,
      ...scope,
    ),
  );
  const through = shift(asOf, 30);
  const upcoming = await bills(l, origin, asOf, through, accountId);
  const budgetCycle = cycleFor(end, await startDay(l));
  const { startDate: first } = budgetCycle;
  const month = first.slice(0, 7);
  const cutoff = end < asOf ? end : asOf;
  const { elapsedDays, project } = budgetPace(budgetCycle, cutoff);
  const budgets = accountId
    ? []
    : await l.rows<{ name: string; budgetPaise: number; spentPaise: number }>(
        `
 SELECT c.name,b.amount budgetPaise,coalesce((SELECT sum(value) FROM spending WHERE userId=b.userId AND categoryId=b.categoryId AND date BETWEEN ? AND ?),0) spentPaise
 FROM budgets b JOIN categories c ON c.id=b.categoryId AND c.scope IN ('system',b.userId) WHERE b.userId=? AND b.year=? AND b.month=? AND b.startDay=? ORDER BY spentPaise DESC LIMIT 20`,
        first,
        cutoff,
        l.user,
        Number(month.slice(0, 4)),
        Number(month.slice(5)),
        budgetCycle.startDay,
      );
  const evidence = await l.rows<{
    accountId: string;
    name: string;
    firstDay: string;
    lastDay: string;
    openingPaise: number;
    statementClosePaise: number;
    movementPaise: number;
    reviewCount: number;
  }>(
    `
 SELECT a.id accountId,a.name,b.firstDay,b.lastDay,b.opening openingPaise,b.balance statementClosePaise,
 coalesce((SELECT sum(value) FROM movements WHERE userId=a.userId AND accountId=a.id AND date BETWEEN b.firstDay AND b.lastDay),0) movementPaise,
 (SELECT count(*) FROM transactions WHERE userId=a.userId AND accountId=a.id AND date BETWEEN b.firstDay AND b.lastDay AND kind IN ('REVIEW','PENDING')) reviewCount
 FROM bank_ranges b JOIN accounts a ON a.id=b.accountId WHERE a.userId=? AND a.id=coalesce(?,a.id) AND b.lastDay>=? AND b.firstDay<=? ORDER BY b.lastDay DESC LIMIT 8`,
    l.user,
    accountId ?? null,
    start,
    end,
  );
  const accounts = await l.rows<{ id: string; name: string }>(
    "SELECT id,name FROM accounts WHERE userId=? ORDER BY id=? DESC,name LIMIT 50",
    l.user,
    accountId ?? null,
  );
  const anomalies = await unusual(l, origin, start, end, accountId);
  const { categories: _, ...totals } = current;
  const { categories: __, ...previous } = prior;
  return {
    anomalies,
    anomalyRule:
      "Personal expense at least twice the mean of three or more positive personal expenses in the 90 days before the period. A review signal only.",
    current: totals,
    prior: previous,
    deltaPaise: current.personalPaise - prior.personalPaise,
    changes: changes.slice(0, 30),
    moreCategories: changes.length > 30,
    accounts,
    selected,
    payments,
    shares,
    asOf,
    through,
    upcoming,
    possibleSubscriptions: withLinks(pattern),
    patternRule:
      "At least three equal gross expenses on one account with identical normalized descriptions, each 26–35 days apart. Verify before treating as recurring.",
    budgetMonth: month,
    budgetCycle,
    elapsedDays,
    budgetAssumption:
      "All accounts only. Net personal spend from financial month start through the earlier of end date and today, extrapolated at the same daily rate.",
    budgets: budgets.map((b) => ({
      ...b,
      projectedPaise: project(b.spentPaise),
    })),
    reconciliation: evidence.map((r) => ({
      ...r,
      gapPaise: r.statementClosePaise - r.openingPaise - r.movementPaise,
      activityUrl:
        origin +
        "/transactions?" +
        new URLSearchParams({ accountId: r.accountId, startDate: r.firstDay, endDate: r.lastDay }),
    })),
    evidenceRule:
      "Full overlapping statements. Gap = statement close less opening and posted ledger movement (including transfers and review, excluding pending and matched copies). A gap does not identify a missing payment.",
    dashboardUrl: origin + "/insights?" + new URLSearchParams(range),
  };
}
