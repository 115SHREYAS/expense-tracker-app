import { Router } from "express";
import { authenticate, type AuthRequest } from "../middleware/auth";
import { startDay } from "../services/currentPlan";
import { amount, budgets, categoryAllowed, type Db, Invalid, label, write } from "../services/ledger";
import { budgetInput, budgetPeriod } from "../services/planning";

const router = Router();
router.use(authenticate);
const include = { category: { select: { id: true, name: true, icon: true } } };

router.get("/", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const cycle = budgetPeriod(req.query, await startDay(userId));
  res.json({ cycle, budgets: await budgets(userId, cycle) });
});

router.post("/", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const input = budgetInput.parse(req.body);
  const budget = await write(userId, async (db) => {
    await categoryAllowed(db, userId, input.categoryId);
    const day = await startDay(userId, db);
    if (input.startDay !== undefined && input.startDay !== day)
      throw new Invalid("Financial month changed. Refresh your budgets.", 409);
    return db.budget.create({ data: { ...input, userId, startDay: day }, include });
  });
  res.status(201).json({ ...budget, amount: Number(budget.amount) });
});

// The owner lock also serializes these edits against a change of start day.
async function activeBudget(db: Db, userId: string, id: string) {
  const where = { id, userId, startDay: await startDay(userId, db) };
  if (!(await db.budget.findFirst({ where, select: { id: true } })))
    throw new Invalid("Budget not found", 404);
  return where;
}
router.put("/:id", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const value = amount.parse(req.body?.amount);
  const updated = await write(userId, async (db) =>
    db.budget.update({
      where: await activeBudget(db, userId, label.parse(req.params.id)),
      data: { amount: value },
      include,
    }),
  );
  res.json({ ...updated, amount: Number(updated.amount) });
});

router.delete("/:id", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  await write(userId, async (db) =>
    db.budget.delete({ where: await activeBudget(db, userId, label.parse(req.params.id)) }),
  );
  res.json({ success: true });
});
export default router;
