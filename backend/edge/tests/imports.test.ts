import { test } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { database } from "./database";
import { createApp } from "../app";
import { fixtureUser } from "./fixture-user";
import { today } from "../../src/services/domain";

test("bank setup stages chunks before creating an account and commits once", async () => {
  const { db, close } = await database();
  try {
    await db.prepare("INSERT INTO users(id,email) VALUES('me','a@test'),('other','b@test')").run();
    const origin = "https://expenses.example.com";
    const api = supertest(createApp({ db, origin, auth: fixtureUser, limit: async () => true }));
    const auth = { origin, "X-Test-User": "me" };
    const post = (url: string, body: object, owner = "me") =>
      api
        .post("/api/imports" + url)
        .set({ origin, "X-Test-User": owner })
        .send(body);
    const ledger = async () => (await api.get("/api/ledger").set(auth).expect(200)).body.accounts;
    const start = (source: string) => post("", { source, newAccount: true, total: 2 });
    await start("UPI").expect(400);
    const { batch } = (await start("SBI").expect(200)).body;
    const date = today().slice(0, 7) + "-01";
    const rows = [
      { date, description: "Bus", reference: "A", amount: 18, type: "DEBIT", balance: 982.08 },
      { date, description: "Bakery", reference: "B", amount: 25, type: "DEBIT", balance: 1000.08 },
    ];
    const account = { name: "Savings", opening: "1025.08", openedOn: date };
    const url = "/" + batch + "/commit";
    const send = (offset: number) => post("/" + batch + "/rows", { offset, rows: [rows[offset]] });
    await send(0).expect(200);
    await send(0).expect(200);
    await post(url, account).expect(409);
    assert.equal((await send(1).expect(200)).body.imported, 1);
    await post(url, account, "other").expect(404);
    await post(url, { ...account, opening: "0.005" }).expect(400);
    assert.equal((await ledger()).length, 0);
    await post(url, account).expect(200);
    await post(url, account).expect(200);
    const accounts = await ledger();
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].balance, 982.08);
    assert.equal(accounts[0].ranges.length, 1);
    assert.equal(accounts[0].ranges[0].balance, 982.08);
    assert.equal(accounts[0].ranges[0].opening, 1025.08);
    assert.equal(accounts[0].verified, null);
    assert.equal(await db.prepare("SELECT count(*) n FROM transactions").first("n"), 2);
    assert.equal(await db.prepare("SELECT count(*) n FROM import_chunks").first("n"), 0);
    const repeat = (await post("", { source: "SBI", total: 2, accountId: accounts[0].id }).expect(200)).body;
    assert.equal(
      (await post("/" + repeat.batch + "/rows", { offset: 0, rows }).expect(200)).body.duplicates,
      2,
    );
    const second = (await start("HDFC").expect(200)).body.batch;
    await post("/" + second + "/rows", { offset: 0, rows: [rows[0], rows[0]] })
      .expect(200)
      .expect(({ body }) => assert.equal(body.possible, 1));
    await post("/" + second + "/commit", account).expect(409);
    assert.equal((await ledger()).length, 1);
    await post("/" + second + "/commit", { ...account, name: "Other", opening: "50" }).expect(200);
    assert.equal((await ledger()).find((a: { name: string }) => a.name === "Other").balance, 32);
    const outside = (await start("SBI").expect(200)).body.batch;
    await post("/" + outside + "/rows", {
      offset: 0, rows: [{ ...rows[0], date: "2000-01-01" }, rows[1]],
    }).expect(200);
    await post("/" + outside + "/commit", { ...account, name: "Third" }).expect(400);
    assert.equal((await ledger()).length, 2);
  } finally {
    await close();
  }
});

