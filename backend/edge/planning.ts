import { cycleFor } from "../src/services/cycle";
import { today } from "../src/services/domain";
import { z } from "zod";
import { planning } from "../src/services/planning";
import type { Ledger } from "./db";

export async function startDay(l: Ledger) {
  return (await l.one<{ startDay: number }>("SELECT startDay FROM users WHERE id=?", l.user))!.startDay;
}
export async function currentPlan(l: Ledger, asOf = today()) {
  const day = await startDay(l);
  const { startDate, endDate } = cycleFor(asOf, day);
  const scope = [l.user, startDate, asOf];
  const [actuals, schedules, goals] = await l.db.batch([
    l.sql(
      `SELECT coalesce(sum(amount) FILTER (WHERE kind='INCOME'),0) incomePaise,
      count(*) FILTER (WHERE kind='PENDING') pending, count(*) FILTER (WHERE kind='REVIEW') review,
      (SELECT coalesce(sum(value),0) FROM spending WHERE userId=? AND date BETWEEN ? AND ?) personalPaise
      FROM transactions WHERE userId=? AND date BETWEEN ? AND ?`,
      ...scope,
      ...scope,
    ),
    l.sql(
      `SELECT s.id,s.name,s.start,s.months,s.amount amountPaise,
      (SELECT json_group_array(DISTINCT substr(t.date,1,7)) FROM transactions t
       WHERE t.userId=s.userId AND t.scheduleId=s.id AND t.date BETWEEN ? AND ?
       AND t.kind IN ('EXPENSE','TRANSFER')) matched
      FROM schedules s WHERE userId=? AND start<=?`,
      startDate.slice(0, 7) + "-01",
      asOf,
      l.user,
      endDate,
    ),
    l.sql(
      `SELECT g.id,g.name,g.targetDate,g.targetAmount targetPaise,coalesce(sum(c.amount),0) savedPaise,
      coalesce(sum(c.amount) FILTER (WHERE c.date>=?),0) contributedPaise
      FROM savings_goals g LEFT JOIN goal_contributions c ON c.goalId=g.id AND c.date<=?
      WHERE g.userId=? GROUP BY g.id ORDER BY g.id`,
      startDate,
      asOf,
      l.user,
    ),
  ]);
  return planning(
    asOf,
    day,
    z
      .object({ incomePaise: z.int(), personalPaise: z.int(), pending: z.int(), review: z.int() })
      .parse(actuals.results[0]),
    z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          start: z.string(),
          months: z.int().nullable(),
          amountPaise: z.int(),
          matched: z
            .string()
            .transform((m) => JSON.parse(m))
            .pipe(z.array(z.string())),
        }),
      )
      .parse(schedules.results),
    z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          targetDate: z.string().nullable(),
          targetPaise: z.int(),
          savedPaise: z.int(),
          contributedPaise: z.int(),
        }),
      )
      .parse(goals.results),
  );
}
