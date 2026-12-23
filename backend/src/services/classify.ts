import { z } from "zod";
import {
  amount,
  include,
  Invalid,
  label,
  open,
  optionalId,
  paise,
  postings,
  receivable,
  sum,
  type Entry,
  type Db,
} from "./ledger";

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
type Action = z.infer<typeof treatment>;

export async function entry(db: Db, userId: string, id: string) {
  const t = await db.transaction.findFirst({ where: { id, userId }, include });
  if (!t) throw new Invalid("Transaction not found", 404);
  return t;
}

export async function accountAllowed(db: Db, userId: string, id: string | null) {
  if (id && !(await db.account.findFirst({ where: { id, userId } })))
    throw new Invalid("Choose one of your own accounts");
}

export function guard(t: Entry, keepDuplicates = false) {
  // A duplicate describes the same movement, even if we later split or classify it.
  // Refunds and the opposite side of a transfer still depend on the original treatment.
  if (t.related.some((r) => !keepDuplicates || r.kind !== "MATCHED" || r.type !== t.type))
    throw new Invalid("Unlink matching entries and refunds first", 409);
  if (t.claims.some((c) => c.settlements.length))
    throw new Invalid("Undo repayments against this bill before changing its shares", 409);
}

export async function divide(db: Db, t: Entry, splits: z.infer<typeof splitSchema>) {
  if (!["EXPENSE", "REFUND", "FRIEND"].includes(t.kind))
    throw new Invalid("Only personal spending can be divided");
  const ids = splits.map((s) => s.categoryId);
  const count = await db.category.count({ where: { scope: { in: ["system", t.userId] }, id: { in: ids } } });
  if (count !== ids.length) throw new Invalid("Use distinct categories you own");
  const personal = paise(t.amount) - (t.kind === "FRIEND" ? 0 : sum(t.claims, (c) => paise(c.amount)));
  if (sum(splits, (s) => paise(s.amount)) !== personal) throw new Invalid("Divide exactly your personal share");
  return db.transaction.update({
    where: { id: t.id },
    data: { revision: { increment: 1 }, isSplit: true, splits: { deleteMany: {}, create: splits } },
    include,
  });
}

export async function classify(db: Db, t: Entry, action: Action, accountId = t.accountId, undo = false) {
  guard(t, accountId === t.accountId && !["MATCHED", "PENDING", "FRIEND"].includes(action.kind));
  if (t.claims.length && t.kind !== action.kind) throw new Invalid("Remove the shared amounts first");
  const { userId, id } = t;
  const gross = paise(t.amount);
  const credit = t.type === "CREDIT";
  await accountAllowed(db, userId, accountId);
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
  if (new Set(shares.map((c) => c.person.toLocaleLowerCase())).size !== shares.length)
    throw new Invalid("Each name must be unique");
  if (sum(shares, (c) => paise(c.amount)) > gross) throw new Invalid("Shares exceed the bill");
  if (t.isSplit && sum(shares, (c) => paise(c.amount)) !== sum(t.claims, (c) => paise(c.amount)))
    throw new Invalid("Remove the category split first, then divide your new share");
  let categoryId = t.categoryId;
  if (action.kind === "TRANSFER") {
    if (!accountId || accountId === action.counterId) throw new Invalid("Select two different accounts");
    await accountAllowed(db, userId, action.counterId);
    if (action.goalId && !(await db.savingsGoal.findFirst({ where: { id: action.goalId, userId } })))
      throw new Invalid("Unknown savings goal");
  }
  if (action.kind === "SETTLEMENT") {
    const items = action.allocations;
    const found = await db.claim.findMany({
      where: { id: { in: items.map((i) => i.claimId) }, transaction: { userId } },
      include: { settlements: true, transaction: true },
    });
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
    const original = await entry(db, userId, action.linkedId);
    if (original.id === id) throw new Invalid("Choose another entry");
    if (action.kind === "REFUND") {
      if (original.kind !== "EXPENSE") throw new Invalid("Link a refund to the original expense");
      const refunds = await db.transaction.findMany({
        where: { userId, kind: "REFUND", linkedId: original.id, id: { not: id } },
        include: { claims: true },
      });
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
      const paired = original.kind === "TRANSFER" && original.counterId === accountId && original.type !== t.type;
      const duplicate = original.type === t.type && original.accountId === accountId;
      if (
        (!paired && !duplicate) ||
        gross !== paise(original.amount) ||
        ["PENDING", "MATCHED", "FRIEND"].includes(original.kind)
      )
        throw new Invalid("Choose the same payment or the other side of a transfer");
    }
  }
  if (t.contribution) await db.goalContribution.deleteMany({ where: { transactionId: id } });
  const previous = undo
    ? null
    : ["SETTLEMENT", "TRANSFER", "MATCHED", "REFUND"].includes(action.kind)
      ? (t.previousKind ?? t.kind)
      : null;
  const updated = await db.transaction.update({
    where: { id },
    data: {
      kind: action.kind,
      previousKind: previous,
      categoryId,
      accountId: action.kind === "FRIEND" ? null : accountId,
      linkedId: "linkedId" in action ? action.linkedId : null,
      externalBill: "externalBill" in action ? action.externalBill : null,
      counterId: action.kind === "TRANSFER" ? action.counterId : null,
      claims: { deleteMany: {}, create: shares },
      allocations: { deleteMany: {}, create: action.kind === "SETTLEMENT" ? action.allocations : [] },
      revision: { increment: 1 },
    },
    include,
  });
  if (action.kind === "TRANSFER" && action.goalId)
    await db.goalContribution.create({
      data: {
        goalId: action.goalId,
        transactionId: id,
        amount: t.amount,
        date: t.date,
        note: t.description,
      },
    });
  if (action.kind === "TRANSFER" && action.pairId) {
    const other = await entry(db, userId, action.pairId);
    if (
      other.type === t.type ||
      other.accountId !== action.counterId ||
      paise(other.amount) !== gross ||
      !["REVIEW", "PENDING", "EXPENSE", "INCOME"].includes(other.kind)
    )
      throw new Invalid("The other side of this transfer has changed. Check the account and amount.", 409);
    await classify(db, other, { kind: "MATCHED", linkedId: id });
  }
  postings(updated);
  return updated;
}
