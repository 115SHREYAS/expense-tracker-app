import { useCallback, useState } from "react";
import { useAuth } from "../context/useAuth";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronDown, ReceiptText, Upload } from "lucide-react";
import api from "../lib/api";
import { EntryAmount } from "../components/Sharing";
import {
  currentDay,
  getLedger,
  localDate,
  money,
  transactionDate,
  treatments,
  type Transaction,
} from "../lib/finance";
import { useResource } from "../lib/useResource";
import AddTransaction from "../components/AddTransaction";
import { CategoryIcon, Pending, Progress } from "../components/UI";
import { CategoryChart, SpendingChart, type Breakdown, type TimePoint } from "../components/Charts";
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
  month: "This month",
  last: "Previous month",
  week: "Last 7 days",
  rolling: "Last 30 days",
  year: "Year to date",
};
type Period = keyof typeof periods;

async function loadDashboard(period: Period) {
  const today = new Date(currentDay() + "T12:00:00");
  const start = new Date(today);
  const yearly = period === "year";
  if (yearly) start.setMonth(0, 1);
  else if (period === "month") start.setDate(1);
  else if (period === "last") {
    start.setMonth(start.getMonth() - 1, 1);
    today.setDate(0);
  } else start.setDate(today.getDate() - (period === "week" ? 6 : 29));
  const params = { startDate: localDate(start), endDate: localDate(today) };
  const [overview, ledger] = await Promise.all([
    api.get<{ summary: Summary; categories: Breakdown[]; days: TimePoint[]; recent: Transaction[] }>(
      "/analytics/overview",
      { params },
    ),
    getLedger(),
  ]);
  const totals = new Map<string, number>();
  for (const d of overview.data.days) {
    const key = d.date.slice(0, yearly ? 7 : 10);
    totals.set(key, (totals.get(key) ?? 0) + d.amount);
  }
  const series: TimePoint[] = [];
  for (const date = new Date(start); date <= today;) {
    const key = localDate(date).slice(0, yearly ? 7 : 10);
    series.push({ date: key, amount: totals.get(key) ?? 0 });
    if (yearly) date.setMonth(date.getMonth() + 1);
    else date.setDate(date.getDate() + 1);
  }

  return { ...overview.data, ledger, series, params, query: new URLSearchParams(params).toString() };
}

function CashFlow({ data }: { data: Awaited<ReturnType<typeof loadDashboard>> }) {
  const { summary, series, ledger, query } = data;
  return (
    <section className="cash-flow numbers" aria-label="Financial summary">
      <div className="min-w-0">
        <SpendingChart data={series} balance={summary.totalExpense} />
        <Link className="text-button mt-2" to={"/transactions?scope=spending&" + query}>
          See personal spending
        </Link>
      </div>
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
    </section>
  );
}

function BudgetTracker({ end }: { end: string }) {
  const [year, monthNumber] = end.split("-").map(Number);
  const load = useCallback(
    async () =>
      (await api.get<BudgetStatus[]>("/analytics/budget-status", { params: { month: monthNumber, year } }))
        .data,
    [monthNumber, year],
  );
  const budgets = useResource(load);
  const month = new Date(end + "T12:00:00").toLocaleDateString("en-IN", { month: "long" });
  return (
    <section className="budget-tracker">
      <div className="section-heading">
        <h2>{month} budgets</h2>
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

function Recent({ items }: { items: Transaction[] }) {
  return (
    <section className="activity">
      <div className="section-heading">
        <h2>Recent transactions</h2>
        <Link className="text-button" to="/transactions">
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

function SetupPrompt() {
  const { user } = useAuth();
  const key = "balance-setup-skipped:" + user?.id;
  const [skipped, skip] = useState(() => localStorage.getItem(key) === "yes");
  if (skipped) return null;
  return (
    <section className="setup-prompt section-heading">
      <div>
        <h2>Track your first balance</h2>
        <p>Choose a start date, import a statement and check the closing balance.</p>
      </div>
      <div className="actions">
        <button
          className="text-button"
          onClick={() => {
            localStorage.setItem(key, "yes");
            skip(true);
          }}
        >
          Skip for now
        </button>
        <Link className="button primary" to="/accounts?setup=1">
          Set up account
        </Link>
      </div>
    </section>
  );
}

export default function Dashboard() {
  const [period, setPeriod] = useState<Period>("month");
  const load = useCallback(() => loadDashboard(period), [period]);
  const dashboard = useResource(load);
  const { data } = dashboard;

  return (
    <>
      <div className="page-heading">
        <h1>Overview</h1>
        <div className="actions">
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
          <AddTransaction onAdded={dashboard.refresh} />
        </div>
      </div>
      {!data ? (
        <Pending {...dashboard} />
      ) : (
        <div className="dashboard-grid">
          {!data.ledger.accounts.length && !data.ledger.unassigned && <SetupPrompt />}
          <CashFlow data={data} />
          <section className="next-strip">
            <Link to="/people">
              You owe <b className="numbers">{money(data.ledger.toPay)}</b>
            </Link>
            {data.ledger.accounts
              .filter((a) => a.statements[0]?.remaining > 0)
              .map((a) => (
                <Link key={a.id} to="/accounts">
                  {a.name} due {transactionDate(a.statements[0].due)}{" "}
                  <b className="numbers">{money(a.statements[0].remaining)}</b>
                </Link>
              ))}
            {data.ledger.schedules
              .filter((s) => s.next)
              .sort((a, b) => String(a.next).localeCompare(String(b.next)))
              .slice(0, 2)
              .map((s) => (
                <Link key={s.id} to="/schedules">
                  {s.name} due {transactionDate(s.next!)} <b className="numbers">{money(s.amount)}</b>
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
          {data.summary.transactionCount > 0 ? (
            <>
              <Recent items={data.recent} />
              <CategoryChart data={data.categories} />
            </>
          ) : (
            <section className="empty">
              <ReceiptText size={32} />
              <h2>No transactions in this period</h2>
              <p>Add a transaction or import a bank statement to see your spending here.</p>
              <Link to="/upload" className="button">
                <Upload size={16} />
                Import statement
              </Link>
            </section>
          )}
          <BudgetTracker end={data.params.endDate} />
        </div>
      )}
    </>
  );
}
