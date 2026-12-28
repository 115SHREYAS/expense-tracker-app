import { Router } from "express";
import { z } from "zod";
import { TasksExtension, type TaskStore, type DetailedTask } from "@modelcontextprotocol/server/ext/tasks";
import { dateKey, Invalid } from "../src/services/domain";
import { Ledger } from "./db";
import { bills, dashboard, shift, unusual } from "./insights";
import { groupCycles } from "../src/services/cycle";
import { currentPlan } from "./planning";
import { dates, summary } from "./mcp-read";

const day = 86400000,
  minute = 60000;
type Job = {
  id: string;
  grantId: string;
  userId: string;
  created: number;
  updated: number;
  expires: number;
  attempts: number;
  input: string;
  status: "working" | "cancelled" | "completed" | "failed";
  output: string;
};
function snapshot(j: Job): DetailedTask {
  const base = {
    taskId: j.id,
    createdAt: new Date(j.created).toISOString(),
    lastUpdatedAt: new Date(j.updated).toISOString(),
    ttlMs: j.expires - j.created,
    pollIntervalMs: 15000,
  };
  if (j.status === "completed") return { ...base, status: j.status, result: JSON.parse(j.output) };
  if (j.status === "failed")
    return {
      ...base,
      status: j.status,
      error: { code: -32603, message: "Analysis failed after three attempts. Start a new analysis." },
    };
  return {
    ...base,
    status: j.status,
    ...(j.status === "working"
      ? { statusMessage: j.attempts ? "Processing, attempt " + j.attempts : "Queued" }
      : {}),
  };
}
export function taskExtension(l: Ledger, grantId: string) {
  const access =
    "id=? AND grantId=? AND userId=? AND expires>? AND EXISTS(SELECT 1 FROM mcp_grants g WHERE g.id=mcp_jobs.grantId AND g.userId=mcp_jobs.userId AND g.expiresAt>unixepoch() AND g.accessExpiresAt>unixepoch())";
  const store: TaskStore = {
    async create(params) {
      if (params.principal !== grantId) throw new Invalid("Invalid connection.");
      const now = Date.now(),
        id = crypto.randomUUID();
      const job = await l.one<Job>(
        `INSERT INTO mcp_jobs(id,grantId,userId,input,created,updated,expires,available)
      SELECT ?,id,userId,?,?,?,?,? FROM mcp_grants WHERE id=? AND userId=? AND expiresAt>unixepoch() AND accessExpiresAt>unixepoch()
      AND (SELECT count(*) FROM mcp_jobs WHERE grantId=? AND status='working' AND expires>?)<5 RETURNING *`,
        id,
        JSON.stringify(dates.parse(params.context)),
        now,
        now,
        now + day,
        now,
        grantId,
        l.user,
        grantId,
        now,
      );
      if (!job) throw new Invalid("Reconnect or finish an existing analysis.");
      return snapshot(job);
    },
    async get(id, who) {
      if (who?.principal !== grantId) return;
      const job = await l.one<Job>("SELECT * FROM mcp_jobs WHERE " + access, id, grantId, l.user, Date.now());
      return job ? snapshot(job) : undefined;
    },
    async update(id, _responses, who) {
      // This analysis never requests task input. As in the SDK store, stale replies are no-ops.
      return !!(await store.get(id, who));
    },
    async cancel(id, who) {
      if (who?.principal !== grantId) return false;
      const now = Date.now();
      return !!(await l.one(
        `UPDATE mcp_jobs SET status=CASE WHEN status='working' THEN 'cancelled' ELSE status END,
       updated=CASE WHEN status='working' THEN ? ELSE updated END,lease=NULL WHERE ${access} RETURNING id`,
        now,
        id,
        grantId,
        l.user,
        now,
      ));
    },
  };
  return new TasksExtension(store, { principal: () => grantId, defaultPollIntervalMs: 15000 });
}

