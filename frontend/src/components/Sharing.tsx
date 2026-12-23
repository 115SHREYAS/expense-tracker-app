import { useState } from "react";
import { Trash2, Plus, Users } from "lucide-react";
import { cents, money, type Claim, type Transaction } from "../lib/finance";

type Share = { person: string; amount: string };
type Sharing =
  | { mode: "own"; own: string; group: string }
  | { mode: "equal"; names: string[] }
  | { mode: "custom"; shares: Share[]; unit: "amount" | "percent" | "item" };

function calculate(state: Sharing, total: number) {
  if (state.mode === "own")
    return [{ person: state.group.trim() || "Shared bill", amount: (total - cents(state.own)) / 100 }];
  if (state.mode === "custom") {
    if (state.unit === "item") {
      const people = new Map<string, number>();
      for (const s of state.shares) {
        const key = s.person.trim();
        people.set(key, (people.get(key) ?? 0) + cents(s.amount));
      }
      return [...people].map(([person, n]) => ({ person, amount: n / 100 }));
    }
    if (state.unit === "percent") {
      // Round cumulative shares so a fully allocated bill always totals exactly 100%.
      let previous = 0,
        basisPoints = 0;
      return state.shares.map((s) => {
        basisPoints += cents(s.amount);
        const next = Math.round(total * (basisPoints / 10000));
        const amount = (next - previous) / 100;
        previous = next;
        return { person: s.person.trim(), amount };
      });
    }
    return state.shares.map((s) => ({ person: s.person.trim(), amount: Number(s.amount) }));
  }
  const count = state.names.length + 1;
  return state.names.map((name, i) => ({
    person: name.trim() || "Friend " + (i + 1),
    amount: (Math.floor(total / count) + (i + 1 < total % count ? 1 : 0)) / 100,
  }));
}

