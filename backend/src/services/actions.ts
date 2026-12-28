import { z } from "zod";
import {
  amount,
  day,
  dateKey,
  Invalid,
  label,
  open,
  optionalId,
  paise,
  personKey,
  receivable,
  sum,
  today,
  type Entry,
} from "./domain";
export const splitSchema = z
  .array(z.object({ categoryId: label, amount }))
  .min(2)
  .max(100);
const claims = z
  .array(z.object({ person: label, amount }))
  .max(100)
  .default([]);
const link = z.object({ linkedId: label });
export const treatment = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("EXPENSE"), claims, externalBill: optionalId }),
  z.object({ kind: z.literal("FRIEND"), person: label, externalBill: optionalId }),
  z.object({ kind: z.literal("INCOME") }),
  z.object({ kind: z.literal("REVIEW") }),
  z.object({ kind: z.literal("PENDING") }),
  z.object({ kind: z.literal("TRANSFER"), counterId: label, goalId: optionalId, pairId: optionalId }),
  z.object({
    kind: z.literal("SETTLEMENT"),
    allocations: z
      .array(z.object({ claimId: label, amount }))
      .min(1)
      .max(100),
  }),
  link.extend({ kind: z.literal("REFUND"), claims }),
  link.extend({ kind: z.literal("MATCHED") }),
]);
export type Action = z.infer<typeof treatment>;

export const create = z.object({
  date: day,
  description: z.string().trim().min(1).max(500),
  amount,
  type: z.enum(["DEBIT", "CREDIT"]),
  paymentMode: z.enum(["UPI", "CASH", "CARD", "BANK"]).optional(),
  accountId: optionalId,
  categoryId: optionalId,
  app: optionalId,
  reference: optionalId,
  groupId: label.optional(),
  scheduleId: label.optional(),
  requestId: label.optional(),
  action: treatment.optional(),
});

export const patch = z.object({
  app: z.string().trim().min(1).max(128).nullable().optional(),
  paymentMode: create.shape.paymentMode,
  categoryId: z.string().nullable().optional(),
  learn: z.boolean().optional(),
  accountId: z.string().nullable().optional(),
  revision: z.number().int().positive().optional(),
  action: treatment.optional(),
  undo: z.boolean().optional(),
  groupId: label.nullable().optional(),
  scheduleId: label.nullable().optional(),
});
const paysBill = (kind: string) => kind === "EXPENSE" || kind === "TRANSFER";

export function scheduleLink(
  input: z.infer<typeof patch>,
  { kind, previousKind, scheduleId }: { kind: string; previousKind?: string | null; scheduleId?: string | null },
) {
  const target = input.undo ? previousKind : (input.action?.kind ?? kind);
  if (input.scheduleId && (!target || !paysBill(target)))
    throw new Invalid("Only expenses and transfers can be linked to a recurring bill");
  // An implicit unlink must invalidate the same undo history as an explicit one.
  // Matching transfers the link instead, so keep it until the pair is validated.
  if (scheduleId && paysBill(kind) && target && target !== "MATCHED" && !paysBill(target)) return null;
  if (kind === "MATCHED") {
    if (!input.undo && input.action && target !== "MATCHED") return input.scheduleId ?? null;
    if (input.scheduleId !== undefined) throw new Invalid("Undo the match before changing the recurring bill");
  }
  return input.scheduleId;
}

// A forecast is tied to a calendar month. Never move it to another
// occurrence or overwrite a second bill just because the amounts match.
function pairedSchedule(posted: Entry, copy: Entry) {
  if (!copy.scheduleId || !paysBill(copy.kind)) return posted.scheduleId;
  const postedDate = dateKey(posted.date);
  const copyDate = dateKey(copy.date);
  const asOf = today();
  if (postedDate !== copyDate && (postedDate > asOf || copyDate > asOf))
    throw new Invalid("Wait until both payments have posted before matching this recurring bill.");
  if (
    postedDate.slice(0, 7) !== copyDate.slice(0, 7) ||
    (posted.scheduleId && posted.scheduleId !== copy.scheduleId)
  )
    throw new Invalid(
      "These payments cover different bills or months. Unlink the recurring bill before matching.",
    );
  if (posted.scheduleId && paysBill(posted.kind))
    throw new Invalid("Both payments already cover this bill. Unlink one before matching.");
  return copy.scheduleId;
}

