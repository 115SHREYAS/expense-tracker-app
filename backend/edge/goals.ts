import { Router } from "express";
import { z } from "zod";
import { amount, day, Invalid, label, paise, rupees, today, dateKey } from "../src/services/domain";
import { Ledger } from "./db";

export const goals = Router();
const uuid = () => crypto.randomUUID();
goals.get("/categories", async (_, res) => {
  const l: Ledger = res.locals.ledger;
  res.json(await l.rows("SELECT * FROM categories WHERE scope IN ('system',?) ORDER BY name", l.user));
});
goals.post("/categories", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    d = z.object({ name: label, icon: label.default("tag") }).parse(req.body);
  res
    .status(201)
    .json(
      await l.one(
        "INSERT INTO categories(id,name,icon,scope,isCustom) VALUES(?,?,?,?,1) RETURNING *",
        uuid(),
        d.name,
        d.icon,
        l.user,
      ),
    );
});
const schema = z.object({
  name: z.string().trim().min(1).max(80),
  targetAmount: amount,
  targetDate: z.iso.date().nullish(),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .default("#c65c1b"),
});
async function list(l: Ledger, key?: string) {
  const rows = await l.rows<{ id: string; targetAmount: number; saved: number; contributions: string }>(
    `SELECT g.*,
 (SELECT coalesce(SUM(amount),0) FROM goal_contributions WHERE goalId=g.id) saved,
 (SELECT json_group_array(json_object('id',id,'date',date,'note',note,'amount',amount/100.0,'goalId',goalId,'transactionId',transactionId)) FROM
 (SELECT * FROM goal_contributions WHERE goalId=g.id ORDER BY date DESC)) contributions
 FROM savings_goals g WHERE userId=? AND (? IS NULL OR id=?) ORDER BY createdAt DESC`,
    l.user,
    key ?? null,
    key ?? null,
  );
  return rows.map(({ saved, ...g }) => ({
    ...g,
    contributions: JSON.parse(g.contributions),
    savedAmount: rupees(saved),
    remainingAmount: rupees(Math.max(0, g.targetAmount - saved)),
    targetAmount: rupees(g.targetAmount),
    progress: Math.min(100, Math.round((saved * 100) / g.targetAmount)),
  }));
}
const missing = () => new Invalid("Goal not found", 404);
goals.get("/goals", async (_, res) => {
  res.json({ goals: await list(res.locals.ledger) });
});
goals.post("/goals", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = uuid(),
    d = schema.parse(req.body);
  await l
    .sql(
      "INSERT INTO savings_goals(id,userId,name,targetAmount,targetDate,color) VALUES(?,?,?,?,?,?)",
      id,
      l.user,
      d.name,
      paise(d.targetAmount),
      d.targetDate ?? null,
      d.color,
    )
    .run();
  res.status(201).json((await list(l, id))[0]);
});
goals.put("/goals/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id),
    d = schema.parse(req.body);
  if (
    !(await l.one(
      "UPDATE savings_goals SET name=?,targetAmount=?,targetDate=?,color=? WHERE userId=? AND id=? RETURNING id",
      d.name,
      paise(d.targetAmount),
      d.targetDate ?? null,
      d.color,
      l.user,
      id,
    ))
  )
    throw missing();
  res.json((await list(l, id))[0]);
});
goals.post("/goals/:id/contributions", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id);
  const d = z
    .object({ amount, note: z.string().trim().max(160).nullish(), date: day.optional() })
    .parse(req.body);
  if (
    !(await l.one(
      "INSERT INTO goal_contributions(id,goalId,amount,note,date) SELECT ?,id,?,?,? FROM savings_goals WHERE userId=? AND id=? RETURNING id",
      uuid(),
      paise(d.amount),
      d.note || null,
      d.date ? dateKey(d.date) : today(),
      l.user,
      id,
    ))
  )
    throw missing();
  res.status(201).json((await list(l, id))[0]);
});
goals.delete("/goals/:id/contributions/:contributionId", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  await l.change(async (q) => {
    const key = label.parse(req.params.contributionId);
    if (
      !(await l.one(
        "SELECT c.id FROM goal_contributions c JOIN savings_goals g ON g.id=c.goalId WHERE g.userId=? AND g.id=? AND c.id=?",
        l.user,
        label.parse(req.params.id),
        key,
      ))
    )
      throw new Invalid("Contribution not found", 404);
    q(l.sql("DELETE FROM goal_contributions WHERE id=?", key));
  });
  res.json({ success: true });
});
goals.delete("/goals/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    key = label.parse(req.params.id);
  await l.change(async (q) => {
    if (!(await l.owns("savings_goals", key))) throw missing();
    q(l.sql("DELETE FROM savings_goals WHERE userId=? AND id=?", l.user, key));
  });
  res.json({ success: true });
});
