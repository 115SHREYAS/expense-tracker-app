import { useState, type FormEvent } from "react";
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarDays, CreditCard, Landmark, Pencil, Plus, Upload, Users, Wallet, X } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import {
  accountTypes,
  cents,
  currentDay,
  getLedger,
  money,
  personKey,
  transactionDate,
  type Account,
  type BankRange,
  type Bill,
  type Friend,
} from "../lib/finance";
import { useResource } from "../lib/useResource";
import { Dialog, Notice, Pending, Progress } from "../components/UI";
import AddTransaction from "../components/AddTransaction";
import AccountStatement from "../components/AccountStatement";
import Budgets from "./Budgets";
import Goals from "./Goals";

type Edit =
  | { kind: "accounts"; account?: Account; suggestion?: BankRange }
  | { kind: "statements"; account: Account }
  | { kind: "schedules" };
export function Editor({
  edit,
  close,
  saved,
}: {
  edit: Edit;
  close: () => void;
  saved: (createdId?: string) => void;
}) {
  const account = edit.kind === "accounts" ? edit.account : undefined;
  const [type, setType] = useState(account?.type ?? "BANK");
  const suggestion = edit.kind === "accounts" ? edit.suggestion : undefined;
  const [opening, setOpening] = useState(String(account?.opening ?? suggestion?.opening ?? ""));
  const [start, setStart] = useState(account?.openedOn?.slice(0, 10) ?? suggestion?.firstDay ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [statement, setStatement] = useState(false);
  const title =
    edit.kind === "accounts"
      ? edit.account
        ? "Update account"
        : "Add account"
      : edit.kind === "statements"
        ? "Record card statement"
        : "Add recurring payment";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (edit.kind === "accounts" && edit.account)
        await api.put("/ledger/accounts/" + edit.account.id, data);
      else {
        const response = await api.post<{ id: string }>(
          "/ledger/" + edit.kind,
          Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v || null])),
        );
        close();
        saved(edit.kind === "accounts" ? response.data.id : undefined);
        return;
      }
      saved();
      close();
    } catch (err) {
      setError(errorMessage(err, "Could not save. Check the values."));
      setBusy(false);
    }
  }
  return (
    <Dialog title={title} onClose={close} busy={busy}>
      {statement && (
        <AccountStatement
          name={name}
          busy={busy}
          setBusy={setBusy}
          back={() => setStatement(false)}
          done={(id) => { close(); saved(id); }}
        />
      )}
      <form className={statement ? "hidden" : "form-stack"} onSubmit={submit}>
        {edit.kind === "accounts" && (
          <>
            <label className="field">
              Account name
              <input
                name="name"
                required
                defaultValue={edit.account?.name}
                onChange={(e) => setName(e.target.value)}
                placeholder="HDFC savings or RuPay •• 4821"
              />
            </label>
            {!edit.account && (
              <label className="field">
                Type
                <select name="type" value={type} onChange={(e) => setType(e.target.value)}>
                  {Object.entries(accountTypes).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!edit.account && type === "BANK" && (
              <button type="button" className="text-button justify-self-start" disabled={busy}
                onClick={() => setStatement(true)}>
                <Upload size={16} /> Use this month’s statement
              </button>
            )}
            <div className="form-pair">
              <label className="field">
                Tracking start date
                <input
                  type="date"
                  name="openedOn"
                  required={Boolean(edit.account) || opening !== ""}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  max={currentDay()}
                />
              </label>
              <label className="field">
                {type === "CARD" || type === "LOAN" ? "Opening debt (₹)" : "Opening balance (₹)"}
                <input
                  type="number"
                  step=".01"
                  name="opening"
                  value={opening}
                  onChange={(e) => setOpening(e.target.value)}
                  required={Boolean(edit.account) || start !== ""}
                />
              </label>
            </div>
            <p className="muted">
              Before that day’s transactions.
              {(type === "CARD" || type === "LOAN") && " Enter debt as positive."}
              {!edit.account && " Leave both blank to set later."}
            </p>
            {suggestion && (
              <small>
                Suggested from {suggestion.source}. Check the start date and amount before saving.
              </small>
            )}
            {account?.verified &&
              (start !== account.openedOn?.slice(0, 10) || Number(opening) !== account.opening) && (
                <p className="danger">Changing the opening requires a new balance check.</p>
              )}
            {account && account.ranges.length > (suggestion ? 1 : 0) && (
              <label className="field">
                Suggested opening
                <select
                  value=""
                  onChange={(e) => {
                    const r = account.ranges.find((r) => r.id === e.target.value);
                    if (r) {
                      setOpening(String(r.opening));
                      setStart(r.firstDay);
                    }
                  }}
                >
                  <option value="">Choose from a statement</option>
                  {account.ranges.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.source} · {money(r.opening)} before {transactionDate(r.firstDay)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        {edit.kind === "statements" && (
          <>
            <input type="hidden" name="accountId" value={edit.account.id} />
            <p>
              {edit.account.name} · Enter figures from your issuer. Saving the same closing date replaces that
              statement.
            </p>
            <div className="form-pair">
              <label className="field">
                Statement date
                <input type="date" required name="closing" max={currentDay()} />
              </label>
              <label className="field">
                Due date
                <input type="date" required name="due" />
              </label>
              <label className="field">
                Total due (₹)
                <input type="number" step=".01" min="0" name="total" required />
              </label>
              <label className="field">
                Minimum due (₹)
                <input type="number" step=".01" min="0" name="minimum" required />
              </label>
            </div>
          </>
        )}
        {edit.kind === "schedules" && (
          <>
            <label className="field">
              Name
              <input name="name" required placeholder="Phone EMI, rent or streaming" />
            </label>
            <label className="field">
              Monthly amount (₹)
              <input type="number" step=".01" min=".01" name="amount" required />
            </label>
            <div className="form-pair">
              <label className="field">
                First due date
                <input type="date" required name="start" />
              </label>
              <label className="field">
                Number of months
                <input type="number" step="1" min="1" max="600" name="months" placeholder="Ongoing" />
              </label>
            </div>
            <p className="muted">This is a forecast. Link the actual entry in Activity when it posts.</p>
          </>
        )}
        {error && <Notice>{error}</Notice>}
        <button className="button primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </form>
    </Dialog>
  );
}

export function Accounts() {
  const state = useResource(getLedger);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [edit, set] = useState<Edit | null>(() => (params.has("setup") ? { kind: "accounts" } : null));
  const data = state.data;
  return (
    <>
      <div className="page-heading">
        <h1>Accounts</h1>
        <div className="actions">
          {data && data.accounts.length >= 2 && (
            <AddTransaction initial="TRANSFER" label="Transfer or pay card" onAdded={state.refresh} />
          )}
          <Link className="button" to="/upload">
            <Upload size={16} />
            Import
          </Link>
          <button className="button primary" onClick={() => set({ kind: "accounts" })}>
            <Plus size={16} />
            Add account
          </button>
        </div>
      </div>
      {!data ? (
        <Pending {...state} />
      ) : (
        <>
          {data.unassigned > 0 && (
            <p className="review-line">
              {data.unassigned} payments have no account. Assign them in Activity to include them in balances.{" "}
              <Link className="text-button" to="/transactions?scope=unassigned">
                Review
              </Link>
            </p>
          )}
          {!data.accounts.length ? (
            <div className="empty">
              <Wallet size={32} />
              <h2>Start with your main account</h2>
              <p>Add a bank account, card, cash or wallet. You can enter a starting balance later.</p>
            </div>
          ) : (
            <>
              <div className="account-grid">
                {data.accounts.map((a) => {
                  const card = a.type === "CARD",
                    s = a.statements[0];
                  const Icon = card ? CreditCard : a.type === "BANK" ? Landmark : Wallet;
                  return (
                    <section key={a.id} className={"account-sheet panel" + (card ? " credit-sheet" : "")}>
                      <div className="section-heading">
                        <div className="merchant">
                          <Icon size={21} />
                          <h2>{a.name}</h2>
                        </div>
                        <button
                          className="icon-button"
                          aria-label={"Edit " + a.name}
                          onClick={() => set({ kind: "accounts", account: a })}
                        >
                          <Pencil size={15} />
                        </button>
                      </div>
                      <div className="account-balance">
                        <span>
                          {a.balance === null
                            ? "Net change"
                            : card || a.type === "LOAN"
                              ? "Tracked debt"
                              : "Tracked balance"}
                        </span>
                        <strong className="numbers">{money(a.balance ?? a.change)}</strong>
                      </div>
                      {s ? (
                        <>
                          <div className="section-heading">
                            <b className="numbers">{money(s.remaining)} left to pay</b>
                            <span
                              className={
                                s.remaining && s.due.slice(0, 10) < currentDay() ? "danger" : "muted"
                              }
                            >
                              Due {transactionDate(s.due)}
                            </span>
                          </div>
                          <Progress value={s.total ? (s.paid / s.total) * 100 : 100} />
                          <dl className="figures">
                            {[
                              ["Issuer estimate", s.outstanding],
                              ["Billed", s.total],
                              ["Minimum", s.minimum],
                              ["Paid", s.paid],
                              ["Unbilled", s.unbilled],
                            ].map(([k, v]) => (
                              <div key={k}>
                                <dt>{k}</dt>
                                <dd className="numbers">{money(Number(v))}</dd>
                              </div>
                            ))}
                          </dl>
                          <details>
                            <summary>Statements ({a.statements.length})</summary>
                            {a.statements.map((r) => (
                              <p key={r.id}>
                                {transactionDate(r.closing)} · {money(r.total)} billed · {money(r.paid)} paid
                                this cycle
                              </p>
                            ))}
                          </details>
                        </>
                      ) : (
                        <p className="muted">
                          {a.openedOn ? "From " + transactionDate(a.openedOn) : "Opening balance unknown"}
                          {card ? " · Add your latest statement for due dates." : ""}
                        </p>
                      )}
                      {a.verified && (
                        <p className={a.verified.stale ? "danger" : "received"}>
                          {a.verified.stale ? "Activity changed · Recheck" : "Verified"}{" "}
                          {money(a.verified.balance)} · {transactionDate(a.verified.date)}
                        </p>
                      )}
                      <div className="actions">
                        <Link className="button" to={"/accounts/check/" + a.id}>
                          {a.opening === null ? "Continue setup" : "Check balance"}
                        </Link>
                        <Link className="text-button" to={"/transactions?accountId=" + a.id}>
                          View activity
                        </Link>
                        {card && (
                          <button className="button" onClick={() => set({ kind: "statements", account: a })}>
                            Add statement
                          </button>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
      {edit && (
        <Editor
          edit={edit}
          close={() => {
            set(null);
            if (params.has("setup")) setParams({}, { replace: true });
          }}
          saved={(id) => {
            if (id) navigate("/accounts/check/" + id, { replace: params.has("setup") });
            else state.refresh();
          }}
        />
      )}
    </>
  );
}

function Person({ bill: b, refresh }: { bill: Bill; refresh: () => void }) {
  return (
    <li className="person-row">
      <div className="person-initial">{b.person[0]}</div>
      <div>
        <h3>{b.person}</h3>
        <Link className="text-button" to={"/transactions?id=" + b.billId}>
          {b.bill}
        </Link>
        <small>
          {transactionDate(b.date)}
          {b.externalBill ? " · " + b.externalBill : ""}
        </small>
        {b.receipts.map((r) => (
          <Link key={r.id} className="text-button receipt" to={"/transactions?id=" + r.id}>
            {money(r.amount)} settled
          </Link>
        ))}
      </div>
      <div className="person-value">
        <strong className="amount">{money(b.remaining)}</strong>
        <small>of {money(b.amount)}</small>
      </div>
      {b.remaining > 0 && (
        <AddTransaction
          initial="SETTLEMENT"
          claim={b}
          label={b.receivable ? "Record receipt" : "Record payment"}
          onAdded={refresh}
        />
      )}
    </li>
  );
}
function Friends({
  friends,
  selected,
  select,
  refresh,
}: {
  friends: Friend[];
  selected?: Friend;
  select: (id: string) => void;
  refresh: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(remove?: Friend) {
    if (busy) return;
    setError("");
    if (!remove && friends.some((f) => personKey(f.name) === personKey(name))) {
      setError("This friend is already on your list.");
      return;
    }
    if (
      remove &&
      !window.confirm("Remove " + remove.name + " from friends? Past bills and balances will stay.")
    )
      return;
    setBusy(true);
    try {
      if (remove) {
        await api.delete("/ledger/friends/" + remove.id);
        select("");
      } else {
        await api.post("/ledger/friends", { name });
        setName("");
      }
      refresh();
    } catch (err) {
      setError(errorMessage(err, "Could not update friends."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="friends" aria-label="Friends">
      <div className="section-heading">
        <h2>Friends</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <input
            aria-label="Friend name"
            placeholder="Friend name"
            required
            maxLength={160}
            disabled={busy}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
          />
          <button className="button" disabled={!name.trim() || busy}>
            <Plus size={16} />
            Add friend
          </button>
        </form>
      </div>
      {error && <Notice>{error}</Notice>}
      {friends.length > 0 && (
        <div className="friend-options" role="group" aria-label="Filter bills by friend">
          <button type="button" aria-pressed={!selected} onClick={() => select("")}>
            Everyone
          </button>
          {friends.map((f) => (
            <button
              type="button"
              key={f.id}
              aria-pressed={f.id === selected?.id}
              onClick={() => select(f.id)}
            >
              {f.name}
            </button>
          ))}
          {selected && (
            <button
              type="button"
              className="text-button danger"
              disabled={busy}
              onClick={() => void save(selected)}
            >
              Remove friend
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function People() {
  const state = useResource(getLedger);
  const [history, setHistory] = useState(false);
  const [friendId, selectFriend] = useState("");
  const data = state.data;
  const selected = data?.friends.find((f) => f.id === friendId);
  const claims =
    data?.claims.filter((c) => !selected || personKey(c.person) === personKey(selected.name)) ?? [];
  return (
    <>
      <div className="page-heading">
        <h1>People</h1>
        <div className="actions">
          <Link className="button" to="/transactions">
            Split existing payment
          </Link>
          <AddTransaction
            initial="FRIEND"
            friendName={selected?.name}
            label="Someone paid for me"
            onAdded={state.refresh}
          />
          <AddTransaction
            startShared
            friendName={selected?.name}
            label="New split bill"
            onAdded={state.refresh}
          />
        </div>
      </div>
      {!data ? (
        <Pending {...state} />
      ) : (
        <>
          <Friends friends={data.friends} selected={selected} select={selectFriend} refresh={state.refresh} />
          <div className="actions mb-5">
            {claims.filter((c) => c.remaining > 0).length > 1 && (
              <AddTransaction
                initial="SETTLEMENT"
                friendName={selected?.name}
                label="Settle several bills"
                onAdded={state.refresh}
              />
            )}
            <label className="check">
              <input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />
              Show settled
            </label>
          </div>
          <div className="people-columns">
            {[true, false].map((incoming) => {
              const bills = claims.filter((c) => c.receivable === incoming && (history || c.remaining > 0));
              const total = bills.reduce((sum, bill) => sum + cents(bill.remaining), 0);
              return (
                <section key={String(incoming)}>
                  <div className="account-balance">
                    <h2>{incoming ? "Owed to you" : "You owe"}</h2>
                    <strong className={"numbers" + (incoming ? " received" : "")}>
                      {money(total / 100)}
                    </strong>
                  </div>
                  {bills.length ? (
                    <ul>
                      {bills.map((b) => (
                        <Person key={b.id} bill={b} refresh={state.refresh} />
                      ))}
                    </ul>
                  ) : (
                    <div className="quiet">
                      <Users size={20} />
                      <p>{history ? "No bills" : "No outstanding bills"}</p>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
          <p className="muted mt-6">
            Already imported a repayment? Open it in{" "}
            <Link className="text-button" to="/transactions">
              Activity
            </Link>{" "}
            and choose Repayment to match it without adding another entry.
          </p>
        </>
      )}
    </>
  );
}

function Recurring() {
  const state = useResource(getLedger);
  const [add, set] = useState(false);
  const [error, setError] = useState("");
  async function remove(id: string) {
    if (!confirm("Stop this forecast? Recorded payments will stay in Activity.")) return;
    try {
      await api.delete("/ledger/schedules/" + id);
      state.refresh();
    } catch {
      setError("Unable to stop this forecast.");
    }
  }
  return (
    <>
      <div className="page-heading">
        <h1>Recurring payments</h1>
        <button className="button primary" onClick={() => set(true)}>
          <Plus size={16} />
          Add payment
        </button>
      </div>
      {error && <Notice>{error}</Notice>}
      {!state.data ? (
        <Pending {...state} />
      ) : !state.data.schedules.length ? (
        <div className="empty">
          <CalendarDays size={32} />
          <h2>Plan ahead</h2>
          <p>Add a monthly subscription, EMI or rent payment.</p>
        </div>
      ) : (
        state.data.schedules.map((s) => (
          <div className="schedule-row" key={s.id}>
            <div>
              <h3>{s.name}</h3>
              <small>
                {s.next ? "Due " + transactionDate(s.next) : "Complete"} ·{" "}
                {s.months ? s.months + " months" : "Monthly"}
              </small>
            </div>
            <span className="amount ml-auto">{money(s.amount)}</span>
            <button className="icon-button" aria-label={"Stop " + s.name} onClick={() => remove(s.id)}>
              <X size={16} />
            </button>
          </div>
        ))
      )}
      {add && <Editor edit={{ kind: "schedules" }} close={() => set(false)} saved={state.refresh} />}
    </>
  );
}
export function Plan() {
  const { pathname } = useLocation();
  return (
    <>
      <nav aria-label="Plan" className="plan-nav">
        <NavLink to="/budgets">Budgets</NavLink>
        <NavLink to="/goals">Savings goals</NavLink>
        <NavLink to="/schedules">Recurring</NavLink>
      </nav>
      {pathname === "/goals" ? <Goals /> : pathname === "/schedules" ? <Recurring /> : <Budgets />}
    </>
  );
}
