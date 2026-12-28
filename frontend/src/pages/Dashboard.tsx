import OverviewOptions from "../components/OverviewOptions";
import { OverviewPreferences } from "../context/ledgerDisplay";
import { spendingPace } from "../lib/overview";
import { useCallback, useState, useContext } from "react";
import { useAuth } from "../context/useAuth";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronDown, ReceiptText, Upload } from "lucide-react";
import api, { cloudflare } from "../lib/api";
import { EntryAmount } from "../components/Sharing";
import { cents, getLedger, transactionDate, treatments, type Transaction } from "../lib/finance";
import { useResource } from "../lib/useResource";
import { useAmounts } from "../context/ledgerDisplay";
import { readPreference, writePreference } from "../lib/quickEntry";
import BillReview from "../components/BillReview";
import { CategoryIcon, Pending, Progress } from "../components/UI";
import { CategoryChart, SpendingChart, type Breakdown, type TimePoint } from "../components/Charts";
import {
  cycleFor,
  dates,
  daysBetween,
  shift,
  monthIndex,
  cycleAt,
  getPlan,
  type Cycle,
} from "../lib/planning";
import Allowance from "../components/Allowance";
import "./Dashboard.css";

interface Summary {
  totalExpense: number;
  totalIncome: number;
  transactionCount: number;
  bankChange: number;
  review: number;
  pending: number;
}

interface BudgetStatus {
  budgetId: string;
  categoryName: string;
  budgetAmount: number;
  spent: number;
  percentage: number;
  status: "under" | "warning" | "over";
}

const periods = {
  month: "This cycle",
  last: "Previous cycle",
  week: "Last 7 days",
  rolling: "Last 30 days",
  year: "Year to date",
};
type Period = keyof typeof periods;

async function loadDashboard(period: Period) {
  const plan = await getPlan();
  const day = plan.cycle.startDay;
  const yearly = period === "year";
  const { startDate, endDate } =
    period === "last"
      ? cycleFor(plan.asOf, day, -1)
      : {
          startDate:
            period === "month"
              ? plan.cycle.startDate
              : yearly
                ? plan.asOf.slice(0, 4) + "-01-01"
                : shift(plan.asOf, period === "week" ? -6 : -29),
          endDate: plan.asOf,
        };
  const params = { startDate, endDate };
  const [overview, ledger] = await Promise.all([
    api.get<{ summary: Summary; categories: Breakdown[]; days: TimePoint[]; recent: Transaction[] }>(
      "/analytics/overview",
      { params },
    ),
    getLedger(),
  ]);
  const totals = new Map<string, number>();
  for (const d of overview.data.days) {
    const key = yearly ? cycleFor(d.date, day).startDate.slice(0, 7) : d.date;
    totals.set(key, (totals.get(key) ?? 0) + cents(d.amount));
  }
  const series: TimePoint[] = [];
  if (yearly) {
    for (let i = monthIndex(cycleFor(startDate, day).startDate); i <= monthIndex(plan.cycle.startDate); i++) {
      const cycle = cycleAt(i, day);
      const date = cycle.startDate.slice(0, 7);
      series.push({
        date,
        amount: (totals.get(date) ?? 0) / 100,
        range: dates({
          startDate: cycle.startDate < startDate ? startDate : cycle.startDate,
          endDate: cycle.endDate > endDate ? endDate : cycle.endDate,
        }),
      });
    }
  } else {
    for (let date = startDate; date <= endDate; date = shift(date, 1))
      series.push({ date, amount: (totals.get(date) ?? 0) / 100 });
  }
  return {
    ...overview.data,
    ledger,
    series,
    params,
    plan,
    budgetCycle: cycleFor(params.endDate, day),
    query: new URLSearchParams(params).toString(),
  };
}

function Pace({ data }: { data: Awaited<ReturnType<typeof loadDashboard>> }) {
  const { cash, money, hidden } = useAmounts();
  const previous = cycleFor(data.plan.asOf, data.plan.cycle.startDay, -1);
  const length = Math.min(data.series.length, daysBetween(previous.startDate, previous.endDate) + 1);
  const startDate = previous.startDate,
    endDate = shift(startDate, length - 1);
  const load = useCallback(
    async () => (await api.get<TimePoint[]>("/analytics/over-time", { params: { startDate, endDate } })).data,
    [startDate, endDate],
  );
  const prior = useResource(load);
  const { delta, mean, high } = spendingPace(data.series, length, prior.data);
  if (hidden) return null;
  return (
    <section className="pace-overview">
      <div>
        <h2>Spending pace</h2>
        <p className="muted">
          Personal spend over {data.series.length} {data.series.length === 1 ? "day" : "days"}, including
          today
        </p>
      </div>
      <div>
        <strong className="numbers">{cash(mean)} a day</strong>
        {delta !== null ? (
          <p>
            First {length} {length === 1 ? "day" : "days"} ·{" "}
            {delta === 0
              ? "Same spend as"
              : cash(Math.abs(delta)) + (delta > 0 ? " more than" : " less than")}{" "}
            <Link
              className="text-button"
              to={"/transactions?scope=spending&startDate=" + startDate + "&endDate=" + endDate}
            >
              {dates({ startDate, endDate })}
            </Link>
          </p>
        ) : (
          <p className="muted">
            {prior.failed
              ? "Previous cycle unavailable"
              : prior.data
                ? "No spending recorded for the same days last cycle"
                : "Checking the previous cycle…"}
          </p>
        )}
      </div>
      {high && (
        <div>
          <Link
            className="text-button"
            to={"/transactions?scope=spending&startDate=" + high.date + "&endDate=" + high.date}
          >
            Review {transactionDate(high.date)} · {money(high.amount)}
          </Link>
          <p className="muted">At least twice the daily average, counting negative days as zero.</p>
        </div>
      )}
    </section>
  );
}

