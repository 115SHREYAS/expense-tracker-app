import { useContext, useState } from "react";
import { OverviewPreferences } from "../context/ledgerDisplay";
import { sections, overviewSettings, type Section } from "../lib/overview";
import { Dialog } from "./UI";

export default function OverviewOptions() {
  const { settings, save } = useContext(OverviewPreferences);
  const [open, show] = useState(false);
  const [draft, set] = useState(settings);
  return (
    <>
      <button
        className="button"
        onClick={() => {
          set(settings);
          show(true);
        }}
      >
        Customise
      </button>
      {open && (
        <Dialog safeWhenHidden title="Customise overview" busy={false} onClose={() => show(false)}>
          <div className="form-stack">
            <p className="muted">These preferences apply to your account in this browser.</p>
            <label className="field">
              Accent colour
              <select
                value={draft.accent}
                onChange={(e) =>
                  set({
                    ...draft,
                    accent:
                      e.target.value === "teal" ? "teal" : e.target.value === "blue" ? "blue" : "orange",
                  })
                }
              >
                <option value="orange">Orange</option>
                <option value="teal">Teal</option>
                <option value="blue">Blue</option>
              </select>
            </label>
            <h3>Show on overview</h3>
            {(Object.keys(sections) as Section[]).map((k) => (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={!draft.hidden.includes(k)}
                  onChange={(e) =>
                    set({
                      ...draft,
                      hidden: e.target.checked ? draft.hidden.filter((x) => x !== k) : [...draft.hidden, k],
                    })
                  }
                />
                {sections[k]}
              </label>
            ))}
            <small>Hidden bills still count towards your safe-to-spend amount.</small>
            <div className="actions">
              <button
                className="button primary"
                onClick={() => {
                  save(draft);
                  show(false);
                }}
              >
                Save preferences
              </button>
              <button className="text-button" onClick={() => set(overviewSettings(null))}>
                Restore defaults
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
