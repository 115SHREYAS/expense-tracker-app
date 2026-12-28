import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  billGroup,
  checkAction,
  checkSplit,
  create,
  guard,
  patch,
  scheduleLink,
  splitSchema,
  treatment,
  unchanged,
  type Action,
} from "../src/services/actions";
import { dateKey, Invalid, label, paise, rupees, view, type Entry } from "../src/services/domain";
import { categorize, inferPaymentMode } from "../src/services/merchant";
import { exportCsv } from "../src/services/csv";
import { existingPayment } from "./payment";
import { Ledger } from "./db";
import { entry, entries, filter, searchPage, rules, claimsFor } from "./entries";

type Queue = (s: D1PreparedStatement) => void;
const id = () => crypto.randomUUID();
async function classify(
  l: Ledger,
  queue: Queue,
  t: Entry,
  action: Action,
  accountId = t.accountId,
  undo = false,
) {
  const { shares, previous, categoryId, pair, scheduleId, scheduleTarget } = await checkAction(
    {
      account: (id) => l.account(id),
      goal: (id) => l.owns("savings_goals", id),
      entry: (id) => entry(l, id),
      claims: (ids) => claimsFor(l, ids),
      async refunds(link, except) {
        const rows = await l.rows<{ amount: number; shared: number }>(
          `SELECT t.amount,COALESCE(SUM(c.amount),0) shared FROM transactions t
     LEFT JOIN claims c ON c.transactionId=t.id WHERE t.userId=? AND t.kind='REFUND' AND t.linkedId=? AND t.id<>? GROUP BY t.id`,
          l.user,
          link,
          except,
        );
        return rows.map((r) => ({ amount: rupees(r.amount), claims: [{ amount: rupees(r.shared) }] }));
      },
    },
    t,
    action,
    accountId,
    undo,
  );
  const transfer = action.kind === "TRANSFER" ? action : null;
  queue(
    l.sql(
      `UPDATE transactions SET kind=?,scheduleId=?,previousKind=?,categoryId=?,accountId=?,linkedId=?,externalBill=?,counterId=?,revision=revision+1 WHERE userId=? AND id=?`,
      action.kind,
      scheduleId,
      previous,
      categoryId,
      action.kind === "FRIEND" ? null : accountId,
      "linkedId" in action ? action.linkedId : null,
      "externalBill" in action ? action.externalBill : null,
      transfer?.counterId ?? null,
      l.user,
      t.id,
    ),
  );
  if (t.contribution) queue(l.sql("DELETE FROM goal_contributions WHERE transactionId=?", t.id));
  if (t.claims.length) queue(l.sql("DELETE FROM claims WHERE transactionId=?", t.id));
  if (t.allocations.length) queue(l.sql("DELETE FROM settlements WHERE transactionId=?", t.id));
  if (shares.length)
    queue(
      l.sql(
        `INSERT INTO claims(id,transactionId,person,amount)
   SELECT value->>'id',?,value->>'person',value->>'amount' FROM json_each(?)`,
        t.id,
        JSON.stringify(shares.map((s) => ({ id: id(), person: s.person, amount: paise(s.amount) }))),
      ),
    );
  if (action.kind === "SETTLEMENT")
    queue(
      l.sql(
        `INSERT INTO settlements(transactionId,claimId,amount)
   SELECT ?,value->>'claimId',value->>'amount' FROM json_each(?)`,
        t.id,
        JSON.stringify(action.allocations.map((a) => ({ ...a, amount: paise(a.amount) }))),
      ),
    );
  if (transfer?.goalId)
    queue(
      l.sql(
        "INSERT INTO goal_contributions(id,goalId,transactionId,amount,date,note) VALUES(?,?,?,?,?,?)",
        id(),
        transfer.goalId,
        t.id,
        paise(t.amount),
        dateKey(t.date),
        t.description,
      ),
    );
  if (scheduleTarget)
    queue(
      l.sql(
        "UPDATE transactions SET scheduleId=?,revision=revision+1 WHERE id=? AND userId=?",
        scheduleTarget.scheduleId,
        scheduleTarget.id,
        l.user,
      ),
    );
  if (pair) {
    queue(
      l.sql(
        "UPDATE transactions SET kind='MATCHED',scheduleId=?,previousKind=kind,linkedId=?,revision=revision+1 WHERE id=? AND userId=?",
        pair.kind === "EXPENSE" ? pair.scheduleId : null,
        t.id,
        pair.id,
        l.user,
      ),
    );
  }
}

