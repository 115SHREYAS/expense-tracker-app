import api from "./api";
import { money, transactionDate } from "./finance";
import type { Cycle } from "../../../backend/src/services/cycle";

export { daysBetween, cycleFor, cycleAt, monthIndex, shift, type Cycle } from "../../../backend/src/services/cycle";

export interface Pace {
  id: string;
  name: string;
  savedPaise: number;
  remainingPaise: number;
  contributedPaise: number;
  cycles: number;
  quotaPaise: number;
  neededPaise: number;
  status: "complete" | "undated" | "overdue" | "active";
}
export interface Plan {
  asOf: string;
  cycle: Cycle;
  budgetDays: number[];
  daysLeft: number;
  incomePaise: number;
  personalPaise: number;
  savingsPaise: number;
  contributedPaise: number;
  neededPaise: number;
  commitmentsPaise: number;
  availablePaise: number;
  dailyPaise: number | null;
  pending: number;
  review: number;
  goals: Pace[];
  bills: { id: string; name: string; due: string; amountPaise: number }[];
}
export const getPlan = async () => (await api.get<Plan>("/analytics/planning")).data;
export const cash = (paise: number) => money(paise / 100);
export const dates = ({ startDate, endDate }: Pick<Cycle, "startDate" | "endDate">) =>
  transactionDate(startDate) + " – " + transactionDate(endDate);
