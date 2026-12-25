import {scenarios} from "./scenarios";
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import Module from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../src/generated/prisma/client";
import supertest from "supertest";
import jwt from "jsonwebtoken";
import * as XLSX from "xlsx";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = randomUUID();
process.env.TZ = "Asia/Kolkata";
const pg = new PGlite();
const db = new PrismaClient({ adapter: new PrismaPGlite(pg) });
const path = require.resolve("../src/utils/prisma");
const loaded = new Module(path);
loaded.exports = { __esModule: true, default: db };
loaded.loaded = true;
require.cache[path] = loaded;
const api = supertest(require("../src/index").default);
function auth(userId = "me") {
  return { Authorization: "Bearer " + jwt.sign({ userId }, process.env.JWT_SECRET!) };
}
before(
  async () => {
    // Statements, opening balances and monthly forecasts depend on the calendar day.
    mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 23, 8) });
    for (const dir of readdirSync("prisma/migrations")
      .filter((d) => /^\d/.test(d))
      .sort()) {
      if (dir.includes("personal_ledger")) {
        await pg.exec(`INSERT INTO users (id,email,password_hash) VALUES ('old','old@test','abc');
      INSERT INTO transactions (id,user_id,date,description,amount,type,payment_mode,source,hash)
      VALUES ('historical','old','2025-11-02','Old lunch',25,'DEBIT','CASH','MANUAL','orig');`);
      }
      await pg.exec(readFileSync("prisma/migrations/" + dir + "/migration.sql", "utf8"));
    }
    await db.user.createMany({
      data: ["me", "other", "importer"].map((id) => ({ id, email: id + "@test", passwordHash: "test" })),
    });
    await db.category.createMany({ data: ["Dining", "Travel"].map((id) => ({ id, name: id })) });
    await db.account.createMany({
      data: [
        { id: "bank", type: "BANK", userId: "me", name: "Bank", opening: 10000, openedOn: new Date("2026-01-01") },
        { id: "card", type: "CARD", userId: "me", name: "Card", opening: 0, openedOn: new Date("2026-01-01") },
        { id: "cash", type: "CASH", userId: "other", name: "Wallet" },
        { id: "bank2", type: "BANK", userId: "importer", name: "Savings" },
      ],
    });
  },
  { timeout: 60000 },
);
after(async () => {
  mock.timers.reset();
  await db.$disconnect();
  await pg.close();
});

const get = async (url: string, user = "me") =>
  (
    await api
      .get("/api/" + url)
      .set(auth(user))
      .expect(200)
  ).body;
scenarios(api,auth);
const create = (over: Record<string, unknown> = {}) =>
  api
    .post("/api/transactions")
    .set(auth())
    .send({
      description: "Kaveri",
      date: "2026-11-29",
      type: "DEBIT",
      categoryId: "Dining",
      accountId: "card",
      amount: 6000,
      ...over,
    });
const patch = (id: string, data: object) =>
  api
    .patch("/api/transactions/" + id)
    .set(auth())
    .send(data);
function upload(ref: string, preview = false) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["Date", "Narration", "Ref", "Value Date", "Withdrawal", "Deposit", "Balance"],
      ["01/09/26", "Tea shop", ref, "01/09/26", 50, null, 5000],
    ]),
    "Sheet",
  );
  return api
    .post("/api/upload/hdfc")
    .set(auth("importer"))
    .field("accountId", "bank2")
    .field("preview", String(preview))
    .attach("file", XLSX.write(book, { type: "buffer", bookType: "xlsx" }), "statement.xlsx")
    .expect(200);
}
test("HDFC calendar date, repeated uploads and distinct references", async () => {
  await upload("one", true);
  assert.equal((await get("transactions", "importer")).total, 0);
  assert.equal((await upload("one")).body.imported, 1);
  assert.equal((await upload("one")).body.duplicates, 1);
  assert.equal((await upload("two")).body.imported, 1);
  assert.equal((await get("transactions?startDate=2026-09-01&endDate=2026-09-01", "importer")).total, 2);
  assert.equal((await get("analytics/over-time", "importer"))[0].date, "2026-09-01");
  assert.equal((await get("analytics/summary", "importer")).totalExpense, 100);
});

test("Google Pay template reconciles to the bank by reference without recording another expense", async () => {
  await upload("one");
  await upload("two");
  const file = Buffer.from("Date,Description,Amount,Type,Reference\n2026-08-29,Cafe,50,DEBIT,one\n");
  const result = await api
    .post("/api/upload/gpay")
    .set(auth("importer"))
    .field("accountId", "bank2")
    .attach("file", file, "gpay.csv")
    .expect(200);
  assert.equal(result.body.possible, 1);
  const { transactions } = await get("transactions?search=one", "importer");
  const source = transactions.find((t: { source: string }) => t.source === "HDFC");
  const duplicate = transactions.find((t: { source: string }) => t.source === "GPAY");
  await api
    .patch("/api/transactions/" + duplicate.id)
    .set(auth("importer"))
    .send({ action: { kind: "MATCHED", linkedId: source.id } })
    .expect(200);
  const summary = await get("analytics/summary", "importer");
  assert.equal(summary.bankChange, -100);
  assert.equal(summary.totalExpense, 100);
  const sharing = { kind: "EXPENSE", claims: [{ person: "Sana", amount: 25 }] };
  await api
    .patch("/api/transactions/" + source.id)
    .set(auth("importer"))
    .send({ action: sharing })
    .expect(200);
  const shared = await get("analytics/summary", "importer");
  assert.equal(shared.bankChange, -100);
  assert.equal(shared.totalExpense, 75);
  assert.equal((await get("ledger", "importer")).toCollect, 25);
  await api
    .patch("/api/transactions/" + source.id)
    .set(auth("importer"))
    .send({ accountId: null, action: sharing })
    .expect(409);
  await api
    .delete("/api/transactions/" + source.id)
    .set(auth("importer"))
    .expect(409);
});

