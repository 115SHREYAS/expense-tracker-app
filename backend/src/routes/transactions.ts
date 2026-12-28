import { billGroup, create, patch, scheduleLink, unchanged } from "../services/actions";
import { exportCsv } from "../services/csv";
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticate, type AuthRequest } from "../middleware/auth";
import { categorize, inferPaymentMode, learn, rulesFor } from "../services/categorization";
import { accountAllowed, classify, divide, entry, guard, splitSchema, treatment } from "../services/classify";
import {
  categoryAllowed,
  entryWhere,
  searchTotals,
  include,
  Invalid,
  label,
  view,
  write,
} from "../services/ledger";
import prisma from "../utils/prisma";

const router = Router();
router.use(authenticate);
const orderBy = [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }] satisfies Array<
  Record<string, "desc">
>;

router.get("/", async (req: AuthRequest, res) => {
  const where = entryWhere(req.userId!, req.query);
  const { page, limit } = z
    .object({
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    })
    .parse(req.query);
  const [rows, totals] = await prisma.$transaction(
    async (db) => {
      const rows = await db.transaction.findMany({
        where,
        include,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      });
      return [rows, await searchTotals(db, where, req.query)] as const;
    },
    { isolationLevel: "RepeatableRead", timeout: 20000 },
  );
  const total = totals.count;
  res.json({ transactions: rows.map(view), total, totals, page, totalPages: Math.ceil(total / limit) });
});

router.get("/export", async (req: AuthRequest, res) => {
  const personal = req.query.basis === "personal";
  const rows = await prisma.transaction.findMany({
    where: entryWhere(req.userId!, req.query),
    include,
    orderBy,
  });
  res
    .attachment(personal ? "spending.csv" : "transactions.csv")
    .type("text/csv")
    .send(exportCsv(rows, personal, req.query.category));
});

router.post("/", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const data = create.parse(req.body);
  const hash = "manual:" + (data.requestId ?? randomUUID());
  const t = await write(userId, async (db) => {
    const existing = await db.transaction.findFirst({ where: { hash, userId }, include });
    if (existing) return existing;
    await categoryAllowed(db, userId, data.categoryId);
    await accountAllowed(db, userId, data.accountId);
    scheduleLink(data, { kind: data.type === "DEBIT" ? "EXPENSE" : "INCOME" });
    if (data.scheduleId && !(await db.schedule.findFirst({ where: { id: data.scheduleId, userId } })))
      throw new Invalid("Unknown schedule");
    const { date, description, type, amount, accountId, app, reference } = data;
    const categoryId = data.categoryId ?? categorize(description, await rulesFor(userId, db))?.categoryId;
    const kind =
      data.action?.kind === "FRIEND"
        ? "FRIEND"
        : data.action && ["SETTLEMENT", "TRANSFER", "REFUND"].includes(data.action.kind)
          ? "REVIEW"
          : type === "DEBIT"
            ? "EXPENSE"
            : "INCOME";
    const created = await db.transaction.create({
      data: {
        userId,
        date,
        description,
        type,
        amount,
        accountId,
        app,
        reference,
        categoryId,
        scheduleId: data.scheduleId,
        kind,
        hash,
        source: "MANUAL",
        paymentMode: data.paymentMode ?? inferPaymentMode(description),
      },
      include,
    });
    const groupId = billGroup(data);
    if (groupId) {
      if (!(await db.expenseGroup.findFirst({ where: { id: groupId, userId } })))
        throw new Invalid("Unknown group");
      await db.expenseGroupBill.create({ data: { transactionId: created.id, groupId } });
    }
    return data.action ? classify(db, created, data.action) : created;
  });
  res.status(201).json(view(t));
});

