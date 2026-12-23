import { Router } from "express";
import { z } from "zod";
import {
  amount,
  dateKey,
  Invalid,
  label,
  monthRange,
  paise,
  rupees,
  today,
  view,
} from "../src/services/domain";
import { entries, filter, period } from "./entries";
import { Ledger } from "./db";

export const reports = Router();
const month = z.coerce.number().int().min(1).max(12),
  year = z.coerce.number().int().min(1900).max(9999);
reports.get(["/budgets", "/analytics/budget-status"], async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const [y, m] = today().split("-");
  const budgets = req.path === "/budgets";
  const yy = year.parse(req.query.year ?? (budgets ? undefined : y)),
    mm = month.parse(req.query.month ?? (budgets ? undefined : m));
  const dates = monthRange(yy, mm);
  const rows = await l.rows<{
    id: string;
    categoryId: string;
    categoryName: string;
    categoryIcon: string;
    amount: number;
    spent: number;
  }>(
    `WITH totals AS (
   SELECT categoryId,SUM(value) spent FROM spending WHERE userId=? AND date>=? AND date<? GROUP BY categoryId)
   SELECT b.*,c.name categoryName,c.icon categoryIcon,coalesce(t.spent,0) spent FROM budgets b JOIN categories c ON b.categoryId=c.id
   LEFT JOIN totals t ON t.categoryId=b.categoryId WHERE b.userId=? AND b.year=? AND b.month=?`,
    l.user,
    dateKey(dates.gte),
    yy === 9999 && mm === 12 ? "9999-99-99" : dateKey(dates.lt),
    l.user,
    yy,
    mm,
  );
  const list = rows.map((b) => ({
    ...b,
    category: { id: b.categoryId, name: b.categoryName, icon: b.categoryIcon },
    amount: rupees(b.amount),
    budgetAmount: rupees(b.amount),
    spent: rupees(b.spent),
    budgetId: b.id,
    percentage: Math.round((b.spent * 100) / b.amount),
    status: b.spent >= b.amount ? "over" : b.spent >= b.amount * 0.8 ? "warning" : "under",
  }));
  res.json(budgets ? { budgets: list } : list);
});
reports.post("/budgets", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    d = z.object({ month, year, amount, categoryId: label }).parse(req.body),
    id = crypto.randomUUID();
  await l.category(d.categoryId);
  await l
    .sql(
      "INSERT INTO budgets(id,userId,categoryId,amount,month,year) VALUES(?,?,?,?,?,?)",
      id,
      l.user,
      d.categoryId,
      paise(d.amount),
      d.month,
      d.year,
    )
    .run();
  res.status(201).json({ id, ...d });
});
reports.put("/budgets/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    value = amount.parse(req.body?.amount);
  const row = await l.one(
    "UPDATE budgets SET amount=? WHERE userId=? AND id=? RETURNING *",
    paise(value),
    l.user,
    label.parse(req.params.id),
  );
  if (!row) throw new Invalid("Budget not found", 404);
  res.json({ ...row, amount: value });
});
reports.delete("/budgets/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  if (
    !(await l.one(
      "DELETE FROM budgets WHERE userId=? AND id=? RETURNING id",
      l.user,
      label.parse(req.params.id),
    ))
  )
    throw new Invalid("Budget not found", 404);
  res.json({ success: true });
});
reports.get("/analytics/:metric", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    metric = req.params.metric;
  const args = [l.user, ...period(req.query)],
    where = "userId=? AND date>=? AND date<?";
  const summary = () =>
    l.one(
      `SELECT COUNT(*) transactionCount,COALESCE(SUM(kind='REVIEW'),0) review,COALESCE(SUM(kind='PENDING'),0) pending,
   COALESCE(SUM(CASE WHEN kind='INCOME' THEN amount ELSE 0 END),0)/100.0 totalIncome,
   (SELECT coalesce(SUM(value),0)/100.0 FROM spending WHERE ${where}) totalExpense,
   (SELECT coalesce(SUM(value),0)/100.0 FROM movements WHERE ${where} AND accountId IN (SELECT id FROM accounts WHERE userId=? AND type='BANK')) bankChange
   FROM transactions WHERE ${where}`,
      ...args,
      ...args,
      l.user,
      ...args,
    );
  const categories = () =>
    l.rows(
      `SELECT s.categoryId,COALESCE(c.name,'Uncategorized') categoryName,COALESCE(c.icon,'tag') categoryIcon,SUM(s.value)/100.0 total,COUNT(*) count
   FROM spending s LEFT JOIN categories c ON s.categoryId=c.id WHERE ${where} AND s.value<>0 GROUP BY s.categoryId ORDER BY total DESC`,
      ...args,
    );
  const modes = () =>
    l.rows(
      `SELECT paymentMode,SUM(value)/100.0 total,COUNT(DISTINCT id) count FROM spending WHERE ${where} AND value<>0 GROUP BY paymentMode`,
      ...args,
    );
  const days = () =>
    l.rows(
      `SELECT substr(date,1,?) date,SUM(value)/100.0 amount FROM spending WHERE ${where} AND value<>0 GROUP BY 1 ORDER BY 1`,
      metric === "over-time" && req.query.groupBy === "month" ? 7 : 10,
      ...args,
    );
  switch (metric) {
    case "summary":
      res.json(await summary());
      return;
    case "by-category":
      res.json(await categories());
      return;
    case "by-payment-mode":
      res.json(await modes());
      return;
    case "over-time":
      res.json(await days());
      return;
    case "overview": {
      const f = filter({ startDate: req.query.startDate, endDate: req.query.endDate });
      f.where += " AND t.kind!='MATCHED'";
      const [s, c, m, d, recent] = await Promise.all([
        summary(),
        categories(),
        modes(),
        days(),
        entries(l, f, 5),
      ]);
      res.json({ summary: s, categories: c, modes: m, days: d, recent: recent.map(view) });
      return;
    }
    default:
      res.sendStatus(404);
  }
});
