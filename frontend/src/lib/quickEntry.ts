import type { Category } from "./finance";

// Keep products and quotients as fractions until the final rounding to paise.
// Only unsigned decimal operands and the four ordinary operators are accepted.
export function evaluateAmount(input: string): { amount: number; error?: string } {
  const expression = input.trim().replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");
  const invalid = {
    amount: 0,
    error: "Use numbers with up to two decimal places and complete the calculation.",
  };
  if (!expression || expression.length > 64) return invalid;
  const tokens = expression.split(/([+*/-])/);
  let total = 0n,
    denominator = 1n,
    term = 0n,
    divisor = 1n;
  for (let i = 0; i < tokens.length; i += 2) {
    const number = tokens[i].trim();
    if (!/^(?:\d{1,12}(?:\.\d{0,2})?|\.\d{1,2})$/.test(number)) return invalid;
    const [whole, fraction = ""] = number.split(".");
    const paise = BigInt(whole + fraction.padEnd(2, "0"));
    const op = tokens[i - 1];
    if (op === "*") {
      term *= paise;
      divisor *= 100n;
    } else if (op === "/") {
      if (!paise) return { amount: 0, error: "Cannot divide by zero." };
      term *= 100n;
      divisor *= paise;
    } else {
      total = total * divisor + term * denominator;
      denominator *= divisor;
      term = op === "-" ? -paise : paise;
      divisor = 1n;
    }
  }
  total = total * divisor + term * denominator;
  denominator *= divisor;
  const rounded = (total + denominator / 2n) / denominator;
  if (rounded <= 0n) return { amount: 0, error: "Enter an amount of at least ₹0.01." };
  if (rounded >= 100000000000000n)
    return { amount: 0, error: "Use up to 12 digits before the decimal point." };
  return { amount: Number(rounded) / 100 };
}

export type Preferences = { enabled: boolean; account: string; method: string; recent: string[] };
export function preferences(
  raw: string | null,
  accounts: { id: string }[],
  methods: Record<string, string>,
): Preferences {
  const empty = { enabled: true, account: "", method: "", recent: [] };
  try {
    const stored = JSON.parse(raw ?? "null");
    if (stored?.enabled === false) return { ...empty, enabled: false };
    if (!stored || (stored.account && !accounts.some((a) => a.id === stored.account))) return empty;
    return {
      enabled: true,
      account: stored.account || "",
      method: typeof stored.method === "string" && Object.hasOwn(methods, stored.method) ? stored.method : "",
      recent: Array.isArray(stored.recent)
        ? stored.recent.filter((id: unknown) => typeof id === "string").slice(0, 4)
        : [],
    };
  } catch {
    return empty;
  }
}
export function shortcuts(categories: Category[], recent: string[]) {
  const fallback = categories.filter((c) => ["utensils", "car", "shopping-cart", "home"].includes(c.icon));
  return [
    ...new Set([...recent.map((id) => categories.find((c) => c.id === id)), ...fallback, ...categories]),
  ]
    .filter((c): c is Category => !!c)
    .slice(0, 4);
}
export function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writePreference(key: string, value: string) {
  // A blocked or full browser store must never turn a successful payment into a retry.
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Optional on this device. */
  }
}