export const transactions = Router();
transactions.get("/", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const { page, limit } = z
    .object({
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    })
    .parse(req.query);
  const version = async () =>
    (await l.one<{ version: number }>("SELECT version FROM users WHERE id=?", l.user))!.version;
  const ledgerVersion = res.locals.mobile ? await version() : undefined;
  const { rows: list, totals } = await searchPage(l, req.query, limit, (page - 1) * limit);
  const total = totals.count;
  if (res.locals.mobile && ledgerVersion !== (await version()))
    throw new Invalid("Activity changed. Refresh and try again.", 409);
  res.json({
    ledgerVersion,
    transactions: list.map(view),
    total,
    totals,
    page,
    totalPages: Math.ceil(total / limit),
  });
});
transactions.get("/export", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    personal = req.query.basis === "personal";
  const f = filter(req.query);

  // Keep requests bounded even for an export spanning several years.
  const offset = z.coerce.number().int().nonnegative().default(0).parse(req.query.offset);
  const size = 75;
  const before = await l.one<{ version: number }>("SELECT version FROM users WHERE id=?", l.user);
  if (offset && String(before!.version) !== req.query.version)
    throw new Invalid("Activity changed. Restart the export.", 409);
  const rows = await entries(l, f, size + 1, offset);
  const after = await l.one<{ version: number }>("SELECT version FROM users WHERE id=?", l.user);
  if (before!.version !== after!.version) throw new Invalid("Activity changed. Restart the export.", 409);
  const csv = exportCsv(rows.slice(0, size), personal, req.query.category);
  res.attachment(personal ? "spending.csv" : "transactions.csv").type("text/csv");
  res.set("X-Ledger-Version", String(before!.version));
  if (rows.length > size) res.set("X-Next-Offset", String(offset + size));
  res.send(!offset ? csv : csv.includes("\r\n") ? csv.slice(csv.indexOf("\r\n")) : "");
});
const payment = create.extend({ captured: z.boolean().default(false) });
export async function queuePayment(
  l: Ledger,
  queue: Queue,
  d: z.infer<typeof payment>,
  hash: string,
  mobile: boolean,
) {
  const prior = await l.one<{ id: string }>(
    `SELECT id FROM transactions WHERE userId=? AND hash=?
       UNION ALL SELECT transactionId FROM capture_requests WHERE userId=? AND hash IN (?,?) LIMIT 1`,
    l.user,
    hash,
    l.user,
    hash,
    "match:" + hash,
  );
  if (prior) return { id: prior.id, created: false };
  // A statement may already own this payment. Bind the approval UUID even
  // then, so a lost response cannot create a new row after an account edit.
  const confirmed = (paymentId: string, matched = false) => {
    // MCP preserves a prior match without attaching any new capture link.
    if ((!matched || !hash.startsWith("mcp:")) && (d.captured || (matched && d.requestId))) {
      queue(
        l.sql(
          "INSERT INTO capture_requests(userId,hash,transactionId) VALUES(?,?,?)",
          l.user,
          d.captured ? hash : "match:" + hash,
          paymentId,
        ),
      );
    }
    return { id: paymentId, created: !matched };
  };
  await l.category(d.categoryId);
  await l.account(d.accountId);
  scheduleLink(d, { kind: d.type === "DEBIT" ? "EXPENSE" : "INCOME" });
  if (d.scheduleId && !(await l.owns("schedules", d.scheduleId))) throw new Invalid("Unknown schedule");
  if (d.captured && d.type === "CREDIT" && !d.action)
    throw new Invalid("Choose how to record this credit", 422);
  if (d.captured && !d.accountId) throw new Invalid("Choose the funding account");
  if (d.accountId && d.action?.kind !== "FRIEND") {
    const existing = await existingPayment(
      l,
      d.accountId,
      d.type,
      paise(d.amount),
      dateKey(d.date),
      d.reference,
      d.captured,
    );
    if (existing && (d.scheduleId || d.groupId))
      throw new Invalid("Payment already recorded. Link the original in Activity.", 422);
    if (existing && d.action?.kind === "SETTLEMENT") {
      const rows = await l.rows<{ claimId: string; amount: number }>(
        "SELECT claimId,amount FROM settlements WHERE transactionId=?",
        existing,
      );
      const requested = d.action.allocations;
      if (
        rows.length !== requested.length ||
        !rows.every((r) => requested.some((a) => a.claimId === r.claimId && paise(a.amount) === r.amount))
      )
        throw new Invalid("Payment already recorded. Match its repayment in Activity.", 422);
    }
    if (existing) return confirmed(existing, true);
  }
  const categoryId = d.categoryId ?? categorize(d.description, await rules(l))?.categoryId ?? null;
  const t: Entry = {
    id: id(),
    userId: l.user,
    hash,
    categoryId,
    source: "MANUAL",
    isSplit: false,
    revision: 1,
    createdAt: new Date(),
    date: d.date,
    amount: d.amount,
    type: d.type,
    description: d.description,
    app: d.app,
    reference: d.reference,
    accountId: d.accountId,
    paymentMode: d.paymentMode ?? inferPaymentMode(d.description),
    kind:
      d.action?.kind === "FRIEND"
        ? "FRIEND"
        : d.action && ["TRANSFER", "SETTLEMENT", "REFUND"].includes(d.action.kind)
          ? "REVIEW"
          : d.type === "DEBIT"
            ? "EXPENSE"
            : "INCOME",
    counterId: null,
    previousKind: null,
    linkedId: null,
    externalBill: null,
    batch: null,
    balance: null,
    scheduleId: d.scheduleId ?? null,
    category: null,
    account: null,
    linked: null,
    counter: null,
    contribution: null,
    claims: [],
    allocations: [],
    splits: [],
    related: [],
  };
  queue(
    l.sql(
      `INSERT INTO transactions(id,userId,date,description,amount,type,accountId,categoryId,app,reference,source,hash,kind,paymentMode,scheduleId)
    VALUES(?,?,?,?,?,?,?,?,?,?,'MANUAL',?,?,?,?)`,
      t.id,
      l.user,
      dateKey(t.date),
      t.description,
      paise(t.amount),
      t.type,
      t.accountId,
      t.categoryId,
      t.app,
      t.reference,
      hash,
      t.kind,
      t.paymentMode,
      t.scheduleId,
    ),
  );
  const groupId = billGroup(d);
  if (groupId) {
    if (!(await l.owns("expense_groups", groupId))) throw new Invalid("Unknown group");
    queue(l.sql("INSERT INTO expense_group_bills(transactionId,groupId) VALUES(?,?)", t.id, groupId));
  }
  if (d.action) {
    try {
      await classify(l, queue, t, d.action);
    } catch (error) {
      // A stale settlement is a decision for the owner. Only batch contention should be retried.
      if ((d.captured || mobile) && error instanceof Invalid && error.status === 409)
        throw new Invalid(error.message, 422);
      throw error;
    }
  }
  return confirmed(t.id);
}
transactions.post("/", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    d = payment.parse(req.body);
  const hash = "manual:" + (d.requestId ?? id());
  // Ledger.change fences the lookup, insert and claims with the same user version.
  // If another device won the batch, re-read its payment before attempting a new insert.
  const write = () => l.change((queue) => queuePayment(l, queue, d, hash, res.locals.mobile));
  const { id: key } = await write().catch((error: unknown) => {
    if (error instanceof Error && error.message.includes("fresh_revision")) return write();
    throw error;
  });
  res.status(201).json(view(await entry(l, key)));
});

