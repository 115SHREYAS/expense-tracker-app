import { createHash } from "node:crypto";
import { z } from "zod";
import { decimal, Invalid, rupees, today } from "./domain";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const checkDate = z.iso.date().refine((date) => date <= today(), "Choose today or an earlier date");
export const verification = z.strictObject({
  date: checkDate,
  balance: decimal,
  token: z.string().length(64),
});

// All amounts inside the calculation are integer paise. A transfer has two
// opposite legs, while a split purchase still moves its full face value.
export interface Movement {
  id: string;
  accountId: string | null;
  counterId: string | null;
  amount: number;
  date: string;
  type: string;
  kind: string;
  description: string;
}
export interface Basis {
  id: string;
  type: string;
  opening: number | null;
  openedOn: string | null;
  verifiedOn: string | null;
  verifiedBalance: number | null;
  verifiedDigest: string | null;
}

export function reconcile(account: Basis, rows: Movement[], date: string) {
  const { id, openedOn, opening, type } = account;
  const direction = type === "CARD" || type === "LOAN" ? -1 : 1;
  const entries = rows
    .flatMap((t) => {
      if (t.date > date || (openedOn && t.date < openedOn) || t.kind === "FRIEND") return [];
      const side = t.accountId === id ? 1 : t.kind === "TRANSFER" && t.counterId === id ? -1 : 0;
      if (!side) return [];
      const value = direction * side * (t.type === "CREDIT" ? t.amount : -t.amount);
      return [
        {
          id: t.id,
          date: t.date,
          description: t.description,
          kind: t.kind,
          value,
          counted: t.kind !== "MATCHED" && t.kind !== "PENDING",
        },
      ];
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  const change = entries.reduce((n, t) => n + (t.counted ? t.value : 0), 0);
  const balance = opening === null || !openedOn || date < openedOn ? null : rupees(opening + change);
  // Hash financial inputs, so even offsetting backdated changes invalidate
  // a check. Category edits and linking a duplicate leave the balance intact.
  const token = digest([
    id,
    openedOn,
    opening,
    date,
    entries.filter((t) => t.kind !== "MATCHED").map((t) => [t.id, t.date, t.value, t.counted]),
  ]);
  return {
    date,
    balance,
    change: rupees(change),
    token,
    pending: entries.filter((t) => t.kind === "PENDING").length,
    entries: entries.map((t) => ({ ...t, value: rupees(t.value) })),
  };
}

export function lastCheck(a: Basis, rows: Movement[]) {
  if (!a.verifiedOn || a.verifiedBalance === null) return null;
  const check = reconcile(a, rows, a.verifiedOn);
  return {
    date: a.verifiedOn,
    balance: rupees(a.verifiedBalance),
    stale: check.token !== a.verifiedDigest || check.balance !== rupees(a.verifiedBalance),
  };
}

export function verify(a: Basis, rows: Movement[], input: z.infer<typeof verification>) {
  const check = reconcile(a, rows, input.date);
  if (a.verifiedOn && input.date < a.verifiedOn) throw new Invalid("Choose the last verified date or later");
  if (check.balance === null) throw new Invalid("Set an opening balance on or before this date");
  if (input.token !== check.token) throw new Invalid("Activity changed. Check the balance again.", 409);
  if (check.pending) throw new Invalid("Resolve pending payments first");
  if (input.balance !== check.balance) throw new Invalid("Balances differ. Check the payments first");
  return { date: check.date, balance: check.balance, stale: false };
}

export interface BankRow {
  date: string;
  amount: number;
  type: string;
  balance: number | null;
  reference: string;
  description: string;
}

// Use the complete file, including overlapping rows skipped on insert.
// Never reconstruct statement order from transaction IDs or import time.
export function bankRange(accountId: string, source: string, rows: BankRow[]) {
  if ((source !== "HDFC" && source !== "SBI") || rows.length < 2) return null;
  const cutoff = today();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.balance == null || row.date > cutoff) return null;
    const identity = row.reference.trim().toLowerCase() || [
      row.date,
      row.description.trim().toLowerCase().replace(/\s+/g, " "),
    ];
    const key = JSON.stringify([identity, row.type, row.amount]);
    if (seen.has(key)) return null;
    seen.add(key);
  }
  const delta = (row: BankRow) => (row.type === "CREDIT" ? row.amount : -row.amount);
  function ordered(list: BankRow[]) {
    const first = list[0],
      last = list[list.length - 1];
    const opening = first.balance! - delta(first);
    let running = opening,
      date = first.date;
    for (const r of list) {
      running += delta(r);
      if (r.date < date || running !== r.balance) return null;
      date = r.date;
    }
    if (Math.abs(opening) >= 1e14) return null;
    const id = digest([accountId, source, first.date, last.date, opening, running]);
    return {
      id,
      accountId,
      source,
      firstDay: first.date,
      lastDay: last.date,
      opening: rupees(opening),
      balance: rupees(running),
    };
  }
  const forward = ordered(rows),
    reverse = ordered([...rows].reverse());
  return forward && reverse ? null : (forward ?? reverse);
}
