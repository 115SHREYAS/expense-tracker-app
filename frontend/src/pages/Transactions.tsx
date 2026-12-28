import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Download,
  Upload,
  Search,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import api, { errorMessage } from "../lib/api";
import {
  getCategories,
  getLedger,
  type Kind,
  paymentModes,
  transactionDate,
  treatments,
  type Transaction,
} from "../lib/finance";
import { useResource } from "../lib/useResource";
import { CategoryIcon, Dialog, Notice, Pending, Progress } from "../components/UI";
import AddTransaction, { PaymentDialog } from "../components/AddTransaction";
import { EntryAmount } from "../components/Sharing";
import SplitModal from "../components/SplitModal";
import { useAmounts } from "../context/ledgerDisplay";
import { cycleFor, dates, getPlan } from "../lib/planning";
import "./Transactions.css";

interface Results {
  transactions: Transaction[];
  total: number;
  totalPages: number;
  totals?: { grossPaise: number; personalPaise: number; movementPaise: number };
}
const limit = 25;

export default function Transactions() {
  const [params, setParams] = useSearchParams();
  const { money, cash, hidden } = useAmounts();
  const [draft, setDraft] = useState<URLSearchParams | null>(null);
  const [editing, edit] = useState<Transaction | null>(null);
  const [initial, setInitial] = useState<"SETTLEMENT" | "MATCHED" | undefined>();
  const [split, divide] = useState<Transaction | null>(null);
  const [expanded, expand] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [basis, setBasis] = useState("personal");
  const page = Number(params.get("page") || 1);
  const keys = Array.from(params.keys()).filter(
    (k) => !["page", "search", "startDate", "endDate"].includes(k),
  );
  const from = params.get("startDate"),
    through = params.get("endDate");
  const bank = params.get("scope") === "bank";
  const income = params.get("kind") === "INCOME";
  const filters = keys.length + Number(!!(from || through));
  const plan = useResource(getPlan);
  const categories = useResource(getCategories);
  const ledger = useResource(getLedger);
  const query = params.toString();
  const load = useCallback(
    async () => (await api.get<Results>("/transactions?" + query + "&limit=" + limit)).data,
    [query],
  );
  const state = useResource(load, { keepOnRefresh: true });
  const data = state.data;
  function nextFilters() {
    // BrowserRouter updates the URL before React commits the new controls.
    // Keep a just-selected cycle if the next keystroke arrives during that render.
    const next = new URLSearchParams(window.location.search);
    next.delete("page");
    return next;
  }
  function change(key: string, value: string) {
    const next = nextFilters();
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  function refresh() {
    state.refresh();
    ledger.refresh();
    plan.refresh();
    edit(null);
    divide(null);
    setError("");
    if (data?.transactions.length === 1 && page > 1) change("page", String(page - 1));
  }
  async function perform(item: Transaction, remove = false) {
    if (
      remove &&
      !window.confirm("Delete " + item.description + "? This removes its balance and spending effects.")
    )
      return;
    try {
      if (remove) await api.delete("/transactions/" + item.id);
      else await api.patch("/transactions/" + item.id, { revision: item.revision, undo: true });
      refresh();
    } catch (e) {
      setError(errorMessage(e, "Could not update this payment."));
    }
  }
  async function download() {
    setExporting(true);
    try {
      const exportParams = new URLSearchParams(query);
      exportParams.delete("offset");
      exportParams.delete("version");
      exportParams.set("basis", basis);
      const files: Blob[] = [];
      for (;;) {
        const res = await api.get<Blob>("/transactions/export?" + exportParams, { responseType: "blob" });
        if (!res.headers["content-type"]?.includes("text/csv")) throw new Error("Session expired");
        files.push(res.data);
        const next = res.headers["x-next-offset"];
        if (!next) break;
        exportParams.set("offset", next);
        exportParams.set("version", res.headers["x-ledger-version"]);
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(files, { type: "text/csv" }));
      a.download = basis === "personal" ? "spending.csv" : "transactions.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setError("Export failed. Try again.");
    } finally {
      setExporting(false);
    }
  }
  const field = (key: string) => ({
    value: draft?.get(key) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      const next = new URLSearchParams(draft ?? "");
      if (e.target.value) next.set(key, e.target.value);
      else next.delete(key);
      setDraft(next);
    },
  });
  const filterLabel = (k: string) => {
    const value = params.get(k) ?? "";
    switch (k) {
      case "accountId":
        return ledger.data?.accounts.find((a) => a.id === value)?.name ?? "Account";
      case "category":
        return categories.data?.find((c) => c.id === value)?.name ?? "Category";
      case "kind":
        return treatments[value as Kind] ?? value;
      case "scope":
        return (
          (
            {
              bank: "Bank movements",
              spending: "Personal spending",
              unassigned: "No account",
              uncategorized: "Uncategorized spending",
            } as Record<string, string>
          )[value] ?? value
        );
      case "type":
        return value === "DEBIT" ? "Paid" : "Received";
      case "id":
        return "Selected payment";
      case "matchAmount":
        return hidden ? "Amount" : money(Number(value));
      default:
        return value;
    }
  };
  return (
    <>
      <div className="page-heading">
        <h1>Activity</h1>
        <div className="actions">
          <Link className="button" to="/upload">
            <Upload size={16} />
            Import
          </Link>
        </div>
      </div>
      <section className="ledger">
        <div className="search-tools">
          <div className="input-wrap">
            <Search size={17} />
            <input
              type="search"
              placeholder="Merchant, app, person or reference"
              aria-label="Search activity"
              value={params.get("search") ?? ""}
              onChange={(event) => change("search", event.target.value)}
            />
          </div>
          <button className="button" aria-haspopup="dialog" onClick={() => setDraft(nextFilters())}>
            <SlidersHorizontal size={16} />
            Filters{filters ? " (" + filters + ")" : ""}
          </button>
        </div>
        <div className="filter-chips">
          {from || through ? (
            <button
              onClick={() => {
                const n = nextFilters();
                n.delete("startDate");
                n.delete("endDate");
                setParams(n);
              }}
            >
              {from && through
                ? dates({ startDate: from, endDate: through })
                : from
                  ? "From " + transactionDate(from)
                  : "Through " + transactionDate(through!)}{" "}
              ×
            </button>
          ) : (
            <button onClick={() => setDraft(nextFilters())}>All dates</button>
          )}
          {keys.map((k) => (
            <button key={k} onClick={() => change(k, "")}>
              {filterLabel(k)} ×
            </button>
          ))}
          {(filters > 0 || params.get("search")) && (
            <button className="text-button" onClick={() => setParams({})}>
              Clear all
            </button>
          )}
        </div>
        {draft && (
          <Dialog title="Filter activity" safeWhenHidden onClose={() => setDraft(null)} busy={false}>
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                setParams(draft);
                setDraft(null);
              }}
            >
              <div className="filter-fields">
                {plan.data && (
                  <div className="actions col-span-full">
                    {[plan.data.cycle, cycleFor(plan.data.asOf, plan.data.cycle.startDay, -1)].map(
                      (cycle, i) => (
                        <button
                          type="button"
                          className="text-button"
                          key={cycle.startDate}
                          onClick={() => {
                            const next = new URLSearchParams(draft);
                            next.set("startDate", cycle.startDate);
                            next.set("endDate", cycle.endDate);
                            setDraft(next);
                          }}
                        >
                          {i ? "Previous cycle" : "This cycle"} · {dates(cycle)}
                        </button>
                      ),
                    )}
                  </div>
                )}
                {params.has("merchant") && (
                  <label className="field">
                    Description contains
                    <input maxLength={120} {...field("merchant")} />
                  </label>
                )}
                <label className="field">
                  From
                  <input type="date" {...field("startDate")} />
                </label>
                <label className="field">
                  To
                  <input type="date" min={draft.get("startDate") || undefined} {...field("endDate")} />
                </label>
                <label className="field">
                  Account
                  <select {...field("accountId")}>
                    <option value="">All accounts</option>
                    {ledger.data?.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Treatment
                  <select {...field("kind")}>
                    <option value="">All treatments</option>
                    {Object.entries(treatments).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Category
                  <select {...field("category")}>
                    <option value="">All categories</option>
                    {categories.data?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Method
                  <select {...field("paymentMode")}>
                    <option value="">All methods</option>
                    {Object.entries(paymentModes).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Direction
                  <select {...field("type")}>
                    <option value="">Both</option>
                    <option value="DEBIT">Paid</option>
                    <option value="CREDIT">Received</option>
                  </select>
                </label>
                <label className="field">
                  View
                  <select {...field("scope")}>
                    <option value="">All entries</option>
                    <option value="spending">Personal spending</option>
                    <option value="uncategorized">Uncategorized spending</option>
                    <option value="bank">Bank movements</option>
                    <option value="unassigned">No account</option>
                  </select>
                </label>
              </div>
              <div className="actions justify-between">
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    setDraft(
                      new URLSearchParams(params.get("search") ? { search: params.get("search")! } : {}),
                    )
                  }
                >
                  Reset filters
                </button>
                <button className="button primary">Apply filters</button>
              </div>
            </form>
          </Dialog>
        )}
        {error && <Notice>{error}</Notice>}
        {data?.totals && (
          <section className="search-totals numbers" aria-live="polite">
            <div className="section-heading">
              <div>
                <h2>
                  {bank
                    ? "Bank movement"
                    : income
                      ? "Income received"
                      : params.has("category")
                        ? "My spending in category"
                        : "My spending"}
                </h2>
                <strong>
                  {cash(
                    bank
                      ? data.totals.movementPaise
                      : income
                        ? data.totals.grossPaise
                        : data.totals.personalPaise,
                  )}
                </strong>
              </div>
              <span className="muted">
                {data.total} {data.total === 1 ? "match" : "matches"} across all pages
              </span>
            </div>
            <details>
              <summary>All totals and calculation</summary>
              <dl>
                <div>
                  <dt>Net personal spending</dt>
                  <dd>{cash(data.totals.personalPaise)}</dd>
                </div>
                <div>
                  <dt>{bank && !params.get("accountId") ? "Net bank movement" : "Net account movement"}</dt>
                  <dd>{cash(data.totals.movementPaise)}</dd>
                </div>
                <div>
                  <dt>Gross face value</dt>
                  <dd>{cash(data.totals.grossPaise)}</dd>
                </div>
              </dl>
              <small>
                Personal spending counts your share{params.has("category") ? " in this category" : ""} after
                refunds. Movement includes entries needing review. Gross adds the full amounts of every row,
                including pending and matched copies.
              </small>
            </details>
          </section>
        )}
        {!data ? (
          <Pending {...state} />
        ) : !data.transactions.length ? (
          <div className="empty">
            <h2>{query ? "No matches" : "No activity yet"}</h2>
            {query ? (
              <button className="button" onClick={() => setParams({})}>
                Clear filters
              </button>
            ) : (
              <Link to="/upload" className="button">
                Import statement
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="activity-heading">
              <span>Payment</span>
              <span>Account</span>
              <span>Treatment</span>
              <span>My share or movement</span>
            </div>
            {data.transactions.map((t) => {
              const open = expanded === t.id || (params.get("id") === t.id && expanded !== "closed");
              const matched = t.categories.filter((c) => c.category?.id === params.get("category"));
              const remaining = t.claims.reduce((n, c) => n + c.remaining, 0);
              const bills = ledger.data?.claims.filter((c) => c.billId === t.id) ?? [];
              const suggested =
                ["INCOME", "EXPENSE", "REVIEW"].includes(t.kind) && !t.claims.length && !t.isSplit
                  ? (ledger.data?.claims.filter(
                      (c) =>
                        c.receivable === (t.type === "CREDIT") &&
                        c.remaining === t.amount &&
                        c.date <= t.date,
                    ) ?? [])
                  : [];
              const billMatches =
                !t.scheduleId && ["EXPENSE", "TRANSFER"].includes(t.kind)
                  ? plan.data?.bills.filter(
                      (b) =>
                        t.date.slice(0, 10) <= plan.data!.asOf &&
                        b.due.slice(0, 7) === t.date.slice(0, 7) &&
                        b.amountPaise === Math.round(t.amount * 100),
                    )
                  : undefined;
              return (
                <article className="activity-item" key={t.id}>
                  <button
                    className="entry-line"
                    onClick={() => expand(open ? "closed" : t.id)}
                    aria-expanded={open}
                  >
                    <span className="merchant">
                      <CategoryIcon name={t.claims.length ? "split" : t.category?.icon} />
                      <span>
                        {t.description}
                        <small>
                          {transactionDate(t.date)}
                          {t.isSplit
                            ? " · " + t.splits.length + " categories"
                            : t.category
                              ? " · " + t.category.name
                              : ""}
                        </small>
                      </span>
                    </span>
                    <span>
                      {t.kind === "FRIEND" ? t.claims[0]?.person : (t.account?.name ?? "Unassigned")}
                      <small>
                        {t.kind !== "FRIEND" && [t.app, t.paymentMode].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    <span className={"kind " + t.kind}>
                      {t.claims.length && t.kind === "EXPENSE" ? "Shared bill" : treatments[t.kind]}
                      {t.claims.length > 0 && (
                        <small>
                          {remaining > 0
                            ? money(remaining) + (t.kind === "EXPENSE" ? " to collect" : " to pay")
                            : "Settled"}
                        </small>
                      )}
                    </span>
                    <span className="entry-end">
                      {matched.length ? (
                        <span className="amount">{money(matched[0].amount)}</span>
                      ) : (
                        <EntryAmount item={t} />
                      )}
                      <ChevronDown size={15} />
                    </span>
                  </button>
                  {open && (
                    <div className="entry-info">
                      <div className="detail-grid">
                        <div>
                          <small>
                            {t.kind === "FRIEND"
                              ? "Covered for you"
                              : t.type === "CREDIT"
                                ? "Amount received"
                                : "Amount paid"}
                          </small>
                          <b className="amount">{money(t.amount)}</b>
                        </div>
                        <div>
                          <small>Personal spending</small>
                          <b className="amount">{money(t.personalAmount)}</b>
                        </div>
                        <div>
                          <small>Source</small>
                          {[t.source === "UPI_CSV" ? "UPI CSV" : t.source, t.reference, t.externalBill]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      {t.counter && (
                        <p>
                          {t.type === "CREDIT" ? "From" : "To"} {t.counter.name}
                        </p>
                      )}
                      {t.linked && (
                        <Link className="text-button" to={"/transactions?id=" + t.linked.id}>
                          Linked to {t.linked.description}
                        </Link>
                      )}
                      {t.related.map((r) => (
                        <Link
                          key={r.id}
                          className="text-button"
                          onClick={() => expand(r.id)}
                          to={"/transactions?id=" + r.id}
                        >
                          {treatments[r.kind]} · {r.description}
                        </Link>
                      ))}
                      {t.splits.map((s) => (
                        <p key={s.id}>
                          {s.category.name} · {money(s.amount)}
                        </p>
                      ))}
                      {bills.length > 0 && (
                        <div className="bill-receipts">
                          <div className="section-heading">
                            <h3>{t.kind === "EXPENSE" ? "Repayments" : "Amounts to pay"}</h3>
                            <span className="amount">{money(remaining)} open</span>
                          </div>
                          <Progress
                            value={100 - (100 * remaining) / bills.reduce((n, c) => n + c.amount, 0)}
                          />
                          {bills.map((c) => (
                            <div key={c.id} className="schedule-row">
                              <span>
                                <b>{c.person}</b>
                                <small>
                                  {money(c.amount - c.remaining)} of {money(c.amount)} settled
                                </small>
                              </span>
                              {c.remaining > 0 ? (
                                <AddTransaction
                                  initial="SETTLEMENT"
                                  claim={c}
                                  label={"Record " + money(c.remaining)}
                                  onAdded={refresh}
                                />
                              ) : (
                                <strong className="received">✓ Settled</strong>
                              )}
                            </div>
                          ))}
                          <Link className="text-button" to="/people">
                            View repayment history
                          </Link>
                        </div>
                      )}
                      {!!billMatches?.length && (
                        <div className="review-line">
                          Same amount as {billMatches.map((b) => b.name).join(", ")} this month.{" "}
                          <button
                            className="text-button"
                            onClick={() => {
                              setInitial(undefined);
                              edit(t);
                            }}
                          >
                            Check recurring bill
                          </button>
                        </div>
                      )}
                      {suggested.length > 0 && (
                        <div className="review-line">
                          {suggested.length === 1
                            ? "Same amount as " +
                              suggested[0].person +
                              "’s share of " +
                              suggested[0].bill +
                              ". "
                            : suggested.length + " open shares match this amount. "}
                          <button
                            className="text-button"
                            onClick={() => {
                              setInitial("SETTLEMENT");
                              edit(t);
                            }}
                          >
                            Check repayment
                          </button>
                        </div>
                      )}
                      {t.allocations.map((a) => (
                        <p key={a.claimId}>
                          {a.person} · {a.bill} · {money(a.amount)}
                        </p>
                      ))}
                      {t.kind === "PENDING" && (
                        <p>
                          Included in gross face value only. Check for another copy or confirm how this
                          payment should count.
                        </p>
                      )}
                      {t.kind === "REVIEW" && (
                        <p>
                          Included in account movement only. Choose its treatment to update spending and
                          income.
                        </p>
                      )}
                      <div className="actions">
                        {t.kind === "PENDING" && (
                          <button
                            className="button"
                            onClick={() => {
                              setInitial("MATCHED");
                              edit(t);
                            }}
                          >
                            Match existing payment
                          </button>
                        )}
                        <button
                          className="button primary"
                          onClick={() => {
                            setInitial(undefined);
                            edit(t);
                          }}
                        >
                          {t.kind === "EXPENSE" ? "Edit or share" : "Edit payment"}
                        </button>
                        {(t.isSplit || t.personalAmount !== 0) && (
                          <button className="button" onClick={() => divide(t)}>
                            {t.isSplit ? "Edit categories" : "Divide by category"}
                          </button>
                        )}
                        {t.previousKind && (
                          <button className="button" onClick={() => perform(t)}>
                            Undo match
                          </button>
                        )}
                        <button className="text-button danger" onClick={() => perform(t, true)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
            <footer className="pagination">
              <span>
                {(page - 1) * limit + 1} to {Math.min(page * limit, data.total)} of {data.total}
              </span>
              <div className="actions">
                <button
                  className="icon-button"
                  disabled={page <= 1}
                  aria-label="Previous page"
                  onClick={() => change("page", String(page - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className="icon-button"
                  disabled={page >= data.totalPages}
                  aria-label="Next page"
                  onClick={() => change("page", String(page + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </footer>
            <div className="actions export-actions">
              <select aria-label="CSV format" value={basis} onChange={(e) => setBasis(e.target.value)}>
                <option value="personal">Personal spending</option>
                <option value="statement">All movements</option>
              </select>
              <button className="button" disabled={exporting} onClick={download}>
                <Download size={15} />
                Export CSV
              </button>
            </div>
          </>
        )}
      </section>
      {editing && (
        <PaymentDialog item={editing} initial={initial} onClose={() => edit(null)} onAdded={refresh} />
      )}
      {split && categories.data && (
        <SplitModal
          transaction={split}
          categories={categories.data}
          onClose={() => divide(null)}
          onSaved={refresh}
        />
      )}
    </>
  );
}
