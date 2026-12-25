import { test } from "node:test";
import assert from "node:assert/strict";
import { bankRange } from "../src/services/reconciliation";
import { runningBalance } from "../src/parsers/base-parser";

test("bank balances distinguish blank, debit, credit and genuine zero", () => {
  assert.equal(runningBalance("-"), undefined);
  assert.equal(runningBalance(""), undefined);
  assert.equal(runningBalance("bad"), undefined);
  assert.equal(runningBalance("100,50"), undefined);
  assert.equal(runningBalance("1,20,000.01"), 120000.01);
  assert.equal(runningBalance(0), 0);
  assert.equal(runningBalance("₹1,222.45 DR"), -1222.45);
  assert.equal(runningBalance("-10"), -10);
  assert.equal(runningBalance("31.05 Cr."), 31.05);
});

test("suggestions require a complete, unambiguous bank running balance chain", () => {
  const first = {
    amount: 123,
    balance: 0,
    type: "DEBIT",
    date: "2025-08-05",
    reference: "tea",
    description: "Cafe",
  };
  const second = {
    amount: 234,
    balance: 234,
    type: "CREDIT",
    date: "2025-08-06",
    reference: "refund",
    description: "Return",
  };
  const range = bankRange("a", "SBI", [first, second]);
  assert.equal(range?.opening, 1.23);
  assert.equal(range?.balance, 2.34);
  assert.deepEqual(bankRange("a", "SBI", [second, first]), range);
  for (const source of ["CARD", "UPI", "GPAY"]) assert.equal(bankRange("a", source, [first, second]), null);
  for (const rows of [
    [first],
    [first, { ...second, balance: null }],
    [first, { ...second, balance: 235 }],
    [first, { ...second, amount: 123, balance: 123, date: first.date }],
    [first, { ...first, balance: -123 }],
    [
      { ...first, reference: "" },
      { ...first, reference: "", balance: -123 },
    ],
    [first, { ...second, date: "2025-08-04" }],
  ])
    assert.equal(bankRange("a", "HDFC", rows), null);
});
