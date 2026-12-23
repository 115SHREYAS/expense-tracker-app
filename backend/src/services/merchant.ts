export function categorize<T extends { keyword: string }>(description: string, rules: T[]) {
  const upper = description.toUpperCase();
  return rules.find((r) => upper.includes(r.keyword.toUpperCase()));
}

export function inferPaymentMode(description: string) {
  const upper = description.toUpperCase();
  if (/UPI|@/.test(upper)) return "UPI";
  if (/POS|CARD|ECOM/.test(upper)) return "CARD";
  if (/ATM|CASH WDL|CASH WITHDRAWAL/.test(upper)) return "CASH";
  return "BANK";
}
