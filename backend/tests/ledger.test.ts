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
test("new bank preview is private, atomic and retryable, with normal repeat-import keys", async () => {
  const userId = "onboarding";
  await db.user.create({ data: { id: userId, email: "setup@test", passwordHash: "test" } });
  const rows = [
    { date: "2026-12-01", description: "Bus", reference: "1", type: "DEBIT", amount: 18, balance: 982.08 },
    { date: "2026-12-01", description: "Bakery", reference: "2", type: "DEBIT", amount: 25, balance: 1000.08 },
  ];
  const preview = (source: string) =>
    api.post("/api/upload/account/preview").set(auth(userId)).send({ source, rows });
  await preview("CARD").expect(400);
  const { batch, imported, sample } = (await preview("HDFC").expect(200)).body;
  assert.equal(imported, 2);
  assert.equal(sample[0].description, "Bus");
  const account = { name: "Savings", opening: "1025.08", openedOn: "2026-12-01" };
  const commit = (body = account, owner = userId) =>
    api.post("/api/upload/account/" + batch + "/commit").set(auth(owner)).send(body);
  await commit(account, "other").expect(404);
  await commit({ ...account, openedOn: "2026-12-02" }).expect(400);
  assert.equal((await get("ledger", userId)).accounts.length, 0);
  assert.equal((await get("transactions", userId)).total, 0);
  await commit().expect(200);
  await commit().expect(200);
  assert.equal((await db.accountPreview.findUniqueOrThrow({ where: { id: batch } })).payload, null);
  const { accounts } = await get("ledger", userId);
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].balance, 982.08);
  assert.equal(accounts[0].ranges.length, 1);
  assert.equal(accounts[0].ranges[0].balance, 982.08);
  assert.equal(accounts[0].ranges[0].opening, 1025.08);
  assert.equal(accounts[0].verified, null);
  assert.equal((await get("transactions", userId)).total, 2);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Date", "Narration", "Ref", "Value Date", "Withdrawal", "Deposit", "Balance"],
    ...rows.map((r) => ["01/12/26", r.description, r.reference, "", r.amount, null, r.balance]),
  ]), "Sheet");
  const repeat = await api.post("/api/upload/hdfc").set(auth(userId)).field("accountId", accounts[0].id)
    .attach("file", XLSX.write(book, { type: "buffer", bookType: "xls" }), "repeat.xls").expect(200);
  assert.equal(repeat.body.duplicates, 2);
  const sbi = (await preview("SBI").expect(200)).body;
  const save = (name: string) => api.post("/api/upload/account/" + sbi.batch + "/commit")
    .set(auth(userId)).send({ ...account, name, opening: "0" });
  await save("Savings").expect(409);
  assert.equal((await get("transactions", userId)).total, 2);
  await save("Second").expect(200);
  assert.equal((await get("ledger", userId)).accounts.find((a: { name: string }) => a.name === "Second").balance, -43);

  const stale = (await preview("SBI").expect(200)).body.batch;
  await db.transaction.create({
    data: {
      userId, hash: "unassigned-payment", date: new Date("2026-12-01"), amount: 18,
      description: "Bus", type: "DEBIT", paymentMode: "BANK", kind: "EXPENSE", source: "MANUAL",
    },
  });
  const retry = () => api.post("/api/upload/account/" + stale + "/commit")
    .set(auth(userId)).send({ ...account, name: "Third" });
  await retry().expect(409);
  await db.accountPreview.update({ where: { id: stale }, data: { expiresAt: new Date(0) } });
  await retry().expect(404);
  assert.equal((await get("ledger", userId)).accounts.length, 2);
});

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

test("bank ranges survive overlapping commits without changing the opening", async () => {
  const file = (preview: boolean) => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
      ["Date", "Narration", "Ref", "Value Date", "Withdrawal", "Deposit", "Balance"],
      ["01/09/26", "Tea shop", "one", "01/09/26", 50, null, 5000],
      ["02/09/26", "Shop", "last", "02/09/26", 5000, null, 0],
    ]),"Bank");
    return api.post("/api/upload/hdfc").set(auth("importer"))
      .field("accountId","bank2").field("preview",String(preview))
      .attach("file",XLSX.write(book,{type:"buffer",bookType:"xlsx"}),"bank.xlsx").expect(200);
  };
  const bank = async () => (await get("ledger","importer")).accounts.find((a:{id:string})=>a.id==="bank2");
  const {range}=(await file(true)).body;
  assert.equal(range.opening,5050);
  assert.equal(range.balance,0);
  assert.deepEqual((await bank()).ranges,[]);
  assert.equal((await file(false)).body.duplicates,1);
  assert.equal((await file(false)).body.duplicates,2);
  assert.deepEqual((await bank()).ranges,[range]);
  assert.equal((await bank()).opening,null);
});
