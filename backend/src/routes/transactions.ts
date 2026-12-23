import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticate, type AuthRequest } from "../middleware/auth";
import { categorize, inferPaymentMode, learn, rulesFor } from "../services/categorization";
import { accountAllowed, classify, divide, entry, guard, splitSchema, treatment } from "../services/classify";
import {
  amount,
  categoryAllowed,
  dateKey,
  day,
  entryWhere,
  include,
  Invalid,
  label,
  optionalId,
  view,
  write,
} from "../services/ledger";
import prisma from "../utils/prisma";

const router = Router();
router.use(authenticate);
const orderBy = [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }] satisfies Array<Record<string, "desc">>;

router.get("/", async (req: AuthRequest, res) => {
  const where = entryWhere(req.userId!, req.query);
  const { page, limit } = z
    .object({
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    })
    .parse(req.query);
  const [rows, total] = await Promise.all([
    prisma.transaction.findMany({ where, include, orderBy, skip: (page - 1) * limit, take: limit }),
    prisma.transaction.count({ where }),
  ]);
  res.json({ transactions: rows.map(view), total, page, totalPages: Math.ceil(total / limit) });
});

function csv(value: string) {
  return '"' + value.replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""') + '"';
}
router.get("/export", async (req: AuthRequest, res) => {
  const personal = req.query.basis === "personal";
  const rows = await prisma.transaction.findMany({ where: entryWhere(req.userId!, req.query), include, orderBy });
  const header = personal
    ? "Date,Description,Category,Personal amount,Event ID"
    : "Date,Description,Amount,Type,Payment Mode,Category,Source,Account,Treatment,Reference,Personal amount";
  const body = rows.flatMap((row) => {
    const t = view(row);
    const start = [dateKey(t.date), csv(t.description)];
    if (personal)
      return t.categories
        .filter((c) => !req.query.category || c.category?.id === req.query.category)
        .map((c) => [...start, csv(c.category?.name ?? "Uncategorized"), c.amount.toFixed(2), t.id].join(","));
    return [
      [
        ...start,
        t.amount.toFixed(2),
        t.type,
        t.paymentMode,
        csv(t.isSplit ? t.splits.map((s) => s.category.name).join("; ") : (t.category?.name ?? "Uncategorized")),
        t.source,
        csv(t.account?.name ?? ""),
        t.kind,
        csv(t.reference ?? ""),
        t.personalAmount.toFixed(2),
      ].join(","),
    ];
  });
  res
    .attachment(personal ? "spending.csv" : "transactions.csv")
    .type("text/csv")
    .send([header, ...body].join("\r\n"));
});

const create = z.object({
  date: day,
  description: z.string().trim().min(1).max(500),
  amount,
  type: z.enum(["DEBIT", "CREDIT"]),
  paymentMode: z.enum(["UPI", "CASH", "CARD", "BANK"]).optional(),
  accountId: optionalId,
  categoryId: optionalId,
  app: optionalId,
  reference: optionalId,
  requestId: label.optional(),
  action: treatment.optional(),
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
        kind,
        hash,
        source: "MANUAL",
        paymentMode: data.paymentMode ?? inferPaymentMode(description),
      },
      include,
    });
    return data.action ? classify(db, created, data.action) : created;
  });
  res.status(201).json(view(t));
});

const patch = z.object({
  categoryId: z.string().nullable().optional(),
  learn: z.boolean().optional(),
  accountId: z.string().nullable().optional(),
  revision: z.number().int().positive().optional(),
  action: treatment.optional(),
  undo: z.boolean().optional(),
  scheduleId: z.string().nullable().optional(),
});
router.patch("/:id", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const input = patch.parse(req.body);
  const t = await write(userId, async (db) => {
    let row = await entry(db, userId, label.parse(req.params.id));
    if (input.revision !== undefined && input.revision !== row.revision)
      throw new Invalid("This payment changed. Refresh and try again.", 409);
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
    if (input.scheduleId !== undefined) {
      if (input.scheduleId && !(await db.schedule.findFirst({ where: { id: input.scheduleId, userId } })))
        throw new Invalid("Unknown schedule");
      row = await db.transaction.update({
        where: { id: row.id },
        data: { scheduleId: input.scheduleId, revision: { increment: 1 } },
        include,
      });
    }
    if (input.undo) {
      if (!row.previousKind) throw new Invalid("There is no match to undo");
      return classify(db, row, treatment.parse({ kind: row.previousKind }), row.accountId, true);
    }
    if (input.action) {
      const original = row.kind === "EXPENSE" || row.kind === "REFUND" || row.kind === "FRIEND";
      const sameShares =
        "claims" in input.action &&
        input.action.claims.length === row.claims.length &&
        new Set(input.action.claims.map((c) => c.person)).size === row.claims.length &&
        input.action.claims.every((c) =>
          row.claims.some((r) => r.person === c.person && Number(r.amount) === c.amount),
        );
      const sameFriend = input.action.kind === "FRIEND" && row.claims[0]?.person === input.action.person;
      const sameLink = input.action.kind !== "REFUND" || input.action.linkedId === row.linkedId;
      const sameReference = !("externalBill" in input.action) || row.externalBill === input.action.externalBill;
      // A category correction must not replace claim IDs or detach existing receipts.
      if (
        original &&
        row.kind === input.action.kind &&
        (sameShares || sameFriend) &&
        sameLink &&
        sameReference &&
        (input.accountId === undefined || input.accountId === row.accountId)
      )
        return row;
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
