import { allocateNet } from "../lib/shares";
import type { ExpenseGroup } from "../lib/finance";
import NewCategory from "./NewCategory";
import AmountEntry from "./AmountEntry";
import { useAuth } from "../context/useAuth";
import { evaluateAmount, preferences, shortcuts, readPreference, writePreference } from "../lib/quickEntry";
import type { DueBill } from "./BillReview";
import { cycleFor, getPlan } from "../lib/planning";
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
import { CategoryIcon, Dialog, Notice, Pending } from "./UI";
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
      <small>
        These entries have the same amount and opposite direction. Link only the matching payment.
      </small>
    </label>
  );
}

function Allocate({
  auto,
  claims,
  claim,
  credit,
  amount,
  item,
}: {
  auto: boolean;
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
    (auto
      ? allocateNet(claims, credit, amount)
      : claim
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
        Select one or more shares. Adjust the amount for a partial repayment. Opposite debts offset each
        other.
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
  group?: ExpenseGroup;
  net?: number;
  incomeCycle?: { startDate: string; endDate: string };
  bill?: DueBill;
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
  group,
  net,
  incomeCycle,
  bill,
  defaults,
  item,
  claim,
  initial,
  startShared,
  friendName,
  onAdded,
  onClose,
  ledger,
  plan,
  categories: loadedCategories,
  busy,
  setBusy,
}: Props & {
  plan: ReturnType<typeof useResource<Awaited<ReturnType<typeof getPlan>>>>;
  ledger: Ledger;
  categories: Category[];
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const { user } = useAuth();
  const [categories, setCategories] = useState(loadedCategories);
  const preferenceKey = "expense-defaults:" + user?.id;
  const [prefs] = useState(() => preferences(readPreference(preferenceKey), ledger.accounts, paymentModes));
  const [remember, setRemember] = useState(prefs.enabled);
  const ordinary = !item && !defaults && !bill && !claim && !initial && !startShared && !incomeCycle;

  const today = currentDay();
  const billMonth = bill && cycleFor(bill.due);
  const [date, setDate] = useState(
    item?.date.slice(0, 10) ??
      defaults?.date ??
      (bill && billMonth && billMonth.endDate < today ? bill.due : today),
  );
  const [category, setCategory] = useState(item?.categoryId ?? "");
  const previousGroup = item ? ledger.claims.find((c) => c.billId === item.id)?.groupId : undefined;
  const [groupId, setGroup] = useState(previousGroup ?? group?.id ?? "");
  const members = ledger.groups?.find((g) => g.id === groupId)?.members ?? [];
  const contacts = new Map(ledger.friends.map((f) => [personKey(f.name), f]));
  for (const name of members) {
    const key = personKey(name);
    if (!contacts.has(key)) contacts.set(key, { id: "group:" + key, name });
  }
  const [schedule, setSchedule] = useState(bill?.id ?? "");
  const [kind, setKind] = useState<Kind>(incomeCycle ? "INCOME" : (initial ?? item?.kind ?? "EXPENSE"));
  const [direction, setDirection] = useState(
    item?.type ?? (claim?.receivable || (net ?? 0) > 0 ? "CREDIT" : "DEBIT"),
  );
  const quick = ordinary && kind === "EXPENSE";
  const soleAccount = ledger.accounts.length === 1 ? ledger.accounts[0].id : "";
  const [chosenAccount, setAccount] = useState(item ? (item.accountId ?? "") : defaults?.accountId);
  const account = chosenAccount ?? ((quick ? prefs.account : "") || soleAccount);
  const [chosenMethod, setMethod] = useState(item?.paymentMode);
  const method =
    chosenMethod ??
    (quick && prefs.method && account === prefs.account
      ? prefs.method
      : incomeCycle
        ? "BANK"
        : ledger.accounts.find((a) => a.id === account)?.type === "CASH"
          ? "CASH"
          : "UPI");
  const categoryName = quick ? categories.find((c) => c.id === category)?.name : undefined;
  const [counter, setCounter] = useState(item?.counterId ?? "");
  const [value, setValue] = useState(
    String(
      item?.amount ?? claim?.remaining ?? (net ? Math.abs(net) / 100 : bill ? bill.amountPaise / 100 : ""),
    ),
  );
  const [shared, setShared] = useState(Boolean(startShared || item?.claims.length));
  const [error, setError] = useState("");
  const [requestId] = useState(() => Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"));
  const { amount, error: amountError } = evaluateAmount(value);
  const credit =
    kind === "INCOME" ||
    kind === "REFUND" ||
    (!["EXPENSE", "FRIEND"].includes(kind) && direction === "CREDIT");
  const friend = kind === "FRIEND";
  const canShare = kind === "EXPENSE" || kind === "REFUND";
  const due = plan.data?.bills.filter((b) => b.due.slice(0, 7) === date.slice(0, 7)) ?? [];
  const suggestion = due.filter((b) => b.amountPaise === cents(amount));
  const linkable = !item && (kind === "EXPENSE" || kind === "TRANSFER");
  const quickCategories = shortcuts(categories, prefs.recent);
  const options = (Object.keys(treatments) as Kind[]).filter((k) => {
    if (bill) return k === "EXPENSE" || k === "TRANSFER";
    if (item?.kind === "FRIEND") return k === "FRIEND";
    if (k === "FRIEND") return !item;
    if (!item) return k !== "MATCHED";
    return item.type === "CREDIT" ? k !== "EXPENSE" : k !== "REFUND" && k !== "INCOME";
  });
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!item && amountError)) return;
    if (
      bill &&
      (!linkable || bill.id !== schedule || date.slice(0, 7) !== bill.due.slice(0, 7) || date > today)
    ) {
      setError("Enter the payment date in the calendar month of this bill, through today.");
      return;
    }
    if (linkable && schedule && !due.some((b) => b.id === schedule)) {
      setError("This bill is no longer available for that month. Close and check the plan.");
      return;
    }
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
          groupId:
            (friend || (canShare && shared)) && groupId !== (previousGroup ?? "")
              ? groupId || null
              : undefined,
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
          groupId: (friend || (canShare && shared)) && groupId ? groupId : undefined,
          description: field("description").trim() || categoryName,
          scheduleId: linkable && schedule ? schedule : undefined,
          requestId,
          accountId: account || null,
          amount,
          type: credit ? "CREDIT" : "DEBIT",
          action,
        });
      }
      if (quick && user) {
        const recent = Array.from(new Set([category, ...prefs.recent].filter(Boolean))).slice(0, 4);
        writePreference(
          preferenceKey,
          JSON.stringify(remember ? { account, method, recent } : { enabled: false }),
        );
      }
      onAdded();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Unable to save the payment."));
      setBusy(false);
    }
  }
  return (
    <form className="form-stack payment-entry" onSubmit={save}>
      <datalist id="saved-friends">
        {[...contacts.values()].map((f) => (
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
      {!item && (
        <AmountEntry value={value} onChange={setValue} amount={amount} error={amountError} friend={friend} />
      )}
      {incomeCycle ? (
        <p className="muted">
          Only enter money already received this cycle. Skip income that’s already in Activity or will be
          imported.
        </p>
      ) : (
        <div
          className={item || ["SETTLEMENT", "PENDING", "REVIEW"].includes(kind) ? "form-pair" : "entry-type"}
        >
          {!item && ["EXPENSE", "INCOME", "TRANSFER"].includes(kind) ? (
            <div className="payment-types" role="group" aria-label="Payment type">
              {(["EXPENSE", "INCOME", "TRANSFER"] as const)
                .filter((type) => options.includes(type))
                .map((type) => (
                  <button
                    type="button"
                    key={type}
                    onClick={() => {
                      if (type !== kind) setCategory("");
                      setKind(type);
                      if (type === "INCOME") setSchedule("");
                    }}
                    aria-pressed={kind === type}
                  >
                    {treatments[type]}
                  </button>
                ))}
              {!bill && (
                <select
                  aria-label="More payment types"
                  value=""
                  onChange={(e) => {
                    const choice = options.find((k) => k === e.target.value);
                    if (choice) {
                      setCategory("");
                      setKind(choice);
                      setSchedule("");
                    }
                  }}
                >
                  <option value="" disabled>
                    More
                  </option>
                  {options
                    .filter((k) => !["EXPENSE", "INCOME", "TRANSFER"].includes(k))
                    .map((k) => (
                      <option key={k} value={k}>
                        {treatments[k]}
                      </option>
                    ))}
                </select>
              )}
            </div>
          ) : (
            <label className="field">
              {item ? "Treatment" : "Payment type"}
              <select
                value={kind}
                onChange={(e) => {
                  const choice = options.find((k) => k === e.target.value);
                  if (choice) {
                    setKind(choice);
                    setSchedule("");
                  }
                }}
              >
                {options.map((k) => (
                  <option key={k} value={k}>
                    {k === "MATCHED" ? "Match existing payment" : treatments[k]}
                  </option>
                ))}
              </select>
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
      )}
      {!item && kind === "EXPENSE" && quickCategories.length > 0 && (
        <div className="quick-categories" role="group" aria-label="Quick categories">
          {quickCategories.map((c) => (
            <button
              type="button"
              key={c.id}
              aria-pressed={category === c.id}
              onClick={() => setCategory(category === c.id ? "" : c.id)}
            >
              <CategoryIcon name={c.icon} />
              {c.name}
            </button>
          ))}
        </div>
      )}
      {!item && (
        <label className="field">
          <span className="sr-only">Description</span>
          <input
            name="description"
            required={!categoryName}
            maxLength={500}
            defaultValue={
              incomeCycle
                ? "Salary"
                : claim || net
                  ? "Settlement with " + (claim?.person ?? friendName)
                  : (bill?.name ?? "")
            }
            placeholder={categoryName ? "Optional · defaults to " + categoryName : "What was this for?"}
          />
        </label>
      )}
      {linkable && plan.failed && (
        <Notice>Bill suggestions unavailable. Check your plan before saving.</Notice>
      )}
      {bill && (
        <div className="bill-suggestion">
          <b>Linked to {bill.name}</b>
          <small>Due {transactionDate(bill.due)} · Check the actual payment date before saving.</small>
        </div>
      )}
      {!bill && linkable && (suggestion.length > 0 || schedule) && (
        <div className={suggestion.length || schedule ? "bill-suggestion" : ""}>
          {suggestion.length === 1 && !schedule ? (
            <button type="button" className="link-suggestion" onClick={() => setSchedule(suggestion[0].id)}>
              <span>
                Same amount as {suggestion[0].name}
                <small>Due {transactionDate(suggestion[0].due)}</small>
              </span>
              <b>Link bill</b>
            </button>
          ) : (
            <>
              {due.length > 0 && (
                <label className="field">
                  Recurring bill
                  <select value={schedule} onChange={(e) => setSchedule(e.target.value)}>
                    <option value="">No bill linked</option>
                    {due.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} · {money(b.amountPaise / 100)} · {transactionDate(b.due)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {schedule && <small>Releases the planned amount once posted.</small>}
            </>
          )}
        </div>
      )}
      {(!item || !friend) && (
        <div className="form-pair">
          {!item && (
            <label className="field">
              Date
              <input
                type="date"
                name="date"
                required
                min={incomeCycle?.startDate ?? billMonth?.startDate}
                max={
                  incomeCycle?.endDate ??
                  (billMonth && (billMonth.endDate < today ? billMonth.endDate : today))
                }
                value={date}
                onChange={(e) => {
                  if (!bill && e.target.value.slice(0, 7) !== date.slice(0, 7)) setSchedule("");
                  setDate(e.target.value);
                }}
              />
            </label>
          )}
          {!friend && (
            <label className="field">
              Payment method
              <select name="paymentMode" value={method} onChange={(e) => setMethod(e.target.value)}>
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
      <div className={kind === "EXPENSE" || kind === "INCOME" ? "entry-account" : "form-stack"}>
        {!friend && (
          <label className="field">
            {kind === "TRANSFER" ? (credit ? "To account" : "From account") : "Account"}
            <select
              required={kind === "TRANSFER"}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            >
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
              Transfers include card payments, cash withdrawals and wallet top-ups. Both balances update
              together.
            </p>
          </>
        )}
        {!item?.isSplit && ["EXPENSE", "FRIEND", "REFUND", "INCOME"].includes(kind) && (
          <div>
            <label className="field">
              Category
              <select name="categoryId" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">{item ? "Uncategorized" : "Automatic"}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <NewCategory
              categories={categories}
              created={(c) => {
                setCategories([...categories, c]);
                setCategory(c.id);
              }}
            />
          </div>
        )}
      </div>
      {item && kind === "EXPENSE" && !item.isSplit && /^[a-z][a-z &.'-]{2,54}$/i.test(item.description) && (
        <label className="check">
          <input type="checkbox" name="learn" />
          Remember this merchant’s category for me
        </label>
      )}
      {(friend || (canShare && shared)) && !!ledger.groups?.length && (
        <label className="field">
          Bill group
          <select value={groupId} onChange={(e) => setGroup(e.target.value)}>
            <option value="">No group</option>
            {ledger.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <small>Changing the group keeps the current participants.</small>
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
              friends={[...contacts.values()]}
              initialFriend={friendName}
              initialMembers={members.length ? members : undefined}
              existing={item?.claims}
              reference={item?.externalBill}
              refund={kind === "REFUND"}
            />
          )}
        </>
      )}
      {kind === "SETTLEMENT" && (group || net !== undefined) && (
        <p className="muted">
          {group?.name ?? "All bills"} · {friendName ?? "All people"} · Record a completed transfer only.
        </p>
      )}
      {kind === "SETTLEMENT" && (
        <Allocate
          auto={net !== undefined}
          claims={ledger.claims.filter(
            (c) =>
              (!group || group.id === c.groupId) &&
              (!friendName || personKey(friendName) === personKey(c.person)),
          )}
          claim={claim}
          amount={amount}
          credit={credit}
          item={item}
        />
      )}
      {item && (kind === "EXPENSE" || kind === "TRANSFER") && ledger.schedules.length > 0 && (
        <label className="field">
          Recurring payment
          {!item.scheduleId && suggestion.length > 0 && (
            <small>
              Same amount this month as {suggestion.map((b) => b.name).join(", ")}. Check before linking.
            </small>
          )}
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
          <summary>More details</summary>
          {quick && (
            <label className="check mt-3">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember account, method and recent categories on this device
            </label>
          )}
          {linkable && !bill && !schedule && !suggestion.length && due.length > 0 && (
            <label className="field mt-3">
              Recurring bill
              <select value="" onChange={(e) => setSchedule(e.target.value)}>
                <option value="">No bill linked</option>
                {due.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · {money(b.amountPaise / 100)}
                  </option>
                ))}
              </select>
            </label>
          )}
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
      <button
        className="button primary"
        disabled={busy || (!item && !!amountError) || (linkable && !plan.data && !plan.failed)}
      >
        {busy
          ? "Saving…"
          : item
            ? "Save changes"
            : kind === "SETTLEMENT"
              ? "Record repayment"
              : amount > 0
                ? "Save " + money(amount)
                : "Save payment"}
      </button>
    </form>
  );
}

function PaymentApp({ value }: { value: string | null }) {
  return (
    <label className="field">
      Payment app (optional)
      <input
        name="app"
        defaultValue={value ?? ""}
        maxLength={128}
        list="payment-apps"
        placeholder="Unknown"
      />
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
  const plan = useResource(getPlan);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={
        props.incomeCycle
          ? "Record income"
          : props.startShared
            ? "New split bill"
            : props.item
              ? "Payment details"
              : props.initial === "FRIEND"
                ? "Someone paid for me"
                : props.claim || props.initial === "SETTLEMENT"
                  ? "Record repayment"
                  : "Add transaction"
      }
      onClose={props.onClose}
      busy={busy}
    >
      {state.data ? (
        <PaymentForm {...props} {...state.data} plan={plan} busy={busy} setBusy={setBusy} />
      ) : (
        <Pending {...state} />
      )}
    </Dialog>
  );
}
export default function AddTransaction({
  group,
  net,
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
  group?: ExpenseGroup;
  net?: number;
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
          group={group}
          net={net}
          startShared={startShared}
          friendName={friendName}
        />
      )}
    </>
  );
}
