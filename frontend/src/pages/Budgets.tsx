import { useAmounts } from "../context/ledgerDisplay";
import { Link } from "react-router-dom";
import { useCallback, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus, Target, Trash2 } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { cents, money, type Category } from "../lib/finance";
import { useResource } from "../lib/useResource";
import { CategoryIcon, Dialog, Notice, Pending, Progress } from "../components/UI";
import { cycleAt, monthIndex, dates, getPlan, type Cycle, type Plan } from "../lib/planning";
import CycleSettings from "../components/CycleSettings";
import "./Budgets.css";

interface Budget {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  amount: number;
  spent: number;
  projectedPaise: number | null;
}

type Action = { type: "add" } | { type: "edit" | "delete"; budget: Budget };

function BudgetDialog({
  action,
  categories,
  period,
  onClose,
  onSaved,
}: {
  action: Action;
  categories: Category[];
  period: Cycle;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = { add: "Add budget", edit: "Edit budget", delete: "Delete budget" }[action.type];
  const month = dates(period);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amount = Number(data.get("amount"));
    setBusy(true);
    setError("");
    try {
      if (action.type === "add") {
        await api.post("/budgets", {
          categoryId: data.get("categoryId"),
          amount,
          month: period.month,
          year: period.year,
          startDay: period.startDay,
        });
      } else if (action.type === "edit") {
        await api.put("/budgets/" + action.budget.id, { amount });
      } else {
        await api.delete("/budgets/" + action.budget.id);
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err, "Couldn't update your budgets. Try again."));
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose} busy={busy}>
      <form className="form-stack" onSubmit={submit}>
        {error && <Notice>{error}</Notice>}
        {action.type === "delete" ? (
          <p>
            Delete the {money(action.budget.amount)} budget for {action.budget.categoryName} in {month}? Your
            transactions will stay in place.
          </p>
        ) : (
          <>
            {action.type === "add" ? (
              <label className="field">
                Category
                <select name="categoryId" required defaultValue="">
                  <option value="" disabled>
                    Choose a category
                  </option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="flex gap-3 items-center font-semibold">
                <CategoryIcon name={action.budget.categoryIcon} />
                {action.budget.categoryName}
              </p>
            )}
            <label className="field">
              Spending limit for {month} (₹)
              <input
                name="amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                required
                placeholder="0.00"
                defaultValue={action.type === "edit" ? action.budget.amount : ""}
              />
            </label>
          </>
        )}
        <div className="actions justify-end">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className={action.type === "delete" ? "button danger" : "button primary"} disabled={busy}>
            {busy ? "Updating…" : action.type === "edit" ? "Save changes" : title}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function BudgetSummary({ budgets }: { budgets: Budget[] }) {
  const { money } = useAmounts();
  const total = budgets.reduce((sum, b) => sum + cents(b.amount), 0) / 100;
  const spent = budgets.reduce((sum, b) => sum + cents(b.spent), 0) / 100;
  const remaining = Math.round((total - spent) * 100) / 100;
  const used = total > 0 ? (spent / total) * 100 : 0;

  return (
    <section className="budget-total numbers" data-status={remaining < 0 ? "over" : "under"}>
      <h2>{remaining < 0 ? "Over budget" : "Remaining budget"}</h2>
      <p className="remaining">{money(Math.abs(remaining))}</p>
      <Progress value={used} />
      <dl>
        <div>
          <dt>Budget used</dt>
          <dd>{Math.round(used)}%</dd>
        </div>
        <div>
          <dt>Total budget</dt>
          <dd>{money(total)}</dd>
        </div>
        <div>
          <dt>Spent in these categories</dt>
          <dd>{money(spent)}</dd>
        </div>
      </dl>
    </section>
  );
}

export default function Budgets() {
  const plan = useResource(getPlan);
  return plan.data ? <BudgetList plan={plan.data} refresh={plan.refresh} /> : <Pending {...plan} />;
}
function categoryUrl(category: string, period: Cycle) {
  return (
    "/transactions?" +
    new URLSearchParams({ scope: "spending", category, startDate: period.startDate, endDate: period.endDate })
  );
}
function BudgetList({ plan, refresh }: { plan: Plan; refresh: () => void }) {
  const { money } = useAmounts();
  const [index, setIndex] = useState(monthIndex(plan.cycle.startDate));
  const [startDay, setDay] = useState(plan.cycle.startDay);
  const history = startDay !== plan.cycle.startDay;
  const period = cycleAt(index, startDay);
  const [action, setAction] = useState<Action | null>(null);
  const label = dates(period);
  const load = useCallback(async () => {
    const { month, year } = cycleAt(index, startDay);
    const [list, categories] = await Promise.all([
      api.get<{ budgets: Budget[] }>("/budgets", { params: { month, year, startDay } }),
      api.get<Category[]>("/categories"),
    ]);
    return { budgets: list.data.budgets, categories: categories.data };
  }, [index, startDay]);
  const state = useResource(load);
  const budgets = state.data?.budgets;
  const available = state.data?.categories.filter((c) => !budgets?.some((b) => b.categoryId === c.id)) ?? [];

  return (
    <>
      <div className="page-heading">
        <h1>Monthly budgets</h1>
        <div className="actions">
          <div className="month-picker">
            <button className="icon-button" aria-label="Previous month" onClick={() => setIndex(index - 1)}>
              <ChevronLeft size={16} />
            </button>
            <span aria-live="polite">{label}</span>
            <button className="icon-button" aria-label="Next month" onClick={() => setIndex(index + 1)}>
              <ChevronRight size={16} />
            </button>
          </div>
          {!history && !!budgets?.length && (
            <button
              className="button primary"
              disabled={!available.length}
              onClick={() => setAction({ type: "add" })}
            >
              <Plus size={17} />
              Add budget
            </button>
          )}
        </div>
      </div>
      <div className="section-heading mb-6">
        <CycleSettings plan={plan} refresh={refresh} />
        {plan.budgetDays.some((day) => day !== plan.cycle.startDay) && (
          <label>
            Budget history{" "}
            <select value={startDay} onChange={(e) => setDay(Number(e.target.value))}>
              <option value={plan.cycle.startDay}>Current · starts on {plan.cycle.startDay}</option>
              {plan.budgetDays
                .filter((day) => day !== plan.cycle.startDay)
                .map((day) => (
                  <option key={day} value={day}>
                    Starts on {day} · archive
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {history && (
        <div className="review-line section-heading">
          <span>Archived budgets · {label} · Read only</span>
          <button
            className="text-button"
            onClick={() => {
              setDay(plan.cycle.startDay);
              setIndex(monthIndex(plan.cycle.startDate));
            }}
          >
            Return to current budgets
          </button>
        </div>
      )}
      {!budgets ? (
        <Pending {...state} />
      ) : budgets.length === 0 ? (
        <div className="empty">
          <Target size={34} />
          <h2>No budgets for {label}</h2>
          <p>
            {history
              ? "Try another month or return to the active budget set."
              : "Pick a category and set a spending limit for the month."}
          </p>
          {!history && (
            <button
              className="button primary"
              disabled={!available.length}
              onClick={() => setAction({ type: "add" })}
            >
              Add budget
            </button>
          )}
        </div>
      ) : (
        <div className="budgets">
          <BudgetSummary budgets={budgets} />
          <section className="budget-categories">
            <h2>Category budgets</h2>
            <ul>
              {budgets.map((b) => {
                const percentage = Math.round((b.spent / b.amount) * 100);
                const status = b.spent >= b.amount ? "over" : percentage >= 80 ? "warning" : "under";
                return (
                  <li key={b.id} className="budget-row" data-status={status}>
                    <div className="flex items-center gap-2 mb-3">
                      <CategoryIcon name={b.categoryIcon} />
                      <h3>
                        <Link className="hover:underline" to={categoryUrl(b.categoryId, period)}>
                          {b.categoryName}
                        </Link>
                      </h3>
                      {!history && (
                        <div className="flex ml-auto">
                          <button
                            className="icon-button"
                            aria-label={"Edit budget for " + b.categoryName}
                            onClick={() => setAction({ type: "edit", budget: b })}
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            className="icon-button danger"
                            aria-label={"Delete budget for " + b.categoryName}
                            onClick={() => setAction({ type: "delete", budget: b })}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      )}
                    </div>
                    <Progress value={percentage} />
                    {period.startDate === plan.cycle.startDate && !history && b.projectedPaise != null && (
                      <p className="muted mt-2 numbers">
                        At today’s pace · {money(b.projectedPaise / 100)} by cycle end
                      </p>
                    )}
                    <div className="muted numbers flex justify-between gap-2 flex-wrap mt-2">
                      <span>
                        <strong>{money(b.spent)}</strong> of {money(b.amount)}
                      </span>
                      <span className="budget-status">
                        {percentage}% used{b.spent > b.amount && ", " + money(b.spent - b.amount) + " over"}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {!available.length && <p className="muted mt-5">Every category has a budget for {label}.</p>}
          </section>
        </div>
      )}
      {action && (
        <BudgetDialog
          action={action}
          categories={available}
          period={period}
          onClose={() => setAction(null)}
          onSaved={() => {
            setAction(null);
            state.refresh();
          }}
        />
      )}
    </>
  );
}
