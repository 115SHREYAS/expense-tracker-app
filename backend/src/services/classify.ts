import type { z } from "zod";
import { include, Invalid, postings, type Entry, type Db } from "./ledger";
import { checkAction, checkSplit, type Action, splitSchema } from "./actions";
export { guard, splitSchema, treatment } from "./actions";
export async function entry(db: Db, userId: string, id: string) {
  const t = await db.transaction.findFirst({ where: { id, userId }, include });
  if (!t) throw new Invalid("Transaction not found", 404);
  return t;
}

export async function accountAllowed(db: Db, userId: string, id: string | null) {
  if (id && !(await db.account.findFirst({ where: { id, userId } })))
    throw new Invalid("Choose one of your own accounts");
}

export async function divide(db: Db, t: Entry, splits: z.infer<typeof splitSchema>) {
  const ids = splits.map((s) => s.categoryId);
  const count = await db.category.count({ where: { scope: { in: ["system", t.userId] }, id: { in: ids } } });
  checkSplit(t, splits, count);
  return db.transaction.update({
    where: { id: t.id },
    data: { revision: { increment: 1 }, isSplit: true, splits: { deleteMany: {}, create: splits } },
    include,
  });
}

export async function classify(db: Db, t: Entry, action: Action, accountId = t.accountId, undo = false) {
  const { userId, id } = t;
  const { shares, categoryId, previous, pair, scheduleId, scheduleTarget } = await checkAction(
    {
      account: (id) => accountAllowed(db, userId, id),
      goal: (id) => db.savingsGoal.findFirst({ where: { id, userId } }),
      entry: (id) => entry(db, userId, id),
      claims: (ids) =>
        db.claim.findMany({
          where: { id: { in: ids }, transaction: { userId } },
          include: { settlements: true, transaction: true },
        }),
      refunds: (linkedId, except) =>
        db.transaction.findMany({
          where: { userId, kind: "REFUND", linkedId, id: { not: except } },
          include: { claims: true },
        }),
    },
    t,
    action,
    accountId,
    undo,
  );
  if (t.contribution) await db.goalContribution.deleteMany({ where: { transactionId: id } });
  const updated = await db.transaction.update({
    where: { id },
    data: {
      kind: action.kind,
      scheduleId,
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
  if (scheduleTarget)
    await db.transaction.update({
      where: { id: scheduleTarget.id, userId },
      data: { scheduleId: scheduleTarget.scheduleId, revision: { increment: 1 } },
    });
  if (pair)
    await db.transaction.update({
      where: { id: pair.id, userId },
      data: {
        kind: "MATCHED",
        scheduleId: pair.kind === "EXPENSE" ? pair.scheduleId : null,
        previousKind: pair.kind,
        linkedId: id,
        revision: { increment: 1 },
      },
    });
  postings(updated);
  return updated;
}
