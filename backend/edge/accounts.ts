import { Router } from "express";
import { z } from "zod";
import {
  amount,
  decimal,
  friendInput,
  groupInput,
  groupView,
  day,
  dateKey,
  Invalid,
  label,
  paise,
  rupees,
  sum,
  today,
} from "../src/services/domain";
import { Ledger } from "./db";
import {
  type Basis,
  type Movement,
  checkDate,
  lastCheck,
  reconcile,
  verification,
  verify,
} from "../src/services/reconciliation";

const columns = "t.id,t.accountId,t.counterId,t.date,t.kind,t.type,t.amount,t.description";
async function loadCheck(l: Ledger, id: string, date: string) {
  const account = await l.one<Basis>("SELECT * FROM accounts WHERE userId=? AND id=?", l.user, id);
  if (!account) throw new Invalid("Choose one of your accounts");
  const rows = await l.rows<Movement>(
    `SELECT ${columns} FROM transactions t WHERE userId=? AND (accountId=? OR counterId=?) AND date<=?`,
    l.user,
    id,
    id,
    date,
  );
  return { account, rows };
}
import { currentPlan } from "./planning";
export const accounts = Router();
const uuid = () => crypto.randomUUID();

accounts.get("/", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    u = l.user,
    date = today(),
    now = day.parse(date);
  const [list, statements, shares, schedules, goals, unassigned, friends, groups, ranges, history] =
    await Promise.all([
      l.rows<Basis & { name: string; change: number }>(
        `WITH changes AS (
 SELECT m.accountId,SUM(m.value) delta FROM movements m JOIN accounts a ON m.accountId=a.id
 WHERE m.userId=? AND m.date<=? AND (a.openedOn IS NULL OR m.date>=a.openedOn) GROUP BY m.accountId)
 SELECT a.*,coalesce(c.delta,0)*CASE WHEN a.type IN ('CARD','LOAN') THEN -1 ELSE 1 END AS change
 FROM accounts a LEFT JOIN changes c ON a.id=c.accountId WHERE a.userId=? ORDER BY name`,
        u,
        date,
        u,
      ),
      l.rows<{ accountId: string; total: number; minimum: number; paid: number; unbilled: number }>(
        `WITH periods AS (
 SELECT s.*,lead(s.closing,1,?) OVER(PARTITION BY s.accountId ORDER BY s.closing) AS nextDate FROM card_statements s JOIN accounts a ON a.id=s.accountId WHERE a.userId=?)
 SELECT p.id,p.accountId,p.closing,p.due,p.total,p.minimum,
 SUM(CASE WHEN m.kind='TRANSFER' AND m.value>0 THEN m.value ELSE 0 END) paid,
 -SUM(CASE WHEN m.kind!='TRANSFER' OR m.value<0 THEN m.value ELSE 0 END) unbilled
 FROM periods p LEFT JOIN movements m ON m.accountId=p.accountId AND m.userId=? AND m.date>p.closing AND m.date<=p.nextDate AND m.date<=?
 GROUP BY p.id ORDER BY p.closing DESC`,
        date,
        u,
        u,
        date,
      ),
      l.rows<{ amount: number; receipts: string; receivable: number }>(
        `SELECT b.groupId,c.id,c.person,c.amount,t.id billId,t.description bill,t.date,t.externalBill,t.kind='EXPENSE' receivable,
 (SELECT json_group_array(json_object('id',s.transactionId,'amount',s.amount/100.0)) FROM settlements s WHERE s.claimId=c.id) receipts
 FROM claims c JOIN transactions t ON t.id=c.transactionId LEFT JOIN expense_group_bills b ON b.transactionId=t.id WHERE t.userId=? ORDER BY t.date,c.person`,
        u,
      ),
      l.rows<{ start: string; months: number | null; amount: number; matched: string }>(
        `SELECT s.*, (SELECT json_group_array(DISTINCT substr(t.date,1,7)) FROM transactions t WHERE t.scheduleId=s.id AND t.userId=s.userId AND t.kind IN ('EXPENSE','TRANSFER')) matched FROM schedules s WHERE userId=? ORDER BY start`,
        u,
      ),
      l.rows("SELECT id,name FROM savings_goals WHERE userId=?", u),
      l.one<{ n: number }>(
        "SELECT COUNT(*) n FROM transactions WHERE userId=? AND accountId IS NULL AND kind NOT IN ('FRIEND','MATCHED')",
        u,
      ),
      l.rows("SELECT id,name FROM friends WHERE userId=? ORDER BY nameKey", u),
      l.rows<{ id: string; name: string; members: string }>(
        "SELECT id,name,members FROM expense_groups WHERE userId=? ORDER BY nameKey",
        u,
      ),
      l.rows<{ accountId: string }>(
        `SELECT b.id,b.accountId,b.source,b.firstDay,b.lastDay,b.opening/100.0 opening,b.balance/100.0 balance
    FROM bank_ranges b JOIN accounts a ON b.accountId=a.id WHERE a.userId=? ORDER BY lastDay DESC`,
        u,
      ),
      l.rows<Movement>(
        `SELECT ${columns} FROM transactions t WHERE t.userId=? AND EXISTS
    (SELECT 1 FROM accounts a WHERE a.userId=t.userId AND a.verifiedOn>=t.date AND (a.id=t.accountId OR a.id=t.counterId))`,
        u,
      ),
    ]);
  const balances = list.map((a) => {
    const bills = statements
      .filter((s) => s.accountId === a.id)
      .map((s) => ({
        ...s,
        total: rupees(s.total),
        minimum: rupees(s.minimum),
        paid: rupees(s.paid),
        unbilled: rupees(s.unbilled),
        remaining: rupees(Math.max(0, s.total - s.paid)),
        outstanding: rupees(s.total + s.unbilled - s.paid),
      }));
    return {
      id: a.id,
      type: a.type,
      name: a.name,
      openedOn: a.openedOn,
      ranges: ranges.filter((r) => r.accountId === a.id),
      verified: lastCheck(a, history),
      statements: bills,
      change: rupees(a.change),
      opening: a.opening === null ? null : rupees(a.opening),
      balance: a.opening === null ? null : rupees(a.opening + a.change),
    };
  });
  const claims = shares.map((c) => {
    const receipts: { id: string; amount: number }[] = JSON.parse(c.receipts);
    return {
      ...c,
      amount: rupees(c.amount),
      receivable: Boolean(c.receivable),
      remaining: rupees(c.amount - sum(receipts, (r) => paise(r.amount))),
      receipts,
    };
  });
  const planned = schedules.map(({ matched: months, ...s }) => {
    const matched = new Set<string>(JSON.parse(months));
    const start = new Date(s.start);
    const first = Math.max(
      0,
      (now.getUTCFullYear() - start.getUTCFullYear()) * 12 + now.getUTCMonth() - start.getUTCMonth(),
    );
    let next: Date | null = null;
    for (let i = first; i < (s.months ?? first + matched.size + 1); i++) {
      const y = start.getUTCFullYear(),
        m = start.getUTCMonth() + i;
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const due = new Date(Date.UTC(y, m, Math.min(last, start.getUTCDate())));
      if (!matched.has(dateKey(due).slice(0, 7))) {
        next = due;
        break;
      }
    }
    return { ...s, amount: rupees(s.amount), next };
  });
  const total = (collect: boolean) =>
    rupees(sum(claims, (c) => (c.receivable === collect ? paise(c.remaining) : 0)));
  res.json({
    planning: req.query.planning === "1" ? await currentPlan(l, date) : undefined,
    accounts: balances,
    friends,
    groups: groups.map(groupView),
    claims,
    schedules: planned,
    goals,
    toCollect: total(true),
    toPay: total(false),
    unassigned: unassigned!.n,
  });
});

