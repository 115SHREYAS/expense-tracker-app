import { Router } from "express";
import { z } from "zod";
import { authenticate, type AuthRequest } from "../middleware/auth";
import {
  type Db,
  write,
  amount,
  dateKey,
  day,
  decimal,
  friendInput,
  groupInput,
  groupView,
  include,
  Invalid,
  label,
  open,
  paise,
  postings,
  receivable,
  rupees,
  sum,
  today,
} from "../services/ledger";
import { accountAllowed } from "../services/classify";
import prisma from "../utils/prisma";
import type { Account, Transaction } from "../generated/prisma/client";
import { checkDate, lastCheck, reconcile, verification, verify } from "../services/reconciliation";

function basis(a: Account) {
  return {
    ...a,
    opening: a.opening === null ? null : paise(a.opening),
    openedOn: a.openedOn && dateKey(a.openedOn),
    verifiedOn: a.verifiedOn && dateKey(a.verifiedOn),
    verifiedBalance: a.verifiedBalance === null ? null : paise(a.verifiedBalance),
  };
}
function movement(t: Transaction) {
  return {
    id: t.id,
    date: dateKey(t.date),
    amount: paise(t.amount),
    type: t.type,
    kind: t.kind,
    accountId: t.accountId,
    counterId: t.counterId,
    description: t.description,
  };
}
async function loadCheck(db: Db, userId: string, id: string, date: string) {
  const account = await db.account.findFirst({ where: { id, userId } });
  if (!account) throw new Invalid("Choose one of your accounts");
  const rows = await db.transaction.findMany({
    where: {
      userId,
      OR: [{ accountId: id }, { counterId: id }],
      date: { lt: new Date(Date.parse(date) + 86400000) },
    },
  });
  return { account: basis(account), rows: rows.map(movement) };
}

const router = Router();
router.use(authenticate);

