import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { pathToFileURL } from "node:url";
import XLSX from "xlsx-populate";
import * as Sheet from "@e965/xlsx";
import { readFileSync } from "node:fs";

// Exercise the actual production bundle, including browser-only decryption.
const file = readdirSync("dist/assets").find((f) => /^statement.worker-.*\.js$/.test(f));
assert.ok(file, "Build the Cloudflare frontend before running this test");
const url = pathToFileURL("dist/assets/" + file);
async function parse(source, bytes, password = "", through) {
  const worker = new Worker(
    `
   const {parentPort}=require("node:worker_threads");
   globalThis.self=globalThis;
   globalThis.postMessage=v=>parentPort.postMessage(v);
   import(${JSON.stringify(url.href)}).then(()=>parentPort.on("message",data=>self.onmessage({data})));
 `,
    { eval: true },
  );
  try {
    return await new Promise((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.postMessage({ source, file: new Blob([bytes]), password, through });
    });
  } finally {
    await worker.terminate();
  }
}
test("CSV preserves paise and HDFC preserves the statement date", async () => {
  const parsed = await parse(
    "GPAY",
    "Date,Description,Amount,Type,Reference\n2026-08-29,Bakery,127.50,DEBIT,001\n",
  );
  assert.equal(parsed.rows[0].amount, 127.5);
  assert.equal(parsed.rows[0].reference, "001");
  const book = Sheet.utils.book_new();
  Sheet.utils.book_append_sheet(
    book,
    Sheet.utils.aoa_to_sheet([
      ["Date", "Narration", "Ref", "Value", "Withdrawal", "Deposit", "Balance"],
      ["01/09/26", "Tea shop", "a", "", 50, null, 500],
    ]),
    "Sheet",
  );
  const hdfc = await parse("HDFC", Sheet.write(book, { type: "buffer", bookType: "xls" }));
  assert.equal(hdfc.rows[0].date, "2026-09-01");
});
test("manual UPI template keeps app labels and works without an App column", async () => {
  const result = await parse("UPI", readFileSync("public/upi.csv"));
  assert.deepEqual(result.rows.map((row) => row.app), ["Samsung Wallet", "Google Pay"]);
  const old = await parse("UPI", "Date,Description,Amount,Type,Reference\n2026-08-29,Cafe,50,DEBIT,001\n");
  assert.equal(old.rows[0].app, "");
  assert.equal(old.rows[0].reference, "001");
});
test("protected SBI file stays readable in the browser bundle", async () => {
  const book = await XLSX.fromBlankAsync();
  book
    .sheet(0)
    .cell("A1")
    .value([
      ["Date", "Details", "Ref", "Debit", "Credit", "Balance"],
      ["01/04/2026", "ATM Withdrawal", "A", 2000, null, 5000],
    ]);
  const bytes = await book.outputAsync({ password: "test-only" });
  const result = await parse("SBI", bytes, "test-only", "2026-04-30");
  assert.equal(result.opening, "7000.00");
  assert.equal(result.openedOn, "2026-04-01");
  assert.equal(result.rows?.[0]?.amount, 2000, result.error);
  assert.ok((await parse("SBI", bytes, "wrong")).error);
});

function statement(rows, before = [], after = []) {
  const book = Sheet.utils.book_new();
  Sheet.utils.book_append_sheet(book, Sheet.utils.aoa_to_sheet([
    ...before,
    ["Date", "Narration", "Ref", "Value", "Withdrawal", "Deposit", "Closing Balance"],
    ...rows, ...after,
  ]), "Sheet");
  return parse("HDFC", Sheet.write(book, { type: "buffer", bookType: "xls" }), "", "2026-12-25");
}

test("reverse the first posting in either same-day order, down to the paise", async () => {
  const newest = ["01/12/26", "Bus", "b", "", 18, null, 982.08];
  const older = ["01/12/26", "Bakery", "a", "", 25, null, "1,000.08"];
  for (const rows of [[newest, older], [older, newest]]) {
    const result = await statement(rows);
    assert.equal(result.opening, "1025.08");
    assert.equal(result.openedOn, "2026-12-01");
    assert.equal(result.rows.length, 2);
  }
  const shuffled = await statement([newest, ["01/12/26", "Refund", "c", "", null, 12.92, 995], older]);
  assert.equal(shuffled.opening, "1025.08");
  const credit = ["12/12/26", "Deposit", "a", "", null, 10.07, 10.03];
  const later = ["13/12/26", "Bus", "b", "", 0.03, null, 10];
  for (const rows of [[later, credit], [credit, later]]) {
    const result = await statement(rows);
    assert.equal(result.openedOn, "2026-12-12");
    assert.equal(result.opening, "-0.04");
  }
});

