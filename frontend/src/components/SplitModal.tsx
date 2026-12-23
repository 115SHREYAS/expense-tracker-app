import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { money, type Category, type Transaction } from "../lib/finance";
import { Dialog, Notice } from "./UI";

const blank = { categoryId: "", amount: "" };

export default function SplitModal({ transaction, categories, onClose, onSaved }: {
  transaction: Transaction;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [entries, setEntries] = useState(() => transaction.isSplit
    ? transaction.splits.map(s => ({ categoryId: s.categoryId, amount: String(s.amount) }))
    : [blank, blank]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = "/transactions/" + transaction.id + "/split";
  const allocated = entries.reduce((sum, e) => sum + Math.round(Number(e.amount) * 100), 0);
  const remaining = (Math.round(Math.abs(transaction.personalAmount) * 100) - allocated) / 100;
  const valid = remaining === 0 && entries.length >= 2 && entries.every(e => e.categoryId && Number(e.amount) > 0);

  function update(index: number, field: keyof typeof blank, value: string) {
    setEntries(entries.map((e, i) => i === index ? { ...e, [field]: value } : e));
  }

  async function save(action: "save" | "remove") {
    setBusy(true);
    setError("");
    try {
      if (action === "save") {
        const splits = entries.map(e => ({ categoryId: e.categoryId, amount: Number(e.amount) }));
        await api.post(path, { splits, revision: transaction.revision });
      } else {
        await api.delete(path,{data:{revision:transaction.revision}});
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err, "Couldn't update this split. Try again."));
      setBusy(false);
    }
  }

  return (
    <Dialog title="Divide my share by category" onClose={onClose} busy={busy}>
      <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); save("save"); }} className="form-stack">
        <div className="split-info"><span>{transaction.description}</span><span className="amount">{money(Math.abs(transaction.personalAmount))}</span></div>
        {error && <Notice>{error}</Notice>}
        <div className="grid gap-3">
          {entries.map((entry, index) => (
            <div className="split-row" key={index}>
              <select required aria-label={"Category " + (index + 1)} value={entry.categoryId}
                onChange={event => update(index, "categoryId", event.target.value)}>
                <option value="">Category</option>
                {categories.map(c => (
                  <option key={c.id} value={c.id} disabled={entries.some((e, i) => i !== index && e.categoryId === c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input required type="number" inputMode="decimal" min="0.01" step="0.01" value={entry.amount}
                aria-label={"Amount " + (index + 1)} placeholder="0.00" onChange={event => update(index, "amount", event.target.value)} />
              <button className="icon-button danger" type="button" aria-label={"Remove row " + (index + 1)}
                disabled={entries.length <= 2 || busy} onClick={() => setEntries(entries.filter((_, i) => i !== index))}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
        <button className="text-button justify-self-start" type="button" disabled={busy || entries.length >= categories.length}
          onClick={() => setEntries([...entries, blank])}><Plus size={16} />Add category</button>
        <div role="status" className="split-info">
          {remaining < 0 ? "Over by" : "Remaining"}
          <span className="amount">{money(Math.abs(remaining))}</span>
        </div>
        <div className="flex gap-3 flex-wrap">
          {transaction.isSplit && (
            <button type="button" disabled={busy} className="button danger" onClick={() => save("remove")}>Remove split</button>
          )}
          <button className="button primary grow" disabled={busy || !valid}>{busy ? "Saving…" : "Save split"}</button>
        </div>
      </form>
    </Dialog>
  );
}