export async function analyze(l: Ledger, origin: string, input: z.infer<typeof dates>) {
  const report = await dashboard(l, origin, input);
  const { startDate, endDate, accountId } = report.current;
  const days = await l.rows<{ date: string; value: number }>(
    `
 SELECT t.date,sum(s.value) value FROM spending s JOIN transactions t ON t.id=s.id AND t.userId=s.userId
 WHERE t.userId=? AND t.date BETWEEN ? AND ? AND (? IS NULL OR t.accountId=?) GROUP BY t.date ORDER BY t.date`,
    l.user,
    startDate,
    endDate,
    accountId ?? null,
    accountId ?? null,
  );
  const monthly = groupCycles(days, report.budgetCycle.startDay).map(({ period, value }) => ({
    month: period.startDate.slice(0, 7),
    startDate: period.startDate < startDate ? startDate : period.startDate,
    endDate: period.endDate > endDate ? endDate : period.endDate,
    personalPaise: value,
  }));
  return { ...report, monthly };
}
async function runAnalysis(db: D1Database, origin: string, now: number) {
  const lease = crypto.randomUUID();
  // Reclaim after a crashed invocation. Only this attempt can publish a result.
  const job = await db
    .prepare(
      `UPDATE mcp_jobs SET lease=?,attempts=attempts+1,available=?,updated=?
 WHERE id=(SELECT j.id FROM mcp_jobs j JOIN mcp_grants g ON j.grantId=g.id AND j.userId=g.userId
 WHERE g.expiresAt>unixepoch() AND j.status='working' AND j.available<=? AND j.expires>? ORDER BY j.available LIMIT 1)
 RETURNING *`,
    )
    .bind(lease, now + 5 * minute, now, now, now)
    .first<Job>();
  if (!job) return false;
  const l = new Ledger(db, job.userId);
  const guard =
    " WHERE id=? AND status='working' AND lease=? AND expires>unixepoch()*1000 AND EXISTS(SELECT 1 FROM mcp_grants WHERE id=mcp_jobs.grantId AND userId=mcp_jobs.userId AND expiresAt>unixepoch())";
  try {
    if (job.attempts > 3) throw new Invalid("Retries exhausted");
    const data = await analyze(l, origin, dates.parse(JSON.parse(job.input)));
    const output = JSON.stringify({
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: data,
    });
    await l
      .sql(
        "UPDATE mcp_jobs SET status='completed',updated=?,output=?,lease=NULL" + guard,
        Date.now(),
        output,
        job.id,
        lease,
      )
      .run();
  } catch {
    await l
      .sql(
        "UPDATE mcp_jobs SET status=?,available=?,updated=?,lease=NULL" + guard,
        job.attempts >= 3 ? "failed" : "working",
        now + minute * job.attempts,
        Date.now(),
        job.id,
        lease,
      )
      .run();
  }
  return true;
}