test("preview is private, atomic, retryable and reconciles bank and Google Pay rows", async () => {
  const { db, close } = await database();
  try {
    await db.prepare("INSERT INTO users(id,email) VALUES('me','a@test'),('other','b@test')").run();
    await db.prepare("INSERT INTO accounts(id,name,type,userId) VALUES('bank','Bank','BANK','me')").run();
    const origin = "https://expenses.example.com";
    const api = supertest(
      createApp({
        db,
        origin,
        auth: fixtureUser,
        limit: async () => true,
      }),
    );
    const auth = { origin, "X-Test-User": "a" };
    const post = (url: string, body: object = {}) =>
      api
        .post("/api/imports" + url)
        .set(auth)
        .send(body);
    const summary = async () => (await api.get("/api/analytics/summary").set(auth).expect(200)).body;
    const start = async (source = "HDFC", total = 1) =>
      (await post("", { source, total, accountId: "bank" }).expect(200)).body.batch;
    const first = await start("HDFC", 2);
    const row = { description: "Cafe", amount: 50, type: "DEBIT", reference: "one", date: "2026-08-29" };
    const send = (id: string, offset = 0, data: typeof row & { balance?: number } = row) =>
      post("/" + id + "/rows", { offset, rows: [data] });
    const commit = (id: string) => post("/" + id + "/commit");
    await send(first).expect(200);
    await send(first).expect(200);
    await commit(first).expect(409);
    assert.equal((await summary()).transactionCount, 0);
    await send(first, 1, { ...row, reference: "two" }).expect(200);
    await api
      .post("/api/imports/" + first + "/commit")
      .set({ ...auth, "X-Test-User": "b" })
      .send({})
      .expect(404);
    await commit(first).expect(200);
    await commit(first).expect(200);
    assert.equal((await summary()).totalExpense, 100);
    const dup = await start();
    assert.equal((await send(dup).expect(200)).body.duplicates, 1);
    const gpay = await start("GPAY");
    assert.equal(
      (
        await send(gpay, 0, { ...row, reference: "", description: "Different", date: "2026-08-30" }).expect(
          200,
        )
      ).body.possible,
      1,
    );
    await commit(gpay).expect(200);
    await commit(dup).expect(409);
    assert.equal((await summary()).totalExpense, 100);
    assert.equal((await summary()).pending, 1);

    await db.prepare("INSERT INTO accounts(id,name,type,userId) VALUES('card','Card','CARD','me')").run();
    await post("", { source: "HDFC", total: 1, accountId: "card" }).expect(400);
    await post("", { source: "CARD", total: 1, accountId: "bank" }).expect(400);
    const upi = await start("UPI");
    const samsung = { ...row, app: "Samsung Wallet", reference: "new", description: "Lunch" };
    const preview = (await send(upi, 0, samsung).expect(200)).body;
    assert.equal(preview.possible, 1);
    assert.equal(preview.sample[0].paymentMode, "UPI");
    assert.equal(preview.sample[0].app, samsung.app);
    await commit(upi).expect(200);
    const search = async (term: string) =>
      (await api.get("/api/transactions").query({ search: term }).set(auth).expect(200)).body.transactions;
    const [copy] = await search("samsung");
    assert.equal(copy.source, "UPI_CSV");
    assert.equal(copy.kind, "PENDING");
    assert.equal((await summary()).totalExpense, 100);
    const repeat = await start("UPI");
    assert.equal((await send(repeat, 0, samsung).expect(200)).body.duplicates, 1);
    const [bank] = await search("Cafe");
    await api
      .patch("/api/transactions/" + bank.id)
      .set(auth)
      .send({ revision: bank.revision, app: "PhonePe", paymentMode: "UPI" })
      .expect(200);
    const [tagged] = await search("phonepe");
    assert.equal(tagged.id, bank.id);
    assert.equal(tagged.source, "HDFC");
    assert.equal(tagged.paymentMode, "UPI");
    assert.equal((await summary()).totalExpense, 100);

    const manual = (
      await api
        .post("/api/transactions")
        .set(auth)
        .send({
          accountId: "bank",
          date: "2026-08-30",
          amount: 900,
          type: "DEBIT",
          description: "Dinner",
          action: {
            kind: "EXPENSE",
            claims: [
              { person: "Asha", amount: 300 },
              { person: "Ravi", amount: 300 },
            ],
          },
        })
        .expect(201)
    ).body;
    const monthly = await start("HDFC", 2);
    assert.equal((await send(monthly, 0, { ...row, balance: 950 }).expect(200)).body.duplicates, 1);
    const posted = { ...row, amount: 900, date: "2026-08-31", description: "UPI/CAFE/123", reference: "123" };
    const monthlyPreview = (await send(monthly, 1, { ...posted, balance: 50 }).expect(200)).body;
    assert.equal(monthlyPreview.possible, 1);
    assert.equal(monthlyPreview.range.opening, 1000);
    assert.equal(monthlyPreview.range.balance, 50);
    await commit(monthly).expect(200);
    const [pending] = await search("UPI/CAFE");
    assert.equal(pending.kind, "PENDING");
    const path = "/api/ledger/accounts/bank";
    const account = (await api.get("/api/ledger").set(auth)).body.accounts[0];
    assert.equal(account.opening, null);
    assert.deepEqual(account.ranges, [monthlyPreview.range]);
    await api.put(path).set(auth).send({ name: "Bank", opening: 1050, openedOn: "2026-08-29" }).expect(200);
    const check = async () =>
      (
        await api
          .get(path + "/reconcile?date=2026-08-31")
          .set(auth)
          .expect(200)
      ).body;
    const before = await check();
    assert.equal(before.balance, 50);
    assert.equal(before.pending, 3); // Google Pay, Samsung and the bank copy of Dinner
    await api
      .post(path + "/reconcile")
      .set(auth)
      .send({ date: before.date, balance: 50, token: before.token })
      .expect(400);
    assert.equal((await summary()).totalExpense, 400);
    await api
      .patch("/api/transactions/" + pending.id)
      .set(auth)
      .send({ action: { kind: "MATCHED", linkedId: manual.id } })
      .expect(200);
    assert.equal((await summary()).totalExpense, 400);
    assert.equal((await check()).balance, 50);
    assert.equal((await check()).pending, 2);
    const ledger = (await api.get("/api/ledger").set(auth).expect(200)).body;
    assert.equal(ledger.toCollect, 600);
    assert.equal(ledger.accounts.find((a: { id: string }) => a.id === "bank").change, -1000);
    assert.equal((await send(await start(), 0, posted).expect(200)).body.duplicates, 1);
  } finally {
    await close();
  }
});
