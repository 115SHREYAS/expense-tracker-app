import { cents } from "./shares.ts";

export const sections = {
  pace: "Spending pace",
  bills: "Upcoming bills",
  recent: "Recent transactions",
  categories: "Categories",
  budgets: "Budgets",
};
export type Section = keyof typeof sections;
export type OverviewSettings = { accent: "orange" | "teal" | "blue"; hidden: Section[] };
export function overviewSettings(raw: string | null): OverviewSettings {
  const fallback: OverviewSettings = { accent: "orange", hidden: [] };
  try {
    const value = JSON.parse(raw ?? "null");
    return {
      accent: value?.accent === "teal" || value?.accent === "blue" ? value.accent : "orange",
      hidden: Array.isArray(value?.hidden)
        ? (Object.keys(sections).filter((k) => value.hidden.includes(k)) as Section[])
        : [],
    };
  } catch {
    return fallback;
  }
}

type Point = { date: string; amount: number };
export function spendingPace(days: Point[], length: number, previous?: Point[]) {
  const total = days.reduce((sum, d) => sum + cents(d.amount), 0);
  const mean = days.length ? Math.round(total / days.length) : 0;
  // Refunds reduce net spend but shouldn't make an ordinary day look exceptional.
  const positive = days.reduce((sum, d) => sum + Math.max(0, cents(d.amount)), 0);
  const peak = days.reduce<Point | undefined>(
    (best, d) => (!best || d.amount > best.amount ? d : best),
    undefined,
  );
  const high =
    peak && days.length >= 7 && positive > 0 && cents(peak.amount) * days.length >= 2 * positive
      ? peak
      : undefined;
  const delta = previous?.length
    ? days.slice(0, length).reduce((sum, d) => sum + cents(d.amount), 0) -
      previous.reduce((sum, d) => sum + cents(d.amount), 0)
    : null;
  return { mean, high, delta };
}
