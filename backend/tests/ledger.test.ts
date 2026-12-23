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
test("upgrade preserves old payments and restricts account ownership", async () => {
  assert.equal((await get("analytics/summary", "old")).totalExpense, 25);
  await create({ accountId: "cash" }).expect(400);
  await create({ amount: "1.005" }).expect(400);
  await create({ date: "2026-02-29" }).expect(400);
});
test("dinner, partial payments, card payoff, settlement undo, exact currency and retry", async () => {
  const bill = (await create({ requestId: "dinner" }).expect(201)).body;
  assert.equal((await create({ requestId: "dinner" }).expect(201)).body.id, bill.id);
  const action = {
    kind: "EXPENSE",
    claims: ["A", "B", "C", "D", "E"].map((person) => ({ person, amount: 1000 })),
    externalBill: "Trip 1",
  };
  const shared = (await patch(bill.id, { action, revision: bill.revision }).expect(200)).body;
  assert.equal(shared.personalAmount, 1000);
  await patch(bill.id, { action, revision: bill.revision }).expect(409);
  await api
    .post("/api/budgets")
    .set(auth())
    .send({ month: 11, year: 2026, amount: 3000, categoryId: "Dining" })
    .expect(201);
  assert.equal((await get("budgets?year=2026&month=11")).budgets[0].spent, 1000);
  assert.equal((await get("ledger")).toCollect, 5000);
  const payments = [];
  for (const [i, c] of shared.claims.entries()) {
    const row = (
      await create({
        description: "Repayment",
        date: i < 3 ? "2026-11-30" : "2026-12-02",
        accountId: "bank",
        type: "CREDIT",
        amount: 1000,
      }).expect(201)
    ).body;
    const receipt = { kind: "SETTLEMENT", allocations: [{ claimId: c.id, amount: 1000 }] };
    await patch(row.id, { action: receipt }).expect(200);
    payments.push(row);
    await create({ accountId: "bank", type: "CREDIT", amount: 1000, action: receipt }).expect(409);
  }
  await api
    .post("/api/ledger/statements")
    .set(auth())
    .send({ accountId: "card", closing: "2026-12-01", due: "2026-12-20", total: 6000, minimum: 300 })
    .expect(200);
  await create({ date: "2026-12-15", accountId: "bank", action: { kind: "TRANSFER", counterId: "card" } }).expect(
    201,
  );
  const state = await get("ledger");
  assert.equal(state.toCollect, 0);
  assert.equal(state.accounts[0].balance, 9000);
  assert.equal(state.accounts[1].statements[0].remaining, 0);
  const summary = await get("analytics/summary");
  assert.deepEqual([summary.totalExpense, summary.totalIncome, summary.bankChange], [1000, 0, -1000]);
  assert.equal((await get("analytics/summary?startDate=2026-12-01")).totalExpense, 0);
  await patch(payments[0].id, { undo: true }).expect(200);
  assert.equal((await get("ledger")).toCollect, 1000);
  const corrected = await patch(bill.id, { action, categoryId: "Travel" }).expect(200);
  assert.deepEqual(
    corrected.body.claims.map((c: { id: string }) => c.id),
    shared.claims.map((c: { id: string }) => c.id),
  );
  assert.equal((await get("ledger")).toCollect, 1000);
  await patch(bill.id, { action: { ...action, claims: action.claims.slice(1) } }).expect(409);
  await patch(bill.id, { action: { kind: "EXPENSE", claims: [] } }).expect(409);
});
test("category filters and CSV include the allocated amount and undo restores category", async () => {
  const t = (await create({ amount: 100, date: "2026-06-01" }).expect(201)).body;
  const route = "/api/transactions/" + t.id + "/split";
  await api
    .post(route)
    .set(auth())
    .send({
      splits: [
        { categoryId: "Travel", amount: 40.01 },
        { categoryId: "Dining", amount: 59.99 },
      ],
    })
    .expect(200);
  const filter = "?category=Travel&startDate=2026-06-01&endDate=2026-06-01";
  assert.equal((await get("transactions" + filter)).total, 1);
  const csv = await api
    .get("/api/transactions/export" + filter + "&basis=personal")
    .set(auth())
    .expect(200);
  assert.match(csv.text, /40\.01/);
  assert.doesNotMatch(csv.text, /59\.99/);
  assert.equal((await api.delete(route).set(auth()).expect(200)).body.category.id, "Dining");
});
test("UPI receipt can settle a net of opposite claims and a refund reduces spending", async () => {
  const a = (
    await create({ amount: 2000, action: { kind: "EXPENSE", claims: [{ person: "X", amount: 1000 }] } }).expect(
      201,
    )
  ).body;
  const b = (await create({ amount: 400, action: { kind: "FRIEND", person: "X" } }).expect(201)).body;
  assert.equal(b.accountId, null);
  const p = await create({
    type: "CREDIT",
    amount: 600,
    action: {
      kind: "SETTLEMENT",
      allocations: [
        { claimId: a.claims[0].id, amount: 1000 },
        { claimId: b.claims[0].id, amount: 400 },
      ],
    },
  }).expect(201);
  assert.equal(p.body.income, 0);
  const refund = await create({
    type: "CREDIT",
    amount: 600,
    action: { kind: "REFUND", linkedId: a.id, claims: [{ person: "X", amount: 300 }] },
  }).expect(201);
  assert.equal(refund.body.personalAmount, -300);
  await create({ type: "CREDIT", amount: 800, action: { kind: "REFUND", linkedId: a.id } }).expect(400);
});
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

