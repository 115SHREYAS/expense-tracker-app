import * as XLSX from "@e965/xlsx";
import protectedWorkbook from "xlsx-populate/browser/xlsx-populate.min.js";
type Source = "SBI" | "HDFC" | "CARD" | "GPAY" | "UPI";
interface Input {
  file: File;
  password: string;
  source: Source;
}
function date(value: unknown) {
  if (value instanceof Date)
    return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()))
      .toISOString()
      .slice(0, 10);
  const text = String(value ?? "").trim();
  if (/^\d{5}$/.test(text))
    return new Date(Date.UTC(1899, 11, 30) + Number(text) * 86400000).toISOString().slice(0, 10);
  const parts = /^(\d{1,2})[ /-]([a-z]{3}|\d{1,2})[ /-](\d{2}|\d{4})$/i.exec(text);
  if (!parts) return /^\d{4}-\d\d-\d\d$/.test(text) ? text : null;
  const [, d, m, y] = parts;
  const month =
    Number(m) || "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m.toLowerCase()) + 1;
  return [y.length === 2 ? "20" + y : y, String(month).padStart(2, "0"), d.padStart(2, "0")].join("-");
}
function money(value: unknown) {
  const s = String(value ?? "")
    .replace(/[₹,\s]/g, "")
    .replace(/(?:CR|DR)\.?$/i, "");
  if (s === "" || s === "-") return 0;
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error("Check the amounts in the statement.");
  return Number(s);
}
function bankRows(rows: unknown[][], source: Source) {
  const hdfc = source === "HDFC";
  const header = rows.slice(0, 30).findIndex((row) => {
    const s = row.join(" ").toLowerCase();
    return s.includes("date") && s.includes(hdfc ? "narration" : "details");
  });
  if (header === -1) throw new Error("Check the bank and statement headers.");
  const result = [];
  for (let i = header + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r?.length) continue;
    const cell = String(r[0] ?? "").trim();
    if (
      /opening balance|closing balance|transaction total/i.test(cell) ||
      (result.length && cell.startsWith("***"))
    )
      break;
    if (!cell || cell.startsWith("***")) continue;
    const stamp = date(r[0]);
    const description = String(r[1] ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const col = hdfc ? 4 : 3;
    if (!stamp && !/^\d/.test(cell)) continue;
    const debit = money(r[col]),
      credit = money(r[col + 1]);
    if (!credit && !debit) continue;
    if (!description || !stamp || debit < 0 || credit < 0 || (credit && debit))
      throw new Error("Check statement row " + (i + 1) + ".");
    const balance = r[col + 2];
    result.push({
      date: stamp,
      description,
      reference: String(r[2] ?? "").trim(),
      amount: debit || credit,
      type: debit ? "DEBIT" : "CREDIT",
      balance: balance == null || balance === "" ? undefined : money(balance),
    });
  }
  return result;
}
async function parse({ file, password, source }: Input) {
  const data = await file.arrayBuffer();
  if (source === "SBI" && password) {
    const book = await protectedWorkbook.fromDataAsync(data, { password });
    return bankRows(book.sheet(0).usedRange()?.value() ?? [], source);
  }
  const csv = source === "GPAY" || source === "CARD" || source === "UPI";
  const book = XLSX.read(data, { type: "array", raw: true, sheets: 0, cellDates: !csv });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!csv) return bankRows(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true }), source);
  return XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { raw: false, defval: "" }).map((r, i) => {
    if (!r.Description || !r.Date || !r.Amount || !["DEBIT", "CREDIT"].includes(r.Type))
      throw new Error("Check CSV row " + (i + 2) + " against the template.");
    return {
      description: r.Description,
      date: r.Date,
      amount: money(r.Amount),
      type: r.Type,
      reference: r.Reference ?? "",
      ...(source === "UPI" && { app: r.App?.trim() ?? "" }),
    };
  });
}
self.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    const rows = await parse(data);
    if (!rows.length || rows.length > 5000) throw new Error("Choose a statement with 1 to 5,000 payments.");
    self.postMessage({ rows });
  } catch (e) {
    const message =
      e instanceof Error && /^(Check |Choose )/.test(e.message)
        ? e.message
        : "Could not read this file. Check its format and password.";
    self.postMessage({ error: message });
  }
};
