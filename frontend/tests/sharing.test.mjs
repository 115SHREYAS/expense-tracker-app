import { test } from "node:test";
import assert from "node:assert/strict";
import { calculate, cents } from "../src/lib/shares.ts";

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
