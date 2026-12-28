export const personKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export const cents = (n: number | string) => Math.round(Number(n) * 100);

type Share = { person: string; amount: string };
export type Sharing =
  | { mode: "own"; own: string; group: string }
  | { mode: "equal"; names: string[] }
  | { mode: "custom"; shares: Share[]; unit: "amount" | "percent" | "item" };

export function calculate(state: Sharing, total: number) {
  if (state.mode === "own")
    return [{ person: state.group.trim() || "Shared bill", amount: (total - cents(state.own)) / 100 }];
  if (state.mode === "custom") {
    if (state.unit === "item") {
      const people = new Map<string, { person: string; paise: number }>();
      for (const s of state.shares) {
        const key = personKey(s.person);
        const entry = people.get(key) ?? { person: s.person, paise: 0 };
        entry.paise += cents(s.amount);
        people.set(key, entry);
      }
      return [...people.values()].map(({ person, paise }) => ({
        person: person.trim(),
        amount: paise / 100,
      }));
    }
    if (state.unit === "percent") {
      // Round cumulative shares so a fully allocated bill always totals exactly 100%.
      let previous = 0,
        basisPoints = 0;
      return state.shares.map((s) => {
        basisPoints += cents(s.amount);
        const next =
          Math.floor(total / 10000) * basisPoints +
          Math.floor(((total % 10000) * basisPoints + 5000) / 10000);
        const amount = (next - previous) / 100;
        previous = next;
        return { person: s.person.trim(), amount };
      });
    }
    return state.shares.map((s) => ({ person: s.person.trim(), amount: Number(s.amount) }));
  }
  const count = state.names.length + 1;
  return state.names.map((name, i) => ({
    person: name.trim(),
    amount: (Math.floor(total / count) + (i + 1 < total % count ? 1 : 0)) / 100,
  }));
}

type OpenShare = { id: string; person: string; receivable: boolean; remaining: number };
export function balances(claims: OpenShare[]) {
  const people = new Map<string, { person: string; net: number; count: number }>();
  for (const c of claims) {
    if (c.remaining <= 0) continue;
    const key = personKey(c.person);
    const row = people.get(key) ?? { person: c.person, net: 0, count: 0 };
    row.net += (c.receivable ? 1 : -1) * cents(c.remaining);
    row.count++;
    people.set(key, row);
  }
  return [...people.values()];
}

// Claims arrive oldest first. Offset the opposite side in full before
// applying the cash amount, so partial transfers stay exact to one paise.
export function allocateNet(claims: OpenShare[], credit: boolean, amount: number) {
  const result: Record<string, string> = {};
  if (amount <= 0) return result;
  let left = cents(amount);
  for (const c of claims)
    if (c.receivable !== credit && c.remaining > 0) {
      result[c.id] = String(c.remaining);
      left += cents(c.remaining);
    }
  for (const c of claims)
    if (c.receivable === credit && c.remaining > 0 && left > 0) {
      const part = Math.min(left, cents(c.remaining));
      result[c.id] = String(part / 100);
      left -= part;
    }
  return result;
}

export function upiLink(id: string, person: string, paise: number) {
  const address = id.trim();
  if (
    !/^[a-z0-9][a-z0-9._-]{0,127}@[a-z0-9][a-z0-9.-]{0,63}$/i.test(address) ||
    !Number.isSafeInteger(paise) ||
    paise <= 0
  )
    return null;
  return (
    "upi://pay?pa=" +
    encodeURIComponent(address) +
    "&pn=" +
    encodeURIComponent(person) +
    "&am=" +
    (paise / 100).toFixed(2) +
    "&cu=INR"
  );
}
