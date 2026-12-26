// Test APK only. No statements or passwords ship in the application.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Sheet from "@e965/xlsx";
import XLSX from "xlsx-populate";

const folder = process.argv[2];
mkdirSync(folder, { recursive: true });
const book = Sheet.utils.book_new();
Sheet.utils.book_append_sheet(
  book,
  Sheet.utils.aoa_to_sheet([
    ["Date", "Narration", "Ref", "Value", "Withdrawal", "Deposit", "Closing Balance"],
    ["01/04/2026", "Dinner", "00075918", "", 600.01, null, 400],
    ["02/04/2026", "Asha", "00075919", "", null, 100, 500],
  ]),
  "Sheet",
);
for (const bookType of ["xls", "xlsx"]) {
  writeFileSync(join(folder, "hdfc." + bookType), Sheet.write(book, { type: "buffer", bookType }));
}
const protectedBook = await XLSX.fromBlankAsync();
protectedBook
  .sheet(0)
  .cell("A1")
  .value([
    ["Date", "Details", "Ref", "Debit", "Credit", "Balance"],
    ["01/04/2026", "Dinner", "00075918", 600.01, null, 400],
  ]);
writeFileSync(join(folder, "sbi.xlsx"), await protectedBook.outputAsync({ password: "test-only" }));
