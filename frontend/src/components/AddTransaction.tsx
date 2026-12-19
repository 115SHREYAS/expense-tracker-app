import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { localDate, paymentModes, type Category } from "../lib/finance";
import { useResource } from "../lib/useResource";
import { Dialog, Notice, Pending } from "./UI";

async function getCategories() {
  return (await api.get<Category[]>("/categories")).data;
}

function AddForm({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const categories = useResource(getCategories);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await api.post("/transactions", Object.fromEntries(form));
      onAdded();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Couldn't save this transaction. Try again."));
      setSaving(false);
    }
  }

  return (
    <Dialog title="Add transaction" onClose={onClose} busy={saving}>
      {!categories.data ? <Pending {...categories} /> : (
        <form className="form-stack" onSubmit={save}>
          {error && <Notice>{error}</Notice>}
          <div className="form-pair">
            <label className="field">Type
              <select name="type">
                <option value="DEBIT">Expense</option>
                <option value="CREDIT">Income</option>
              </select>
            </label>
            <label className="field">Amount (₹)
              <input name="amount" type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="0.00" required />
            </label>
          </div>
          <label className="field">Description
            <input name="description" required pattern=".*\S.*" placeholder="What was this for?" />
          </label>
          <div className="form-pair">
            <label className="field">Date
              <input name="date" type="date" defaultValue={localDate(new Date())} required />
            </label>
            <label className="field">Payment method
              <select name="paymentMode" defaultValue="CASH">
                {Object.entries(paymentModes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
          <label className="field">Category
            <select name="categoryId">
              <option value="">Categorize automatically</option>
              {categories.data.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button className="button primary" disabled={saving}>{saving ? "Saving…" : "Add transaction"}</button>
        </form>
      )}
    </Dialog>
  );
}

export default function AddTransaction({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button primary" onClick={() => setOpen(true)}><Plus size={17} />Add transaction</button>
      {open && <AddForm onClose={() => setOpen(false)} onAdded={onAdded} />}
    </>
  );
}
