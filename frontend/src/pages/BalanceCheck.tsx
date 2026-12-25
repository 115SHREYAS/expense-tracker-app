import { useCallback, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle, Upload } from "lucide-react";
import { PaymentDialog } from "../components/AddTransaction";
import { Notice, Pending } from "../components/UI";
import api, { errorMessage } from "../lib/api";
import {
  cents,
  currentDay,
  getLedger,
  money,
  transactionDate,
  treatments,
  type Account,
  type Kind,
} from "../lib/finance";
import { useResource } from "../lib/useResource";
import { Editor } from "./Workspace";

interface Check {
  date: string;
  balance: number | null;
  change: number;
  pending: number;
  token: string;
  entries: { id: string; date: string; description: string; kind: Kind; value: number; counted: boolean }[];
}

export default function BalanceCheck() {
  const { id } = useParams();
  const ledger = useResource(getLedger, { keepOnRefresh: true });
  if (!ledger.data) return <Pending {...ledger} />;
  const account = ledger.data.accounts.find((a) => a.id === id);
  if (!account)
    return (
      <Link className="text-button" to="/accounts">
        Choose an account
      </Link>
    );
  return (
    <Comparison
      key={account.id}
      account={account}
      unassigned={ledger.data.unassigned}
      refresh={ledger.refresh}
    />
  );
}

