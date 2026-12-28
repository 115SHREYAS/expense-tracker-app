import { Router } from "express";
import { authenticate, type AuthRequest } from "../middleware/auth";
import { budgets, paise, range, report, rupees, today } from "../services/ledger";

import { currentPlan, startDay } from "../services/currentPlan";
import { cycleFor, groupCycles } from "../services/cycle";
import { settings, budgetPeriod } from "../services/planning";
import prisma from "../utils/prisma";
const router = Router();
router.use(authenticate);
router.get("/planning", async (req: AuthRequest, res) => {
  const userId = req.userId!;
  const [plan, history] = await Promise.all([
    currentPlan(userId),
    prisma.budget.findMany({
      where: { userId },
      select: { startDay: true },
      distinct: ["startDay"],
      orderBy: { startDay: "asc" },
    }),
  ]);
  res.json({ ...plan, budgetDays: history.map((b) => b.startDay) });
});
router.put("/planning", async (req: AuthRequest, res) => {
  const data = settings.parse(req.body);
  await prisma.user.update({ where: { id: req.userId! }, data });
  res.json({ cycle: cycleFor(today(), data.startDay) });
});
router.get("/budget-status", async (req: AuthRequest, res) => {
  const cycle = budgetPeriod(req.query, await startDay(req.userId!), true);
  res.json(await budgets(req.userId!, cycle));
});
router.get("/:metric", async (req: AuthRequest, res) => {
  const data = await report(req.userId!, range(req.query));
  switch (req.params.metric) {
    case "overview":
      res.json(data);
      break;
    case "summary":
      res.json(data.summary);
      break;
    case "by-category":
      res.json(data.categories);
      break;
    case "by-payment-mode":
      res.json(data.modes);
      break;
    case "over-time": {
      if (req.query.groupBy !== "month") {
        res.json(data.days);
        break;
      }
      const grouped = groupCycles(
        data.days.map((d) => ({ date: d.date, value: paise(d.amount) })),
        await startDay(req.userId!),
      );
      res.json(
        grouped.map(({ period, value }) => ({
          date: period.startDate.slice(0, 7),
          cycle: period,
          amount: rupees(value),
        })),
      );
      break;
    }
    default:
      res.sendStatus(404);
  }
});
export default router;