export function SharingFields({
  amount,
  existing = [],
  reference,
  refund = false,
}: {
  amount: number;
  existing?: Claim[];
  reference?: string | null;
  refund?: boolean;
}) {
  const total = cents(amount);
  const [state, set] = useState<Sharing>(() =>
    existing.length
      ? {
          mode: "custom",
          unit: "amount",
          shares: existing.map((c) => ({ person: c.person, amount: String(c.amount) })),
        }
      : { mode: "own", own: "", group: "" },
  );
  const shares = calculate(state, total);
  const rest = shares.reduce((n, c) => n + cents(c.amount), 0);
  const mine = total - rest;
  const current = state.mode === "equal" ? state.names.length : 0;
  const valid =
    shares.every((s) => s.person && s.amount > 0) &&
    mine >= 0 &&
    !(
      state.mode === "custom" &&
      state.unit === "percent" &&
      state.shares.reduce((n, s) => n + cents(s.amount), 0) > 10000
    );
  return (
    <fieldset className="form-stack share-fields">
      <legend className="sr-only">Share with people</legend>
      <div className="switcher">
        <button
          type="button"
          aria-pressed={state.mode === "own"}
          onClick={() => set({ mode: "own", own: "", group: "" })}
        >
          I know my share
        </button>
        <button
          type="button"
          aria-pressed={state.mode === "equal"}
          onClick={() => set({ mode: "equal", names: ["", "", "", "", ""] })}
        >
          Equal
        </button>
        <button
          type="button"
          aria-pressed={state.mode === "custom"}
          onClick={() =>
            set({
              mode: "custom",
              unit: "amount",
              shares: shares.map((s) => ({ person: s.person, amount: String(s.amount || "") })),
            })
          }
        >
          Custom
        </button>
      </div>
      {state.mode === "own" && (
        <>
          <div className="form-pair">
            <label className="field">
              My share (₹)
              <input
                type="number"
                step=".01"
                min={0}
                max={Math.max(0, amount - 0.01)}
                required
                value={state.own}
                onChange={(e) => set({ ...state, own: e.target.value })}
              />
            </label>
            <label className="field">
              Person or group
              <input
                value={state.group}
                placeholder="Shared bill"
                onChange={(e) => set({ ...state, group: e.target.value })}
              />
            </label>
          </div>
          <p className="muted">
            Already split it elsewhere? Enter just your part. Use zero if the full amount belongs to others.
          </p>
        </>
      )}
      {state.mode === "equal" && (
        <>
          <div className="people-stepper">
            <Users size={17} /> You + {current} {current === 1 ? "other" : "others"}
            <button
              type="button"
              className="button ml-auto"
              disabled={current <= 1}
              aria-label="Remove participant"
              onClick={() => set({ ...state, names: state.names.slice(0, -1) })}
            >
              −
            </button>
            <strong>{current + 1}</strong>
            <button
              type="button"
              className="button"
              disabled={current >= 100}
              aria-label="Add participant"
              onClick={() => set({ ...state, names: [...state.names, ""] })}
            >
              +
            </button>
          </div>
          {current <= 7 && (
            <div
              className="table-ring"
              style={{ background: "conic-gradient(var(--chart) " + 100 / (current + 1) + "%,var(--line) 0)" }}
            >
              <div>
                <span>Your share</span>
                <strong>{money(mine / 100)}</strong>
                <span>of {money(amount)}</span>
              </div>
            </div>
          )}
          <div className="share-list">
            {state.names.map((name, i) => (
              <label key={i}>
                <input
                  aria-label={"Friend " + (i + 1)}
                  value={name}
                  placeholder={"Friend " + (i + 1)}
                  onChange={(e) =>
                    set({ ...state, names: state.names.map((s, j) => (i === j ? e.target.value : s)) })
                  }
                />
                <span className="amount">{money(shares[i].amount)}</span>
              </label>
            ))}
          </div>
        </>
      )}
      {state.mode === "custom" && (
        <>
          <label className="field">
            Divide by
            <select
              value={state.unit}
              onChange={(e) => {
                const unit =
                  e.target.value === "percent" ? "percent" : e.target.value === "item" ? "item" : "amount";
                set({
                  ...state,
                  unit,
                  shares: state.shares.map((s) => ({
                    ...s,
                    amount: (unit === "percent") !== (state.unit === "percent") ? "" : s.amount,
                  })),
                });
              }}
            >
              <option value="amount">Exact amounts</option>
              <option value="percent">Percentage</option>
              <option value="item">Individual items</option>
            </select>
          </label>
          <p className="muted">
            {state.unit === "item"
              ? "Enter one row per item. Repeat a name to combine items."
              : "Enter each other person’s share, including their part of any tax or tip."}{" "}
            You keep the remainder.
          </p>
          {state.shares.map((s, i) => (
            <div key={i} className="split-row">
              <input
                aria-label={"Person " + (i + 1)}
                required
                placeholder="Person"
                value={s.person}
                onChange={(e) =>
                  set({
                    ...state,
                    shares: state.shares.map((v, j) => (i === j ? { ...s, person: e.target.value } : v)),
                  })
                }
              />
              <input
                aria-label={"Share " + (i + 1)}
                type="number"
                min=".01"
                max={state.unit === "percent" ? 100 : amount}
                step=".01"
                required
                placeholder={state.unit === "percent" ? "%" : "₹"}
                value={s.amount}
                onChange={(e) =>
                  set({
                    ...state,
                    shares: state.shares.map((v, j) => (i === j ? { ...s, amount: e.target.value } : v)),
                  })
                }
              />
              <button
                className="icon-button"
                type="button"
                aria-label="Remove share"
                disabled={state.shares.length === 1}
                onClick={() => set({ ...state, shares: state.shares.filter((_, j) => j !== i) })}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="text-button justify-self-start"
            onClick={() => set({ ...state, shares: [...state.shares, { person: "", amount: "" }] })}
          >
            <Plus size={15} />
            {state.unit === "item" ? "Add item" : "Add person"}
          </button>
        </>
      )}
      <input type="hidden" name="claims" value={JSON.stringify(valid ? shares : [])} />
      {!refund && (
        <label className="field">
          Splitwise or Google Pay bill reference (optional)
          <input name="externalBill" defaultValue={reference ?? ""} placeholder="A unique bill name or ID" />
        </label>
      )}
      <div className="split-info" role="status">
        <span>
          {refund ? "My refund" : "My spend"} <b>{money(mine / 100)}</b>
        </span>
        <span>
          {refund ? "I owe" : "Owed to me"} <b>{money(rest / 100)}</b>
        </span>
      </div>
    </fieldset>
  );
}

export function EntryAmount({ item: t }: { item: Transaction }) {
  const personal = ["EXPENSE", "FRIEND", "REFUND"].includes(t.kind);
  const credit = t.type === "CREDIT";
  const amount = personal ? Math.abs(t.personalAmount) : t.amount;
  return (
    <div className="entry-total">
      <span className={"amount" + (credit ? " received" : "")}>
        {amount === 0 ? "" : credit ? "+" : "−"}
        {money(amount)}
      </span>
      {t.claims.length > 0 && t.kind !== "FRIEND" && (
        <small>
          {money(t.amount)} {credit ? "received" : "paid"}
        </small>
      )}
      {!personal && t.kind !== "INCOME" && <small>₹0 spend</small>}
    </div>
  );
}