test("different narrations and a one-day posting delay require confirmation, even without a UPI reference", async () => {
  const original = (await create({
    accountId: "bank", amount: 127.5, description: "UPI/28740/PAYMENT",
    action: { kind: "EXPENSE", claims: [{ person: "Ravi", amount: 63.75 }] },
  }).expect(201)).body;
  const file = Buffer.from("Date,Description,Amount,Type,Reference\n2026-11-28,Bakery,127.50,DEBIT,\n");
  const result = await api
    .post("/api/upload/gpay")
    .set(auth())
    .field("accountId", "bank")
    .attach("file", file, "gpay.csv")
    .expect(200);
  assert.equal(result.body.possible, 1);
  const [other] = (await get("transactions?search=Bakery")).transactions;
  assert.equal(other.kind, "PENDING");
  await patch(other.id, { action: { kind: "MATCHED", linkedId: original.id } }).expect(200);
  assert.equal((await get("transactions?search=Bakery")).transactions[0].personalAmount, 0);
  const [bill] = (await get("transactions?id=" + original.id)).transactions;
  assert.equal(bill.personalAmount, 63.75);
  assert.equal(bill.claims[0].remaining, 63.75);
});

test("manual UPI imports keep app labels and hold a subsequent bank copy out of totals", async () => {
  const userId = "upi-imports";
  await db.user.create({ data: { id: userId, email: "upi@test", passwordHash: "test" } });
  await db.account.create({ data: { id: "rupay", userId, type: "CARD", name: "RuPay" } });
  const uploadCsv = (source: string, row: string) =>
    api.post("/api/upload/" + source).set(auth(userId)).field("accountId", "rupay")
      .attach("file", Buffer.from("Date,Description,Amount,Type,Reference,App\n" + row + "\n"), "file.csv");
  const payment = "2026-09-01,Tea shop,90.50,DEBIT,001,Samsung Wallet";
  const result = (await uploadCsv("upi", payment).expect(200)).body;
  assert.equal(result.sample[0].app, "Samsung Wallet");
  assert.equal(result.sample[0].paymentMode, "UPI");
  assert.equal((await uploadCsv("upi", payment).expect(200)).body.duplicates, 1);
  const [row] = (await get("transactions?search=samsung", userId)).transactions;
  assert.equal(row.source, "UPI_CSV");
  assert.equal(row.reference, "001");
  const bank = (await uploadCsv("card", "2026-09-02,UPI/TEA,90.50,DEBIT,,").expect(200)).body;
  assert.equal(bank.possible, 1);
  assert.equal(bank.sample[0].paymentMode, "UPI");
  await api.patch("/api/transactions/" + row.id).set(auth(userId))
    .send({ app: "PhonePe", revision: row.revision }).expect(200);
  assert.equal((await get("transactions?search=phonepe", userId)).transactions[0].id, row.id);
  assert.equal((await get("transactions", userId)).total, 2);
});

test("SBI cash withdrawal and subsequent spending change accounts once", async () => {
  await db.account.create({
    data: {
      userId: "importer",
      type: "CASH",
      id: "notes",
      name: "Cash",
      opening: 0,
      openedOn: new Date("2026-01-01"),
    },
  });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["Date", "Details", "Ref", "Debit", "Credit", "Balance"],
      ["01/04/2026", "ATM Withdrawal", "S1", 2000, null, 5000],
    ]),
    "Sheet",
  );
  await api
    .post("/api/upload/sbi")
    .set(auth("importer"))
    .field("accountId", "bank2")
    .attach("file", XLSX.write(book, { type: "buffer", bookType: "xlsx" }), "sbi.xlsx")
    .expect(200);
  const { transactions } = await get("transactions?search=ATM", "importer");
  assert.equal(transactions[0].date.slice(0, 10), "2026-04-01");
  await api
    .patch("/api/transactions/" + transactions[0].id)
    .set(auth("importer"))
    .send({ action: { kind: "TRANSFER", counterId: "notes" } })
    .expect(200);
  await api
    .post("/api/transactions")
    .set(auth("importer"))
    .send({
      description: "Ride",
      amount: 150,
      accountId: "notes",
      type: "DEBIT",
      paymentMode: "CASH",
      date: "2026-04-02",
    })
    .expect(201);
  const summary = await get("analytics/summary?startDate=2026-04-01&endDate=2026-04-30", "importer");
  assert.equal(summary.totalExpense, 150);
  assert.equal(
    (await get("ledger", "importer")).accounts.find((a: { id: string }) => a.id === "notes").balance,
    1850,
  );
});
