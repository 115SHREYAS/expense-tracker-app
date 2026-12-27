import { createHash } from "node:crypto";
import { Router } from "express";
import {
  inputRequired,
  CLIENT_CAPABILITIES_META_KEY,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { create, guard } from "../src/services/actions";
import { Invalid, paise, dateKey, rupees, sum } from "../src/services/domain";
import { inferPaymentMode } from "../src/services/merchant";
import { entry } from "./entries";
import { queuePayment } from "./transactions";
import { scheduleSchema } from "./accounts";
import type { Ledger } from "./db";

const name = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const positive = z.int().positive().max(99999999999999);
const item = z.strictObject({
  kind: z.enum(["expense", "monthly"]),
  description: name,
  date: z.iso.date().optional(),
  amountPaise: positive.optional(),
  account: name.optional().describe("Exact account name or ID for an expense"),
  category: name.optional().describe("Exact category name or ID for an expense"),
  reference: name.optional(),
  shares: z
    .array(z.strictObject({ person: name, amountPaise: positive }))
    .max(10)
    .optional(),
  months: z.int().min(1).max(600).optional().describe("Monthly plan duration. Omit for ongoing."),
});
export const draftInput = z.strictObject({
  requestId: z.uuid().describe("Reuse for retries of exactly this proposal"),
  items: z.array(item).min(1).max(5),
});
type Input = z.infer<typeof draftInput>;
type Choice = { id: string; name: string };
type Proposed = z.infer<typeof item> & {
  date: string;
  amountPaise: number;
  personalPaise: number;
  accountId?: string;
  categoryId?: string;
  match?: string;
  paymentMode?: ReturnType<typeof inferPaymentMode>;
};
type Grant = { id: string; approved: string };
type Action = {
  id: string;
  grantId: string;
  approved: string;
  proposal: string;
  fingerprint: string;
  ledgerVersion: number;
  state: string;
  receipt: string | null;
  createdAt: number;
  decidedAt: number | null;
};
type Result = { id: string; kind: "monthly" | "expense" | "existing" };
const hash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const version = async (l: Ledger) =>
  (await l.one<{ v: number }>("SELECT version v FROM users WHERE id=?", l.user))!.v;
function checkScopes(grant: Grant, items: Input["items"]) {
  for (const x of items) {
    const need = x.kind === "monthly" ? "recurring:create" : "expenses:create";
    if (
      !grant.approved.split(" ").includes(need) ||
      (x.shares?.length && !grant.approved.split(" ").includes("splits:create"))
    )
      throw new Invalid("Reconnect and allow the required draft permissions.", 403);
    if (x.kind === "monthly" ? x.shares || x.reference || x.category || x.account : x.months)
      throw new Invalid("Monthly plans use only description, date, amount and optional months.");
  }
}
function choice(rows: Choice[], value?: string) {
  if (!value) return;
  const matches = rows.filter((r) => r.id === value || r.name.toLowerCase() === value.toLowerCase());
  if (matches.length === 1) return matches[0];
}
export async function clarify(l: Ledger, grant: Grant, input: Input, ctx: ServerContext) {
  checkScopes(grant, input.items);
  const accounts = await l.rows<Choice>(
    "SELECT id,name FROM accounts WHERE userId=? ORDER BY name LIMIT 100",
    l.user,
  );
  const categories = await l.rows<Choice>(
    "SELECT id,name FROM categories WHERE scope IN ('system',?) ORDER BY name LIMIT 100",
    l.user,
  );
  const fields: Record<string, z.ZodType> = {};
  const items = input.items.map((x, i) => {
    const prompt = (key: string, schema: z.ZodType) => {
      fields[key + (i + 1)] = schema.describe("Item " + (i + 1) + " · " + key);
    };
    if (!x.date) prompt("date", z.string());
    if (!x.amountPaise) prompt("amountPaise", z.int().positive());
    const a = choice(accounts, x.account),
      c = choice(categories, x.category);
    if (x.kind === "expense") {
      if (!accounts.length || !categories.length)
        throw new Invalid("Set up an account and category in Expense Tracker first.");
      const options = (rows: Choice[]) =>
        z.enum(
          rows.map((r) =>
            rows.filter((other) => other.name.toLowerCase() === r.name.toLowerCase()).length === 1
              ? r.name
              : r.id,
          ),
        );
      if (!a) prompt("account", options(accounts));
      if (!c) prompt("category", options(categories));
    }
    return x;
  });
  const keys = Object.keys(fields);
  if (keys.length) {
    const reply = ctx.mcpReq.inputResponses?.details;
    const options = { accounts, categories };
    if (!reply) {
      const caps = z
        .object({
          [CLIENT_CAPABILITIES_META_KEY]: z.object({ elicitation: z.object({ form: z.object({}) }) }),
        })
        .safeParse(ctx.mcpReq.envelope);
      if (caps.success)
        return inputRequired({
          inputRequests: {
            details: inputRequired.elicit({
              message:
                "Complete the draft. Dates use YYYY-MM-DD and amounts use INR paise. Enter exact account and category names. Review in Expense Tracker before saving.",
              requestedSchema: z.object(fields),
            }),
          },
        });
      return {
        status: "needs_details",
        fields: keys,
        ...options,
        instruction:
          "Ask for these fields and resubmit the complete items with the same requestId. No changes saved.",
      };
    }
    const response = z
      .object({
        action: z.enum(["accept", "cancel", "decline"]),
        content: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(reply);
    if (response.action !== "accept") return { status: "cancelled" };
    for (const key of keys)
      Object.assign(items[Number(key.at(-1)) - 1], { [key.slice(0, -1)]: response.content?.[key] });
  }
  const proposed: Proposed[] = draftInput.parse(input).items.map((x) => {
    const a = choice(accounts, x.account),
      c = choice(categories, x.category);
    if (!x.date || !x.amountPaise || (x.kind === "expense" && (!a || !c)))
      throw new Invalid("Complete every field using unique names or IDs.");
    const personalPaise = x.amountPaise - sum(x.shares ?? [], (s) => s.amountPaise);
    if (personalPaise < 0) throw new Invalid("Shares exceed the bill.");
    return {
      ...x,
      date: x.date,
      amountPaise: x.amountPaise,
      personalPaise,
      ...(x.kind === "expense"
        ? {
            accountId: a!.id,
            categoryId: c!.id,
            account: a!.name,
            category: c!.name,
            paymentMode: inferPaymentMode(x.description),
          }
        : {}),
    };
  });
  return { proposed };
}
async function plan(l: Ledger, items: Proposed[], actionId: string, queue: (s: D1PreparedStatement) => void) {
  const results: Result[] = [];
  for (const [i, x] of items.entries()) {
    const earlier = items.slice(0, i);
    if (x.kind === "monthly") {
      const d = scheduleSchema.parse({
        name: x.description,
        amount: rupees(x.amountPaise),
        start: x.date,
        months: x.months ?? null,
      });
      if (
        earlier.some((y) => y.kind === "monthly" && y.description.toLowerCase() === d.name.toLowerCase()) ||
        (await l.one("SELECT 1 FROM schedules WHERE userId=? AND name=? COLLATE NOCASE", l.user, d.name))
      )
        throw new Invalid("A plan with this name already exists. Check Schedules.");
      const id = crypto.randomUUID();
      queue(
        l.sql(
          "INSERT INTO schedules(id,userId,name,amount,start,months) VALUES(?,?,?,?,?,?)",
          id,
          l.user,
          d.name,
          x.amountPaise,
          x.date,
          d.months,
        ),
      );
      results.push({ kind: "monthly", id });
      continue;
    }
    if (
      earlier.some(
        (y) =>
          y.accountId === x.accountId &&
          ((y.amountPaise === x.amountPaise &&
            Math.abs(Date.parse(y.date) - Date.parse(x.date)) <= 86400000) ||
            (x.reference && y.reference?.toUpperCase() === x.reference.toUpperCase())),
      )
    )
      throw new Invalid("Possible duplicate within this draft. Check each item.");
    const d = create.parse({
      date: x.date,
      description: x.description,
      amount: rupees(x.amountPaise),
      accountId: x.accountId,
      categoryId: x.categoryId,
      type: "DEBIT",
      paymentMode: x.paymentMode,
      reference: x.reference,
      action: {
        kind: "EXPENSE",
        claims: x.shares?.map((s) => ({ person: s.person, amount: rupees(s.amountPaise) })),
      },
    });
    const { id, created } = await queuePayment(
      l,
      queue,
      { ...d, captured: true },
      "mcp:" + actionId + ":" + i,
      false,
    );
    results.push({ kind: created ? "expense" : "existing", id });
  }
  return results;
}
function describe(a: Action, origin: string) {
  return {
    actionId: a.id,
    status: a.state === "pending" && a.createdAt + 900 <= Date.now() / 1000 ? "expired" : a.state,
    items: JSON.parse(a.proposal),
    receipt: a.receipt
      ? (JSON.parse(a.receipt) as Result[]).map((r) => ({
          ...r,
          url:
            origin + (r.kind === "monthly" ? "/schedules" : "/transactions?id=" + encodeURIComponent(r.id)),
        }))
      : undefined,
    reviewUrl: origin + "/connected-apps?action=" + a.id,
    expiresAt: a.createdAt + 900,
    instruction:
      "Only the signed-in owner can save or undo in Connected Apps. Existing matches stay unchanged. Monthly plans are reminders only.",
  };
}
export async function draft(l: Ledger, origin: string, grant: Grant, requestId: string, items: Proposed[]) {
  const fingerprint = hash(items);
  const lookup = () =>
    l.one<Action>(
      "SELECT * FROM mcp_actions WHERE userId=? AND grantId=? AND requestId=?",
      l.user,
      grant.id,
      requestId,
    );
  const found = await lookup();
  if (!found) {
    const ledgerVersion = await version(l),
      id = crypto.randomUUID();
    for (const x of items)
      if (
        x.kind === "expense" &&
        !(await l.one(
          "SELECT 1 FROM accounts a JOIN categories c ON c.scope IN ('system',a.userId) WHERE a.userId=? AND a.id=? AND a.name=? AND c.id=? AND c.name=?",
          l.user,
          x.accountId!,
          x.account!,
          x.categoryId!,
          x.category!,
        ))
      )
        throw new Invalid("Account or category changed. Review again.");
    const result = await plan(l, items, id, () => {});
    for (const [i, r] of result.entries())
      if (r.kind === "existing") items[i].match = origin + "/transactions?id=" + encodeURIComponent(r.id);
    await l
      .sql(
        `INSERT INTO mcp_actions(id,userId,grantId,client,callback,requestId,fingerprint,proposal,ledgerVersion,approved)
   SELECT ?,g.userId,g.id,c.name,g.redirect,?,?,?,?,g.approved FROM mcp_grants g JOIN mcp_clients c ON c.id=g.clientId JOIN users u ON u.id=g.userId
   WHERE g.id=? AND g.userId=? AND g.approved=? AND g.expiresAt>unixepoch() AND g.accessExpiresAt>unixepoch() AND u.version=?
   ON CONFLICT(grantId,requestId) DO NOTHING`,
        id,
        requestId,
        fingerprint,
        JSON.stringify(items),
        ledgerVersion,
        grant.id,
        l.user,
        grant.approved,
        ledgerVersion,
      )
      .run();
  }
  const a = found ?? (await lookup());
  if (!a || a.fingerprint !== fingerprint)
    throw new Invalid("Ledger or request changed. Review and start a fresh draft.");
  return describe(a, origin);
}
export async function actionStatus(l: Ledger, grant: Grant, id: string, origin: string, cancel: boolean) {
  if (cancel)
    await l
      .sql(
        "UPDATE mcp_actions SET state='cancelled',decidedAt=unixepoch() WHERE userId=? AND grantId=? AND id=? AND state='pending'",
        l.user,
        grant.id,
        id,
      )
      .run();
  const a = await l.one<Action>(
    "SELECT * FROM mcp_actions WHERE userId=? AND grantId=? AND id=? AND approved=?",
    l.user,
    grant.id,
    id,
    grant.approved,
  );
  if (!a) throw new Invalid("Unknown draft.");
  return describe(a, origin);
}

async function undo(l: Ledger, a: Action, queue: (s: D1PreparedStatement) => void) {
  const receipt: Result[] = JSON.parse(a.receipt!);
  const items: Proposed[] = JSON.parse(a.proposal);
  for (const [i, r] of receipt.entries()) {
    if (r.kind === "existing") continue;
    const x = items[i];
    if (r.kind === "monthly") {
      if (
        !(await l.one(
          `SELECT 1 FROM schedules s WHERE id=? AND userId=? AND name=? AND amount=? AND start=? AND months IS ?
     AND NOT EXISTS(SELECT 1 FROM transactions WHERE scheduleId=s.id)`,
          r.id,
          l.user,
          x.description,
          x.amountPaise,
          x.date,
          x.months ?? null,
        ))
      )
        throw new Invalid("Plan changed or already linked.", 409);
      queue(l.sql("DELETE FROM schedules WHERE id=? AND userId=?", r.id, l.user));
    } else {
      const t = await entry(l, r.id);
      guard(t);
      if (
        t.accountId !== x.accountId ||
        t.categoryId !== x.categoryId ||
        dateKey(t.date) !== x.date ||
        t.description !== x.description ||
        paise(t.amount) !== x.amountPaise ||
        t.type !== "DEBIT" ||
        t.paymentMode !== x.paymentMode ||
        t.reference !== (x.reference ?? null) ||
        t.claims.length !== (x.shares?.length ?? 0) ||
        t.claims.some(
          (c) => !x.shares?.some((s) => s.person === c.person && s.amountPaise === paise(c.amount)),
        ) ||
        t.revision !== 2 ||
        t.kind !== "EXPENSE" ||
        t.hash !== "mcp:" + a.id + ":" + i ||
        t.source !== "MANUAL" ||
        t.contribution ||
        t.scheduleId ||
        t.linkedId ||
        t.isSplit ||
        (await l.one(
          `SELECT 1 FROM accounts WHERE id=? AND userId=? AND (verifiedOn>=? OR EXISTS(SELECT 1 FROM bank_ranges WHERE accountId=? AND ? BETWEEN firstDay AND lastDay)
       OR EXISTS(SELECT 1 FROM card_statements WHERE accountId=? AND closing>=?))
       UNION ALL SELECT 1 FROM capture_requests WHERE transactionId=? AND hash<>?`,
          t.accountId,
          l.user,
          x.date,
          t.accountId,
          x.date,
          t.accountId,
          x.date,
          r.id,
          t.hash,
        ))
      )
        throw new Invalid("Payment changed, reconciled or linked. Undo is unavailable.", 409);
      queue(l.sql("DELETE FROM transactions WHERE id=? AND userId=?", r.id, l.user));
    }
  }
}
export const actions = Router();
actions.get("/", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const requested = z.uuid().optional().parse(req.query.action);
  const rows = await l.rows<Action & { client: string; callback: string; active: number }>(
    `SELECT a.*,EXISTS(SELECT 1 FROM mcp_grants g WHERE g.id=a.grantId AND g.userId=a.userId AND g.approved=a.approved AND g.expiresAt>unixepoch() AND g.accessExpiresAt>unixepoch()) active
 FROM mcp_actions a WHERE a.userId=? ORDER BY a.id=? DESC,a.createdAt DESC LIMIT 30`,
    l.user,
    requested ?? "",
  );
  res.json(
    rows.map((a) => ({
      ...a,
      callback: new URL(a.callback).origin,
      proposal: JSON.parse(a.proposal),
      receipt: a.receipt && JSON.parse(a.receipt),
    })),
  );
});
actions.post("/:id", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const { decision, fingerprint } = z
    .strictObject({
      owner: z.literal(l.user),
      decision: z.enum(["approve", "cancel", "undo"]),
      fingerprint: z.string(),
    })
    .parse(req.body);
  const id = z.uuid().parse(req.params.id);
  const target = { approve: "posted", cancel: "cancelled", undo: "undone" }[decision];
  const lookup = () =>
    l.one<Action>(
      "SELECT * FROM mcp_actions WHERE id=? AND userId=? AND fingerprint=?",
      id,
      l.user,
      fingerprint,
    );
  const found = await lookup();
  if (!found) throw new Invalid("Unknown action.", 404);
  if (found.state === target) {
    res.json({ state: target });
    return;
  }
  if (decision === "cancel") {
    if (
      !(await l.one(
        "UPDATE mcp_actions SET state='cancelled',decidedAt=unixepoch() WHERE userId=? AND id=? AND state='pending' RETURNING id",
        l.user,
        id,
      ))
    )
      throw new Invalid("Already decided.", 409);
  } else
    await l
      .change(async (queue) => {
        const a = await lookup(),
          saving = decision === "approve";
        if (
          !a ||
          a.state !== (saving ? "pending" : "posted") ||
          (saving && a.ledgerVersion !== (await version(l)))
        )
          throw new Invalid("Draft or ledger changed. Start again.", 409);
        const items: Proposed[] = JSON.parse(a.proposal);
        checkScopes({ id: a.grantId, approved: a.approved }, items);
        // A failed comparison violates fresh_revision, rolling back the entire batch,
        // including when a grant was removed between validation and execution.
        queue(
          l.sql(
            `UPDATE users SET version=-1 WHERE id=? AND NOT EXISTS(
    SELECT 1 FROM mcp_actions a JOIN mcp_grants g ON g.id=a.grantId AND g.userId=a.userId
    WHERE a.id=? AND a.userId=? AND a.state=? AND a.approved=g.approved AND g.expiresAt>unixepoch()
    AND g.accessExpiresAt>unixepoch() AND ${saving ? "a.createdAt>unixepoch()-900" : "a.decidedAt>unixepoch()-86400"})`,
            l.user,
            id,
            l.user,
            a.state,
          ),
        );
        if (saving) {
          const receipt = await plan(l, items, id, queue);
          for (const [i, r] of receipt.entries())
            if (
              r.kind === "existing"
                ? !items[i].match?.endsWith("?id=" + encodeURIComponent(r.id))
                : items[i].match
            )
              throw new Invalid("Payment match changed.", 409);
          queue(
            l.sql(
              "UPDATE mcp_actions SET receipt=?,state='posted',decidedAt=unixepoch() WHERE id=?",
              JSON.stringify(receipt),
              id,
            ),
          );
        } else {
          await undo(l, a, queue);
          queue(l.sql("UPDATE mcp_actions SET state='undone',undoneAt=unixepoch() WHERE id=?", id));
        }
      })
      .catch(async (error) => {
        if ((await lookup())?.state !== target) throw error;
      });
  res.json({ state: target });
});