function Comparison({
  account: a,
  unassigned,
  refresh,
}: {
  account: Account;
  unassigned: number;
  refresh: () => void;
}) {
  const [params] = useSearchParams();
  const debt = a.type === "CARD" || a.type === "LOAN";
  const sources = [
    ...a.ranges.map((r) => ({ id: r.id, name: r.source, date: r.lastDay, balance: r.balance })),
    ...a.statements.map((s) => ({
      id: s.id,
      name: "Card statement",
      date: s.closing.slice(0, 10),
      balance: s.total,
    })),
  ].sort((x, y) => y.date.localeCompare(x.date));
  const last = a.verified;
  const latest = sources[0];
  const suggested =
    sources.find((s) => s.id === params.get("range")) ??
    (latest &&
    (!last ||
      (!last.stale &&
        (latest.date > last.date || (latest.date === last.date && latest.balance !== last.balance)))) &&
    !sources.some((s) => s.date === latest.date && s.balance !== latest.balance)
      ? latest
      : null);
  const [source, setSource] = useState(suggested?.id ?? "");
  const [date, setDate] = useState(suggested?.date ?? (last?.stale ? last.date : currentDay()));
  const [inputDate, setInputDate] = useState(date);
  const [target, setTarget] = useState(String(suggested?.balance ?? (last?.stale ? last.balance : "")));
  const [editing, setEditing] = useState<"manual" | "suggestion" | null>(null);
  const openingRange = a.ranges.find((r) => r.id === source) ?? a.ranges[0];
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const url = "/ledger/accounts/" + a.id + "/reconcile";
  const load = useCallback(async () => (await api.get<Check>(url, { params: { date } })).data, [url, date]);
  const state = useResource(load);
  const check = date === inputDate ? state.data : undefined;
  const difference =
    check?.balance != null && /^-?\d{1,12}(\.\d{1,2})?$/.test(target)
      ? (cents(target) - cents(check.balance)) / 100
      : null;
  const verified =
    last && !last.stale && last.date === date && last.balance === check?.balance && difference === 0;
  const older = last && date < last.date;
  const wrongPeriod = a.openedOn && date < a.openedOn.slice(0, 10);
  const bank = a.type === "BANK" || a.type === "CARD";
  function refreshComparison() {
    state.refresh();
    refresh();
  }
  async function save() {
    if (!check) return;
    setBusy(true);
    setError("");
    try {
      await api.post(url, { token: check.token, date, balance: target });
      refresh();
      setBusy(false);
    } catch (err) {
      setError(errorMessage(err, "Could not verify balance. Try again."));
      refreshComparison();
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <h1 className="wrap-anywhere">{a.name}</h1>
        <div className="actions">
          <Link className="text-button" to="/accounts">
            <ArrowLeft size={15} /> {last ? "Accounts" : "Finish later"}
          </Link>
          {bank && (
            <Link
              className="button"
              to={"/upload?account=" + a.id + (a.type === "CARD" ? "&source=CARD" : "")}
            >
              <Upload size={16} /> Import statement
            </Link>
          )}
        </div>
      </div>
      <div className="account-grid">
        <section className="panel account-sheet">
          <div className="section-heading">
            <h2>Check balance</h2>
            <button className="text-button" onClick={() => setEditing("manual")}>
              {a.opening === null ? "Set opening" : "Edit opening"}
            </button>
          </div>
          {a.opening === null ? (
            <p className="muted">
              Set the balance before your first day’s payments.
              {a.type === "BANK" &&
                !a.ranges.length &&
                " Or import HDFC or SBI to look for an opening balance."}
            </p>
          ) : (
            <p className="numbers">
              Opening · {money(a.opening)} before {transactionDate(a.openedOn!)}
            </p>
          )}
          {a.opening === null && a.ranges.length > 0 && (
            <button className="button numbers" onClick={() => setEditing("suggestion")}>
              Review suggested opening · {money(openingRange.opening)}
            </button>
          )}
          {last && (
            <p role="status" className={last.stale ? "danger" : "received"}>
              {last.stale ? "Activity changed since verification" : "Verified"} · {money(last.balance)} on{" "}
              {transactionDate(last.date)}
            </p>
          )}
          {sources.length > 0 && (
            <label className="field">
              Compare with
              <select
                disabled={busy}
                value={source}
                onChange={(e) => {
                  const item = sources.find((s) => s.id === e.target.value);
                  setSource(e.target.value);
                  if (item) {
                    setDate(item.date);
                    setInputDate(item.date);
                  }
                  setTarget(item ? String(item.balance) : "");
                  setError("");
                }}
              >
                <option value="">Enter manually</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {transactionDate(s.date)} · {money(s.balance)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="form-pair">
            <label className="field">
              End of day
              <input
                type="date"
                max={currentDay()}
                value={inputDate}
                disabled={busy}
                onBlur={() => setInputDate(date)}
                onChange={(e) => {
                  setInputDate(e.target.value);
                  if (!e.target.value || e.target.value > currentDay()) return;
                  setDate(e.target.value);
                  setSource("");
                  setTarget("");
                  setError("");
                }}
              />
            </label>
            <label className="field">
              {debt ? "Closing debt (₹)" : "Closing balance (₹)"}
              <input
                type="number"
                step=".01"
                placeholder="Enter amount"
                value={target}
                disabled={busy}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setSource("");
                  setError("");
                }}
              />
            </label>
          </div>
          {debt && <small>Enter the amount owed as positive.</small>}
          {check && (
            <dl className="comparison numbers" aria-live="polite">
              <div>
                <dt>Net change</dt>
                <dd>{money(check.change)}</dd>
              </div>
              <div>
                <dt>Tracker {debt ? "debt" : "balance"}</dt>
                <dd>{check.balance === null ? "Unknown" : money(check.balance)}</dd>
              </div>
              <div>
                <dt>Difference</dt>
                <dd className={difference === 0 ? "received" : difference === null ? "" : "danger"}>
                  {difference === null
                    ? "—"
                    : difference === 0
                      ? "Balances match"
                      : money(Math.abs(difference)) + (difference > 0 ? " short" : " over")}
                </dd>
              </div>
            </dl>
          )}
          {target && difference === null && check?.balance != null && (
            <small>Enter a rupee amount with up to two decimal places.</small>
          )}
          {wrongPeriod ? (
            <Notice>Choose a date on or after the tracking start.</Notice>
          ) : older ? (
            <small>Only checks on or after the last verified date can be saved.</small>
          ) : null}
          {difference !== null && difference !== 0 && !check?.pending && (
            <div className="actions">
              <button className="text-button" onClick={() => setAdding(true)}>
                Add missing payment
              </button>
              {unassigned > 0 && (
                <Link className="text-button" to="/transactions?scope=unassigned">
                  Check unassigned ({unassigned})
                </Link>
              )}
            </div>
          )}
          {error && <Notice>{error}</Notice>}
          <button
            className="button primary"
            disabled={busy || !!verified || difference !== 0 || !!older || !!check?.pending}
            onClick={save}
          >
            <CheckCircle size={17} />
            {busy ? "Saving…" : verified ? "Balance verified" : "Verify balance"}
          </button>
        </section>
        {check ? (
          <Payments key={check.token} check={check} last={last} />
        ) : date === inputDate ? (
          <Pending {...state} />
        ) : (
          <Notice>Choose today or earlier.</Notice>
        )}
      </div>
      {adding && (
        <PaymentDialog
          defaults={{ accountId: a.id, date }}
          onClose={() => setAdding(false)}
          onAdded={refreshComparison}
        />
      )}
      {editing && (
        <Editor
          edit={{
            kind: "accounts",
            account: a,
            suggestion: editing === "suggestion" ? openingRange : undefined,
          }}
          close={() => setEditing(null)}
          saved={refreshComparison}
        />
      )}
    </>
  );
}

function Payments({ check, last }: { check: Check; last: Account["verified"] }) {
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(20);
  const recent = last && !last.stale && last.date < check.date;
  const rows = check.entries.filter((t) => !recent || all || t.date > last.date);
  const pending = rows.filter((t) => t.kind === "PENDING");
  const sorted = [...pending, ...rows.filter((t) => t.kind !== "PENDING")];
  return (
    <section className="check-payments">
      <div className="section-heading">
        <h2>Payments to check ({rows.length})</h2>
        {recent && (
          <button className="text-button" onClick={() => setAll(!all)}>
            {all ? "Since last check" : "Show full period"}
          </button>
        )}
      </div>
      {recent && !all && <small>Since {transactionDate(last.date)}</small>}
      {!!check.pending && <p className="review-line">{check.pending} pending · Resolve before verifying.</p>}
      {!rows.length && <p className="muted">No payments in this period.</p>}
      {sorted.slice(0, limit).map((t) => (
        <Link key={t.id} className="check-payment" to={"/transactions?id=" + t.id}>
          <span>
            {t.description}
            <small>
              {transactionDate(t.date)} · {treatments[t.kind]}
              {!t.counted && " · Excluded"}
            </small>
          </span>
          <b className={"amount " + (!t.counted ? "muted" : "")}>
            {t.value > 0 ? "+" : ""}
            {money(t.value)}
          </b>
        </Link>
      ))}
      {rows.length > limit && (
        <button className="text-button" onClick={() => setLimit(limit + 50)}>
          Show more
        </button>
      )}
    </section>
  );
}
