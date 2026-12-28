import { useAmounts } from "../context/ledgerDisplay";
import { transactionDate } from "../lib/format";
import { useState, type ReactNode } from "react";

type Period = {
  startDate: string;
  endDate: string;
  personalPaise: number;
  grossPaidPaise: number;
  grossRefundedPaise: number;
  activityUrl: string;
  accountId?: string;
};
export type Report = {
  current: Period;
  prior: Period;
  deltaPaise: number;
  accounts: { id: string; name: string }[];
  changes: {
    name: string;
    categoryId: string | null;
    deltaPaise: number;
    previousPaise: number;
    currentPaise: number;
    currentUrl?: string;
    priorUrl?: string;
  }[];
  selected?: string | null;
  moreCategories: boolean;
  payments: {
    date: string;
    description: string;
    allocatedPaise: number;
    grossPaise: number;
    activityUrl: string;
  }[];
  anomalies: { description: string; personalPaise: number; baselinePaise: number; activityUrl: string }[];
  anomalyRule: string;
  possibleSubscriptions: {
    description: string;
    grossPaise: number;
    occurrences: number;
    activityUrl: string;
  }[];
  patternRule: string;
  asOf: string;
  through: string;
  upcoming: { due: string; name: string; remainingPaise: number; url: string }[];
  shares: { date: string; direction: string; remainingPaise: number; activityUrl: string }[];
  budgetAssumption: string;
  budgetMonth: string;
  budgetCycle?: { startDate: string; endDate: string };
  budgets: { name: string; spentPaise: number; budgetPaise: number; projectedPaise: number | null }[];
  reconciliation: {
    name: string;
    firstDay: string;
    lastDay: string;
    gapPaise: number;
    statementClosePaise: number;
    openingPaise: number;
    movementPaise: number;
    reviewCount: number;
    activityUrl: string;
  }[];
  evidenceRule: string;
  dashboardUrl: string;
};
const css = `
.spend{max-width:760px;margin:auto;padding:12px;font:14px/1.5 "Geist Variable",system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;--rule:color-mix(in srgb,currentColor 18%,transparent)}
.spend form,.spend .pair{display:flex;align-items:end;gap:10px;flex-wrap:wrap}
.spend label{flex:1 1 125px;min-width:0;font-size:13px}
.spend :is(input,select,button){display:block;background:transparent;color:inherit;cursor:pointer;padding:8px;border:1px solid var(--rule);border-radius:7px;box-sizing:border-box;font:inherit}
.spend :is(input,select){width:100%;min-height:40px}
.spend form button{background:#ff9148;color:#201305;font-weight:600}
.spend h1{font-size:24px;margin:0 0 14px;letter-spacing:-.04em}
.spend h2,.spend summary{font-weight:600;font-size:16px;margin:0;cursor:pointer}
.spend :is(section,details){margin-top:15px;border-top:1px solid var(--rule);padding:12px 0 0}
.spend p{margin:6px 0}
.spend a{color:inherit;text-decoration:underline;text-underline-offset:3px}
.spend :focus-visible{outline:3px solid #e36314}
.spend button.row{display:grid;width:100%;border:0;text-align:left;grid-template-columns:1fr 26% auto;gap:9px;align-items:center}
.spend button.row:is(:hover,[aria-pressed=true]){background:color-mix(in srgb,currentColor 8%,transparent)}
.spend .axis{height:22px;position:relative;background:linear-gradient(90deg,transparent 49%,var(--rule) 49% 51%,transparent 51%)}
.spend .axis i{height:10px;top:6px;position:absolute;border-radius:2px}
.spend small{display:block;font-size:12px;opacity:.82}
.spend strong{font-size:20px;letter-spacing:-.025em}
`;
export default function Spending({
  initial,
  load,
  open,
}: {
  initial: Report;
  load: (args: object) => Promise<Report>;
  open?: (href: string) => Promise<void>;
}) {
  const { cash: money, hidden } = useAmounts();
  const signed = (p: number) => (!hidden && p > 0 ? "+" : "") + money(p);
  const [r, set] = useState(initial),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const c = r.current,
    p = r.prior;
  const max = Math.max(1, ...r.changes.map((x) => Math.abs(x.deltaPaise)));
  const selected = r.changes.find((x) => x.categoryId === r.selected);
  async function update(args: object) {
    wait(true);
    fail("");
    try {
      set(await load(args));
    } catch {
      fail("Couldn’t update. Check the dates (1–366 days) or open Expense Tracker.");
    } finally {
      wait(false);
    }
  }
  const link = (url: string, children: ReactNode) => (
    <a
      href={url}
      onClick={
        open
          ? (e) => {
              e.preventDefault();
              open(url).catch(() => fail("Copy this link to open it in your browser. " + url));
            }
          : undefined
      }
    >
      {children}
    </a>
  );
  return (
    <article className="spend" aria-busy={busy}>
      <style>{css}</style>
      <h1>Compare spending</h1>
      <form
        key={c.startDate + c.endDate + (c.accountId ?? "")}
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          if (!values.accountId) delete values.accountId;
          void update(values);
        }}
      >
        <label>
          From
          <input required name="startDate" type="date" defaultValue={c.startDate} />
        </label>
        <label>
          Through
          <input required name="endDate" type="date" defaultValue={c.endDate} />
        </label>
        <label>
          Account
          <select name="accountId" defaultValue={c.accountId ?? ""}>
            <option value="">All accounts</option>
            {r.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <button disabled={busy}>{busy ? "Loading…" : "Compare"}</button>
      </form>
      <div className="pair mt-2">
        {(["current", "previous"] as const).map((cycle) => (
          <button
            key={cycle}
            disabled={busy}
            onClick={() => update({ cycle, ...(c.accountId ? { accountId: c.accountId } : {}) })}
          >
            {cycle === "current" ? "This cycle" : "Previous cycle"}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <section aria-live="polite">
        <p>
          <strong>{money(c.personalPaise)} personal</strong> · {signed(r.deltaPaise)} vs{" "}
          {link(p.activityUrl, transactionDate(p.startDate) + " – " + transactionDate(p.endDate))}
        </p>
        <p>
          {link(c.activityUrl, transactionDate(c.startDate) + " – " + transactionDate(c.endDate))} ·{" "}
          {money(c.grossPaidPaise)} paid · {money(c.grossRefundedPaise)} refunded
        </p>
        <small>Prior → current personal spending · Select a category to see payments</small>
        {r.changes.map((x) => (
          <button
            className="row"
            disabled={busy}
            aria-pressed={r.selected === x.categoryId}
            key={x.categoryId ?? ""}
            onClick={() =>
              update({
                startDate: c.startDate,
                endDate: c.endDate,
                accountId: c.accountId,
                categoryId: r.selected === x.categoryId ? undefined : x.categoryId,
              })
            }
          >
            <span>
              <bdi>{x.name}</bdi>
              <small>
                {money(x.previousPaise)} → {money(x.currentPaise)}
              </small>
            </span>
            <span className="axis">
              <i
                style={{
                  width: (50 * Math.abs(x.deltaPaise)) / max + "%",
                  [x.deltaPaise < 0 ? "right" : "left"]: "50%",
                  background: x.deltaPaise < 0 ? "#238778" : "#e36314",
                }}
              />
            </span>
            <b>{signed(x.deltaPaise)}</b>
          </button>
        ))}
        {r.moreCategories && <small>Showing the 30 largest changes.</small>}
      </section>
      <section>
        <h2>{selected?.name ?? "All categories"} · Largest allocations</h2>
        {selected?.currentUrl && link(selected.currentUrl, "Current Activity")}{" "}
        {selected?.priorUrl && link(selected.priorUrl, "Prior Activity")}
        {r.payments.map((x) => (
          <p key={x.activityUrl}>
            {link(x.activityUrl, <bdi>{x.description}</bdi>)} · {transactionDate(x.date)} ·{" "}
            {money(x.allocatedPaise)} of {money(x.grossPaise)}
          </p>
        ))}
        {!r.payments.length && <p>No personal spending in this selection.</p>}
      </section>
      <details>
        <summary>Open shares from this period ({r.shares.length})</summary>
        {r.shares.map((x) => (
          <p key={x.activityUrl}>
            {link(x.activityUrl, transactionDate(x.date))} · {x.direction} {money(x.remainingPaise)}
          </p>
        ))}
      </details>
      <details>
        <summary>
          Bills due {transactionDate(r.asOf)} – {transactionDate(r.through)}
        </summary>
        {c.accountId && <small>Choose all accounts to include monthly plans.</small>}
        {r.upcoming.map((x, i) => (
          <p key={i}>
            {transactionDate(x.due)} · {link(x.url, x.name)} · {money(x.remainingPaise)}
          </p>
        ))}
        {!r.upcoming.length && <p>No upcoming bills found.</p>}
      </details>
      <details>
        <summary>Unusual spending ({r.anomalies.length})</summary>
        <p>{r.anomalyRule}</p>
        {r.anomalies.map((x) => (
          <p key={x.activityUrl}>
            {link(x.activityUrl, x.description)} · {money(x.personalPaise)} vs {money(x.baselinePaise)}{" "}
            average
          </p>
        ))}
      </details>
      <details>
        <summary>Possible subscriptions ({r.possibleSubscriptions.length})</summary>
        <p>{r.patternRule}</p>
        {r.possibleSubscriptions.map((x) => (
          <p key={x.activityUrl}>
            {link(x.activityUrl, x.description)} · {x.occurrences} × {money(x.grossPaise)}
          </p>
        ))}
      </details>
      <details>
        <summary>
          Budget pace ·{" "}
          {r.budgetCycle
            ? transactionDate(r.budgetCycle.startDate) + " – " + transactionDate(r.budgetCycle.endDate)
            : r.budgetMonth}
        </summary>
        <p>{r.budgetAssumption}</p>
        {r.budgets.map((x, i) => (
          <p key={i}>
            {x.name} · {money(x.spentPaise)} of {money(x.budgetPaise)} ·{" "}
            {x.projectedPaise === null ? "No estimate yet" : "Projected " + money(x.projectedPaise)}
          </p>
        ))}
        {!r.budgets.length && <p>No budgets in this view.</p>}
      </details>
      <details>
        <summary>Check bank statements</summary>
        <p>{r.evidenceRule}</p>
        {r.reconciliation.map((x, i) => (
          <p key={i}>
            {link(
              x.activityUrl,
              x.name + " · " + transactionDate(x.firstDay) + " – " + transactionDate(x.lastDay),
            )}{" "}
            · Opening {money(x.openingPaise)} · Movement {signed(x.movementPaise)} · Close{" "}
            {money(x.statementClosePaise)} · Gap {signed(x.gapPaise)} · {x.reviewCount} pending or in review
          </p>
        ))}
        {!r.reconciliation.length && <p>No overlapping bank statements.</p>}
      </details>
      {open && <p>{link(r.dashboardUrl, "Open in Expense Tracker")}</p>}
    </article>
  );
}
