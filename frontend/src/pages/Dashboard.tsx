import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronDown, ReceiptText, Upload } from "lucide-react";
import api from "../lib/api";
import { localDate, money, transactionDate, type Transaction } from "../lib/finance";
import { useResource } from "../lib/useResource";
import AddTransaction from "../components/AddTransaction";
import { CategoryIcon, Pending, Progress } from "../components/UI";
import { CategoryChart, SpendingChart, type Breakdown, type TimePoint } from "../components/Charts";
import "./Dashboard.css";

interface Summary {
  totalExpense: number;
  totalIncome: number;
  transactionCount: number;
}

interface BudgetStatus {
  budgetId: string;
  categoryName: string;
  budgetAmount: number;
  spent: number;
  percentage: number;
  status: "under" | "warning" | "over";
}

const periods = { week: "Last 7 days", month: "Last 30 days", year: "Year to date" };
type Period = keyof typeof periods;

async function loadDashboard(period: Period) {
  const today = new Date();
  const start = new Date(today);
  const yearly = period === "year";
  if (yearly) start.setMonth(0, 1);
  else start.setDate(today.getDate() - (period === "week" ? 6 : 29));

  const params = { startDate: localDate(start), endDate: localDate(today) + "T23:59:59.999Z" };
  const [summary, breakdown, spending, recent] = await Promise.all([
    api.get<Summary>("/analytics/summary", { params }),
    api.get<Breakdown[]>("/analytics/by-category", { params }),
    api.get<TimePoint[]>("/analytics/over-time", { params: { ...params, groupBy: yearly ? "month" : "day" } }),
    api.get<{ transactions: Transaction[] }>("/transactions", { params: { ...params, limit: 5 } }),
  ]);

  // The analytics endpoint only returns dates with expenses.
  const totals = new Map(spending.data.map(item => [item.date, item.amount]));
  const series: TimePoint[] = [];
  for (const date = new Date(start); date <= today;) {
    const key = localDate(date).slice(0, yearly ? 7 : 10);
    series.push({ date: key, amount: totals.get(key) ?? 0 });
    if (yearly) date.setMonth(date.getMonth() + 1);
    else date.setDate(date.getDate() + 1);
  }

  return { summary: summary.data, categories: breakdown.data, series, recent: recent.data.transactions };
}

function CashFlow({ summary, series }: { summary: Summary; series: TimePoint[] }) {
  return (
    <section className="cash-flow numbers" aria-label="Financial summary">
      <SpendingChart data={series} balance={summary.totalIncome - summary.totalExpense} />
      <dl className="cash-totals">
        <div>
          <dt>Income <ArrowDownLeft size={20} /></dt>
          <dd>{money(summary.totalIncome)}</dd>
        </div>
        <div>
          <dt>Expenses <ArrowUpRight size={20} /></dt>
          <dd>{money(summary.totalExpense)}</dd>
        </div>
        <div className="cash-count">
          <dt>Transactions</dt>
          <dd className="amount">{summary.transactionCount}</dd>
        </div>
      </dl>
    </section>
  );
}

async function currentBudgets() {
  const now = new Date();
  const params = { month: now.getMonth() + 1, year: now.getFullYear() };
  return (await api.get<BudgetStatus[]>("/analytics/budget-status", { params })).data;
}

function BudgetTracker() {
  const budgets = useResource(currentBudgets);
  const month = new Date().toLocaleDateString("en-IN", { month: "long" });
  return (
    <section className="budget-tracker">
      <div className="section-heading">
        <h2>{month} budgets</h2>
        <Link className="text-button" to="/budgets">Manage</Link>
      </div>
      {!budgets.data ? <Pending {...budgets} /> : budgets.data.length === 0 ? (
        <div className="chart-empty">Set a monthly spending limit for each category.
          <Link to="/budgets" className="text-button">Set a budget</Link>
        </div>
      ) : (
        <ul className="budget-preview">
          {budgets.data.map(b => (
            <li key={b.budgetId} data-status={b.status}>
              <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                <span className="font-semibold">{b.categoryName}</span>
                <span className="numbers muted">{money(b.spent)} of {money(b.budgetAmount)}</span>
              </div>
              <Progress value={b.percentage} />
              {b.status !== "under" && <p>{b.spent > b.budgetAmount ? money(b.spent - b.budgetAmount) + " over budget"
                : b.spent === b.budgetAmount ? "Budget reached" : b.percentage + "% used"}</p>}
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
        <Link className="text-button" to="/transactions">View all</Link>
      </div>
      <ul className="activity-list">
        {items.map(t => (
          <li key={t.id}>
            <div className="merchant">
              <CategoryIcon name={t.isSplit ? "split" : t.category?.icon} />
              <span className="truncate" title={t.description}>{t.description}</span>
            </div>
            <span className="muted activity-category">{t.isSplit ? "Split payment" : t.category?.name || "Uncategorized"}</span>
            <time className="muted" dateTime={t.date}>{transactionDate(t.date)}</time>
            <span className={t.type === "CREDIT" ? "income amount" : "amount"}>{t.type === "CREDIT" ? "+" : "−"}{money(t.amount)}</span>
          </li>
        ))}
      </ul>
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
        <h1>Cash flow</h1>
        <div className="actions">
          <label className="period">
            <CalendarDays size={16} />
            <select aria-label="Date range" value={period} onChange={event => setPeriod(event.target.value as Period)}>
              {Object.entries(periods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <ChevronDown size={15} />
          </label>
          <AddTransaction onAdded={dashboard.refresh} />
        </div>
      </div>
      {!data ? <Pending {...dashboard} /> : (
        <div className="dashboard-grid">
          <CashFlow summary={data.summary} series={data.series} />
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
              <Link to="/upload" className="button"><Upload size={16} />Import statement</Link>
            </section>
          )}
          <BudgetTracker />
        </div>
      )}
    </>
  );
}
