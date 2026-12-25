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
async function parse(source, bytes, password = "") {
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
      worker.postMessage({ source, file: new Blob([bytes]), password });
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
  const result = await parse("SBI", bytes, "test-only");
  assert.equal(result.rows?.[0]?.amount, 2000, result.error);
  assert.ok((await parse("SBI", bytes, "wrong")).error);
});
