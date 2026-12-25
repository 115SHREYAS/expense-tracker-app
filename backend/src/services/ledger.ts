import { z } from "zod";
import { Prisma } from "../generated/prisma/client";
import prisma from "../utils/prisma";
import {
  amount,
  Invalid,
  include,
  type Db,
  type Entry,
  range,
  monthRange,
  postings,
  dateKey,
  sum,
  rupees,
  view,
} from "./domain";
export * from "./domain";
type Category = Entry["category"];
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
        { app: contains },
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
      if (l.kind === "account" && (l.id === t.accountId ? t.account : t.counter)?.type === "BANK")
        bank += l.value;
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
