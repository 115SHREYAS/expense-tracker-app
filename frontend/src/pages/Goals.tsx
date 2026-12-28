import { Dialog, Notice } from "../components/UI";
import { useAmounts, LedgerVersion } from "../context/ledgerDisplay";
import { useContext, useCallback, useEffect, useState } from "react";
import { currentDay, transactionDate } from "../lib/finance";
import { getPlan, dates, type Pace, type Plan } from "../lib/planning";
import api, { errorMessage } from "../lib/api";
import { IndianRupee, Pencil, Plus, Target, Trash2, X } from "lucide-react";

interface Contribution {
  id: string;
  amount: number;
  note: string | null;
  date: string;
}

interface SavingsGoal {
  id: string;
  name: string;
  targetAmount: number;
  targetDate: string | null;
  color: string;
  savedAmount: number;
  remainingAmount: number;
  progress: number;
  contributions: Contribution[];
}

const EMPTY_FORM = { name: "", targetAmount: "", targetDate: "", color: "#c65c1b" };

export function GoalEditor({
  editingGoal,
  closeGoalForm,
  onSaved,
}: {
  editingGoal?: SavingsGoal | null;
  closeGoalForm: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(
    editingGoal
      ? {
          name: editingGoal.name,
          targetAmount: String(editingGoal.targetAmount),
          targetDate: editingGoal.targetDate?.slice(0, 10) ?? "",
          color: editingGoal.color,
        }
      : EMPTY_FORM,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saveGoal = async () => {
    setError("");
    if (!form.name.trim() || !form.targetAmount || Number(form.targetAmount) <= 0) {
      setError("Enter a goal name and a target amount greater than zero.");
      return;
    }
    setBusy(true);
    const payload = {
      name: form.name,
      targetAmount: Number(form.targetAmount),
      targetDate: form.targetDate || null,
      color: form.color,
    };
    try {
      if (editingGoal) await api.put(`/goals/${editingGoal.id}`, payload);
      else await api.post("/goals", payload);
      onSaved();
    } catch (err) {
      setError(errorMessage(err, "Unable to save goal"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={editingGoal ? "Edit goal" : "New savings goal"} busy={busy} onClose={closeGoalForm}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void saveGoal();
        }}
      >
        <label className="field">
          Goal name
          <input
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Emergency fund"
          />
        </label>
        <label className="field">
          Target amount (₹)
          <input
            type="number"
            inputMode="decimal"
            step=".01"
            min=".01"
            required
            value={form.targetAmount}
            onChange={(e) => setForm({ ...form, targetAmount: e.target.value })}
          />
        </label>
        <label className="field">
          Target date (optional)
          <input
            type="date"
            value={form.targetDate}
            onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
          />
        </label>
        <label className="field">
          Goal colour
          <input
            type="color"
            value={form.color}
            onChange={(e) => setForm({ ...form, color: e.target.value })}
          />
        </label>
        {error && <Notice>{error}</Notice>}
        <button className="button primary" disabled={busy}>
          Save goal
        </button>
      </form>
    </Dialog>
  );
}

function GoalPace({ pace: p }: { pace?: Pace }) {
  const { cash } = useAmounts();
  if (!p) return null;
  return (
    <div className="mt-4 numbers">
      {p.status === "active" ? (
        <>
          <p>
            <b>{cash(p.quotaPaise)} per cycle</b> · {p.cycles} {p.cycles === 1 ? "cycle" : "cycles"} including
            this one
          </p>
          <p>
            {cash(p.contributedPaise)} set aside this cycle ·{" "}
            {p.neededPaise ? cash(p.neededPaise) + " still needed" : "On pace"}
          </p>
        </>
      ) : p.status === "complete" ? (
        "Goal reached"
      ) : p.status === "overdue" ? (
        "Overdue · " + cash(p.remainingPaise) + " short. Update the date to resume planning."
      ) : (
        "Add a target date for a savings pace."
      )}
    </div>
  );
}
export default function Goals() {
  const { cash, money: formatCurrency } = useAmounts();
  const version = useContext(LedgerVersion);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<Plan>();
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);

  const [contributionGoal, setContributionGoal] = useState<SavingsGoal | null>(null);
  const [contribution, setContribution] = useState({ amount: "", note: "", date: currentDay() });
  const [error, setError] = useState("");

  const fetchGoals = useCallback(async () => {
    try {
      setLoading(true);
      setFailed(false);
      const [response, planning] = await Promise.all([
        api.get<{ goals: SavingsGoal[] }>("/goals"),
        getPlan(),
      ]);
      setPlan(planning);
      setGoals(
        response.data.goals.map((goal) => {
          const pace = planning.goals.find((g) => g.id === goal.id);
          return pace
            ? {
                ...goal,
                savedAmount: pace.savedPaise / 100,
                remainingAmount: pace.remainingPaise / 100,
                progress: Math.min(
                  pace.remainingPaise ? 99 : 100,
                  Math.round(pace.savedPaise / goal.targetAmount),
                ),
              }
            : goal;
        }),
      );
    } catch (err) {
      setFailed(true);
      console.error("Failed to fetch savings goals:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGoals();
  }, [fetchGoals, version]);

  const addContribution = async () => {
    if (!contributionGoal || busy) return;
    setError("");
    setBusy(true);
    try {
      await api.post(`/goals/${contributionGoal.id}/contributions`, {
        amount: Number(contribution.amount),
        note: contribution.note,
        date: contribution.date,
      });
      setContributionGoal(null);
      setContribution({ amount: "", note: "", date: currentDay() });
      fetchGoals();
    } catch (err) {
      setError(errorMessage(err, "Couldn’t record this contribution. Check the amount and date."));
    } finally {
      setBusy(false);
    }
  };

  const deleteGoal = async (goal: SavingsGoal) => {
    if (!window.confirm(`Delete the “${goal.name}” goal and its contributions?`)) return;
    try {
      await api.delete(`/goals/${goal.id}`);
      fetchGoals();
    } catch (err) {
      console.error("Unable to delete goal:", err);
    }
  };

  const deleteContribution = async (goalId: string, contributionId: string) => {
    try {
      await api.delete(`/goals/${goalId}/contributions/${contributionId}`);
      fetchGoals();
    } catch (err) {
      console.error("Unable to delete contribution:", err);
    }
  };

  if (failed)
    return (
      <p role="alert">
        Couldn’t load savings goals.{" "}
        <button className="text-button" onClick={fetchGoals}>
          Try again
        </button>
      </p>
    );
  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Savings goals</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Set targets, record deposits, and see your progress.
          </p>
        </div>
        <button
          onClick={() => {
            setEditingGoal(null);
            setShowForm(true);
            setError("");
          }}
          className="flex items-center gap-1.5 rounded-lg bg-[var(--action)] text-[var(--action-ink)] px-3 py-2 text-sm font-medium transition-colors hover:bg-[var(--action-hover)]"
        >
          <Plus size={16} /> Add goal
        </button>
      </div>

      {plan && (
        <div className="numbers">
          <h2>
            {cash(plan.savingsPaise)} reserved · {dates(plan.cycle)}
          </h2>
          <p className="muted">
            {cash(plan.contributedPaise)} saved · {cash(plan.neededPaise)} left to set aside
          </p>
          <details className="mt-2">
            <summary>How savings affect my allowance</summary>
            <p>
              Deposits count toward this cycle’s target. Only the outstanding part is reserved on top of
              deposits. Goals without a date and overdue goals have no new target.
            </p>
          </details>
        </div>
      )}
      {showForm && (
        <GoalEditor
          editingGoal={editingGoal}
          closeGoalForm={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);
            void fetchGoals();
          }}
        />
      )}
      {goals.length === 0 ? (
        <div className="flex flex-col items-center rounded-lg border border-gray-200 bg-white px-6 py-16 text-center dark:border-gray-700 dark:bg-gray-800">
          <Target size={48} className="mb-4 text-[var(--accent)]" />
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            Give your savings a destination
          </h2>
          <p className="mt-1 max-w-md text-sm text-gray-500 dark:text-gray-400">
            Create a goal for an emergency fund, holiday, or any milestone, then record each contribution.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {goals.map((goal) => (
            <div key={goal.id} className="panel p-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                    style={{ backgroundColor: `${goal.color}20`, color: goal.color }}
                  >
                    <IndianRupee size={20} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate font-semibold text-gray-900 dark:text-gray-100">{goal.name}</h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {goal.targetDate ? "Target · " + transactionDate(goal.targetDate) : "No target date"}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    aria-label={"Edit " + goal.name}
                    onClick={() => {
                      setEditingGoal(goal);
                      setShowForm(true);
                    }}
                    className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    aria-label={"Delete " + goal.name}
                    onClick={() => deleteGoal(goal)}
                    className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/30"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              <div className="mb-2 flex items-end justify-between">
                <span className="text-xl font-bold text-gray-900 dark:text-gray-100">
                  <span className="goal-amount">{formatCurrency(goal.savedAmount)}</span>
                </span>
                <span className="text-sm text-gray-500 dark:text-gray-400">
                  of <span className="goal-amount">{formatCurrency(goal.targetAmount)}</span>
                </span>
              </div>
              <div className="goal-progress h-2.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${goal.progress}%`, backgroundColor: goal.color }}
                />
              </div>
              <div className="mt-2 flex justify-between text-xs text-gray-500 dark:text-gray-400">
                <span>{goal.progress}% complete</span>
                <span>
                  <span className="goal-amount">{formatCurrency(goal.remainingAmount)}</span> to go
                </span>
              </div>
              <GoalPace pace={plan?.goals.find((g) => g.id === goal.id)} />
              <div className="mt-5 flex items-center justify-between border-t border-gray-100 pt-4 dark:border-gray-700">
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Recent deposits</span>
                <button
                  onClick={() => {
                    setError("");
                    setContribution({ amount: "", date: currentDay(), note: "" });
                    setContributionGoal(goal);
                  }}
                  className="flex items-center gap-1 text-sm font-medium text-[var(--accent)]"
                >
                  <Plus size={15} /> Record contribution
                </button>
              </div>
              {goal.contributions.length > 0 ? (
                <div className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
                  {goal.contributions.slice(0, 3).map((item) => (
                    <div key={item.id} className="flex items-center gap-2 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-gray-700 dark:text-gray-300">
                          {item.note || "Contribution"}
                        </p>
                        <p className="text-xs text-gray-400">{transactionDate(item.date)}</p>
                      </div>
                      <span className="font-medium text-gray-900 dark:text-gray-100">
                        <span className="goal-amount">{formatCurrency(item.amount)}</span>
                      </span>
                      <button
                        aria-label="Remove contribution"
                        onClick={() => deleteContribution(goal.id, item.id)}
                        className="text-gray-400 hover:text-red-600"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">No deposits recorded yet.</p>
              )}
            </div>
          ))}
        </div>
      )}

      {contributionGoal && (
        <Dialog
          title={"Add to " + contributionGoal.name}
          busy={busy}
          onClose={() => setContributionGoal(null)}
        >
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void addContribution();
            }}
          >
            <p className="muted">
              Record savings only once. If you linked a transfer to this goal, it already counts.
            </p>
            <label className="field">
              Amount (₹)
              <input
                type="number"
                autoFocus
                required
                inputMode="decimal"
                min=".01"
                step=".01"
                value={contribution.amount}
                onChange={(e) => setContribution({ ...contribution, amount: e.target.value })}
              />
            </label>
            <label className="field">
              Note (optional)
              <input
                value={contribution.note}
                onChange={(e) => setContribution({ ...contribution, note: e.target.value })}
              />
            </label>
            <label className="field">
              Date
              <input
                type="date"
                required
                value={contribution.date}
                onChange={(e) => setContribution({ ...contribution, date: e.target.value })}
              />
            </label>
            {error && <Notice>{error}</Notice>}
            <button className="button primary" disabled={busy}>
              Record contribution
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
