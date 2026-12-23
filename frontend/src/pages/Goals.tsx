import { useCallback, useEffect, useState } from "react";
import { currentDay, money as formatCurrency } from "../lib/finance";
import api, { errorMessage } from "../lib/api";
import { Check, IndianRupee, Pencil, Plus, Target, Trash2, X } from "lucide-react";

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

export default function Goals() {
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [contributionGoal, setContributionGoal] = useState<SavingsGoal | null>(null);
  const [contribution, setContribution] = useState({ amount: "", note: "", date: currentDay() });
  const [error, setError] = useState("");

  const fetchGoals = useCallback(async () => {
    try {
      setLoading(true);
      const response = await api.get("/goals");
      setGoals(response.data.goals);
    } catch (err) {
      console.error("Failed to fetch savings goals:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGoals();
  }, [fetchGoals]);

  const closeGoalForm = () => {
    setShowForm(false);
    setEditingGoal(null);
    setForm(EMPTY_FORM);
    setError("");
  };

  const openEditForm = (goal: SavingsGoal) => {
    setEditingGoal(goal);
    setForm({
      name: goal.name,
      targetAmount: String(goal.targetAmount),
      targetDate: goal.targetDate ? goal.targetDate.slice(0, 10) : "",
      color: goal.color,
    });
    setShowForm(true);
    setError("");
  };

  const saveGoal = async () => {
    setError("");
    if (!form.name.trim() || !form.targetAmount || Number(form.targetAmount) <= 0) {
      setError("Enter a goal name and a target amount greater than zero.");
      return;
    }
    const payload = {
      name: form.name,
      targetAmount: Number(form.targetAmount),
      targetDate: form.targetDate || null,
      color: form.color,
    };
    try {
      if (editingGoal) await api.put(`/goals/${editingGoal.id}`, payload);
      else await api.post("/goals", payload);
      closeGoalForm();
      fetchGoals();
    } catch (err) {
      setError(errorMessage(err, "Unable to save goal"));
    }
  };

  const addContribution = async () => {
    if (!contributionGoal || !contribution.amount || Number(contribution.amount) <= 0) return;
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
      console.error("Unable to add contribution:", err);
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
            setShowForm(true);
            setError("");
          }}
          className="flex items-center gap-1.5 rounded-lg bg-[var(--action)] text-[var(--action-ink)] px-3 py-2 text-sm font-medium transition-colors hover:bg-[var(--action-hover)]"
        >
          <Plus size={16} /> Add goal
        </button>
      </div>

      {showForm && (
        <div className="panel p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {editingGoal ? "Edit goal" : "New savings goal"}
            </h2>
            <button onClick={closeGoalForm} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
              <X size={20} />
            </button>
          </div>
          {error && (
            <p className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600 dark:border-red-800 dark:bg-red-900/30 dark:text-red-400">
              {error}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="e.g. Emergency fund"
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            />
            <input
              type="number"
              min="1"
              value={form.targetAmount}
              onChange={(event) => setForm({ ...form, targetAmount: event.target.value })}
              placeholder="Target amount (INR)"
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            />
            <input
              type="date"
              value={form.targetDate}
              onChange={(event) => setForm({ ...form, targetDate: event.target.value })}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
            />
            <div className="flex gap-2">
              <input
                type="color"
                value={form.color}
                onChange={(event) => setForm({ ...form, color: event.target.value })}
                className="h-10 w-12 rounded border border-gray-300 bg-transparent p-1 dark:border-gray-600"
              />
              <button
                onClick={saveGoal}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--action)] text-[var(--action-ink)] px-3 py-2 text-sm font-medium hover:bg-[var(--action-hover)]"
              >
                <Check size={16} /> Save
              </button>
            </div>
          </div>
        </div>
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
                      {goal.targetDate
                        ? `Target: ${new Date(goal.targetDate).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`
                        : "No target date"}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    aria-label={"Edit " + goal.name}
                    onClick={() => openEditForm(goal)}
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
              <div className="h-2.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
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
              <div className="mt-5 flex items-center justify-between border-t border-gray-100 pt-4 dark:border-gray-700">
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Recent deposits</span>
                <button
                  onClick={() => setContributionGoal(goal)}
                  className="flex items-center gap-1 text-sm font-medium text-[var(--accent)]"
                >
                  <Plus size={15} /> Add money
                </button>
              </div>
              {goal.contributions.length > 0 ? (
                <div className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
                  {goal.contributions.slice(0, 3).map((item) => (
                    <div key={item.id} className="flex items-center gap-2 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-gray-700 dark:text-gray-300">{item.note || "Contribution"}</p>
                        <p className="text-xs text-gray-400">{new Date(item.date).toLocaleDateString("en-IN")}</p>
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl dark:bg-gray-800">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-gray-900 dark:text-gray-100">Add to {contributionGoal.name}</h2>
              <button onClick={() => setContributionGoal(null)} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>
            <div className="space-y-3">
              <input
                type="number"
                min="1"
                autoFocus
                value={contribution.amount}
                onChange={(event) => setContribution({ ...contribution, amount: event.target.value })}
                placeholder="Amount (INR)"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
              />
              <input
                value={contribution.note}
                onChange={(event) => setContribution({ ...contribution, note: event.target.value })}
                placeholder="Note (optional)"
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
              />
              <input
                type="date"
                value={contribution.date}
                onChange={(event) => setContribution({ ...contribution, date: event.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
              />
              <button
                onClick={addContribution}
                className="w-full rounded-lg bg-[var(--action)] text-[var(--action-ink)] px-3 py-2 text-sm font-medium hover:bg-[var(--action-hover)]"
              >
                Record contribution
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
