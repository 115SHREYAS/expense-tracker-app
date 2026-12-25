import { useCallback, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import {
  cents,
  currentDay,
  getCategories,
  getLedger,
  money,
  personKey,
  paymentModes,
  transactionDate,
  treatments,
  type Bill,
  type Kind,
  type Ledger,
  type Transaction,
  type Category,
} from "../lib/finance";
import { useResource } from "../lib/useResource";
import { Dialog, Notice, Pending } from "./UI";
import { SharingFields } from "./Sharing";

function MatchPicker({
  kind,
  item,
  amount,
  accountId,
  credit,
}: {
  kind: Kind;
  item?: Transaction;
  amount: number;
  accountId: string;
  credit: boolean;
}) {
  const [search, setSearch] = useState("");
  const [linkedId, setLinkedId] = useState(item?.linkedId ?? "");
  const load = useCallback(
    async () =>
      (
        await api.get<{ transactions: Transaction[] }>("/transactions", {
          params: {
            limit: 100,
            search,
            kind: kind === "REFUND" ? "EXPENSE" : undefined,
            matchAmount: kind === "MATCHED" && amount ? amount : undefined,
          },
        })
      ).data.transactions,
    [search, kind, amount],
  );
  const state = useResource(load);
  const items = state.data?.filter(
    (t) =>
      t.id !== item?.id &&
      !["PENDING", "MATCHED", "FRIEND"].includes(t.kind) &&
      (kind === "REFUND"
        ? t.amount >= amount
        : t.amount === amount &&
          ((t.accountId === accountId && credit === (t.type === "CREDIT")) ||
            (t.counterId === accountId && t.kind === "TRANSFER" && credit !== (t.type === "CREDIT")))),
  );
  return (
    <>
      <label className="field">
        Find the original payment
        <input
          type="search"
          placeholder="Merchant or reference"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <label className="field">
        Link to
        <select required name="linkedId" value={linkedId} onChange={(e) => setLinkedId(e.target.value)}>
          <option value="">
            {!items
              ? "Looking up payments…"
              : items.length
                ? "Select a payment"
                : "No matches. Check the account or search."}
          </option>
          {items?.map((t) => (
            <option key={t.id} value={t.id}>
              {transactionDate(t.date)} · {t.description} · {money(t.amount)} ·{" "}
              {t.source === "MANUAL" ? "Manual" : t.source} {t.reference ? "· " + t.reference : ""}
            </option>
          ))}
        </select>
      </label>
      {state.failed && <Notice>Could not load payments.</Notice>}
    </>
  );
}

function PairTransfer({ accountId, amount, credit }: { accountId: string; amount: number; credit: boolean }) {
  const load = useCallback(
    async () =>
      (
        await api.get<{ transactions: Transaction[] }>("/transactions", {
          params: {
            accountId,
            type: credit ? "DEBIT" : "CREDIT",
            matchAmount: amount,
            limit: 100,
          },
        })
      ).data.transactions.filter(
        (t) =>
          t.accountId === accountId &&
          ["EXPENSE", "INCOME", "REVIEW", "PENDING"].includes(t.kind) &&
          !t.claims.length &&
          !t.isSplit,
      ),
    [accountId, amount, credit],
  );
  const { data, failed } = useResource(load);
  if (failed) return <Notice>Could not check the other account for a matching payment.</Notice>;
  if (!data) return <p className="muted">Checking the other account…</p>;
  if (!data.length) return null;
  return (
    <label className="field">
      Already imported the other side?
      <select name="pairId">
        <option value="">No, keep these entries separate</option>
        {data.map((t) => (
          <option key={t.id} value={t.id}>
            {transactionDate(t.date)} · {t.description} · {money(t.amount)}
          </option>
        ))}
      </select>
      <small>These entries have the same amount and opposite direction. Link only the matching payment.</small>
    </label>
  );
}

function Allocate({
  claims,
  claim,
  credit,
  amount,
  item,
}: {
  claims: Bill[];
  claim?: Bill;
  credit: boolean;
  amount: number;
  item?: Transaction;
}) {
  // Keep a single preselected share in sync until the user edits the allocation.
  const [manual, set] = useState<Record<string, string> | null>(null);
  const selected: Record<string, string> =
    manual ??
    (claim
      ? { [claim.id]: amount > 0 ? String(Math.min(amount, claim.remaining)) : "" }
      : Object.fromEntries(item?.allocations.map((a) => [a.claimId, String(a.amount)]) ?? []));
  const bills = claims
    .map((c) => ({
      ...c,
      remaining:
        (cents(c.remaining) + cents(item?.allocations.find((a) => a.claimId === c.id)?.amount ?? 0)) / 100,
    }))
    .filter((c) => c.remaining > 0 && c.billId !== item?.id)
    .sort(
      (a, b) =>
        Number(b.receivable === credit && b.remaining === amount) -
        Number(a.receivable === credit && a.remaining === amount),
    );
  const allocations = bills
    .filter((c) => Number(selected[c.id]) > 0)
    .map((c) => ({ claimId: c.id, amount: Number(selected[c.id]) }));
  const net = bills.reduce((v, c) => v + cents(selected[c.id] || 0) * (c.receivable ? 1 : -1), 0);
  return (
    <>
      <p className="muted">
        Select one or more shares. Adjust the amount for a partial repayment. Opposite debts offset each other.
      </p>
      {!bills.length && (
        <Notice>No open shares yet. Share a payment or add a bill someone paid for you.</Notice>
      )}
      <div className="alloc-list">
        {bills.map((c) => (
          <div key={c.id}>
            <label>
              <input
                type="checkbox"
                checked={selected[c.id] !== undefined}
                onChange={(e) => {
                  const next = { ...selected };
                  if (e.target.checked) next[c.id] = String(Math.min(c.remaining, amount || c.remaining));
                  else delete next[c.id];
                  set(next);
                }}
              />
              <span>
                <b>{c.person}</b> · {c.bill}
                <small>
                  {c.receivable ? "Owes you" : "You owe"} {money(c.remaining)} · {transactionDate(c.date)}
                </small>
              </span>
            </label>
            {selected[c.id] !== undefined && (
              <input
                type="number"
                aria-label={"Amount for " + c.person}
                required
                value={selected[c.id]}
                step=".01"
                min=".01"
                max={c.remaining}
                onChange={(e) => set({ ...selected, [c.id]: e.target.value })}
              />
            )}
          </div>
        ))}
      </div>
      <div className="split-info" role="status">
        {net >= 0 ? "Receiving" : "Paying"} {money(Math.abs(net) / 100)}
        <span>{(credit ? 1 : -1) * net === cents(amount) ? "Matches" : "Check amount"}</span>
      </div>
      <input type="hidden" name="allocations" value={JSON.stringify(allocations)} />
    </>
  );
}

interface Props {
  defaults?: { accountId: string; date: string };
  item?: Transaction;
  claim?: Bill;
  initial?: Kind;
  startShared?: boolean;
  friendName?: string;
  onAdded: () => void;
  onClose: () => void;
}
function PaymentForm({
  defaults,
  item,
  claim,
  initial,
  startShared,
  friendName,
  onAdded,
  onClose,
  ledger,
  categories,
  busy,
  setBusy,
}: Props & { ledger: Ledger; categories: Category[]; busy: boolean; setBusy: (busy: boolean) => void }) {
  const [kind, setKind] = useState<Kind>(initial ?? item?.kind ?? "EXPENSE");
  const [direction, setDirection] = useState(item?.type ?? (claim?.receivable ? "CREDIT" : "DEBIT"));
  const [account, setAccount] = useState(item?.accountId ?? defaults?.accountId ?? "");
  const [counter, setCounter] = useState(item?.counterId ?? "");
  const [value, setValue] = useState(String(item?.amount ?? claim?.remaining ?? ""));
  const [shared, setShared] = useState(Boolean(startShared || item?.claims.length));
  const [error, setError] = useState("");
  const [requestId] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"));
  const amount = Number(value);
  const credit =
    kind === "INCOME" || kind === "REFUND" || (!["EXPENSE", "FRIEND"].includes(kind) && direction === "CREDIT");
  const friend = kind === "FRIEND";
  const canShare = kind === "EXPENSE" || kind === "REFUND";
  const options = (Object.keys(treatments) as Kind[]).filter((k) => {
    if (item?.kind === "FRIEND") return k === "FRIEND";
    if (k === "FRIEND") return !item;
    if (!item) return k !== "MATCHED";
    return item.type === "CREDIT" ? k !== "EXPENSE" : k !== "REFUND" && k !== "INCOME";
  });
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (key: string) => String(form.get(key) || "");
    const claims = JSON.parse(field("claims") || "[]");
    if (shared && canShare && !claims.length) {
      setError("Check the other shares or turn off sharing.");
      return;
    }
    const action = {
      kind,
      claims,
      externalBill: field("externalBill"),
      person: field("person"),
      linkedId: field("linkedId"),
      goalId: field("goalId"),
      counterId: field("counterId"),
      pairId: field("pairId"),
      allocations: JSON.parse(field("allocations") || "[]"),
    };
    setBusy(true);
    setError("");
    try {
      if (item) {
        const data = {
          revision: item.revision,
          app: form.has("app") ? field("app").trim() || null : undefined,
          paymentMode: form.get("paymentMode") ?? undefined,
          accountId: account || null,
          action,
          categoryId: form.has("categoryId") ? field("categoryId") || null : undefined,
          learn: form.has("learn"),
          scheduleId: form.has("scheduleId") ? field("scheduleId") || null : undefined,
        };
        await api.patch("/transactions/" + item.id, data);
      } else {
        await api.post("/transactions", {
          ...Object.fromEntries(form),
          requestId,
          accountId: account || null,
          amount,
          type: credit ? "CREDIT" : "DEBIT",
          action,
        });
      }
      onAdded();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Unable to save the payment."));
      setBusy(false);
    }
  }
  return (
    <form className="form-stack" onSubmit={save}>
      <datalist id="saved-friends">
        {ledger.friends.map((f) => (
          <option key={f.id} value={f.name} />
        ))}
      </datalist>
      {item && (
        <div className="split-info">
          <div>
            <b>{item.description}</b>
            <small>
              {transactionDate(item.date)} · {item.source === "UPI_CSV" ? "UPI CSV" : item.source}
              {item.reference ? " · " + item.reference : ""}
            </small>
          </div>
          <span className="amount">{money(amount)}</span>
        </div>
      )}
      <div className="form-pair">
        <label className="field">
          Treatment
          <select
            value={kind}
            onChange={(e) => {
              const choice = options.find((k) => k === e.target.value);
              if (choice) setKind(choice);
            }}
          >
            {options.map((k) => (
              <option key={k} value={k}>
                {k === "MATCHED" ? "Match existing payment" : treatments[k]}
              </option>
            ))}
          </select>
        </label>
        {!item && (
          <label className="field">
            {friend ? "My share (₹)" : "Amount (₹)"}
            <input
              type="number"
              required
              value={value}
              min=".01"
              step=".01"
              placeholder="0.00"
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
        )}
        {!item && ["TRANSFER", "SETTLEMENT", "PENDING", "REVIEW"].includes(kind) && (
          <label className="field">
            Direction
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value === "CREDIT" ? "CREDIT" : "DEBIT")}
            >
              <option value="DEBIT">Paid</option>
              <option value="CREDIT">Received</option>
            </select>
          </label>
        )}
      </div>
      {!item && (
        <label className="field">
          Description
          <input
            name="description"
            required
            defaultValue={claim ? "Settlement with " + claim.person : ""}
            placeholder="What was this for?"
          />
        </label>
      )}
      {(!item || !friend) && (
        <div className="form-pair">
          {!item && (
            <label className="field">
              Date
              <input type="date" name="date" required defaultValue={defaults?.date ?? currentDay()} />
            </label>
          )}
          {!friend && (
            <label className="field">
              Payment method
              <select name="paymentMode" defaultValue={item?.paymentMode ?? "UPI"}>
                {Object.entries(paymentModes).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {item && <PaymentApp value={item.app} />}
        </div>
      )}
      {!friend && (
        <label className="field">
          {kind === "TRANSFER" ? (credit ? "To account" : "From account") : "Account"}
          <select required={kind === "TRANSFER"} value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Unassigned</option>
            {ledger.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!friend && !ledger.accounts.length && (
        <Link className="text-button" to="/accounts">
          Set up an account
        </Link>
      )}
      {kind === "TRANSFER" && (
        <>
          <label className="field">
            {credit ? "From account" : "To account"}
            <select required name="counterId" value={counter} onChange={(e) => setCounter(e.target.value)}>
              <option value="">Select another account</option>
              {ledger.accounts
                .filter((a) => a.id !== account)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
          </label>
          {counter && counter !== account && amount > 0 && (
            <PairTransfer accountId={counter} amount={amount} credit={credit} />
          )}
          {ledger.goals.length > 0 && (
            <label className="field">
              Savings goal
              <select name="goalId" defaultValue={item?.contribution?.goalId ?? ""}>
                <option value="">No contribution</option>
                {ledger.goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="muted">
            Transfers include card payments, cash withdrawals and wallet top-ups. Both balances update together.
          </p>
        </>
      )}
      {!item?.isSplit && ["EXPENSE", "FRIEND", "REFUND", "INCOME"].includes(kind) && (
        <label className="field">
          Category
          <select name="categoryId" defaultValue={item?.categoryId ?? ""}>
            <option value="">{item ? "Uncategorized" : "Categorize automatically"}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {item && kind === "EXPENSE" && !item.isSplit && /^[a-z][a-z &.'-]{2,54}$/i.test(item.description) && (
        <label className="check">
          <input type="checkbox" name="learn" />
          Remember this merchant’s category for me
        </label>
      )}
      {friend && (
        <>
          <label className="field">
            Who paid?
            <input
              name="person"
              list="saved-friends"
              defaultValue={item?.claims[0]?.person ?? friendName}
              required
            />
          </label>
          <label className="field">
            Splitwise or Google Pay bill reference
            <input name="externalBill" defaultValue={item?.externalBill ?? ""} />
          </label>
        </>
      )}
      {(kind === "REFUND" || kind === "MATCHED") && (
        <MatchPicker kind={kind} item={item} amount={amount} accountId={account} credit={credit} />
      )}
      {canShare && (
        <>
          <label className="check">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            {kind === "REFUND" ? "Return part of this refund to friends" : "Share with people"}
          </label>
          {shared && (
            <SharingFields
              amount={amount}
              friends={ledger.friends}
              initialFriend={friendName}
              existing={item?.claims}
              reference={item?.externalBill}
              refund={kind === "REFUND"}
            />
          )}
        </>
      )}
      {kind === "SETTLEMENT" && (
        <Allocate
          claims={
            friendName
              ? ledger.claims.filter((c) => personKey(c.person) === personKey(friendName))
              : ledger.claims
          }
          claim={claim}
          amount={amount}
          credit={credit}
          item={item}
        />
      )}
      {item && ledger.schedules.length > 0 && (
        <label className="field">
          Recurring payment
          <select name="scheduleId" defaultValue={item.scheduleId ?? ""}>
            <option value="">None</option>
            {ledger.schedules.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name} · {money(s.amount)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!item && !friend && (
        <details>
          <summary>App and reference</summary>
          <div className="form-pair mt-3">
            <PaymentApp value={null} />
            <label className="field">
              Reference
              <input name="reference" placeholder="UPI transaction ID" />
            </label>
          </div>
        </details>
      )}
      {error && <Notice>{error}</Notice>}
      <button className="button primary" disabled={busy}>
        {busy
          ? "Saving…"
          : item
            ? "Save changes"
            : kind === "SETTLEMENT"
              ? "Record repayment"
              : "Add transaction"}
      </button>
    </form>
  );
}

function PaymentApp({ value }: { value: string | null }) {
  return (
    <label className="field">
      Payment app (optional)
      <input name="app" defaultValue={value ?? ""} maxLength={128} list="payment-apps" placeholder="Unknown" />
      <datalist id="payment-apps">
        {["Google Pay", "Samsung Wallet", "PhonePe", "Paytm", "BHIM"].map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </label>
  );
}

async function load() {
  const [ledger, categories] = await Promise.all([getLedger(), getCategories()]);
  return { ledger, categories };
}

export function PaymentDialog(props: Props) {
  const state = useResource(load);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={
        props.startShared
          ? "New split bill"
          : props.item
            ? "Payment details"
            : props.initial === "FRIEND"
              ? "Someone paid for me"
              : props.claim
                ? "Record repayment"
                : "Add transaction"
      }
      onClose={props.onClose}
      busy={busy}
    >
      {state.data ? (
        <PaymentForm {...props} {...state.data} busy={busy} setBusy={setBusy} />
      ) : (
        <Pending {...state} />
      )}
    </Dialog>
  );
}
export default function AddTransaction({
  onAdded,
  initial,
  claim,
  label,
  startShared,
  friendName,
}: {
  onAdded: () => void;
  initial?: Kind;
  claim?: Bill;
  label?: string;
  startShared?: boolean;
  friendName?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={
          claim || initial === "SETTLEMENT" || initial === "TRANSFER" || initial === "FRIEND"
            ? "button"
            : "button primary"
        }
        onClick={() => setOpen(true)}
      >
        {!claim && <Plus size={17} />}
        {label ?? "Add transaction"}
      </button>
      {open && (
        <PaymentDialog
          onClose={() => setOpen(false)}
          onAdded={onAdded}
          initial={initial}
          claim={claim}
          startShared={startShared}
          friendName={friendName}
        />
      )}
    </>
  );
}
