import { indiaToday } from "./cycle";
import { z } from "zod";
import type { Prisma, Treatment } from "../generated/prisma/client";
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
export const today = () => indiaToday();
export const decimal = z
  .union([z.number(), z.string()])
  .transform(String)
  .pipe(z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/, "Use a rupee amount with up to two decimal places"))
  .transform(Number);
export const amount = decimal.refine((n) => n > 0, "Amount must be positive");
export const label = z.string().trim().min(1).max(160);
export const personKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export const friendInput = z.object({ name: label }).transform(({ name }) => ({
  name: name.replace(/\s+/g, " "),
  nameKey: personKey(name),
}));
export const groupInput = z
  .object({
    name: label,
    members: z.array(label).min(1).max(100),
  })
  .refine(({ members }) => {
    const keys = new Set(members.map(personKey));
    return !keys.has("you") && keys.size === members.length;
  }, "Enter each person once. You are included automatically.")
  .transform(({ name, members }) => ({
    name: name.replace(/\s+/g, " "),
    nameKey: personKey(name),
    members: JSON.stringify(members.map((m) => m.replace(/\s+/g, " "))),
  }));
export function groupView(g: { id: string; name: string; members: string }) {
  return { id: g.id, name: g.name, members: JSON.parse(g.members) as string[] };
}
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
  allocations: {
    include: { claim: { include: { transaction: { select: { kind: true, description: true } } } } },
  },
  account: { select: { id: true, name: true, type: true } },
  counter: { select: { id: true, name: true, type: true } },
  related: { select: { id: true, amount: true, kind: true, type: true, description: true } },
  linked: { select: { id: true, description: true } },
  contribution: { select: { goalId: true } },
} satisfies Prisma.TransactionInclude;
type MoneyValues<T> = T extends Prisma.Decimal
  ? Prisma.Decimal | number
  : T extends Date
    ? T
    : { [K in keyof T]: MoneyValues<T[K]> };
export type Entry = MoneyValues<Prisma.TransactionGetPayload<{ include: typeof include }>>;
export type Db = Prisma.TransactionClient;
export const receivable = (kind: Treatment) => kind === "EXPENSE";
export const open = (claim: Entry["claims"][number]) =>
  paise(claim.amount) - sum(claim.settlements, (s) => paise(s.amount));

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
  if (sum(lines, (l) => l.value) !== 0)
    throw new Invalid("The allocations do not balance. Check the amounts.");
  return lines;
}

export function view(t: Entry) {
  const lines = postings(t);
  const expenses = lines.filter((l) => l.kind === "expense");
  return {
    ...t,
    scheduleId: t.kind === "MATCHED" ? null : t.scheduleId,
    source: t.source === "MANUAL" && t.batch ? "UPI_CSV" : t.source,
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
