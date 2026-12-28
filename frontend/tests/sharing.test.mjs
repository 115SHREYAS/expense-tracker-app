import { test } from "node:test";
import assert from "node:assert/strict";
import { spendingPace, overviewSettings } from "../src/lib/overview.ts";
import { calculate, cents, balances, allocateNet, upiLink } from "../src/lib/shares.ts";

test("shared meals, repeated items and percentage ties match Android to the paisa", () => {
  const amounts = (unit, total, rows) =>
    calculate(
      { mode: "custom", unit, shares: rows.map(([person, amount]) => ({ person, amount })) },
      total,
    ).map((row) => cents(row.amount));
  assert.deepEqual(amounts("percent", 50, [["Bea", "29"]]), [15]);
  assert.deepEqual(
    amounts("percent", 6001, [
      ["Asha", "33.33"],
      ["Dev", "66.67"],
    ]),
    [2000, 4001],
  );
  assert.deepEqual(
    amounts("item", 10001, [
      ["Asha", "33.33"],
      ["Dev", "66.67"],
      [" ASHA ", "0.01"],
    ]),
    [3334, 6667],
  );
  assert.deepEqual(
    calculate({ mode: "equal", names: ["Asha", "Dev"] }, 602).map((row) => cents(row.amount)),
    [201, 200],
  );
});

test("net settlements offset opposite shares, then apply partial receipts oldest first", () => {
  const claims = [
    { id: "1", person: "Ana", remaining: 100.05, receivable: true },
    { id: "2", person: " ANA ", remaining: 50, receivable: true },
    { id: "3", person: "ana", remaining: 120, receivable: false },
    { id: "4", person: "Ana", remaining: 0, receivable: false },
  ];
  assert.deepEqual(balances(claims), [{ person: "Ana", count: 3, net: 3005 }]);
  assert.deepEqual(allocateNet(claims, true, 0.01), { 1: "100.05", 2: "19.96", 3: "120" });
  assert.deepEqual(allocateNet(claims, true, 30.05), { 1: "100.05", 2: "50", 3: "120" });
  assert.deepEqual(allocateNet(claims.slice(1), false, 70), { 2: "50", 3: "120" });
  assert.deepEqual(allocateNet(claims, true, 0), {});
});

test("UPI handoff encodes the payee and rejects query parameters, zero and fractional paise", () => {
  assert.equal(upiLink(" me@bank ", "A & B", 5015), "upi://pay?pa=me%40bank&pn=A%20%26%20B&am=50.15&cu=INR");
  for (const id of ["", "me@bank?am=40", "a@b&cu=USD", "a@b@c", "a @b"])
    assert.equal(upiLink(id, "A", 500), null);
  for (const n of [0, -1, 0.5, Infinity]) assert.equal(upiLink("a@b", "A", n), null);
});

test("pace includes idle days, clamps comparisons, and avoids false peaks after refunds", () => {
  const points = (values) => values.map((amount, index) => ({ amount, date: String(index) }));
  const days = points([20, 20, 20, 20, 20, -900, 20, 30]);
  const result = spendingPace(days, 7, points([20, 20, 20, 20, 20, -900, 20]));
  assert.equal(result.delta, 0);
  assert.equal(result.high, undefined);
  const sparse = spendingPace(points([0, 0, 0, 0, 0, 0, 70]), 7, []);
  assert.equal(sparse.high.date, "6");
  assert.equal(sparse.mean, 1000);
  assert.equal(sparse.delta, null);
  assert.equal(spendingPace(points([100, 0]), 2).high, undefined);
});

test("dashboard preferences only accept supported options", () => {
  assert.deepEqual(overviewSettings("broken"), { accent: "orange", hidden: [] });
  assert.deepEqual(overviewSettings('{"accent":"teal","hidden":["pace","invalid","pace"]}'), {
    accent: "teal",
    hidden: ["pace"],
  });
});
