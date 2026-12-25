import api, { cloudflare } from "./api";
import { currentDay, type BankRange, type Kind } from "./finance";

export const bankFormats = {
  HDFC: { label: "HDFC Bank", accept: ".xls,.xlsx", formats: "XLS or XLSX" },
  SBI: { label: "SBI", accept: ".xlsx", formats: "XLSX" },
};
export type BankSource = keyof typeof bankFormats;

interface Parsed {
  rows: unknown[];
}
interface Statement extends Parsed {
  first: string;
  openedOn: string;
  opening: string | null;
  omitted: number;
}

export interface Result {
  total: number;
  imported: number;
  duplicates: number;
  review: number;
  possible: number;
  batch: string;
  range?: BankRange | null;
  sample: {
    description: string;
    date: string;
    reference: string | null;
    kind: Kind;
    amount: number;
    type: "CREDIT" | "DEBIT";
    paymentMode: string;
    app: string | null;
  }[];
}

function parse(source: BankSource, file: File, password: string, through: string): Promise<Statement>;
function parse(source: string, file: File, password: string): Promise<Parsed>;
function parse(source: string, file: File, password: string, through?: string) {
  return new Promise<Parsed | Statement>((resolve, reject) => {
    const worker = new Worker(new URL("./statement.worker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error("Reading took too long. Try a shorter statement."));
    }, 60000);
    function stop() {
      clearTimeout(timer);
      worker.terminate();
    }
    worker.onerror = () => {
      stop();
      reject(new Error("Cannot open the statement reader."));
    };
    worker.onmessage = ({ data }) => {
      stop();
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.postMessage({ source, file, password, through });
  });
}

export async function previewImport(
  source: string,
  file: File,
  form: FormData,
  progress: (text: string) => void,
) {
  const { rows } = await parse(source, file, String(form.get("password") ?? ""));
  return stage(source, rows, { accountId: form.get("accountId") }, progress);
}

export async function readAccountStatement(source: BankSource, file: File, password: string) {
  const config = bankFormats[source];
  if (!config.accept.split(",").some((ext) => file.name.toLowerCase().endsWith(ext)))
    throw new Error("Choose an " + config.formats + " file for " + config.label + ".");
  if (file.size > 10 * 1024 * 1024) throw new Error("Choose a statement up to 10 MB.");
  return parse(source, file, password, currentDay());
}

export async function previewAccount(source: BankSource, rows: unknown[], progress: (text: string) => void) {
  if (cloudflare) return stage(source, rows, { newAccount: true }, progress);
  return (await api.post<Result>("/upload/account/preview", { source, rows })).data;
}

export function commitAccount(batch: string, account: { name: string; opening: string; openedOn: string }) {
  return api.post((cloudflare ? "/imports/" : "/upload/account/") + batch + "/commit", account);
}

async function stage(
  source: string,
  rows: unknown[],
  target: { newAccount: true } | { accountId: FormDataEntryValue | null },
  progress: (text: string) => void,
) {
  const {
    data: { batch },
  } = await api.post<{ batch: string }>("/imports", {
    ...target,
    source,
    total: rows.length,
  });
  const result: Result = {
    batch,
    total: rows.length,
    imported: 0,
    duplicates: 0,
    possible: 0,
    review: 0,
    sample: [],
  };
  for (let offset = 0; offset < rows.length; offset += 50) {
    progress("Checking " + (offset + 1) + "–" + Math.min(rows.length, offset + 50) + " of " + rows.length);
    const { data } = await api.post<Result>("/imports/" + batch + "/rows", {
      offset,
      rows: rows.slice(offset, offset + 50),
    });
    for (const key of ["imported", "duplicates", "review", "possible"] as const) result[key] += data[key];
    result.range = data.range;
    result.sample.push(...data.sample.slice(0, 8 - result.sample.length));
  }
  return result;
}
