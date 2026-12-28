import { useState } from "react";
import api, { errorMessage } from "../lib/api";
import { type Bill, type Ledger, type ExpenseGroup, personKey } from "../lib/finance";
import { balances, upiLink } from "../lib/shares";
import { useAmounts } from "../context/ledgerDisplay";
import { Dialog, Notice } from "./UI";
import AddTransaction from "./AddTransaction";

export function Groups({
  data,
  group,
  select,
  refresh,
}: {
  data: Ledger;
  group?: ExpenseGroup;
  select: (id: string) => void;
  refresh: () => void;
}) {
  const [editing, edit] = useState<ExpenseGroup | null>();
  const [members, setMembers] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function open(g: ExpenseGroup | null) {
    setError("");
    setMembers(g?.members.join("\n") ?? "");
    edit(g);
  }
  const names = members
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);
  async function save(name?: string) {
    const path = "/ledger/groups";
    if (
      name === undefined &&
      !confirm("Remove this group? All payments, shares and repayments will stay in People.")
    )
      return;
    setBusy(true);
    setError("");
    try {
      const payload = { name, members: names };
      if (name === undefined && editing) {
        await api.delete(path + "/" + editing.id);
        select("");
      } else {
        const result = editing
          ? await api.put(path + "/" + editing.id, payload)
          : await api.post(path, payload);
        select(result.data.id);
      }
      edit(undefined);
      refresh();
    } catch (err) {
      setError(errorMessage(err, "Could not save this group."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="group-picker">
      <div className="actions">
        <label className="field">
          Group
          <select value={group?.id ?? ""} onChange={(e) => select(e.target.value)}>
            <option value="">All bills</option>
            {data.groups?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <button className="button" onClick={() => open(null)}>
          New group
        </button>
        {group && (
          <button className="text-button" onClick={() => open(group)}>
            Edit group
          </button>
        )}
      </div>
      {group && <p className="muted">You · {group.members.join(" · ")}</p>}
      {editing !== undefined && (
        <Dialog title={editing ? "Edit group" : "New group"} busy={busy} onClose={() => edit(undefined)}>
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void save(String(new FormData(e.currentTarget).get("name")));
            }}
          >
            <p>Groups are private. Members won’t receive an invitation. Changes apply to future splits.</p>
            <label className="field">
              Group name
              <input
                required
                name="name"
                maxLength={160}
                defaultValue={editing?.name}
                placeholder="Flatmates"
              />
            </label>
            <label className="field">
              Other members
              <textarea
                rows={4}
                required
                value={members}
                onChange={(e) => setMembers(e.target.value)}
                placeholder={"Asha\nRavi"}
              />
              <small>One name per line. You’re included automatically.</small>
            </label>
            <div className="actions">
              {data.friends
                .filter((f) => !names.some((n) => personKey(n) === personKey(f.name)))
                .map((f) => (
                  <button
                    type="button"
                    className="button"
                    key={f.id}
                    onClick={() => setMembers([...names, f.name].join("\n"))}
                  >
                    + {f.name}
                  </button>
                ))}
            </div>
            {error && <Notice>{error}</Notice>}
            <div className="actions">
              <button className="button primary" disabled={busy}>
                Save group
              </button>
              {editing && (
                <button
                  type="button"
                  disabled={busy}
                  className="text-button danger"
                  onClick={() => void save()}
                >
                  Remove group
                </button>
              )}
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}

function Handoff({
  person,
  net,
  group,
  close,
}: {
  person: string;
  net: number;
  group?: ExpenseGroup;
  close: () => void;
}) {
  const [id, change] = useState("");
  const [status, setStatus] = useState("");
  const { cash } = useAmounts();
  const link = upiLink(id, person, -net);
  const draft =
    "Hi " +
    person +
    ", could you please send " +
    cash(net) +
    " for our shared expenses" +
    (group ? " in " + group.name : "") +
    "? Thanks!";
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Copy unavailable. Select the text to copy it manually.");
    }
  }
  return (
    <Dialog title={net > 0 ? "Review reminder" : "Pay via UPI"} busy={false} onClose={close}>
      <div className="form-stack">
        {net > 0 ? (
          <>
            <label className="field">
              Message
              <textarea readOnly rows={4} value={draft} />
            </label>
            <p className="muted">Check the balance before sharing. Nothing is sent automatically.</p>
            <button className="button primary" onClick={() => void copy(draft)}>
              Copy reminder
            </button>
          </>
        ) : (
          <>
            <h3>
              {cash(-net)} to {person}
            </h3>
            <label className="field">
              Recipient’s UPI ID
              <input
                autoComplete="off"
                autoCapitalize="none"
                maxLength={193}
                value={id}
                onChange={(e) => {
                  change(e.target.value);
                  setStatus("");
                }}
                placeholder="name@bank"
              />
            </label>
            {id && !link && <Notice>Enter a UPI ID in the form name@bank.</Notice>}
            <p>
              Verify the recipient and amount in your UPI app. Record the repayment here only after confirming
              success. This ID isn’t saved.
            </p>
            {link && (
              <div className="actions">
                <a className="button primary" href={link}>
                  Open UPI app
                </a>
                <button className="button" onClick={() => void copy(id.trim())}>
                  Copy UPI ID
                </button>
                <button className="button" onClick={() => void copy((-net / 100).toFixed(2))}>
                  Copy amount
                </button>
              </div>
            )}
            <small className="muted">If no app opens, enter these details on your phone.</small>
          </>
        )}
        <span role="status">{status}</span>
      </div>
    </Dialog>
  );
}

export function NetBalances({
  claims,
  group,
  refresh,
}: {
  claims: Bill[];
  group?: ExpenseGroup;
  refresh: () => void;
}) {
  const { hidden, cash } = useAmounts();
  const [recipient, set] = useState("");
  const people = balances(claims);
  const active = people.find((p) => p.person === recipient);
  if (!people.length || hidden) return null;
  return (
    <section className="net-balances">
      <h2>Net by person</h2>
      <p className="muted">
        The totals above count each bill separately. Here, opposite shares cancel out for each person in{" "}
        {group ? group.name : "all bills"}.
      </p>
      {people.map((p) => (
        <div key={p.person} className="net-row">
          <div>
            <strong>{p.person}</strong> · {p.net === 0 ? "Even" : p.net > 0 ? "Owes you" : "You owe"}{" "}
            {p.net !== 0 && <b className="numbers">{cash(Math.abs(p.net))}</b>}
          </div>
          {p.net !== 0 && (
            <div className="actions">
              <button className="text-button" onClick={() => set(p.person)}>
                {p.net > 0 ? "Reminder" : "Pay via UPI"}
              </button>
              {p.count <= 100 ? (
                <AddTransaction
                  label="Record net"
                  initial="SETTLEMENT"
                  group={group}
                  net={p.net}
                  friendName={p.person}
                  onAdded={refresh}
                />
              ) : (
                <small>Record in batches below</small>
              )}
            </div>
          )}
        </div>
      ))}
      {active && active.net !== 0 && (
        <Handoff person={active.person} net={active.net} group={group} close={() => set("")} />
      )}
    </section>
  );
}
