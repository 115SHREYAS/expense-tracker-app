import { Router } from "express";
import { z } from "zod";
import { authenticate, type AuthRequest } from "../middleware/auth";
import { budgets, paise, range, report, rupees, today } from "../services/ledger";

const router = Router();
router.use(authenticate);
router.get("/budget-status", async (req: AuthRequest, res) => {
  const [year, month] = today().split("-");
  res.json(
    await budgets(
      req.userId!,
      z.coerce
        .number()
        .int()
        .min(1900)
        .max(9999)
        .parse(req.query.year ?? year),
      z.coerce
        .number()
        .int()
        .min(1)
        .max(12)
        .parse(req.query.month ?? month),
    ),
  );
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
      const grouped = new Map<string, number>();
      for (const d of data.days) {
        const key = d.date.slice(0, 7);
        grouped.set(key, (grouped.get(key) ?? 0) + paise(d.amount));
      }
      res.json([...grouped].map(([date, n]) => ({ date, amount: rupees(n) })));
      break;
    }
    default:
      res.sendStatus(404);
  }
});
export default router;