accounts.post("/groups", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = uuid();
  const data = groupInput.parse(req.body);
  await l
    .sql(
      "INSERT INTO expense_groups(id,userId,name,nameKey,members) VALUES(?,?,?,?,?)",
      id,
      l.user,
      data.name,
      data.nameKey,
      data.members,
    )
    .run();
  res.status(201).json(groupView({ id, ...data }));
});
accounts.put("/groups/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id);
  const data = groupInput.parse(req.body);
  const found = await l.one(
    "UPDATE expense_groups SET name=?,nameKey=?,members=? WHERE userId=? AND id=? RETURNING id",
    data.name,
    data.nameKey,
    data.members,
    l.user,
    id,
  );
  if (!found) throw new Invalid("Group not found", 404);
  res.json(groupView({ id, ...data }));
});
accounts.delete("/groups/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id);
  await l.change(async (queue) => {
    if (!(await l.owns("expense_groups", id))) throw new Invalid("Group not found", 404);
    queue(l.sql("DELETE FROM expense_groups WHERE userId=? AND id=?", l.user, id));
  });
  res.sendStatus(204);
});

accounts.post("/friends", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const { name, nameKey } = friendInput.parse(req.body);
  const id = uuid();
  await l.sql("INSERT INTO friends(id,userId,name,nameKey) VALUES(?,?,?,?)", id, l.user, name, nameKey).run();
  res.status(201).json({ id, name });
});
accounts.delete("/friends/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const row = await l.one(
    "DELETE FROM friends WHERE userId=? AND id=? RETURNING id",
    l.user,
    label.parse(req.params.id),
  );
  if (!row) throw new Invalid("Friend not found", 404);
  res.sendStatus(204);
});

