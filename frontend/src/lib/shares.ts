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