router.get("/", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const date = today();
  const now = day.parse(date);
  const [accounts, rows, schedules, goals, friends, groups] = await Promise.all([
    prisma.account.findMany({
      where: { userId },
      include: { statements: { orderBy: { closing: "desc" } }, ranges: { orderBy: { lastDay: "desc" } } },
      orderBy: { name: "asc" },
    }),
    prisma.transaction.findMany({
      where: {
        userId,
        OR: [{ accountId: { not: null } }, { claims: { some: {} } }, { scheduleId: { not: null } }],
      },
      include: { ...include, groupBill: true },
      orderBy: { date: "asc" },
    }),
    prisma.schedule.findMany({ where: { userId }, orderBy: { start: "asc" } }),
    prisma.savingsGoal.findMany({ where: { userId }, select: { id: true, name: true } }),
    prisma.friend.findMany({
      where: { userId },
      select: { id: true, name: true },
      orderBy: { nameKey: "asc" },
    }),
    prisma.expenseGroup.findMany({ where: { userId }, orderBy: { nameKey: "asc" } }),
  ]);
  const claims = rows.flatMap((t) =>
    t.claims.map((c) => ({
      id: c.id,
      person: c.person,
      amount: Number(c.amount),
      remaining: rupees(open(c)),
      billId: t.id,
      groupId: t.groupBill?.groupId ?? null,
      bill: t.description,
      date: t.date,
      receivable: receivable(t.kind),
      externalBill: t.externalBill,
      receipts: c.settlements.map((s) => ({ id: s.transactionId, amount: Number(s.amount) })),
    })),
  );
  const movements = rows
    .filter((t) => dateKey(t.date) <= date)
    .flatMap((t) =>
      postings(t)
        .filter((l) => l.kind === "account")
        .map((l) => ({ id: l.id, kind: t.kind, date: t.date, value: l.value })),
    );
  const history = accounts.some((a) => a.verifiedOn) ? rows.map(movement) : [];
  const balances = accounts.map((a) => {
    const liability = a.type === "CARD" || a.type === "LOAN";
    const lines = movements.filter((l) => l.id === a.id);
    const change =
      sum(
        lines.filter((l) => !a.openedOn || l.date >= a.openedOn),
        (l) => l.value,
      ) * (liability ? -1 : 1);
    const statements = a.statements.map((s, i) => {
      const period = lines.filter(
        (l) => l.date > s.closing && (i === 0 || l.date <= a.statements[i - 1].closing),
      );
      const paid = sum(
        period.filter((l) => l.kind === "TRANSFER" && l.value > 0),
        (l) => l.value,
      );
      const unbilled = -sum(
        period.filter((l) => l.kind !== "TRANSFER" || l.value < 0),
        (l) => l.value,
      );
      return {
        ...s,
        total: Number(s.total),
        minimum: Number(s.minimum),
        paid: rupees(paid),
        unbilled: rupees(unbilled),
        remaining: rupees(Math.max(0, paise(s.total) - paid)),
        outstanding: rupees(paise(s.total) + unbilled - paid),
      };
    });
    return {
      id: a.id,
      type: a.type,
      name: a.name,
      openedOn: a.openedOn,
      verified: lastCheck(basis(a), history),
      ranges: a.ranges.map((r) => ({
        ...r,
        firstDay: dateKey(r.firstDay),
        lastDay: dateKey(r.lastDay),
        opening: Number(r.opening),
        balance: Number(r.balance),
      })),
      statements,
      change: rupees(change),
      opening: a.opening?.toNumber() ?? null,
      balance: a.opening === null ? null : rupees(paise(a.opening) + change),
    };
  });
  const planned = schedules.map((s) => {
    const start = s.start;
    const current =
      (now.getUTCFullYear() - start.getUTCFullYear()) * 12 + now.getUTCMonth() - start.getUTCMonth();
    const matched = new Set(
      rows
        .filter((r) => r.scheduleId === s.id && ["EXPENSE", "TRANSFER"].includes(r.kind))
        .map((r) => dateKey(r.date).slice(0, 7)),
    );
    let next: Date | null = null;
    const firstMonth = Math.max(0, current);
    for (let i = firstMonth; i < (s.months ?? firstMonth + matched.size + 1); i++) {
      const y = start.getUTCFullYear(),
        m = start.getUTCMonth() + i;
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const due = new Date(Date.UTC(y, m, Math.min(last, start.getUTCDate())));
      if (!matched.has(dateKey(due).slice(0, 7))) {
        next = due;
        break;
      }
    }
    return { ...s, amount: Number(s.amount), next };
  });
  res.json({
    accounts: balances,
    friends,
    groups: groups.map(groupView),
    claims,
    schedules: planned,
    goals,
    toCollect: rupees(
      sum(
        claims.filter((c) => c.receivable),
        (c) => paise(c.remaining),
      ),
    ),
    toPay: rupees(
      sum(
        claims.filter((c) => !c.receivable),
        (c) => paise(c.remaining),
      ),
    ),
    unassigned: await prisma.transaction.count({
      where: { userId, accountId: null, kind: { notIn: ["FRIEND", "MATCHED"] } },
    }),
  });
});

router.post("/groups", async (req: AuthRequest, res) => {
  const group = await prisma.expenseGroup.create({
    data: { userId: req.userId!, ...groupInput.parse(req.body) },
  });
  res.status(201).json(groupView(group));
});
router.put("/groups/:id", async (req: AuthRequest, res) => {
  const id = label.parse(req.params.id),
    data = groupInput.parse(req.body);
  const { count } = await prisma.expenseGroup.updateMany({ where: { id, userId: req.userId! }, data });
  if (!count) throw new Invalid("Group not found", 404);
  res.json(groupView({ id, ...data }));
});
router.delete("/groups/:id", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const { count } = await write(userId, (db) =>
    db.expenseGroup.deleteMany({ where: { id: label.parse(req.params.id), userId } }),
  );
  if (!count) throw new Invalid("Group not found", 404);
  res.sendStatus(204);
});

