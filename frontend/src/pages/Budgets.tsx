import { useCallback, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus, Target, Trash2 } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { money, type Category } from "../lib/finance";
import { useResource } from "../lib/useResource";
import { CategoryIcon, Dialog, Notice, Pending, Progress } from "../components/UI";
import "./Budgets.css";

interface Budget {
  id: string;
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  amount: number;
  spent: number;
}

type Action = { type: "add" } | { type: "edit" | "delete"; budget: Budget };

function BudgetDialog({ action, categories, period, onClose, onSaved }: {
  action: Action; categories: Category[]; period: Date; onClose: () => void; onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = { add: "Add budget", edit: "Edit budget", delete: "Delete budget" }[action.type];
  const month = period.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const amount = Number(data.get("amount"));
    setBusy(true);
    setError("");
    try {
      if (action.type === "add") {
        await api.post("/budgets", {
          categoryId: data.get("categoryId"), amount, month: period.getMonth() + 1, year: period.getFullYear(),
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
          <p>Delete the {money(action.budget.amount)} budget for {action.budget.categoryName} in {month}? Your transactions will stay in place.</p>
        ) : (
          <>
            {action.type === "add" ? (
              <label className="field">Category
                <select name="categoryId" required defaultValue="">
                  <option value="" disabled>Choose a category</option>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            ) : <p className="flex gap-3 items-center font-semibold"><CategoryIcon name={action.budget.categoryIcon} />{action.budget.categoryName}</p>}
            <label className="field">Spending limit for {month} (₹)
              <input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required
                placeholder="0.00" defaultValue={action.type === "edit" ? action.budget.amount : ""} />
            </label>
          </>
        )}
        <div className="actions justify-end">
          <button type="button" className="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className={action.type === "delete" ? "button danger" : "button primary"} disabled={busy}>
            {busy ? "Updating…" : action.type === "edit" ? "Save changes" : title}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function BudgetSummary({ budgets }: { budgets: Budget[] }) {
  const total = budgets.reduce((sum, b) => sum + b.amount, 0);
  const spent = budgets.reduce((sum, b) => sum + b.spent, 0);
  const remaining = Math.round((total - spent) * 100) / 100;
  const used = total > 0 ? (spent / total) * 100 : 0;

  return (
    <section className="budget-total numbers" data-status={remaining < 0 ? "over" : "under"}>
      <h2>{remaining < 0 ? "Over budget" : "Remaining budget"}</h2>
      <p className="remaining">{money(Math.abs(remaining))}</p>
      <Progress value={used} />
      <dl>
        <div><dt>Budget used</dt><dd>{Math.round(used)}%</dd></div>
        <div><dt>Total budget</dt><dd>{money(total)}</dd></div>
        <div><dt>Spent in these categories</dt><dd>{money(spent)}</dd></div>
      </dl>
    </section>
  );
}

export default function Budgets() {
  const [period, setPeriod] = useState(() => new Date());
  const [action, setAction] = useState<Action | null>(null);
  const month = period.getMonth() + 1;
  const year = period.getFullYear();
  const label = period.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const load = useCallback(async () => {
    const [list, categories] = await Promise.all([
      api.get<{ budgets: Budget[] }>("/budgets", { params: { month, year } }),
      api.get<Category[]>("/categories"),
    ]);
    return { budgets: list.data.budgets, categories: categories.data };
  }, [month, year]);
  const state = useResource(load);
  const budgets = state.data?.budgets;
  const available = state.data?.categories.filter(c => !budgets?.some(b => b.categoryId === c.id)) ?? [];

  return (
    <>
      <div className="page-heading">
        <h1>Monthly budgets</h1>
        <div className="actions">
          <div className="month-picker">
            <button className="icon-button" aria-label="Previous month" onClick={() => setPeriod(new Date(year, month - 2, 1))}><ChevronLeft size={16} /></button>
            <span aria-live="polite">{label}</span>
            <button className="icon-button" aria-label="Next month" onClick={() => setPeriod(new Date(year, month, 1))}><ChevronRight size={16} /></button>
          </div>
          <button className="button primary" disabled={!available.length} onClick={() => setAction({ type: "add" })}>
            <Plus size={17} />Add budget
          </button>
        </div>
      </div>
      {!budgets ? <Pending {...state} /> : budgets.length === 0 ? (
        <div className="empty">
          <Target size={34} />
          <h2>No budgets for {label}</h2>
          <p>Pick a category and set a spending limit for the month.</p>
          <button className="button" disabled={!available.length} onClick={() => setAction({ type: "add" })}>Set a budget</button>
        </div>
      ) : (
        <div className="budgets">
          <BudgetSummary budgets={budgets} />
          <section className="budget-categories">
            <h2>Category budgets</h2>
            <ul>
              {budgets.map(b => {
                const percentage = Math.round(b.spent / b.amount * 100);
                const status = b.spent >= b.amount ? "over" : percentage >= 80 ? "warning" : "under";
                return (
                  <li key={b.id} className="budget-row" data-status={status}>
                    <div className="flex items-center gap-2 mb-3">
                      <CategoryIcon name={b.categoryIcon} />
                      <h3>{b.categoryName}</h3>
                      <div className="flex ml-auto">
                        <button className="icon-button" aria-label={"Edit budget for " + b.categoryName}
                          onClick={() => setAction({ type: "edit", budget: b })}><Pencil size={16} /></button>
                        <button className="icon-button danger" aria-label={"Delete budget for " + b.categoryName}
                          onClick={() => setAction({ type: "delete", budget: b })}><Trash2 size={16} /></button>
                      </div>
                    </div>
                    <Progress value={percentage} />
                    <div className="muted numbers flex justify-between gap-2 flex-wrap mt-2">
                      <span><strong>{money(b.spent)}</strong> of {money(b.amount)}</span>
                      <span className="budget-status">{percentage}% used{b.spent > b.amount && ", " + money(b.spent - b.amount) + " over"}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {!available.length && <p className="muted mt-5">Every category has a budget for {label}.</p>}
          </section>
        </div>
      )}
      {action && <BudgetDialog action={action} categories={available} period={period}
        onClose={() => setAction(null)} onSaved={() => { setAction(null); state.refresh(); }} />}
    </>
  );
}
