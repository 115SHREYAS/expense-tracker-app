import { useState, type FormEvent } from "react";
import { isAxiosError } from "axios";
import { errorMessage } from "../lib/api";
import {
  bankFormats,
  commitAccount,
  previewAccount,
  readAccountStatement,
  type BankSource,
  type Result,
} from "../lib/imports";
import { Notice } from "./UI";
import ImportPreview from "./ImportPreview";

type Statement = Awaited<ReturnType<typeof readAccountStatement>>;
type Props = {
  name: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  back: () => void;
  done: (id: string) => void;
};

export default function AccountStatement({ name, busy, setBusy, back, done }: Props) {
  const [source, setSource] = useState<BankSource>("HDFC");
  const [statement, setStatement] = useState<Statement>();
  const [preview, setPreview] = useState<Result>();
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [retry, setRetry] = useState(false);
  const bank = bankFormats[source];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        let parsed = statement;
        if (!parsed) {
          const file = form.get("statement");
          if (!(file instanceof File)) return;
          setProgress("Reading…");
          parsed = await readAccountStatement(source, file, String(form.get("password") ?? ""));
          setStatement(parsed);
        }
        setProgress("Checking payments…");
        setPreview(await previewAccount(source, parsed.rows, setProgress));
      } else {
        setProgress("Saving…");
        await commitAccount(preview.batch, {
          name: String(form.get("name")),
          opening: String(form.get("opening")),
          openedOn: String(form.get("openedOn")),
        });
        done(preview.batch);
      }
    } catch (err) {
      if (preview && isAxiosError(err) && (!err.response || err.response.status >= 500)) {
        setRetry(true);
        setError("Couldn’t confirm the save. Retry to check this import.");
      } else {
        setRetry(false);
        setError(
          errorMessage(
            err,
            err instanceof Error && !isAxiosError(err)
              ? err.message
              : "Couldn’t prepare the import. Try again.",
          ),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      {!statement ? (
        <>
          <label className="field">
            Bank
            <select
              value={source}
              disabled={busy}
              onChange={(e) => {
                setSource(e.target.value === "SBI" ? "SBI" : "HDFC");
                setError("");
              }}
            >
              <option value="HDFC">HDFC Bank</option>
              <option value="SBI">SBI</option>
            </select>
          </label>
          <label className="field" key={source}>
            This month’s statement
            <input
              name="statement"
              required
              type="file"
              disabled={busy}
              accept={bank.accept}
              className="w-full font-normal file:mr-3 file:cursor-pointer file:rounded-md file:bg-(--soft) file:px-3 file:py-2"
              onChange={() => setError("")}
            />
            <small>{bank.formats} up to 10 MB</small>
          </label>
          {source === "SBI" && (
            <label className="field">
              File password (optional)
              <input type="password" name="password" autoComplete="off" disabled={busy} />
            </label>
          )}
        </>
      ) : (
        <>
          <label className="field">
            Account name
            <input
              name="name"
              required={!!preview}
              maxLength={160}
              defaultValue={name || bank.label}
              readOnly={busy || retry}
            />
          </label>
          <div className="form-pair">
            <label className="field">
              Opening balance (₹)
              <input
                className="statement-opening"
                name="opening"
                type="number"
                step=".01"
                required={!!preview}
                defaultValue={statement.opening ?? ""}
                readOnly={busy || retry}
              />
            </label>
            <label className="field">
              Tracking start date
              <input
                name="openedOn"
                type="date"
                required={!!preview}
                defaultValue={statement.openedOn}
                max={statement.first}
                readOnly={busy || retry}
              />
            </label>
          </div>
          <p className="muted">
            {statement.opening == null ? "Enter" : "Confirm"} the balance before that day’s payments.
          </p>
          {preview && (
            <section>
              <h3>
                {bank.label} · {preview.total} {preview.total === 1 ? "payment" : "payments"}
              </h3>
              {statement.omitted > 0 && (
                <small>{statement.omitted} outside this month to date excluded</small>
              )}
              {preview.imported > preview.sample.length && (
                <small>Showing the first {preview.sample.length} new payments</small>
              )}
              <div className="max-h-60 overflow-y-auto">
                <ImportPreview preview={preview} />
              </div>
            </section>
          )}
        </>
      )}
      {error && <Notice>{error}</Notice>}
      <button className="button primary" disabled={busy}>
        {busy
          ? progress
          : retry
            ? "Retry save"
            : preview
              ? "Confirm account and import"
              : "Preview statement"}
      </button>
      {!retry && (
        <div className="actions justify-between">
          <button type="button" className="text-button" disabled={busy} onClick={back}>
            Enter manually
          </button>
          {statement && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setStatement(undefined);
                setPreview(undefined);
                setError("");
              }}
            >
              Change file
            </button>
          )}
          {error && preview && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                setPreview(undefined);
                setError("");
              }}
            >
              Reset preview
            </button>
          )}
        </div>
      )}
    </form>
  );
}
