import api from "./api";
import type { Kind } from "./finance";

export interface Result {
  total: number;
  imported: number;
  duplicates: number;
  review: number;
  possible: number;
  batch: string;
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

function parse(source: string, file: File, password: string) {
  return new Promise<unknown[]>((resolve, reject) => {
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
      else resolve(data.rows);
    };
    worker.postMessage({ source, file, password });
  });
}

export async function previewImport(
  source: string,
  file: File,
  form: FormData,
  progress: (text: string) => void,
) {
  const rows = await parse(source, file, String(form.get("password") ?? ""));
  const {
    data: { batch },
  } = await api.post<{ batch: string }>("/imports", {
    accountId: form.get("accountId"),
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
    result.sample.push(...data.sample.slice(0, 8 - result.sample.length));
  }
  return result;
}
