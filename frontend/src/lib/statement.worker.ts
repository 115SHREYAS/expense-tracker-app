import * as XLSX from "@e965/xlsx";
import protectedWorkbook from "xlsx-populate/browser/xlsx-populate.min.js";
type Source = "SBI" | "HDFC" | "CARD" | "GPAY" | "UPI";
interface Input {
  file: File;
  password: string;
  source: Source;
  through?: string;
}
function dateText(value: unknown) {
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
function date(value: unknown) {
  const stamp = dateText(value);
  if (!stamp || !Number.isFinite(Date.parse(stamp))) return null;
  return new Date(stamp).toISOString().slice(0, 10) === stamp ? stamp : null;
}
function runningBalance(value: unknown) {
  const text = String(value ?? "")
    .trim()
    .replace(/^₹\s*/, "");
  // Accept plain numbers and Indian or western thousands grouping.
  const match =
    /^(-?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?)(?:\s*(CR|DR)\.?)?$/i.exec(text);
  if (!match) return undefined;
  const amount = Number(match[1].replace(/,/g, ""));
  if (Math.abs(amount) >= 1e12) return undefined;
  return match[2]?.toUpperCase() === "DR" ? -Math.abs(amount) : amount;
}
function money(value: unknown) {
  const cell = String(value ?? "").trim();
  if (!cell || cell === "-") return 0;
  const amount = runningBalance(cell.replace(/(?:CR|DR)\.?$/i, "").trim());
  if (amount == null || amount < 0) throw new Error("Check the amounts in the statement.");
  return amount;
}
// Only read labelled statement metadata outside payment rows. HDFC also
// prints a summary table with the opening figure below its column heading.
function metadata(sheet: unknown[][], header: number) {
  const starts = new Set<string>(),
    openings = new Set<number>();
  const calendar = /\b(?:\d{4}-\d\d-\d\d|\d{1,2}[ /-](?:[a-z]{3}|\d{1,2})[ /-](?:\d{4}|\d{2}))\b/i;
  let unclear = false;
  for (const [i, row] of sheet.entries()) {
    if (i === header || date(row[0])) continue;
    const line = row.join(" ").trim();
    if (i < header && /^(?:statement (?:period|from)|from\b)/i.test(line)) {
      const start = date(calendar.exec(line)?.[0] ?? row.find((v) => v instanceof Date));
      if (start) starts.add(start);
      else unclear = true;
    }
    const col = row.findIndex((v) => /^\s*opening (?:balance|bal\.?)\b/i.test(String(v)));
    if (col < 0) continue;
    const label = String(row[col]).trim();
    const dated = calendar.exec(label);
    if (dated) {
      const start = date(dated[0]);
      if (start) starts.add(start);
      else unclear = true;
    }
    const inline = label
      .replace(calendar, "")
      .replace(/^opening (?:balance|bal\.?)(?:\s+as (?:on|of))?[\s:]*/i, "");
    const next = row.slice(col + 1).find((v) => String(v ?? "").trim());
    const summary = /closing (?:balance|bal)/i.test(line);
    const value = inline || (summary && !/\d/.test(line) ? sheet[i + 1]?.[col] : next);
    const amount = runningBalance(value);
    if (amount != null) openings.add(Math.round(amount * 100));
  }
  return {
    start: [...starts][0],
    explicit: [...openings][0],
    unclear: unclear || starts.size > 1 || openings.size > 1,
  };
}

type Payment = { date: string; type: string; amount: number; balance?: number };
const delta = (r: Payment) => Math.round(r.amount * 100) * (r.type === "DEBIT" ? -1 : 1);

// Each posting connects the balance before it to the closing balance. Paired
// endpoints cancel, leaving the start and end even if the bank shuffled a day.
function reconcileDay(day: Payment[], start: number | undefined) {
  const edges = new Map<number, number[]>();
  const counts = new Map<number, number>();
  for (const row of day) {
    if (row.balance == null) {
      // Incomplete running balances can corroborate a known start in either
      // file direction, but cannot establish an unambiguous order themselves.
      if (start == null) return null;
      for (const order of [day, [...day].reverse()]) {
        let running = start;
        const matches = order.every((r) => {
          running += delta(r);
          return (
            Number.isSafeInteger(running) && (r.balance == null || Math.round(r.balance * 100) === running)
          );
        });
        if (matches) return { start, end: running };
      }
      return null;
    }
    const after = Math.round(row.balance * 100);
    const before = after - delta(row);
    const outgoing = edges.get(before) ?? [];
    outgoing.push(after);
    edges.set(before, outgoing);
    counts.set(before, (counts.get(before) ?? 0) + 1);
    counts.set(after, (counts.get(after) ?? 0) - 1);
  }
  const unmatched = [...counts].filter(([, count]) => count !== 0);
  if (unmatched.length) {
    const first = unmatched.find(([, count]) => count === 1)?.[0];
    if (unmatched.length !== 2 || first == null || (start != null && first !== start)) return null;
    start = first;
  }
  // A closed cycle needs an explicit or previous day's balance. Reject any
  // disconnected cycles, which would otherwise cancel out of the counts.
  if (start == null) return null;
  const visit = [start];
  while (visit.length) {
    const balance = visit.pop()!;
    const next = edges.get(balance);
    if (next) visit.push(...next);
    edges.delete(balance);
  }
  if (edges.size) return null;
  return { start, end: unmatched.find(([, count]) => count === -1)?.[0] ?? start };
}

function openingFor(rows: Payment[], explicit?: number) {
  const days = new Map<string, Payment[]>();
  for (const row of rows) {
    const day = days.get(row.date) ?? [];
    day.push(row);
    days.set(row.date, day);
  }
  let opening = explicit,
    running = explicit;
  for (const key of [...days.keys()].sort()) {
    const result = reconcileDay(days.get(key)!, running);
    if (!result) return null;
    opening ??= result.start;
    running = result.end;
  }
  return opening == null ? null : (opening / 100).toFixed(2);
}
function bankRows(rows: unknown[][], source: Source, through?: string) {
  const hdfc = source === "HDFC";
  const header = rows.slice(0, 30).findIndex((row) => {
    const s = row.join(" ").toLowerCase();
    return s.includes("date") && s.includes(hdfc ? "narration" : "details");
  });
  if (header === -1) throw new Error("Check the bank and statement headers.");
  const col = hdfc ? 4 : 3;
  let hasBalance = /bal(?:ance)?\b/i.test(String(rows[header][col + 2] ?? ""));
  const result = [];
  for (let i = header + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r?.length) continue;
    const cell = String(r[0] ?? "").trim();
    if (
      /closing balance|transaction total/i.test(cell) ||
      (result.length && /^opening (balance|bal\b)/i.test(cell)) ||
      (result.length && cell.startsWith("***"))
    )
      break;
    if (!cell || cell.startsWith("***") || /opening balance/i.test(cell)) continue;
    const stamp = date(r[0]);
    const description = String(r[1] ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (!stamp && !/^\d/.test(cell)) continue;
    const debit = money(r[col]),
      credit = money(r[col + 1]);
    if (!credit && !debit) {
      if (stamp) hasBalance = false;
      continue;
    }
    if (!description || !stamp || debit < 0 || credit < 0 || (credit && debit))
      throw new Error("Check statement row " + (i + 1) + ".");
    const balance = runningBalance(r[col + 2]);
    result.push({
      date: stamp,
      description,
      reference: String(r[2] ?? "").trim(),
      amount: debit || credit,
      type: debit ? "DEBIT" : "CREDIT",
      balance,
    });
  }
  if (!hasBalance) for (const row of result) row.balance = undefined;
  const { start, explicit, unclear } = metadata(rows, header);
  if (!through) {
    if (
      unclear ||
      (start && result.some((r) => r.date < start)) ||
      (explicit != null && openingFor(result, explicit) == null)
    ) {
      for (const row of result) row.balance = undefined;
    }
    return { rows: result };
  }
  const month = through.slice(0, 7) + "-01";
  const included = result.filter((r) => r.date >= month && r.date <= through);
  if (!included.length) throw new Error("Choose a statement with payments from this month through today.");
  if (included.length > 5000) throw new Error("Choose a statement with up to 5,000 payments.");
  const first = included.map((r) => r.date).sort()[0];
  const partial = result.some((r) => r.date < month) || (start && start < month);
  const identities = new Set<string>();
  const repeated = included.some((r) => {
    const key = JSON.stringify([
      r.reference.toLowerCase() || [r.date, r.description.toLowerCase()],
      r.type,
      r.amount,
    ]);
    if (identities.has(key)) return true;
    identities.add(key);
    return false;
  });
  const conflict = unclear || repeated || (start && start > first);
  const opening = conflict ? null : openingFor(included, partial ? undefined : explicit);
  if (opening == null) for (const row of included) row.balance = undefined;
  return {
    rows: included,
    first,
    openedOn: !conflict && !partial && start ? start : first,
    opening,
    omitted: result.length - included.length,
  };
}
async function parse({ file, password, source, through }: Input) {
  const data = await file.arrayBuffer();
  if (source === "SBI" && password) {
    const book = await protectedWorkbook.fromDataAsync(data, { password });
    return bankRows(book.sheet(0).usedRange()?.value() ?? [], source, through);
  }
  const csv = source === "GPAY" || source === "CARD" || source === "UPI";
  const book = XLSX.read(data, { type: "array", raw: true, sheets: 0, cellDates: !csv });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!csv)
    return bankRows(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true }), source, through);
  const rows = XLSX.utils
    .sheet_to_json<Record<string, string>>(sheet, { raw: false, defval: "" })
    .map((r, i) => {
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
  return { rows };
}
self.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    const result = await parse(data);
    if (!result.rows.length || result.rows.length > 5000)
      throw new Error("Choose a statement with 1 to 5,000 payments.");
    self.postMessage(result);
  } catch (e) {
    const message =
      e instanceof Error && /^(Check |Choose )/.test(e.message)
        ? e.message
        : "Could not read this file. Check its format and password.";
    self.postMessage({ error: message });
  }
};
