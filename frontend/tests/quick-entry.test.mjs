import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateAmount, preferences, shortcuts } from "../src/lib/quickEntry.ts";

test("calculator respects precedence and rounds only the final result to the nearest paise", () => {
  for (const [expression, expected] of [
    ["120 + 25 × 2", 170],
    ["100/3", 33.33],
    ["1÷3×3", 1],
    ["0.01 / 2", 0.01],
    [".1+.2", 0.3],
    ["10−2*3+1", 5],
    ["50/4/2", 6.25],
    ["999999999999.99", 999999999999.99],
  ])
    assert.equal(evaluateAmount(expression).amount, expected, expression);
});

test("incomplete, nonpositive, unsupported and out-of-range amounts cannot be saved", () => {
  for (const expression of [
    "",
    "150+",
    "1-1",
    "1−2",
    "1e2",
    "1/0",
    "0.001",
    "0.01/3",
    "1000000000000",
    "1++2",
    "1 2",
    "alert(1)",
    "1+".repeat(40) + "2",
  ]) {
    assert.equal(evaluateAmount(expression).amount, 0, expression);
    assert.ok(evaluateAmount(expression).error);
  }
});

test("invalid defaults are ignored and category shortcuts use distinct, available choices", () => {
  const valid = { account: "a", method: "CARD", recent: ["missing", "b", "b", "c"] };
  const get = (raw) => preferences(raw, [{ id: "a" }], { CARD: "Card" });
  const stored = get(JSON.stringify(valid));
  assert.deepEqual(stored, { ...valid, enabled: true });
  assert.equal(get("{").method, "");
  assert.equal(get(JSON.stringify({ ...valid, account: "gone" })).account, "");
  assert.equal(get(JSON.stringify({ ...valid, method: "toString" })).method, "");
  assert.equal(get(JSON.stringify({ ...valid, enabled: false })).method, "");
  const cats = ["a", "b", "c", "d", "e"].map((id) => ({ id, name: id, icon: "home" }));
  assert.deepEqual(
    shortcuts(cats, stored.recent).map((c) => c.id),
    ["b", "c", "a", "d"],
  );
});
