import { z } from "zod";
import { anchor, cycleAt, cycleFor, daysBetween, monthIndex, type Cycle } from "./cycle";
import { amount, label, sum, today } from "./domain";

export const startDayInput = z.int().min(1).max(31);
export const settings = z.strictObject({ startDay: startDayInput });

const month = z.coerce.number().int().min(1).max(12);
const year = z.coerce.number().int().min(1900).max(9999);
export const budgetInput = z.object({
  month,
  year,
  categoryId: label,
  amount,
  startDay: startDayInput.optional(),
});

export function budgetPeriod(
  query: Record<string, unknown>,
  activeDay: number,
  defaultCurrent = false,
  asOf = today(),
) {
  const day =
    query.startDay === undefined ? activeDay : z.coerce.number().pipe(startDayInput).parse(query.startDay);
  const current = defaultCurrent ? cycleFor(asOf, day) : undefined;
  const y = year.parse(query.year ?? current?.year);
  const m = month.parse(query.month ?? current?.month);
  return cycleAt(y * 12 + m - 1, day);
}

export interface Goal {
  id: string;
  name: string;
  targetDate: string | null;
  targetPaise: number;
  savedPaise: number;
  contributedPaise: number;
}
export interface Schedule {
  id: string;
  name: string;
  start: string;
  months: number | null;
  amountPaise: number;
  matched: string[];
}

function pace(goal: Goal, cycle: Cycle, asOf: string) {
  const { targetDate, targetPaise, savedPaise, contributedPaise } = goal;
  const remainingPaise = Math.max(0, targetPaise - savedPaise);
  const status = !remainingPaise
    ? "complete"
    : !targetDate
      ? "undated"
      : targetDate < asOf
        ? "overdue"
        : "active";
  const cycles =
    status === "active"
      ? monthIndex(cycleFor(targetDate!, cycle.startDay).startDate) - monthIndex(cycle.startDate) + 1
      : 0;
  // Freeze this cycle's quota at its opening shortfall. Transfers and manual
  // contributions fill that quota, and excess savings remain earmarked.
  const quotaPaise = cycles ? Math.ceil((remainingPaise + contributedPaise) / cycles) : 0;
  const neededPaise = Math.max(0, quotaPaise - contributedPaise);
  return { ...goal, status, remainingPaise, cycles, quotaPaise, neededPaise };
}

function outstanding(plans: Schedule[], cycle: Cycle) {
  const bills = [];
  for (const { id, name, start, months, amountPaise, matched } of plans) {
    for (let m = monthIndex(cycle.startDate); m <= monthIndex(cycle.endDate); m++) {
      const n = m - monthIndex(start);
      if (n < 0 || (months != null && n >= months)) continue;
      const due = anchor(m, Number(start.slice(8)));
      if (due >= cycle.startDate && due <= cycle.endDate && !matched.includes(due.slice(0, 7)))
        bills.push({ id, name, due, amountPaise });
    }
  }
  return bills.sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
}

interface Actuals {
  incomePaise: number;
  personalPaise: number;
  pending: number;
  review: number;
}
export function planning(
  asOf: string,
  startDay: number,
  actuals: Actuals,
  plans: Schedule[],
  targets: Goal[],
) {
  const cycle = cycleFor(asOf, startDay);
  const daysLeft = daysBetween(asOf, cycle.endDate) + 1;
  const goals = targets.map((g) => pace(g, cycle, asOf));
  const bills = outstanding(plans, cycle);
  const commitmentsPaise = sum(bills, (b) => b.amountPaise);
  const contributedPaise = sum(goals, (g) => g.contributedPaise);
  const neededPaise = sum(goals, (g) => g.neededPaise);
  const savingsPaise = contributedPaise + neededPaise;
  const availablePaise = actuals.incomePaise - actuals.personalPaise - commitmentsPaise - savingsPaise;
  const dailyPaise = actuals.incomePaise ? Math.floor(Math.max(0, availablePaise) / daysLeft) : null;
  return {
    asOf,
    cycle,
    daysLeft,
    ...actuals,
    bills,
    commitmentsPaise,
    goals,
    contributedPaise,
    neededPaise,
    savingsPaise,
    availablePaise,
    dailyPaise,
  };
}
