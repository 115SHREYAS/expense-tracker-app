// Inputs are India ledger dates. UTC arithmetic here only advances civil dates.
const dayMs = 86400000;
export const indiaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
export const shift = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / dayMs;
export const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

export function anchor(index: number, startDay: number) {
  const d = new Date(0);
  d.setUTCFullYear(Math.floor(index / 12), (index % 12) + 1, 0);
  d.setUTCDate(Math.min(startDay, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

export function cycleAt(index: number, startDay: number) {
  const startDate = anchor(index, startDay);
  const next = anchor(index + 1, startDay);
  const endDate = next.startsWith("+") ? "9999-12-31" : shift(next, -1);
  return { startDay, startDate, endDate, year: Math.floor(index / 12), month: (index % 12) + 1 };
}
export type Cycle = ReturnType<typeof cycleAt>;

export function cycleFor(date: string, startDay = 1, offset = 0) {
  const index = monthIndex(date);
  return cycleAt(index + offset - Number(date < anchor(index, startDay)), startDay);
}

export function groupCycles(rows: { date: string; value: number }[], startDay: number) {
  const groups = new Map<string, number>();
  for (const { date, value } of rows) {
    const key = cycleFor(date, startDay).startDate;
    groups.set(key, (groups.get(key) ?? 0) + value);
  }
  return [...groups].map(([startDate, value]) => ({ period: cycleFor(startDate, startDay), value }));
}

export function budgetPace(cycle: Cycle, through: string) {
  const length = daysBetween(cycle.startDate, cycle.endDate) + 1;
  const elapsedDays = Math.min(length, Math.max(0, daysBetween(cycle.startDate, through) + 1));
  return {
    elapsedDays,
    project: (spentPaise: number) => (elapsedDays ? Math.round((spentPaise * length) / elapsedDays) : null),
  };
}
