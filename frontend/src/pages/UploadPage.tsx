import { previewImport, type Result } from "../lib/imports";
import { cloudflare } from "../lib/api";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, CircleCheck, FileSpreadsheet, Files, ListChecks, Tags, Upload, X } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { Notice } from "../components/UI";
import { getLedger, money, treatments } from "../lib/finance";
import { useResource } from "../lib/useResource";
import "./UploadPage.css";

const banks = {
  CARD: { label: "Credit card", accept: ".csv", formats: "CSV" },
  GPAY: { label: "Google Pay", accept: ".csv", formats: "CSV" },
  HDFC: { label: "HDFC Bank", accept: ".xls,.xlsx", formats: "XLS or XLSX" },
  SBI: { label: "SBI", accept: ".xlsx", formats: "XLSX" },
};
type Bank = keyof typeof banks;
export default function UploadPage() {
  const [bank, setBank] = useState<Bank>("HDFC");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState("");
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const config = banks[bank];
  const ledger = useResource(getLedger);
  const [preview, setPreview] = useState<Result | null>(null);
  const template = bank === "CARD" || bank === "GPAY";

  function reset(next: Bank) {
    setBank(next);
    setPreview(null);
    setFile(null);
    setResult(null);
    setError("");
    setDragging(false);
  }

  function chooseFile(selected: FileList | null) {
    setDragging(false);
    if (!selected?.length || uploading) return;
    const candidate = selected[0];
    if (selected.length !== 1) {
      setError("Choose one statement at a time.");
    } else if (!config.accept.split(",").some((ext) => candidate.name.toLowerCase().endsWith(ext))) {
      setError("Choose an " + config.formats + " file for " + config.label + ".");
    } else if (candidate.size > 10 * 1024 * 1024) {
      setError("This file exceeds 10 MB. Export a shorter date range and try again.");
    } else {
      setFile(candidate);
      setError("");
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setUploading(true);
    setError("");
    const form = new FormData(event.currentTarget);
    setProgress("");
    form.set("file", file);
    form.set("preview", String(!preview));
    try {
      if (cloudflare) {
        if (!preview) {
          setPreview(await previewImport(bank, file, form, setProgress));
        } else {
          setProgress("Saving payments…");
          await api.post("/imports/" + preview.batch + "/commit", {});
          setResult(preview);
        }
        return;
      }
      const res = await api.post<Result>("/upload/" + bank.toLowerCase(), form);
      if (!preview) setPreview(res.data);
      else setResult(res.data);
    } catch (err) {
      setError(
        errorMessage(
          err,
          cloudflare && err instanceof Error
            ? err.message
            : "Couldn't import the statement. Check your file and try again.",
        ),
      );
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="import-page">
      <div className="page-heading">
        <h1>Import statement</h1>
      </div>
      {result ? (
        <section className="panel import-result" role="status">
          <CircleCheck size={38} />
          <h2>Import complete</h2>
          <p className="muted break-all">{file?.name}</p>
          <dl>
            <div>
              <dt>Found</dt>
              <dd>{result.total}</dd>
            </div>
            <div>
              <dt>Imported</dt>
              <dd>{result.imported}</dd>
            </div>
            <div>
              <dt>Duplicates skipped</dt>
              <dd>{result.duplicates}</dd>
            </div>
          </dl>
          <p>
            {result.review} need classification. {result.possible} possible matches are pending and excluded
            from totals.
          </p>
          <div className="actions justify-center">
            <button className="button" onClick={() => reset(bank)}>
              Import another
            </button>
            <Link
              className="button primary"
              to={result.imported ? "/transactions?batch=" + result.batch : "/transactions"}
            >
              Review transactions
            </Link>
          </div>
        </section>
      ) : (
        <div className="import-body">
          <form className="import-form" onSubmit={upload}>
            <fieldset disabled={uploading}>
              <legend>Choose a statement source</legend>
              <div className="form-pair">
                {(Object.keys(banks) as Bank[]).map((key) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={key === bank}
                    onClick={() => {
                      if (bank !== key) reset(key);
                    }}
                  >
                    <span className={"bank-mark " + key} aria-hidden="true" />
                    {banks[key].label}
                    {key === bank && <Check size={17} />}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="field">
              Account
              <select required name="accountId" onChange={() => setPreview(null)} disabled={uploading}>
                <option value="">Select account</option>
                {ledger.data?.accounts
                  .filter((a) => bank !== "CARD" || a.type === "CARD")
                  .map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
            <Link className="text-button" to="/accounts">
              Manage accounts
            </Link>
            {template && (
              <p>
                Convert your file to the{" "}
                <a className="text-button" download href="/payments.csv">
                  CSV template
                </a>
                . Use positive amounts and CREDIT or DEBIT. This is a manual import.
              </p>
            )}
            {file ? (
              <div className="selected-file">
                <FileSpreadsheet size={28} />
                <div className="min-w-0">
                  <p className="break-all font-semibold">{file.name}</p>
                  <p className="muted text-xs">{(file.size / 1024).toFixed(1)} KB</p>
                </div>
                <button
                  type="button"
                  className="icon-button ml-auto"
                  aria-label="Remove file"
                  disabled={uploading}
                  onClick={() => reset(bank)}
                >
                  <X size={18} />
                </button>
              </div>
            ) : (
              <label
                className={"dropzone" + (dragging ? " dragging" : "")}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  chooseFile(event.dataTransfer.files);
                }}
              >
                <input
                  type="file"
                  aria-label="Choose statement file"
                  accept={config.accept}
                  onChange={(event) => {
                    chooseFile(event.target.files);
                    event.target.value = "";
                  }}
                />
                <span className="statement-icon">
                  <FileSpreadsheet size={34} />
                </span>
                <strong>{dragging ? "Drop your statement here" : "Drag your statement here"}</strong>
                <span>
                  or <span className="text-button">browse files</span>
                </span>
                <span className="muted text-xs mt-2">{config.formats} up to 10 MB</span>
              </label>
            )}
            {bank === "SBI" && (
              <label className="field">
                File password (optional)
                <input
                  name="password"
                  onChange={() => setPreview(null)}
                  type="password"
                  disabled={uploading}
                  autoComplete="off"
                  placeholder="For protected files only"
                />
              </label>
            )}
            {preview && (
              <div className="form-stack">
                <h2>Review import</h2>
                <p>
                  {preview.imported} new · {preview.duplicates} duplicates · {preview.review} to review ·{" "}
                  {preview.possible} possible matches held out of totals
                </p>
                {preview.sample.map((t, i) => (
                  <div className="sample" key={i}>
                    <span>
                      {t.description}
                      <small>{treatments[t.kind]}</small>
                    </span>
                    <b>{money(t.amount)}</b>
                  </div>
                ))}
              </div>
            )}
            {error && <Notice>{error}</Notice>}
            {cloudflare && preview && error && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setPreview(null);
                  setError("");
                }}
              >
                Start a new preview
              </button>
            )}
            <button className="button primary" disabled={!file || uploading}>
              <Upload size={17} />
              {uploading ? progress || "Reading…" : preview ? "Confirm import" : "Preview import"}
            </button>
          </form>
          <aside>
            <h2>About statement imports</h2>
            {cloudflare && (
              <p>
                Your file and password stay on this device. Preview sends only payment rows. Confirm within one
                hour.
              </p>
            )}
            <div>
              <Files size={19} />
              <p>Choose the account that funded the payment. A credit card can also fund a UPI purchase.</p>
            </div>
            <div>
              <ListChecks size={19} />
              <p>Exact repeats are skipped. Review possible copies in Activity before including them.</p>
            </div>
            <div>
              <Tags size={19} />
              <p>Match card payments, refunds and repayments to keep totals accurate.</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