test("use labelled opening figures, including zero and a summary below the table", async () => {
  const rows = [["09/12/26", "Cafe", "c", "", 20]];
  const result = await statement(rows, [["Statement Period: 04/12/26 to 25/12/26"], ["Opening Balance", 0]]);
  assert.equal(result.opening, "0.00");
  assert.equal(result.openedOn, "2026-12-04");
  const summary = await statement(rows, [], [["***"], ["Opening Balance", "Closing Balance"], ["1,234.56", 1214.56]]);
  assert.equal(summary.opening, "1234.56");
  assert.equal(summary.openedOn, "2026-12-09");
  const before = await statement([["Opening Balance", "12.50 DR"], ...rows]);
  assert.equal(before.opening, "-12.50");
  const inline = await statement(rows, [["Opening Balance as on 07/12/26: -1,200.01"]]);
  assert.equal(inline.opening, "-1200.01");
  assert.equal(inline.openedOn, "2026-12-07");
});

test("only include this month through today and ignore an earlier period's opening", async () => {
  const prior = ["30/11/26", "Old", "a", "", 1, null, 10];
  const result = await statement([
    ["26/12/26", "Future", "c", "", 5, null, 2],
    ["05/12/26", "Lunch", "b", "", 3, null, 7],
    prior,
  ], [["Opening Balance", 11]]);
  assert.equal(result.opening, "10.00");
  assert.equal(result.openedOn, "2026-12-05");
  assert.equal(result.omitted, 2);
  assert.deepEqual(result.rows.map((r) => r.description), ["Lunch"]);
  assert.match((await statement([prior])).error, /this month/);
});

test("ambiguous cycles, missing balances and inconsistent data require manual entry", async () => {
  const debit = ["07/12/26", "Bus", "a", "", 5, null, 10];
  const credit = ["07/12/26", "Refund", "b", "", null, 5, 15];
  assert.equal((await statement([debit, credit])).opening, null);
  const repeated = await statement([debit, [...debit.slice(0,6), 5]]);
  assert.equal(repeated.opening, null);
  assert.ok(repeated.rows.every(r => r.balance == null));
  assert.equal((await statement([credit, debit], [["Opening Balance", 15]])).opening, "15.00");
  assert.equal((await statement([debit], [["Opening Balance", 11]])).opening, null);
  assert.equal((await statement([debit], [["Opening Balance", 15]], [["Opening Balance", 10]])).opening, null);
  const disconnected = await statement([debit, ["07/12/26", "Extra", "c", "", 1, null, 99], ["07/12/26", "Return", "d", "", null, 1, 100]]);
  assert.equal(disconnected.opening, null);
  assert.equal((await statement([debit.slice(0, 6)])).opening, null);
  assert.equal((await statement([debit, ["08/12/26", "Tea", "c", "", 3, null, 1]])).opening, null);
  assert.match((await statement([["31/02/26", "Tea", "a", "", 2, null, 1]])).error, /row/);
});

test("overdraft, missing and zero balances stay distinct", async () => {
  const book = Sheet.utils.book_new();
  Sheet.utils.book_append_sheet(book, Sheet.utils.aoa_to_sheet([
    ["Date", "Details", "Ref", "Debit", "Credit", "Balance"],
    ["01/04/2026", "Tea", "a", 10, null, "10.00 Dr."],
    ["02/04/2026", "Credit", "b", null, 10, 0],
    ["03/04/2026", "Tea", "c", 10, null, "-"],
  ]), "Sheet");
  const result = await parse("SBI", Sheet.write(book, { type: "buffer", bookType: "xlsx" }));
  assert.deepEqual(result.rows.map(row => row.balance), [-10, 0, undefined]);
});