test("pair imported card payoff, one bank movement, undo and isolation", async () => {
  const bank = (await create({ date: "2026-05-07", accountId: "bank", amount: 1700 })).body;
  const credit = (
    await create({
      date: "2026-05-07",
      accountId: "card",
      amount: 1700,
      type: "CREDIT",
      action: { kind: "REVIEW" },
    })
  ).body;
  const action = { kind: "TRANSFER", counterId: "card", pairId: credit.id };
  await patch(bank.id, { action }).expect(200);
  const totals = await get("analytics/summary?startDate=2026-05-01&endDate=2026-05-31");
  assert.deepEqual([totals.bankChange, totals.totalIncome, totals.totalExpense], [-1700, 0, 0]);
  assert.equal((await get("transactions?id=" + credit.id)).transactions[0].kind, "MATCHED");
  await patch(bank.id, { undo: true }).expect(409);
  await patch(credit.id, { undo: true }).expect(200);
  await patch(bank.id, { undo: true }).expect(200);
  await api
    .patch("/api/transactions/" + bank.id)
    .set(auth("other"))
    .send({ action })
    .expect(404);
});

test("partial receipt and subsequent overpayment are atomic", async () => {
  const bill = (
    await create({ amount: 1000, action: { kind: "EXPENSE", claims: [{ person: "Maya", amount: 800 }] } })
  ).body;
  const claimId = bill.claims[0].id;
  const settle = (amount: number) =>
    create({
      type: "CREDIT",
      amount,
      accountId: "bank",
      action: { kind: "SETTLEMENT", allocations: [{ claimId, amount }] },
    });
  await settle(300.29).expect(201);
  await settle(500).expect(409);
  assert.equal((await get("transactions?id=" + bill.id)).transactions[0].claims[0].remaining, 499.71);
  await settle(499.71).expect(201);
  assert.equal((await get("transactions?id=" + bill.id)).transactions[0].claims[0].remaining, 0);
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
  const original = (await create({ accountId: "bank", amount: 127.5, description: "UPI/28740/PAYMENT" })).body;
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
});

test("merchant suggestions, categories and goals belong to their owner", async () => {
  const category = (await api.post("/api/categories").set(auth()).send({ name: "Coffee shops" }).expect(201)).body;
  assert.ok(!(await get("categories", "other")).some((c: { id: string }) => c.id === category.id));
  const merchant = (await create({ description: "Azalea Cafe" })).body;
  await patch(merchant.id, { categoryId: category.id, learn: true }).expect(200);
  const row = { date: "2026-08-01", description: "Azalea Cafe", amount: 75, type: "DEBIT" };
  assert.equal((await api.post("/api/transactions").set(auth()).send(row)).body.categoryId, category.id);
  assert.equal((await api.post("/api/transactions").set(auth("other")).send(row)).body.categoryId, null);
  const goal = (
    await api.post("/api/goals").set(auth()).send({ name: "Reserve", targetAmount: 15000 }).expect(201)
  ).body;
  const transfer = await create({
    amount: 100.55,
    accountId: "bank",
    action: { kind: "TRANSFER", counterId: "card", goalId: goal.id },
  }).expect(201);
  assert.equal((await get("goals")).goals[0].savedAmount, 100.55);
  await patch(transfer.body.id, { undo: true }).expect(200);
  assert.equal((await get("goals")).goals[0].savedAmount, 0);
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

test("a recurring forecast only affects spending when an actual payment is linked", async () => {
  const { today } = await import("../src/services/ledger");
  const start = today().slice(0, 7) + "-01";
  const schedule = (
    await api
      .post("/api/ledger/schedules")
      .set(auth("other"))
      .send({ name: "Internet", amount: 499, start, months: 2 })
      .expect(201)
  ).body;
  const before = await get("analytics/summary", "other");
  assert.equal((await get("ledger", "other")).schedules[0].next.slice(0, 10), start);
  const payment = await api
    .post("/api/transactions")
    .set(auth("other"))
    .send({ description: "Internet", amount: 499, type: "DEBIT", date: start })
    .expect(201);
  await api
    .patch("/api/transactions/" + payment.body.id)
    .set(auth("other"))
    .send({ scheduleId: schedule.id })
    .expect(200);
  assert.equal((await get("analytics/summary", "other")).totalExpense - before.totalExpense, 499);
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  assert.equal((await get("ledger", "other")).schedules[0].next, next.toISOString());
});
