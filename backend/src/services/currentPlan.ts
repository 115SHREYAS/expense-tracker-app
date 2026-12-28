import prisma from "../utils/prisma";
import { cycleFor } from "./cycle";
import { type Db, dateKey, paise, range, sum, today } from "./domain";
import { report } from "./ledger";
import { planning } from "./planning";

export async function startDay(userId: string, db: Db = prisma) {
  return (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { startDay: true } })).startDay;
}
export async function currentPlan(userId: string, asOf = today()) {
  return prisma.$transaction(
    async (db) => {
      const day = await startDay(userId, db);
      const { startDate, endDate } = cycleFor(asOf, day);
      const [{ summary }, schedules, goals] = await Promise.all([
        report(userId, range({ startDate, endDate: asOf }), asOf, db),
        db.schedule.findMany({
          where: { userId, start: { lte: new Date(endDate) } },
          include: {
            transactions: {
              where: {
                userId,
                kind: { in: ["EXPENSE", "TRANSFER"] },
                date: range({ startDate: startDate.slice(0, 7) + "-01", endDate: asOf }),
              },
              select: { date: true },
            },
          },
        }),
        db.savingsGoal.findMany({
          where: { userId },
          orderBy: { id: "asc" },
          include: {
            contributions: {
              where: { date: range({ endDate: asOf }) },
              select: { amount: true, date: true },
            },
          },
        }),
      ]);
      return planning(
        asOf,
        day,
        {
          incomePaise: paise(summary.totalIncome),
          personalPaise: paise(summary.totalExpense),
          pending: summary.pending,
          review: summary.review,
        },
        schedules.map((s) => ({
          id: s.id,
          name: s.name,
          start: dateKey(s.start),
          months: s.months,
          amountPaise: paise(s.amount),
          matched: s.transactions.map((t) => dateKey(t.date).slice(0, 7)),
        })),
        goals.map((g) => ({
          id: g.id,
          name: g.name,
          targetDate: g.targetDate && dateKey(g.targetDate),
          targetPaise: paise(g.targetAmount),
          savedPaise: sum(g.contributions, (c) => paise(c.amount)),
          contributedPaise: sum(g.contributions, (c) => (dateKey(c.date) >= startDate ? paise(c.amount) : 0)),
        })),
      );
    },
    { isolationLevel: "RepeatableRead", timeout: 20000 },
  );
}
