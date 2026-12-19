import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import {
  ChevronDown, ChevronLeft, ChevronRight, Download, ReceiptText, Scissors, Search, SlidersHorizontal, Upload,
} from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { money, paymentModes, transactionDate, type Category, type Transaction } from "../lib/finance";
import { useResource } from "../lib/useResource";
import { CategoryIcon, Notice, Pending } from "../components/UI";
import AddTransaction from "../components/AddTransaction";
import SplitModal from "../components/SplitModal";
import "./Transactions.css";

const initialFilters = { search: "", category: "", paymentMode: "", type: "", startDate: "", endDate: "" };
const pageSize = 25;

interface Results {
  transactions: Transaction[];
  total: number;
  totalPages: number;
}

async function getCategories() {
  return (await api.get<Category[]>("/categories")).data;
}

function Entry({ item, categories, onSplit, refresh }: {
  item: Transaction; categories: Category[]; onSplit: () => void; refresh: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function categorize(value: string) {
    setSaving(true);
    setError("");
    try {
      await api.patch("/transactions/" + item.id, { categoryId: value || null });
      refresh();
    } catch (err) {
      setError(errorMessage(err, "Couldn't change the category. Try again."));
    } finally {
      setSaving(false);
    }
  }

  const credit = item.type === "CREDIT";
  return (
    <>
      <tr className="entry">
        <td className="entry-name">
          <div className="flex items-center gap-3">
            <CategoryIcon name={item.isSplit ? "split" : item.category?.icon} />
            <span>{item.description}</span>
          </div>
        </td>
        <td className="entry-date muted">{transactionDate(item.date)}</td>
        <td className="entry-category">
          {item.isSplit ? (
            <button className="text-button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
              {item.splits.length} categories <ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
            </button>
          ) : (
            <select value={item.category?.id ?? ""} disabled={saving} onChange={event => categorize(event.target.value)}
              aria-label={"Category for " + item.description}>
              <option value="">Uncategorized</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </td>
        <td className="entry-method muted">{paymentModes[item.paymentMode as keyof typeof paymentModes] ?? item.paymentMode}</td>
        <td className={"entry-amount amount" + (credit ? " income" : "")}>{credit ? "+" : "−"}{money(item.amount)}</td>
        <td className="entry-tools">
          <button className="icon-button" onClick={onSplit} aria-label={(item.isSplit ? "Edit split for " : "Split ") + item.description}
            title={item.isSplit ? "Edit split" : "Split transaction"}><Scissors size={16} /></button>
        </td>
      </tr>
      {error && <tr><td colSpan={6}><Notice>{error}</Notice></td></tr>}
      {expanded && item.isSplit && (
        <tr><td colSpan={6} className="allocations">
          {item.splits.map(split => (
            <div key={split.id}><span>{split.category.name}</span><span className="amount">{money(split.amount)}</span></div>
          ))}
        </td></tr>
      )}
    </>
  );
}

export default function Transactions() {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(initialFilters);
  const [open, setOpen] = useState(false);
  const [split, setSplit] = useState<Transaction | null>(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const categories = useResource(getCategories);
  const options = categories.data;
  const count = Object.values(filters).filter(Boolean).length;
  const filterCount = count - Number(Boolean(filters.search));

  function change(field: keyof typeof filters, value: string) {
    setFilters({ ...filters, [field]: value });
    setPage(1);
  }

  function clear() {
    setFilters(initialFilters);
    setPage(1);
  }

  const params = useCallback(() => {
    const values = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
    if (values.endDate) values.endDate += "T23:59:59.999Z";
    return values;
  }, [filters]);

  const load = useCallback(async () => {
    return (await api.get<Results>("/transactions", { params: { ...params(), page, limit: pageSize } })).data;
  }, [page, params]);
  const results = useResource(load, { keepOnRefresh: true });
  const { data } = results;

  function refreshEntries() {
    if (page > 1 && data?.transactions.length === 1 && filters.category) moveTo(page - 1);
    else results.refresh();
  }

  async function exportCSV() {
    setExporting(true);
    setError("");
    try {
      const res = await api.get<Blob>("/transactions/export", { params: params(), responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "transactions_" + new Date().toISOString().slice(0, 10) + ".csv";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Couldn't export these transactions. Try again.");
    } finally {
      setExporting(false);
    }
  }

  function moveTo(next: number) {
    setPage(next);
    window.scrollTo(0, 0);
  }

  return (
    <>
      <div className="page-heading">
        <h1>Transactions</h1>
        <div className="actions">
          <button className="button" disabled={exporting || !data?.total} onClick={exportCSV}>
            <Download size={16} />{exporting ? "Exporting…" : "Export CSV"}
          </button>
          <AddTransaction onAdded={() => { clear(); results.refresh(); }} />
        </div>
      </div>

      <section className="panel ledger">
        <div className="search-tools">
          <div className="input-wrap">
            <Search size={17} />
            <input type="search" value={filters.search} aria-label="Search by description" placeholder="Search"
              onChange={event => change("search", event.target.value)} />
          </div>
          <button className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            <SlidersHorizontal size={16} />Filters{filterCount ? " (" + filterCount + ")" : ""}
          </button>
          {count > 0 && <button className="text-button" onClick={clear}>Clear all</button>}
        </div>
        {open && (
          <div className="filter-fields">
            <label className="field">From
              <input type="date" max={filters.endDate} value={filters.startDate} onChange={event => change("startDate", event.target.value)} />
            </label>
            <label className="field">To
              <input type="date" min={filters.startDate} value={filters.endDate} onChange={event => change("endDate", event.target.value)} />
            </label>
            <label className="field">Category
              <select value={filters.category} onChange={event => change("category", event.target.value)}>
                <option value="">All categories</option>
                {categories.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="field">Payment method
              <select value={filters.paymentMode} onChange={event => change("paymentMode", event.target.value)}>
                <option value="">All methods</option>
                {Object.entries(paymentModes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="field">Type
              <select value={filters.type} onChange={event => change("type", event.target.value)}>
                <option value="">All types</option>
                <option value="DEBIT">Expense</option>
                <option value="CREDIT">Income</option>
              </select>
            </label>
          </div>
        )}
        {error && <Notice>{error}</Notice>}
        {!options ? <Pending {...categories} /> : !data ? <Pending {...results} /> : !data.transactions.length ? (
          <div className="empty">
            <ReceiptText size={32} />
            <h2>{count ? "No matching transactions" : "No transactions yet"}</h2>
            {count ? <button className="text-button" onClick={clear}>Clear filters</button> : (
              <>
                <p>Add a transaction manually or import a statement from HDFC Bank or SBI.</p>
                <Link className="button" to="/upload"><Upload size={16} />Import statement</Link>
              </>
            )}
          </div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Description</th><th>Date</th><th>Category</th><th>Method</th>
                  <th className="text-right">Amount</th><th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.map(t => (
                  <Entry key={t.id} item={t} categories={options} onSplit={() => setSplit(t)} refresh={refreshEntries} />
                ))}
              </tbody>
            </table>
            <footer className="pagination">
              <span>{(page - 1) * pageSize + 1} to {Math.min(page * pageSize, data.total)} of {data.total}</span>
              <div className="flex gap-2">
                <button className="icon-button" disabled={page === 1} aria-label="Previous page" onClick={() => moveTo(page - 1)}><ChevronLeft size={17} /></button>
                <button className="icon-button" disabled={page >= data.totalPages} aria-label="Next page" onClick={() => moveTo(page + 1)}><ChevronRight size={17} /></button>
              </div>
            </footer>
          </>
        )}
      </section>
      {split && categories.data && <SplitModal transaction={split} categories={categories.data} onClose={() => setSplit(null)}
        onSaved={() => { setSplit(null); refreshEntries(); }} />}
    </>
  );
}
