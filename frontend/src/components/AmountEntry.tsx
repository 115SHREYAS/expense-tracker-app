import { useId, useRef, useState } from "react";
import { Calculator, Delete, Keyboard } from "lucide-react";
import { money } from "../lib/format";

type Props = {
  value: string;
  onChange: (value: string) => void;
  amount: number;
  error?: string;
  friend: boolean;
};
const keys = ["7", "8", "9", "÷", "4", "5", "6", "×", "1", "2", "3", "−", ".", "0", "⌫", "+"];
const names: Record<string, string> = {
  "÷": "Divide",
  "×": "Multiply",
  "−": "Subtract",
  "+": "Add",
  "⌫": "Backspace",
  ".": "Decimal point",
};

export default function AmountEntry({ value, onChange, amount, error, friend }: Props) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const status = useId();
  const expression = /[+*/÷×−-]/.test(value);
  function press(key: string) {
    const el = input.current!;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    const erase = key === "⌫";
    const left = erase && start === end ? Math.max(0, start - 1) : start;
    const inserted = erase ? "" : key;
    const next = value.slice(0, left) + inserted + value.slice(end);
    if (next.length > 64) return;
    onChange(next);
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(left + inserted.length, left + inserted.length));
  }
  function apply() {
    if (!amount) return;
    onChange(String(amount));
    setOpen(false);
  }
  return (
    <div className="quick-amount">
      <div className="entry-amount">
        <span aria-hidden="true">₹</span>
        <input
          ref={input}
          autoFocus
          type="text"
          inputMode={open ? "none" : "decimal"}
          required
          maxLength={64}
          aria-label={friend ? "My share (₹)" : "Amount (₹)"}
          aria-describedby={status}
          aria-invalid={Boolean(value && error)}
          value={value}
          placeholder="0.00"
          className={value.length > 9 ? "long-amount" : ""}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "=" || (e.key === "Enter" && (open || expression))) {
              e.preventDefault();
              apply();
            }
          }}
        />
        <button
          type="button"
          className="icon-button"
          aria-label={open ? "Use keyboard" : "Open calculator"}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            if (open) requestAnimationFrame(() => input.current?.focus());
          }}
        >
          {open ? <Keyboard size={22} /> : <Calculator size={22} />}
        </button>
      </div>
      <div id={status} role="status" className={error && value ? "danger" : "muted"}>
        {value && error ? error : expression ? "= " + money(amount) : friend ? "My share" : null}
      </div>
      {open && (
        <div className="entry-keypad" role="group" aria-label="Calculator">
          {keys.map((k) => (
            <button type="button" key={k} aria-label={names[k] ?? k} onClick={() => press(k)}>
              {k === "⌫" ? <Delete size={19} /> : k}
            </button>
          ))}
          <button type="button" onClick={() => onChange("")}>
            Clear
          </button>
          <button type="button" disabled={!amount} onClick={apply}>
            {amount ? "Use " + money(amount) : "Use amount"}
          </button>
        </div>
      )}
    </div>
  );
}