const settings = z.strictObject({
  owner: z.string(),
  grantId: z.uuid(),
  weekly: z.boolean(),
  unusual: z.boolean(),
  reminders: z.boolean(),
  hour: z.int().min(0).max(23),
  lead: z.int().min(0).max(14),
});
type Preference = {
  userId: string;
  grantId: string;
  revision: string;
  weekly: number;
  unusual: number;
  reminders: number;
  hour: number;
  lead: number;
};
export const automation = Router();
automation.get("/", async (_, res) => {
  const l: Ledger = res.locals.ledger;
  const preferences = await l.one(
    `SELECT p.grantId,weekly,unusual,reminders,hour,lead FROM mcp_preferences p JOIN mcp_grants g ON p.grantId=g.id AND p.userId=g.userId WHERE p.userId=? AND g.expiresAt>unixepoch()`,
    l.user,
  );
  const inbox = await l.rows(
    "SELECT title,message,url,created FROM mcp_inbox WHERE userId=? ORDER BY created DESC,event LIMIT 30",
    l.user,
  );
  res.json({ preferences, inbox });
});
automation.post("/", async (req, res) => {
  const l: Ledger = res.locals.ledger;
  const s = settings.parse(req.body);
  if (s.owner !== l.user) throw new Invalid("Account changed.", 403);
  if (!(s.weekly || s.unusual || s.reminders)) {
    await l.sql("DELETE FROM mcp_preferences WHERE userId=?", l.user).run();
  } else if (
    !(await l.one(
      `INSERT INTO mcp_preferences(userId,grantId,revision,weekly,unusual,reminders,hour,lead,available)
 SELECT userId,id,?,?,?,?,?,?,0 FROM mcp_grants WHERE userId=? AND id=? AND expiresAt>unixepoch() AND accessHash IS NOT NULL
 ON CONFLICT(userId) DO UPDATE SET grantId=excluded.grantId,revision=excluded.revision,weekly=excluded.weekly,
 unusual=excluded.unusual,reminders=excluded.reminders,hour=excluded.hour,lead=excluded.lead,available=0 RETURNING userId`,
      crypto.randomUUID(),
      +s.weekly,
      +s.unusual,
      +s.reminders,
      s.hour,
      s.lead,
      l.user,
      s.grantId,
    ))
  )
    throw new Invalid("Choose an active connection.", 403);
  res.sendStatus(204);
});
const money = (n: number) => (n / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
async function deliver(l: Ledger, origin: string, p: Preference, now: number) {
  const local = new Date(now + 330 * minute),
    date = dateKey(local);
  const notices: { event: string; title: string; message: string; url: string }[] = [];
  const send = (event: string, title: string, message: string, url: string) =>
    notices.push({ event, title, message, url });
  const ready = local.getUTCHours() >= p.hour;
  if (ready) {
    if (p.weekly) {
      const monday = shift(date, -((local.getUTCDay() + 6) % 7));
      const range = { startDate: shift(monday, -7), endDate: shift(monday, -1) };
      const r = await summary(l, origin, range);
      const plan = await currentPlan(l, date);
      send(
        "week:" + monday,
        "Weekly report · " + range.startDate + " – " + range.endDate,
        money(r.personalPaise) +
          " personal · " +
          money(r.grossPaidPaise) +
          " paid · " +
          money(r.grossRefundedPaise) +
          " refunded. Cycle " +
          plan.cycle.startDate +
          " – " +
          plan.cycle.endDate +
          " as of " +
          date +
          (plan.dailyPaise === null
            ? " · no income recorded"
            : " · " +
              money(plan.availablePaise) +
              " after commitments and savings · " +
              money(plan.dailyPaise) +
              "/day"),
        origin + "/insights?" + new URLSearchParams(range),
      );
    }
    if (p.unusual) {
      for (const x of await unusual(l, origin, shift(date, -1), date)) {
        send(
          "unusual:" + x.activityUrl,
          "Review spending · " + x.date,
          money(x.personalPaise) +
            " personal vs " +
            money(x.baselinePaise) +
            " average across " +
            x.sample +
            " prior expenses. Check this payment.",
          x.activityUrl,
        );
      }
    }
    if (p.reminders) {
      for (const b of await bills(l, origin, date, shift(date, p.lead))) {
        send(
          "due:" + b.kind + ":" + b.id + ":" + b.due,
          "Upcoming " + (b.kind === "card" ? "card bill" : "plan") + " · " + b.due,
          b.name + " · " + money(b.remainingPaise) + " remaining. Check before paying.",
          b.url,
        );
      }
    }
  }
  const next = Date.parse(date) + p.hour * 60 * minute - 330 * minute + (ready ? day : 0);
  // Publish a bounded group and advance its clock in one transaction.
  await l.db.batch([
    l.sql(
      `INSERT OR IGNORE INTO mcp_inbox(userId,event,title,message,url,created)
   SELECT p.userId,value->>'event',value->>'title',value->>'message',value->>'url',?
   FROM mcp_preferences p JOIN mcp_grants g ON g.id=p.grantId AND g.userId=p.userId,json_each(?)
   WHERE p.userId=? AND p.revision=? AND g.expiresAt>unixepoch()`,
      now,
      JSON.stringify(notices),
      l.user,
      p.revision,
    ),
    l.sql("UPDATE mcp_preferences SET available=? WHERE userId=? AND revision=?", next, l.user, p.revision),
  ]);
}
export async function runJobs(db: D1Database, origin: string, now: number) {
  await db.batch([
    db.prepare("DELETE FROM mcp_jobs WHERE expires<=?").bind(now),
    db.prepare("DELETE FROM mcp_inbox WHERE created<?").bind(now - 90 * day),
    db.prepare(
      "DELETE FROM mcp_preferences WHERE grantId IN (SELECT id FROM mcp_grants WHERE expiresAt<=unixepoch())",
    ),
  ]);
  await runAnalysis(db, origin, now);
  const rows = await db
    .prepare(
      `UPDATE mcp_preferences SET available=? WHERE userId IN
 (SELECT userId FROM mcp_preferences WHERE available<=? ORDER BY available LIMIT 3) RETURNING *`,
    )
    .bind(now + 5 * minute, now)
    .all<Preference>();
  for (const p of rows.results) {
    try {
      await deliver(new Ledger(db, p.userId), origin, p, now);
    } catch {
      console.warn("Scheduled report deferred until lease expiry");
    }
  }
}