const opening = { name: label, opening: decimal, openedOn: day };
accounts.post("/accounts", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const d = z
    .object({
      name: label,
      type: z.enum(["BANK", "CARD", "CASH", "WALLET", "INVESTMENT", "LOAN"]),
      opening: decimal.nullish(),
      openedOn: day.nullish(),
    })
    .parse(req.body);
  if ((d.opening == null) !== (d.openedOn == null))
    throw new Invalid("Enter both opening balance and date, or leave both blank");
  if (d.openedOn && dateKey(d.openedOn) > today()) throw new Invalid("Opening date cannot be in the future");
  const id = uuid();
  await l
    .sql(
      "INSERT INTO accounts(id,userId,name,type,opening,openedOn) VALUES(?,?,?,?,?,?)",
      id,
      l.user,
      d.name,
      d.type,
      d.opening == null ? null : paise(d.opening),
      d.openedOn ? dateKey(d.openedOn) : null,
    )
    .run();
  res.status(201).json({ ...d, id });
});
accounts.put("/accounts/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id);
  const d = z.object(opening).parse(req.body);
  if (dateKey(d.openedOn) > today()) throw new Invalid("Opening date cannot be in the future");
  await l.change(async (queue) => {
    await l.account(id);
    queue(
      l.sql(
        "UPDATE accounts SET name=?,opening=?,openedOn=? WHERE id=? AND userId=?",
        d.name,
        paise(d.opening),
        dateKey(d.openedOn),
        id,
        l.user,
      ),
    );
  });
  res.json(
    await l.one(
      "SELECT id,name,type,opening/100.0 opening,openedOn FROM accounts WHERE id=? AND userId=?",
      id,
      l.user,
    ),
  );
});
accounts.get("/accounts/:id/reconcile", async (req, res) => {
  const date = checkDate.parse(req.query.date);
  const { account, rows } = await loadCheck(res.locals.ledger, label.parse(req.params.id), date);
  res.json(reconcile(account, rows, date));
});
accounts.post("/accounts/:id/reconcile", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = label.parse(req.params.id),
    input = verification.parse(req.body);
  res.json(
    await l.change(async (queue) => {
      const { account, rows } = await loadCheck(l, id, input.date);
      const result = verify(account, rows, input);
      queue(
        l.sql(
          "UPDATE accounts SET verifiedOn=?,verifiedBalance=?,verifiedDigest=? WHERE userId=? AND id=?",
          input.date,
          paise(input.balance),
          input.token,
          l.user,
          id,
        ),
      );
      return result;
    }),
  );
});
accounts.post("/statements", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const d = z
    .object({ accountId: label, closing: day, due: day, total: decimal, minimum: decimal })
    .parse(req.body);
  if (d.minimum < 0 || d.minimum > d.total || d.due < d.closing || dateKey(d.closing) > today())
    throw new Invalid("Check statement dates, minimum and total due");
  // Fence concurrent undo with the same ledger revision as reconciliation.
  const [result] = await l.db.batch([
    l.sql(
      `INSERT INTO card_statements(id,accountId,closing,due,total,minimum)
 SELECT ?,id,?,?,?,? FROM accounts WHERE userId=? AND id=? AND type='CARD'
 ON CONFLICT(accountId,closing) DO UPDATE SET due=excluded.due,total=excluded.total,minimum=excluded.minimum RETURNING id`,
      uuid(),
      dateKey(d.closing),
      dateKey(d.due),
      paise(d.total),
      paise(d.minimum),
      l.user,
      d.accountId,
    ),
    l.sql("UPDATE users SET version=version+1 WHERE id=? AND changes()>0", l.user),
  ]);
  const row = result.results[0];
  if (!row) throw new Invalid("Select your credit card");
  res.json({ ...row, ...d });
});
export const scheduleSchema = z.object({
  name: label,
  amount,
  start: day,
  months: z.coerce.number().int().min(1).max(600).nullable(),
});
accounts.post("/schedules", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    id = uuid();
  const d = scheduleSchema.parse(req.body);
  await l.change(async (q) =>
    q(
      l.sql(
        "INSERT INTO schedules(id,userId,name,amount,start,months) VALUES(?,?,?,?,?,?)",
        id,
        l.user,
        d.name,
        paise(d.amount),
        dateKey(d.start),
        d.months,
      ),
    ),
  );
  res.status(201).json({ ...d, id });
});
accounts.delete("/schedules/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  await l.change(async (q) =>
    q(l.sql("DELETE FROM schedules WHERE userId=? AND id=?", l.user, label.parse(req.params.id))),
  );
  res.sendStatus(204);
});
