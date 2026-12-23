import { z } from "zod";
import { Prisma, type Treatment } from "../generated/prisma/client";
import prisma from "../utils/prisma";

export class Invalid extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export const day = z.iso.date().transform((s) => new Date(s + "T00:00:00Z"));
export const dateKey = (date: Date) => date.toISOString().slice(0, 10);
export function today() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
export const decimal = z
  .union([z.number(), z.string()])
  .transform(String)
  .pipe(z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/, "Use a rupee amount with up to two decimal places"))
  .transform(Number);
export const amount = decimal.refine((n) => n > 0, "Amount must be positive");
export const label = z.string().trim().min(1).max(160);
export const optionalId = z
  .string()
  .max(128)
  .nullish()
  .transform((s) => s || null);
export const paise = (value: Prisma.Decimal | number) => Math.round(Number(value) * 100);
export const rupees = (value: number) => value / 100;
export const sum = <T>(list: T[], get: (item: T) => number) => list.reduce((n, item) => n + get(item), 0);

export const include = {
  category: true,
  splits: { include: { category: true } },
  claims: { include: { settlements: true }, orderBy: { person: "asc" } },
  allocations: { include: { claim: { include: { transaction: { select: { kind: true, description: true } } } } } },
  account: { select: { id: true, name: true, type: true } },
  counter: { select: { id: true, name: true, type: true } },
  related: { select: { id: true, amount: true, kind: true, type: true, description: true } },
  linked: { select: { id: true, description: true } },
  contribution: { select: { goalId: true } },
} satisfies Prisma.TransactionInclude;
export type Entry = Prisma.TransactionGetPayload<{ include: typeof include }>;
export type Db = Prisma.TransactionClient;
export const receivable = (kind: Treatment) => kind === "EXPENSE";
export const open = (claim: Entry["claims"][number]) =>
  paise(claim.amount) - sum(claim.settlements, (s) => paise(s.amount));

export async function categoryAllowed(db: Db, userId: string, id: string | null) {
  if (id && !(await db.category.findFirst({ where: { id, scope: { in: ["system", userId] } } })))
    throw new Invalid("Unknown category");
}

// Serialize edits per owner, including claim allocation across multiple bills.
export function write<T>(userId: string, run: (db: Db) => Promise<T>) {
  return prisma.$transaction(
    async (db) => {
      await db.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      return run(db);
    },
    { timeout: 20000 },
  );
}

export function range(query: Record<string, unknown>) {
  const calendar = z
    .string()
    .transform((s) => s.replace(/T23:59:59\.999Z$/, ""))
    .pipe(day);
  const dates = z.object({ startDate: calendar.optional(), endDate: calendar.optional() }).parse(query);
  return {
    gte: dates.startDate,
    lt: dates.endDate && new Date(dates.endDate.getTime() + 86400000),
  };
}

export function monthRange(year: number, month: number) {
  return { gte: new Date(Date.UTC(year, month - 1, 1)), lt: new Date(Date.UTC(year, month, 1)) };
}

type Category = Entry["category"];
type Posting =
  | { kind: "account"; id: string | null; value: number }
  | { kind: "expense"; category: Category; value: number }
  | { kind: "claim"; id: string; value: number }
  | { kind: "income" | "review"; value: number };

// The event and its child rows are persisted once. Derive balanced lines in paise
// so a second, mutable copy of personal spending can never get out of sync.
export function postings(t: Entry): Posting[] {
  if (t.kind === "PENDING" || t.kind === "MATCHED") return [];
  const gross = paise(t.amount);
  const movement = t.type === "CREDIT" ? gross : -gross;
  const lines: Posting[] = [];
  if (t.kind !== "FRIEND") lines.push({ kind: "account", id: t.accountId, value: movement });
  switch (t.kind) {
    case "TRANSFER":
      lines.push({ kind: "account", id: t.counterId, value: -movement });
      break;
    case "SETTLEMENT":
      for (const a of t.allocations)
        lines.push({
          kind: "claim",
          id: a.claimId,
          value: paise(a.amount) * (receivable(a.claim.transaction.kind) ? -1 : 1),
        });
      break;
    case "REVIEW":
      lines.push({ kind: "review", value: -movement });
      break;
    case "INCOME":
      lines.push({ kind: "income", value: -gross });
      break;
    case "EXPENSE":
    case "FRIEND":
    case "REFUND": {
      const sign = t.kind === "REFUND" ? -1 : 1;
      for (const c of t.claims)
        lines.push({ kind: "claim", id: c.id, value: paise(c.amount) * (receivable(t.kind) ? 1 : -1) });
      const personal = t.kind === "FRIEND" ? gross : gross - sum(t.claims, (c) => paise(c.amount));
      if (t.isSplit) {
        for (const s of t.splits)
          lines.push({ kind: "expense", category: s.category, value: sign * paise(s.amount) });
      } else if (personal) lines.push({ kind: "expense", category: t.category, value: sign * personal });
      break;
    }
  }
  if (sum(lines, (l) => l.value) !== 0) throw new Invalid("The allocations do not balance. Check the amounts.");
  return lines;
}

export function view(t: Entry) {
  const lines = postings(t);
  const expenses = lines.filter((l) => l.kind === "expense");
  return {
    ...t,
    amount: Number(t.amount),
    splits: t.splits.map((s) => ({ ...s, amount: Number(s.amount) })),
    claims: t.claims.map((c) => ({
      id: c.id,
      person: c.person,
      amount: Number(c.amount),
      remaining: rupees(open(c)),
    })),
    allocations: t.allocations.map((a) => ({
      claimId: a.claimId,
      person: a.claim.person,
      bill: a.claim.transaction.description,
      amount: Number(a.amount),
    })),
    personalAmount: rupees(sum(expenses, (l) => l.value)),
    income: rupees(
      -sum(
        lines.filter((l) => l.kind === "income"),
        (l) => l.value,
      ),
    ),
    categories: expenses.map((e) => ({ category: e.category, amount: rupees(e.value) })),
  };
}

