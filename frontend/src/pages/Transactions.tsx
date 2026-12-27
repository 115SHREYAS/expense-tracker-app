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
import api, { cloudflare, errorMessage } from "../lib/api";
import {
  getCategories,
  getLedger,
  money,
  paymentModes,
  transactionDate,
  treatments,
  type Transaction,
} from "../lib/finance";
import { useResource } from "../lib/useResource";
import { CategoryIcon, Notice, Pending, Progress } from "../components/UI";
import AddTransaction, { PaymentDialog } from "../components/AddTransaction";
import { EntryAmount } from "../components/Sharing";
import SplitModal from "../components/SplitModal";
import "./Transactions.css";

interface Results {
  transactions: Transaction[];
  total: number;
  totalPages: number;
}
const limit = 25;

export default function Transactions() {
  const [params, setParams] = useSearchParams();
  const [show, setShow] = useState(() => params.has("merchant") || params.has("startDate"));
  const [editing, edit] = useState<Transaction | null>(null);
  const [initial, setInitial] = useState<"SETTLEMENT" | "MATCHED" | undefined>();
  const [split, divide] = useState<Transaction | null>(null);
  const [expanded, expand] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [basis, setBasis] = useState("personal");
  const page = Number(params.get("page") || 1);
  const filters = Array.from(params.keys()).filter((k) => !["page", "search"].includes(k));
  const categories = useResource(getCategories);
  const ledger = useResource(getLedger);
  const query = params.toString();
  const load = useCallback(
    async () => (await api.get<Results>("/transactions?" + query + "&limit=" + limit)).data,
    [query],
  );
  const state = useResource(load, { keepOnRefresh: true });
  const data = state.data;
  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  function refresh() {
    state.refresh();
    ledger.refresh();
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
    value: params.get(key) ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => change(key, e.target.value),
  });
  return (
    <>
      <div className="page-heading">
        <h1>Activity</h1>
        <div className="actions">
          <Link className="button" to="/upload">
            <Upload size={16} />
            Import
          </Link>
          <AddTransaction
            onAdded={() => {
              refresh();
              setParams({});
            }}
          />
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
              {...field("search")}
            />
          </div>
          <button className="button" aria-expanded={show} onClick={() => setShow(!show)}>
            <SlidersHorizontal size={16} />
            Filters{filters.length ? " (" + filters.length + ")" : ""}
          </button>
          {(filters.length > 0 || params.get("search")) && (
            <button className="text-button" onClick={() => setParams({})}>
              Clear all
            </button>
          )}
        </div>
        {show && (
          <div className="filter-fields">
            {cloudflare && params.has("merchant") && (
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
              <input type="date" {...field("endDate")} />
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
                {cloudflare && <option value="uncategorized">Uncategorized spending</option>}
                <option value="bank">Bank movements</option>
                <option value="unassigned">No account</option>
              </select>
            </label>
          </div>
        )}
        {error && <Notice>{error}</Notice>}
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
                        c.receivable === (t.type === "CREDIT") && c.remaining === t.amount && c.date <= t.date,
                    ) ?? [])
                  : [];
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
                      <small>{t.kind !== "FRIEND" && [t.app, t.paymentMode].filter(Boolean).join(" · ")}</small>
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
                          <Progress value={100 - (100 * remaining) / bills.reduce((n, c) => n + c.amount, 0)} />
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
                          Excluded from totals. Check for another copy or confirm how this payment should count.
                        </p>
                      )}
                      {t.kind === "REVIEW" && (
                        <p>
                          Included in account movement only. Choose its treatment to update spending and income.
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