router.post("/friends", async (req: AuthRequest, res) => {
  const friend = await prisma.friend.create({
    data: { userId: req.userId!, ...friendInput.parse(req.body) },
    select: { id: true, name: true },
  });
  res.status(201).json(friend);
});
router.delete("/friends/:id", async (req: AuthRequest, res) => {
  const { count } = await prisma.friend.deleteMany({
    where: { userId: req.userId!, id: label.parse(req.params.id) },
  });
  if (!count) throw new Invalid("Friend not found", 404);
  res.sendStatus(204);
});

const account = z.object({
  name: label,
  type: z.enum(["BANK", "CARD", "CASH", "WALLET", "INVESTMENT", "LOAN"]),
  opening: decimal.nullable().optional(),
  openedOn: day.nullable().optional(),
});
router.post("/accounts", async (req: AuthRequest, res) => {
  const data = account.parse(req.body);
  if ((data.opening == null) != (data.openedOn == null))
    throw new Invalid("Enter both opening balance and date, or leave both blank");
  if (data.openedOn && dateKey(data.openedOn) > today())
    throw new Invalid("Opening date cannot be in the future");
  res.status(201).json(await prisma.account.create({ data: { ...data, userId: req.userId! } }));
});
router.put("/accounts/:id", async (req: AuthRequest, res) => {
  const id = label.parse(req.params.id);
  await accountAllowed(prisma, req.userId!, id);
  const data = z.object({ name: label, opening: decimal, openedOn: day }).parse(req.body);
  if (dateKey(data.openedOn) > today()) throw new Invalid("Opening date cannot be in the future");
  res.json(await write(req.userId!, (db) => db.account.update({ where: { id }, data })));
});
router.get("/accounts/:id/reconcile", async (req: AuthRequest, res) => {
  const date = checkDate.parse(req.query.date);
  const { account, rows } = await loadCheck(prisma, req.userId!, label.parse(req.params.id), date);
  res.json(reconcile(account, rows, date));
});
router.post("/accounts/:id/reconcile", async (req: AuthRequest, res) => {
  const userId = req.userId!,
    id = label.parse(req.params.id),
    input = verification.parse(req.body);
  res.json(
    await write(userId, async (db) => {
      const { account, rows } = await loadCheck(db, userId, id, input.date);
      const result = verify(account, rows, input);
      await db.account.update({
        where: { id },
        data: {
          verifiedOn: day.parse(input.date),
          verifiedBalance: input.balance,
          verifiedDigest: input.token,
        },
      });
      return result;
    }),
  );
});
router.post("/statements", async (req: AuthRequest, res) => {
  const data = z
    .object({ accountId: label, closing: day, due: day, total: decimal, minimum: decimal })
    .parse(req.body);
  if (
    data.total < 0 ||
    data.minimum < 0 ||
    data.minimum > data.total ||
    data.due < data.closing ||
    dateKey(data.closing) > today()
  )
    throw new Invalid("Check statement dates, minimum and total due");
  const { accountId, closing } = data;
  if (!(await prisma.account.findFirst({ where: { userId: req.userId!, id: accountId, type: "CARD" } })))
    throw new Invalid("Select your credit card");
  res.json(
    await prisma.cardStatement.upsert({
      where: { accountId_closing: { accountId, closing } },
      update: data,
      create: data,
    }),
  );
});
router.post("/schedules", async (req: AuthRequest, res) => {
  const data = z
    .object({ name: label, amount, start: day, months: z.coerce.number().int().min(1).max(600).nullable() })
    .parse(req.body);
  res.status(201).json(await prisma.schedule.create({ data: { ...data, userId: req.userId! } }));
});
router.delete("/schedules/:id", async (req: AuthRequest, res) => {
  await prisma.schedule.deleteMany({ where: { id: label.parse(req.params.id), userId: req.userId! } });
  res.sendStatus(204);
});
export default router;
