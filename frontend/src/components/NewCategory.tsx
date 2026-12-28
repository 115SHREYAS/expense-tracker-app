import { useState } from "react";
import api, { errorMessage } from "../lib/api";
import { personKey, type Category } from "../lib/finance";
import { CategoryIcon, Dialog, Notice } from "./UI";

export default function NewCategory({
  categories,
  created,
}: {
  categories: Category[];
  created: (category: Category) => void;
}) {
  const [open, show] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [icon, setIcon] = useState("tag");
  async function add(name: string) {
    if (!name || categories.some((c) => personKey(c.name) === personKey(name))) {
      setError("Enter a new category name.");
      return;
    }
    setBusy(true);
    try {
      const result = await api.post<Category>("/categories", { name, icon });
      created(result.data);
      show(false);
    } catch (err) {
      setError(errorMessage(err, "Could not create this category."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="text-button mt-2"
        onClick={() => {
          setError("");
          setName("");
          show(true);
        }}
      >
        New category
      </button>
      {open && (
        <Dialog title="New category" busy={busy} onClose={() => show(false)}>
          <div className="form-stack">
            <label className="field">
              Category name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (!busy) void add(e.currentTarget.value.trim());
                  }
                }}
              />
            </label>
            <div className="actions">
              {[
                "tag",
                "heart",
                "car",
                "home",
                "book",
                "utensils",
                "shopping-bag",
                "film",
                "briefcase",
                "zap",
              ].map((i) => (
                <button
                  type="button"
                  className="button"
                  aria-pressed={i === icon}
                  aria-label={i}
                  key={i}
                  onClick={() => setIcon(i)}
                >
                  <CategoryIcon name={i} />
                </button>
              ))}
            </div>
            {error && <Notice>{error}</Notice>}
            <button
              className="button primary"
              type="button"
              disabled={busy}
              onClick={() => void add(name.trim())}
            >
              Create category
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