router.patch("/:id", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const input = patch.parse(req.body);
  const t = await write(userId, async (db) => {
    let row = await entry(db, userId, label.parse(req.params.id));
    if (input.revision !== undefined && input.revision !== row.revision)
      throw new Invalid("This payment changed. Refresh and try again.", 409);
    if (
      (input.app !== undefined && input.app !== row.app) ||
      (input.paymentMode !== undefined && input.paymentMode !== row.paymentMode)
    ) {
      row = await db.transaction.update({
        where: { id: row.id },
        data: { app: input.app, paymentMode: input.paymentMode, revision: { increment: 1 } },
        include,
      });
    }
    if (input.categoryId !== undefined && input.categoryId !== row.categoryId) {
      if (row.isSplit) throw new Invalid("Remove the category split first");
      await categoryAllowed(db, userId, input.categoryId);
      if (input.learn && input.categoryId) await learn(db, userId, row.description, input.categoryId);
      row = await db.transaction.update({
        where: { id: row.id },
        data: { categoryId: input.categoryId, revision: { increment: 1 } },
        include,
      });
    }
    const scheduleId = scheduleLink(input, row);
    if (scheduleId !== undefined) {
      if (scheduleId && !(await db.schedule.findFirst({ where: { id: scheduleId, userId } })))
        throw new Invalid("Unknown schedule");
      if (row.scheduleId && row.scheduleId !== scheduleId && row.related.length)
        await db.transaction.updateMany({
          where: { userId, kind: "MATCHED", linkedId: row.id, scheduleId: row.scheduleId },
          data: { scheduleId: null, revision: { increment: 1 } },
        });
      row = await db.transaction.update({
        where: { id: row.id },
        data: { scheduleId, revision: { increment: 1 } },
        include,
      });
    }
    const groupId = billGroup(input, row.claims.length);
    if (groupId !== undefined) {
      if (groupId && !(await db.expenseGroup.findFirst({ where: { id: groupId, userId } })))
        throw new Invalid("Unknown group");
      await db.expenseGroupBill.deleteMany({ where: { transactionId: row.id } });
      if (groupId) await db.expenseGroupBill.create({ data: { transactionId: row.id, groupId } });
      row = await db.transaction.update({
        where: { id: row.id },
        data: { revision: { increment: 1 } },
        include,
      });
    }
    if (input.undo) {
      if (!row.previousKind) throw new Invalid("There is no match to undo");
      return classify(db, row, treatment.parse({ kind: row.previousKind }), row.accountId, true);
    }
    if (input.action) {
      if (unchanged(row, input, input.action)) return row;
      return classify(db, row, input.action, input.accountId);
    }
    if (input.accountId !== undefined) {
      if (row.counterId || row.linkedId || row.related.length || row.kind === "FRIEND")
        throw new Invalid("Unlink the movement first");
      await accountAllowed(db, userId, input.accountId);
      return db.transaction.update({
        where: { id: row.id },
        data: { accountId: input.accountId, revision: { increment: 1 } },
        include,
      });
    }
    return row;
  });
  res.json(view(t));
});

router.post("/:id/split", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const splits = splitSchema.parse(req.body.splits);
  res.json(
    view(
      await write(userId, async (db) => {
        const t = await entry(db, userId, label.parse(req.params.id));
        if (req.body.revision !== undefined && req.body.revision !== t.revision)
          throw new Invalid("Refresh before dividing this share", 409);
        return divide(db, t, splits);
      }),
    ),
  );
});

router.delete("/:id/split", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const row = await write(userId, async (db) => {
    const t = await entry(db, userId, label.parse(req.params.id));
    if (!t.isSplit) throw new Invalid("This transaction has no category split");
    if (req.body?.revision !== undefined && req.body.revision !== t.revision)
      throw new Invalid("Refresh before removing this split", 409);
    return db.transaction.update({
      where: { id: t.id },
      data: { isSplit: false, splits: { deleteMany: {} }, revision: { increment: 1 } },
      include,
    });
  });
  res.json(view(row));
});

router.delete("/:id", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  await write(userId, async (db) => {
    const t = await entry(db, userId, label.parse(req.params.id));
    guard(t);
    if (t.contribution) throw new Invalid("Remove the goal contribution first");
    await db.transaction.delete({ where: { id: t.id } });
  });
  res.json({ success: true });
});
export default router;