// Removing all shares also removes the bill from its group. An omitted
// group on older clients preserves the association while shares remain.
export function billGroup(input: z.infer<typeof patch>, existingShares = 0) {
  const a = input.action;
  const shared =
    !input.undo && (a ? a.kind === "FRIEND" || ("claims" in a && a.claims.length > 0) : existingShares > 0);
  if (input.groupId && !shared) throw new Invalid("Only shared bills can belong to a group");
  return existingShares && !shared ? null : input.groupId;
}
export function guard(t: Entry, keepDuplicates = false) {
  // A duplicate describes the same movement, even if we later split or classify it.
  // Refunds and the opposite side of a transfer still depend on the original treatment.
  if (t.related.some((r) => !keepDuplicates || r.kind !== "MATCHED" || r.type !== t.type))
    throw new Invalid("Unlink matching entries and refunds first", 409);
  if (t.claims.some((c) => c.settlements.length))
    throw new Invalid("Undo repayments against this bill before changing its shares", 409);
}

export function unchanged(row: Entry, input: z.infer<typeof patch>, action: Action) {
  const original = row.kind === "EXPENSE" || row.kind === "REFUND" || row.kind === "FRIEND";
  const sameShares =
    "claims" in action &&
    action.claims.length === row.claims.length &&
    new Set(action.claims.map((c) => c.person)).size === row.claims.length &&
    action.claims.every((c) =>
      row.claims.some((r) => r.person === c.person && Number(r.amount) === c.amount),
    );
  const sameFriend = action.kind === "FRIEND" && row.claims[0]?.person === action.person;
  const sameLink = action.kind !== "REFUND" || action.linkedId === row.linkedId;
  const sameReference = !("externalBill" in action) || row.externalBill === action.externalBill;
  // A category correction must not replace claim IDs or detach existing receipts.
  return (
    original &&
    row.kind === action.kind &&
    (sameShares || sameFriend) &&
    sameLink &&
    sameReference &&
    (input.accountId === undefined || input.accountId === row.accountId)
  );
}
export function checkSplit(t: Entry, splits: z.infer<typeof splitSchema>, count: number) {
  if (!["EXPENSE", "REFUND", "FRIEND"].includes(t.kind))
    throw new Invalid("Only personal spending can be divided");
  if (count !== splits.length) throw new Invalid("Use distinct categories you own");
  const personal = paise(t.amount) - (t.kind === "FRIEND" ? 0 : sum(t.claims, (c) => paise(c.amount)));
  if (sum(splits, (s) => paise(s.amount)) !== personal)
    throw new Invalid("Divide exactly your personal share");
}
type Lookup = {
  account(id: string | null): Promise<void>;
  goal(id: string): Promise<unknown>;
  entry(id: string): Promise<Entry>;
  claims(ids: string[]): Promise<(Entry["claims"][number] & { transaction: Pick<Entry, "kind"> })[]>;
  refunds(
    linkedId: string,
    except: string,
  ): Promise<{ amount: Entry["amount"]; claims: Pick<Entry["claims"][number], "amount">[] }[]>;
};
export async function checkAction(
  lookup: Lookup,
  t: Entry,
  action: Action,
  accountId = t.accountId,
  undo = false,
) {
  guard(t, accountId === t.accountId && !["MATCHED", "PENDING", "FRIEND"].includes(action.kind));
  if (t.claims.length && t.kind !== action.kind) throw new Invalid("Remove the shared amounts first");
  const { userId, id } = t;
  const gross = paise(t.amount);
  const credit = t.type === "CREDIT";
  await lookup.account(accountId);
  if (
    (credit && ["EXPENSE", "FRIEND"].includes(action.kind)) ||
    (!credit && ["INCOME", "REFUND"].includes(action.kind))
  )
    throw new Invalid("The direction of this payment does not match the selected action");
  if ((t.kind === "FRIEND") !== (action.kind === "FRIEND"))
    throw new Invalid("A bill paid by someone else has no bank movement");
  if (t.isSplit && action.kind !== t.kind)
    throw new Invalid("Remove the category split before reclassifying this payment");
  const shares =
    action.kind === "FRIEND"
      ? [{ person: action.person, amount: Number(t.amount) }]
      : "claims" in action
        ? action.claims
        : [];
  if (new Set(shares.map((c) => personKey(c.person))).size !== shares.length)
    throw new Invalid("Each name must be unique");
  if (sum(shares, (c) => paise(c.amount)) > gross) throw new Invalid("Shares exceed the bill");
  if (t.isSplit && sum(shares, (c) => paise(c.amount)) !== sum(t.claims, (c) => paise(c.amount)))
    throw new Invalid("Remove the category split first, then divide your new share");
  let categoryId = t.categoryId;
  let scheduleId = paysBill(action.kind) ? t.scheduleId : null;
  let scheduleTarget: { id: string; scheduleId: string | null } | null = null;
  // A matched copy holds the old link only for undo. A later change on the
  // posted payment takes precedence, including an explicit unlink.
  if (undo && t.kind === "MATCHED" && t.linkedId && scheduleId) {
    const posted = await lookup.entry(t.linkedId);
    if (posted.scheduleId === scheduleId) scheduleTarget = { id: posted.id, scheduleId: null };
    else scheduleId = null;
  }
  let pair: Entry | null = null;
  if (action.kind === "TRANSFER") {
    if (!accountId || accountId === action.counterId) throw new Invalid("Select two different accounts");
    await lookup.account(action.counterId);
    if (action.pairId) {
      pair = await lookup.entry(action.pairId);
      checkPair(t, pair, action);
      scheduleId = pairedSchedule(t, pair);
    }
    if (action.goalId && !(await lookup.goal(action.goalId))) throw new Invalid("Unknown savings goal");
  }
  if (action.kind === "SETTLEMENT") {
    const items = action.allocations;
    const found = await lookup.claims(items.map((i) => i.claimId));
    if (found.length !== items.length) throw new Invalid("Use each open share once");
    let net = 0;
    for (const c of found) {
      const n = paise(items.find((i) => i.claimId === c.id)!.amount);
      const available =
        open(c) +
        sum(
          c.settlements.filter((s) => s.transactionId === id),
          (s) => paise(s.amount),
        );
      if (c.transactionId === id || n > available)
        throw new Invalid("This share is already settled or smaller than the amount", 409);
      net += n * (receivable(c.transaction.kind) ? 1 : -1);
    }
    if (net !== (credit ? gross : -gross))
      throw new Invalid("The net of the selected shares must equal the payment");
  }
  if ("linkedId" in action) {
    const original = await lookup.entry(action.linkedId);
    if (original.id === id) throw new Invalid("Choose another entry");
    if (action.kind === "REFUND") {
      if (original.kind !== "EXPENSE") throw new Invalid("Link a refund to the original expense");
      const refunds = await lookup.refunds(original.id, id);
      const refunded = sum(refunds, (r) => paise(r.amount));
      const personalReturned =
        refunded -
        sum(refunds, (r) => sum(r.claims, (c) => paise(c.amount))) +
        gross -
        sum(shares, (c) => paise(c.amount));
      const personal = paise(original.amount) - sum(original.claims, (c) => paise(c.amount));
      if (
        refunded + gross > paise(original.amount) ||
        personalReturned > personal ||
        refunded + gross - personalReturned > paise(original.amount) - personal
      )
        throw new Invalid("Check the original bill, your share and previous refunds");
      categoryId = original.isSplit ? t.categoryId : original.categoryId;
      if (original.isSplit && !categoryId) throw new Invalid("Choose the refunded category first");
    } else {
      const paired =
        original.kind === "TRANSFER" && original.counterId === accountId && original.type !== t.type;
      const duplicate = original.type === t.type && original.accountId === accountId;
      if (
        (!paired && !duplicate) ||
        gross !== paise(original.amount) ||
        ["PENDING", "MATCHED", "FRIEND"].includes(original.kind)
      )
        throw new Invalid("Choose the same payment or the other side of a transfer");
      if (t.kind === "MATCHED" && t.linkedId === original.id) scheduleId = t.scheduleId;
      else if (paysBill(original.kind) && pairedSchedule(original, t) !== original.scheduleId) {
        scheduleId = t.scheduleId;
        scheduleTarget = { id: original.id, scheduleId };
      }
    }
  }
  const previous = undo
    ? null
    : ["SETTLEMENT", "TRANSFER", "MATCHED", "REFUND"].includes(action.kind)
      ? (t.previousKind ?? t.kind)
      : null;

  return { shares, categoryId, previous, pair, scheduleId, scheduleTarget };
}
function checkPair(t: Entry, other: Entry, action: Extract<Action, { kind: "TRANSFER" }>) {
  const gross = paise(t.amount);
  if (
    other.type === t.type ||
    other.accountId !== action.counterId ||
    paise(other.amount) !== gross ||
    !["REVIEW", "PENDING", "EXPENSE", "INCOME"].includes(other.kind)
  )
    throw new Invalid("The other side of this transfer has changed. Check the account and amount.", 409);
  if (other.id === t.id || other.isSplit || other.claims.length)
    throw new Invalid("Unlink this payment before pairing");
  guard(other);
}