function CashFlow({ data }: { data: Awaited<ReturnType<typeof loadDashboard>> }) {
  const { summary, series, query } = data;
  return (
    <section className="cash-flow numbers" aria-label="Financial summary">
      <div className="min-w-0">
        <p className="muted data-period">{dates(data.params)}</p>
        <SpendingChart data={series} balance={summary.totalExpense} />
        <div className="section-heading">
          <Link className="text-button" to={"/transactions?scope=spending&" + query}>
            See personal spending
          </Link>
          {cloudflare && (
            <Link className="text-button" to={"/insights?" + query}>
              Compare spending
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function Totals({ data: { summary, ledger, query } }: { data: Awaited<ReturnType<typeof loadDashboard>> }) {
  const { money } = useAmounts();
  return (
    <dl className="cash-totals">
      <div>
        <dt>
          Income <ArrowDownLeft size={18} />
        </dt>
        <dd>
          <Link to={"/transactions?kind=INCOME&" + query}>{money(summary.totalIncome)}</Link>
        </dd>
      </div>
      <div>
        <dt>
          Bank change <ArrowUpRight size={18} />
        </dt>
        <dd>
          <Link to={"/transactions?scope=bank&" + query}>
            {ledger.accounts.some((a) => a.type === "BANK") ? money(summary.bankChange) : "—"}
          </Link>
        </dd>
      </div>
      <div>
        <dt>Owed to you now</dt>
        <dd>
          <Link to="/people" className="received">
            {money(ledger.toCollect)}
          </Link>
        </dd>
      </div>
    </dl>
  );
}
function BudgetTracker({ cycle }: { cycle: Cycle }) {
  const { money } = useAmounts();
  const { year, month: monthNumber, startDay } = cycle;
  const load = useCallback(
    async () =>
      (
        await api.get<BudgetStatus[]>("/analytics/budget-status", {
          params: { month: monthNumber, year, startDay },
        })
      ).data,
    [monthNumber, year, startDay],
  );
  const budgets = useResource(load);

  return (
    <section className="budget-tracker">
      <div className="section-heading">
        <div>
          <h2>Budgets</h2>
          <p className="muted">{dates(cycle)}</p>
        </div>
        <Link className="text-button" to="/budgets">
          Manage
        </Link>
      </div>
      {!budgets.data ? (
        <Pending {...budgets} />
      ) : budgets.data.length === 0 ? (
        <div className="chart-empty">
          Set a monthly spending limit for each category.
          <Link to="/budgets" className="text-button">
            Set a budget
          </Link>
        </div>
      ) : (
        <ul className="budget-preview">
          {budgets.data.map((b) => (
            <li key={b.budgetId} data-status={b.status}>
              <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                <span className="font-semibold">{b.categoryName}</span>
                <span className="numbers muted">
                  {money(b.spent)} of {money(b.budgetAmount)}
                </span>
              </div>
              <Progress value={b.percentage} />
              {b.status !== "under" && (
                <p>
                  {b.spent > b.budgetAmount
                    ? money(b.spent - b.budgetAmount) + " over budget"
                    : b.spent === b.budgetAmount
                      ? "Budget reached"
                      : b.percentage + "% used"}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Recent({ items, query }: { items: Transaction[]; query: string }) {
  return (
    <section className="activity">
      <div className="section-heading">
        <h2>Recent transactions</h2>
        <Link className="text-button" to={"/transactions?" + query}>
          View all
        </Link>
      </div>
      <ul className="activity-list">
        {items.map((t) => (
          <li key={t.id}>
            <div className="merchant">
              <CategoryIcon name={t.isSplit ? "split" : t.category?.icon} />
              <Link className="truncate" to={"/transactions?id=" + t.id} title={t.description}>
                {t.description}
              </Link>
            </div>
            <span className="muted activity-category">
              {t.kind !== "EXPENSE"
                ? treatments[t.kind]
                : t.claims.length
                  ? "Shared bill"
                  : t.isSplit
                    ? "Split payment"
                    : t.category?.name || "Uncategorized"}
            </span>
            <time className="muted" dateTime={t.date}>
              {transactionDate(t.date)}
            </time>
            <EntryAmount item={t} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SetupPrompt({ onSkip }: { onSkip: () => void }) {
  return (
    <section className="setup-prompt section-heading">
      <div>
        <h2>Plan your first month</h2>
        <p>
          Start with your salary day and an account. Add income, bills and a savings goal to see what’s left
          to spend.
        </p>
      </div>
      <div className="actions">
        <Link className="button primary" to="/setup">
          Start guided setup
        </Link>
        <Link className="button" to="/upload">
          Import statement
        </Link>
        <button className="text-button" onClick={onSkip}>
          Skip for now
        </button>
      </div>
    </section>
  );
}

export default function Dashboard() {
  const { money } = useAmounts();
  const {
    settings: { hidden },
  } = useContext(OverviewPreferences);
  const [expanded, expand] = useState(false);
  const [period, setPeriod] = useState<Period>("month");
  const load = useCallback(() => loadDashboard(period), [period]);
  const dashboard = useResource(load);
  const { data } = dashboard;
  const { user } = useAuth();
  const skipKey = "balance-setup-skipped:" + user?.id;
  const [skipped, skip] = useState(() => readPreference(skipKey) === "yes");
  const offerSetup = !skipped && data && !data.ledger.accounts.length && !data.ledger.unassigned;

  return (
    <>
      <div className="page-heading">
        <h1>Overview</h1>
        <div className="actions">
          <OverviewOptions />
          <label className="period">
            <CalendarDays size={16} />
            <select
              aria-label="Date range"
              value={period}
              onChange={(event) => setPeriod(event.target.value as Period)}
            >
              {Object.entries(periods).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </label>
        </div>
      </div>
      {!data ? (
        <Pending {...dashboard} />
      ) : (
        <div className="dashboard-grid">
          {offerSetup && (
            <SetupPrompt
              onSkip={() => {
                writePreference(skipKey, "yes");
                skip(true);
              }}
            />
          )}
          {(data.ledger.accounts.length > 0 ||
            data.summary.transactionCount > 0 ||
            data.ledger.unassigned > 0 ||
            data.plan.bills.length > 0) && (
            <>
              <div className={"cycle-summary" + (period === "month" ? "" : " single")}>
                {period === "month" && <Allowance plan={data.plan} />}
                <CashFlow data={data} />
              </div>
              <Totals data={data} />
              <section className="next-strip">
                {data.ledger.toPay > 0 && (
                  <Link to="/people">
                    You owe <b className="numbers">{money(data.ledger.toPay)}</b>
                  </Link>
                )}
                {data.ledger.accounts
                  .filter((a) => a.statements[0]?.remaining > 0)
                  .map((a) => (
                    <Link key={a.id} to="/accounts">
                      {a.name} due {transactionDate(a.statements[0].due)}{" "}
                      <b className="numbers">{money(a.statements[0].remaining)}</b>
                    </Link>
                  ))}
                {data.summary.review > 0 && (
                  <Link className="text-button" to={"/transactions?kind=REVIEW&" + data.query}>
                    {data.summary.review} to review
                  </Link>
                )}
                {data.summary.pending > 0 && (
                  <Link className="text-button" to={"/transactions?kind=PENDING&" + data.query}>
                    {data.summary.pending} pending
                  </Link>
                )}
                {data.ledger.accounts
                  .filter((a) => a.verified?.stale)
                  .map((a) => (
                    <Link key={a.id} className="text-button" to={"/accounts/check/" + a.id}>
                      Recheck {a.name}
                    </Link>
                  ))}
              </section>
              {period === "month" && !hidden.includes("pace") && data.days.length > 0 && <Pace data={data} />}
              {period === "month" && !hidden.includes("bills") && data.plan.bills.length > 0 && (
                <section className="upcoming">
                  <div className="section-heading">
                    <h2>Bills this cycle</h2>
                    <Link className="text-button" to="/schedules">
                      View all
                    </Link>
                  </div>
                  {data.plan.bills.slice(0, expanded ? undefined : 3).map((b) => (
                    <BillReview
                      key={b.id + b.due}
                      bill={b}
                      asOf={data.plan.asOf}
                      refresh={dashboard.refresh}
                    />
                  ))}
                  {data.plan.bills.length > 3 && (
                    <button
                      className="text-button"
                      aria-expanded={expanded}
                      onClick={() => expand(!expanded)}
                    >
                      {expanded ? "Show fewer bills" : "Show all " + data.plan.bills.length + " bills"}
                    </button>
                  )}
                </section>
              )}
            </>
          )}
          {data.summary.transactionCount > 0 ? (
            <>
              {!hidden.includes("recent") && <Recent items={data.recent} query={data.query} />}
              {!hidden.includes("categories") && <CategoryChart data={data.categories} query={data.query} />}
            </>
          ) : (
            !offerSetup && (
              <section className="empty col-span-full">
                <ReceiptText size={32} />
                <h2>No transactions in this period</h2>
                <p>Add a transaction or import a bank statement to see your spending here.</p>
                <Link to="/upload" className="button">
                  <Upload size={16} />
                  Import statement
                </Link>
              </section>
            )
          )}
          {!hidden.includes("budgets") && data.ledger.accounts.length > 0 && (
            <BudgetTracker cycle={data.budgetCycle} />
          )}
        </div>
      )}
    </>
  );
}