export function entryWhere(userId: string, query: Record<string, unknown>): Prisma.TransactionWhereInput {
  const q = z
    .object({
      category: z.string().optional(),
      type: z.enum(["CREDIT", "DEBIT"]).optional(),
      search: z.string().optional(),
      paymentMode: z.enum(["CARD", "BANK", "CASH", "UPI"]).optional(),
      accountId: z.string().optional(),
      kind: z.string().optional(),
      id: z.string().optional(),
      batch: z.string().optional(),
      scope: z.string().optional(),
    })
    .parse(query);
  const where: Prisma.TransactionWhereInput = {
    userId,
    date: range(query),
    type: q.type,
    paymentMode: q.paymentMode,
    id: q.id,
    batch: q.batch,
  };
  const and: Prisma.TransactionWhereInput[] = [];
  if (query.matchAmount) where.amount = amount.parse(query.matchAmount);
  if (q.kind)
    where.kind = z
      .enum(["EXPENSE", "FRIEND", "SETTLEMENT", "REFUND", "REVIEW", "PENDING", "MATCHED", "TRANSFER", "INCOME"])
      .parse(q.kind);
  if (q.scope === "spending") and.push({ kind: { in: ["EXPENSE", "FRIEND", "REFUND"] } });
  if (q.scope === "unassigned") and.push({ accountId: null, kind: { notIn: ["FRIEND", "MATCHED"] } });
  if (q.scope === "bank")
    and.push({
      kind: { notIn: ["MATCHED", "PENDING", "FRIEND"] },
      OR: [{ account: { type: "BANK" } }, { counter: { type: "BANK" } }],
    });
  if (q.category)
    and.push({
      OR: [{ isSplit: false, categoryId: q.category }, { splits: { some: { categoryId: q.category } } }],
    });
  if (q.accountId) and.push({ OR: [{ accountId: q.accountId }, { counterId: q.accountId }] });
  if (q.search) {
    const contains = { contains: q.search, mode: Prisma.QueryMode.insensitive };
    and.push({
      OR: [
        { description: contains },
        { reference: contains },
        { externalBill: contains },
        { claims: { some: { person: contains } } },
      ],
    });
  }
  where.AND = and;
  return where;
}

export async function report(userId: string, date: Prisma.DateTimeFilter) {
  const entries = await prisma.transaction.findMany({
    where: { userId, date },
    include,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });
  const categories = new Map<string | null, { category: Category; total: number; count: number }>();
  const days = new Map<string, number>();
  const modes = new Map<string, { total: number; count: number }>();
  let spent = 0,
    income = 0,
    bank = 0,
    review = 0,
    pending = 0;
  for (const t of entries) {
    const lines = postings(t);
    if (t.kind === "REVIEW") review++;
    if (t.kind === "PENDING") pending++;
    for (const l of lines) {
      if (l.kind === "income") income -= l.value;
      if (l.kind === "account" && (l.id === t.accountId ? t.account : t.counter)?.type === "BANK") bank += l.value;
      if (l.kind !== "expense") continue;
      spent += l.value;
      const key = l.category?.id ?? null;
      const group = categories.get(key) ?? { category: l.category, total: 0, count: 0 };
      group.total += l.value;
      group.count++;
      categories.set(key, group);
      const day = dateKey(t.date);
      days.set(day, (days.get(day) ?? 0) + l.value);
    }
    const expenseLines = lines.filter((l) => l.kind === "expense");
    if (expenseLines.length) {
      const group = modes.get(t.paymentMode) ?? { total: 0, count: 0 };
      group.total += sum(expenseLines, (l) => l.value);
      group.count++;
      modes.set(t.paymentMode, group);
    }
  }
  return {
    summary: {
      totalExpense: rupees(spent),
      totalIncome: rupees(income),
      bankChange: rupees(bank),
      review,
      pending,
      transactionCount: entries.length,
    },
    categories: [...categories]
      .map(([categoryId, g]) => ({
        categoryId,
        categoryName: g.category?.name ?? "Uncategorized",
        categoryIcon: g.category?.icon ?? "tag",
        total: rupees(g.total),
        count: g.count,
      }))
      .sort((a, b) => b.total - a.total),
    days: [...days].map(([date, n]) => ({ date, amount: rupees(n) })).reverse(),
    modes: [...modes].map(([paymentMode, g]) => ({ paymentMode, total: rupees(g.total), count: g.count })),
    recent: entries
      .filter((t) => t.kind !== "MATCHED")
      .slice(0, 5)
      .map(view),
  };
}

export async function budgets(userId: string, year: number, month: number) {
  const [list, totals] = await Promise.all([
    prisma.budget.findMany({ where: { userId, month, year }, include: { category: true } }),
    report(userId, monthRange(year, month)),
  ]);
  return list.map((b) => {
    const spent = totals.categories.find((c) => c.categoryId === b.categoryId)?.total ?? 0;
    const limit = Number(b.amount);
    const percentage = Math.round((spent / limit) * 100);
    return {
      ...b,
      amount: limit,
      spent,
      budgetId: b.id,
      budgetAmount: limit,
      categoryName: b.category.name,
      categoryIcon: b.category.icon,
      percentage,
      status: spent >= limit ? "over" : spent >= limit * 0.8 ? "warning" : "under",
    };
  });
}
