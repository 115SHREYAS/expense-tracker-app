import { useState } from "react";
import api, { errorMessage } from "../lib/api";
import { cycleFor, dates, type Plan } from "../lib/planning";
import { Dialog, Notice } from "./UI";

export default function CycleSettings({
  plan,
  refresh,
  confirm,
}: {
  plan: Plan;
  refresh: () => void;
  confirm?: (day: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(plan.cycle.startDay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    try {
      if (day !== plan.cycle.startDay) await api.put("/analytics/planning", { startDay: day });
      confirm?.(day);
      setOpen(false);
      refresh();
    } catch (e) {
      setError(errorMessage(e, "Couldn’t change your financial month."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="text-button"
        onClick={() => {
          setOpen(true);
          setDay(plan.cycle.startDay);
          setError("");
        }}
      >
        {confirm ? "Choose start day" : "Financial month starts on day " + plan.cycle.startDay + " · Change"}
      </button>
      {open && (
        <Dialog title="Financial month" onClose={() => setOpen(false)} busy={busy}>
          <div className="form-stack">
            <label className="field">
              Start day
              <select aria-label="Start day" value={day} onChange={(e) => setDay(Number(e.target.value))}>
                {Array.from({ length: 31 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <div aria-live="polite">
              <p>Current · {dates(cycleFor(plan.asOf, day))}</p>
              <p>Next · {dates(cycleFor(plan.asOf, day, 1))}</p>
            </div>
            <p className="muted">
              Short months use their last day. Changing the start day switches budget sets immediately. You
              can still view earlier budgets in history. Payments and due dates stay in place.
            </p>
            {error && <Notice>{error}</Notice>}
            <button
              className="button primary"
              disabled={busy || (!confirm && day === plan.cycle.startDay)}
              onClick={save}
            >
              {confirm && day === plan.cycle.startDay ? "Keep day " + day : "Save start day"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