transactions.patch("/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger,
    d = patch.parse(req.body),
    key = label.parse(req.params.id);
  await l.change(async (queue) => {
    const t = await entry(l, key);
    // A retry after a lost response must acknowledge this precise edit, even
    // if a later web edit changed the row again. Return its current state.
    if (res.locals.mobile && req.body.requestId !== undefined) {
      const requestId = z.uuid().parse(req.body.requestId);
      const hash =
        "edit:" +
        createHash("sha256")
          .update(JSON.stringify([key, requestId, d]))
          .digest("hex");
      if (
        await l.one(
          "SELECT 1 FROM capture_requests WHERE userId=? AND hash=? AND transactionId=?",
          l.user,
          hash,
          key,
        )
      )
        return;
      queue(
        l.sql("INSERT INTO capture_requests(userId,hash,transactionId) VALUES(?,?,?)", l.user, hash, key),
      );
    }
    if (d.revision !== undefined && t.revision !== d.revision)
      throw new Invalid("This payment changed. Refresh and try again.", 409);
    if (
      (d.app !== undefined && d.app !== t.app) ||
      (d.paymentMode !== undefined && d.paymentMode !== t.paymentMode)
    ) {
      queue(
        l.sql(
          "UPDATE transactions SET app=?,paymentMode=?,revision=revision+1 WHERE userId=? AND id=?",
          d.app === undefined ? t.app : d.app,
          d.paymentMode ?? t.paymentMode,
          l.user,
          key,
        ),
      );
    }
    if (d.categoryId !== undefined && d.categoryId !== t.categoryId) {
      if (t.isSplit) throw new Invalid("Remove the category split first");
      if (d.categoryId !== null) label.parse(d.categoryId);
      await l.category(d.categoryId);
      t.categoryId = d.categoryId;
      queue(
        l.sql(
          "UPDATE transactions SET categoryId=?,revision=revision+1 WHERE userId=? AND id=?",
          t.categoryId,
          l.user,
          key,
        ),
      );
      const keyword = t.description.trim().toUpperCase();
      if (d.learn && d.categoryId && /^[A-Z][A-Z &.'-]{2,54}$/.test(keyword)) {
        queue(l.sql("DELETE FROM categorization_rules WHERE scope=? AND keyword=?", l.user, keyword));
        queue(
          l.sql(
            "INSERT INTO categorization_rules(id,scope,keyword,categoryId,confidence,createdFromUserEdit) VALUES(?,?,?,?,1,1)",
            id(),
            l.user,
            keyword,
            d.categoryId,
          ),
        );
      }
    }
    const scheduleId = scheduleLink(d, t);
    if (scheduleId !== undefined) {
      if (scheduleId !== null && !(await l.owns("schedules", scheduleId)))
        throw new Invalid("Unknown schedule");
      if (t.scheduleId && t.scheduleId !== scheduleId && t.related.length)
        queue(
          l.sql(
            "UPDATE transactions SET scheduleId=NULL,revision=revision+1 WHERE userId=? AND kind='MATCHED' AND linkedId=? AND scheduleId=?",
            l.user,
            t.id,
            t.scheduleId,
          ),
        );
      t.scheduleId = scheduleId;
      queue(
        l.sql(
          "UPDATE transactions SET scheduleId=?,revision=revision+1 WHERE userId=? AND id=?",
          scheduleId,
          l.user,
          key,
        ),
      );
    }
    const groupId = billGroup(d, t.claims.length);
    if (groupId !== undefined) {
      if (groupId && !(await l.owns("expense_groups", groupId))) throw new Invalid("Unknown group");
      queue(l.sql("DELETE FROM expense_group_bills WHERE transactionId=?", key));
      if (groupId)
        queue(l.sql("INSERT INTO expense_group_bills(transactionId,groupId) VALUES(?,?)", key, groupId));
      queue(l.sql("UPDATE transactions SET revision=revision+1 WHERE id=? AND userId=?", key, l.user));
    }
    if (d.undo) {
      if (!t.previousKind) throw new Invalid("There is no match to undo");
      await classify(l, queue, t, treatment.parse({ kind: t.previousKind }), t.accountId, true);
    } else if (d.action) {
      if (!unchanged(t, d, d.action)) await classify(l, queue, t, d.action, d.accountId);
    } else if (d.accountId !== undefined) {
      if (t.counterId || t.linkedId || t.related.length || t.kind === "FRIEND")
        throw new Invalid("Unlink the movement first");
      await l.account(d.accountId);
      queue(
        l.sql(
          "UPDATE transactions SET accountId=?,revision=revision+1 WHERE userId=? AND id=?",
          d.accountId,
          l.user,
          key,
        ),
      );
    }
  });
  res.json(view(await entry(l, key)));
});
transactions.route("/:id/split").all(async (req, res, next) => {
  if (!["POST", "DELETE"].includes(req.method)) return next();
  const l: Ledger = res.locals.ledger,
    key = label.parse(req.params.id);
  const splits = req.method === "POST" ? splitSchema.parse(req.body?.splits) : null;
  await l.change(async (queue) => {
    const t = await entry(l, key);
    if (req.body?.revision !== undefined && req.body.revision !== t.revision)
      throw new Invalid("Refresh before editing this split", 409);
    if (!splits && !t.isSplit) throw new Invalid("This transaction has no category split");
    queue(l.sql("DELETE FROM transaction_splits WHERE transactionId=?", key));
    if (splits) {
      const count = await l.one<{ n: number }>(
        "SELECT COUNT(*) n FROM categories WHERE scope IN ('system',?) AND id IN (SELECT value FROM json_each(?))",
        l.user,
        JSON.stringify(splits.map((s) => s.categoryId)),
      );
      checkSplit(t, splits, count!.n);
      queue(
        l.sql(
          `INSERT INTO transaction_splits(id,transactionId,categoryId,amount)
       SELECT value->>'id',?,value->>'categoryId',value->>'amount' FROM json_each(?)`,
          key,
          JSON.stringify(splits.map((s) => ({ ...s, id: id(), amount: paise(s.amount) }))),
        ),
      );
    }
    queue(
      l.sql(
        "UPDATE transactions SET isSplit=?,revision=revision+1 WHERE userId=? AND id=?",
        splits ? 1 : 0,
        l.user,
        key,
      ),
    );
  });
  res.json(view(await entry(l, key)));
});
transactions.delete("/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  await l.change(async (queue) => {
    const t = await entry(l, label.parse(req.params.id));
    guard(t);
    if (t.contribution) throw new Invalid("Remove the goal contribution first");
    queue(l.sql("DELETE FROM transactions WHERE userId=? AND id=?", l.user, t.id));
  });
  res.json({ success: true });
});
