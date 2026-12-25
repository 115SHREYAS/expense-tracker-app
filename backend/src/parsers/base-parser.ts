export interface ParsedTransaction {
  date: Date;
  description: string;
  amount: number;
  type: "DEBIT" | "CREDIT";
  reference: string;
  balance?: number;
  hash: string;
}

// A blank, dash or unreadable cell is not evidence for a zero balance.
export function runningBalance(value: unknown) {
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

export function bankAmount(value: string) {
  const cell = value.trim();
  if (!cell || cell === "-") return 0;
  const amount = runningBalance(cell.replace(/(?:CR|DR)\.?$/i, "").trim());
  if (amount == null || amount < 0) throw new Error("Invalid payment amount");
  return amount;
}

export interface ParseOptions {
  password?: string;
}

export interface BankParser {
  parse(buffer: Buffer, options?: ParseOptions): ParsedTransaction[];
}
