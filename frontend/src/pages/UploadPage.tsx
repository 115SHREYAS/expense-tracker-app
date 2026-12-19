import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, CircleCheck, FileSpreadsheet, Files, ListChecks, Tags, Upload, X } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { Notice } from "../components/UI";
import "./UploadPage.css";

const banks = {
  HDFC: { label: "HDFC Bank", accept: ".xls,.xlsx", formats: "XLS or XLSX" },
  SBI: { label: "SBI", accept: ".xlsx", formats: "XLSX" },
};
type Bank = keyof typeof banks;
interface Result { total: number; imported: number; duplicates: number }

export default function UploadPage() {
  const [bank, setBank] = useState<Bank>("HDFC");
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const config = banks[bank];

  function reset(next: Bank) {
    setBank(next);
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
    } else if (!config.accept.split(",").some(ext => candidate.name.toLowerCase().endsWith(ext))) {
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
    form.set("file", file);
    try {
      const res = await api.post<Result>("/upload/" + bank.toLowerCase(), form);
      setResult(res.data);
    } catch (err) {
      setError(errorMessage(err, "Couldn't import the statement. Check your file and try again."));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="import-page">
      <div className="page-heading"><h1>Import statement</h1></div>
      {result ? (
        <section className="panel import-result" role="status">
          <CircleCheck size={38} />
          <h2>Import complete</h2>
          <p className="muted break-all">{file?.name}</p>
          <dl>
            <div><dt>Found</dt><dd>{result.total}</dd></div>
            <div><dt>Imported</dt><dd>{result.imported}</dd></div>
            <div><dt>Duplicates skipped</dt><dd>{result.duplicates}</dd></div>
          </dl>
          <div className="actions justify-center">
            <button className="button" onClick={() => reset(bank)}>Import another</button>
            <Link className="button primary" to="/transactions">Review transactions</Link>
          </div>
        </section>
      ) : (
        <div className="import-body">
          <form className="panel import-form" onSubmit={upload}>
            <fieldset disabled={uploading}>
              <legend>Choose your bank</legend>
              <div className="form-pair">
                {(Object.keys(banks) as Bank[]).map(key => (
                  <button type="button" key={key} aria-pressed={key === bank} onClick={() => { if (bank !== key) reset(key); }}>
                    <span className={"bank-mark " + key} aria-hidden="true" />
                    {banks[key].label}
                    {key === bank && <Check size={17} />}
                  </button>
                ))}
              </div>
            </fieldset>
            {file ? (
              <div className="selected-file">
                <FileSpreadsheet size={28} />
                <div className="min-w-0">
                  <p className="break-all font-semibold">{file.name}</p>
                  <p className="muted text-xs">{(file.size / 1024).toFixed(1)} KB</p>
                </div>
                <button type="button" className="icon-button ml-auto" aria-label="Remove file" disabled={uploading}
                  onClick={() => reset(bank)}><X size={18} /></button>
              </div>
            ) : (
              <label className={"dropzone" + (dragging ? " dragging" : "")}
                onDragOver={event => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={event => { event.preventDefault(); chooseFile(event.dataTransfer.files); }}>
                <input type="file" aria-label="Choose statement file" accept={config.accept}
                  onChange={event => { chooseFile(event.target.files); event.target.value = ""; }} />
                <span className="statement-icon"><FileSpreadsheet size={34} /></span>
                <strong>{dragging ? "Drop your statement here" : "Drag your statement here"}</strong>
                <span>or <span className="text-button">browse files</span></span>
                <span className="muted text-xs mt-2">{config.formats} up to 10 MB</span>
              </label>
            )}
            {bank === "SBI" && (
              <label className="field">File password (optional)
                <input name="password" type="password" disabled={uploading} autoComplete="off"
                  placeholder="For protected files only" />
              </label>
            )}
            {error && <Notice>{error}</Notice>}
            <button className="button primary" disabled={!file || uploading}>
              <Upload size={17} />{uploading ? "Importing…" : "Import transactions"}
            </button>
          </form>
          <aside>
            <h2>About statement imports</h2>
            <div>
              <Files size={19} />
              <p>Export your account statement as an Excel file from {config.label}. Choose a date range that fits in one file.</p>
            </div>
            <div>
              <ListChecks size={19} />
              <p>Expense Tracker checks for duplicate transactions and skips matches.</p>
            </div>
            <div>
              <Tags size={19} />
              <p>After import, review the suggested categories and split any payments that cover multiple expenses.</p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
