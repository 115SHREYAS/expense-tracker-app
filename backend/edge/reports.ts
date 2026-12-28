import { Router } from "express";
import { amount, Invalid, label, paise, rupees, today, view } from "../src/services/domain";
import { entries, filter, period } from "./entries";
import { Ledger } from "./db";

import { currentPlan, startDay } from "./planning";
import { budgetPace, cycleFor, groupCycles } from "../src/services/cycle";
import { settings, budgetPeriod, budgetInput } from "../src/services/planning";

export const reports = Router();
reports.get("/analytics/planning", async (_, res) => {
  const l: Ledger = res.locals.ledger;
  const [plan, history] = await Promise.all([
    currentPlan(l),
    l.rows<{ startDay: number }>(
      "SELECT DISTINCT startDay FROM budgets WHERE userId=? ORDER BY startDay",
      l.user,
    ),
  ]);
  res.json({ ...plan, budgetDays: history.map((b) => b.startDay) });
});
reports.put("/analytics/planning", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const { startDay } = settings.parse(req.body);
  await l.sql("UPDATE users SET startDay=?,version=version+1 WHERE id=?", startDay, l.user).run();
  res.json({ cycle: cycleFor(today(), startDay) });
});
reports.get(["/budgets", "/analytics/budget-status"], async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const asOf = today();
  const budgets = req.path === "/budgets";
  const cycle = budgetPeriod(req.query, await startDay(l), !budgets, asOf);
  const { project } = budgetPace(cycle, asOf);
  const rows = await l.rows<{
    id: string;
    categoryId: string;
    categoryName: string;
    categoryIcon: string;
    amount: number;
    spent: number;
    actual: number;
  }>(
    `WITH totals AS (
   SELECT categoryId,SUM(value) spent,SUM(value) FILTER (WHERE date<=?) actual FROM spending WHERE userId=? AND date>=? AND date<? GROUP BY categoryId)
   SELECT b.*,c.name categoryName,c.icon categoryIcon,coalesce(t.spent,0) spent,coalesce(t.actual,0) actual FROM budgets b JOIN categories c ON b.categoryId=c.id
   LEFT JOIN totals t ON t.categoryId=b.categoryId WHERE b.userId=? AND b.year=? AND b.month=? AND b.startDay=?`,
    asOf,
    l.user,
    ...period(cycle),
    l.user,
    cycle.year,
    cycle.month,
    cycle.startDay,
  );
  const list = rows.map(({ actual, ...b }) => ({
    projectedPaise: project(actual),
    ...b,
    cycle,
    category: { id: b.categoryId, name: b.categoryName, icon: b.categoryIcon },
    amount: rupees(b.amount),
    budgetAmount: rupees(b.amount),
    spent: rupees(b.spent),
    budgetId: b.id,
    percentage: Math.round((b.spent * 100) / b.amount),
    status: b.spent >= b.amount ? "over" : b.spent >= b.amount * 0.8 ? "warning" : "under",
  }));
  res.json(budgets ? { budgets: list, cycle } : list);
});
reports.post("/budgets", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    d = budgetInput.parse(req.body),
    id = crypto.randomUUID();
  await l.category(d.categoryId);
  const row = await l.one<{ startDay: number }>(
    "INSERT INTO budgets(id,userId,categoryId,amount,month,year,startDay) SELECT ?,id,?,?,?,?,startDay FROM users WHERE id=? AND startDay=coalesce(?,startDay) RETURNING startDay",
    id,
    d.categoryId,
    paise(d.amount),
    d.month,
    d.year,
    l.user,
    d.startDay ?? null,
  );
  if (!row) throw new Invalid("Financial month changed. Refresh your budgets.", 409);
  res.status(201).json({ id, ...d, startDay: row.startDay });
});
reports.put("/budgets/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    value = amount.parse(req.body?.amount);
  const row = await l.one(
    "UPDATE budgets SET amount=? WHERE userId=? AND id=? AND startDay=(SELECT startDay FROM users WHERE id=budgets.userId) RETURNING *",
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
      "DELETE FROM budgets WHERE userId=? AND id=? AND startDay=(SELECT startDay FROM users WHERE id=budgets.userId) RETURNING id",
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
  const days = async () => {
    const rows = await l.rows<{ date: string; value: number }>(
      `SELECT date,SUM(value) value FROM spending WHERE ${where} AND value<>0 GROUP BY 1 ORDER BY 1`,
      ...args,
    );
    if (metric === "over-time" && req.query.groupBy === "month")
      return groupCycles(rows, await startDay(l)).map(({ period, value }) => ({
        date: period.startDate.slice(0, 7),
        cycle: period,
        amount: rupees(value),
      }));
    return rows.map(({ date, value }) => ({ date, amount: rupees(value) }));
  };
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
