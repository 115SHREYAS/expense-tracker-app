import { test } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { database } from "./database";
import { createApp } from "../app";
import { fixtureUser } from "./fixture-user";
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
    const send = (id: string, offset = 0, data = row) => post("/" + id + "/rows", { offset, rows: [data] });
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
      (await send(gpay, 0, { ...row, reference: "", description: "Different", date: "2026-08-30" }).expect(200))
        .body.possible,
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
    assert.equal((await send(monthly).expect(200)).body.duplicates, 1);
    const posted = { ...row, amount: 900, date: "2026-08-31", description: "UPI/CAFE/123", reference: "123" };
    assert.equal((await send(monthly, 1, posted).expect(200)).body.possible, 1);
    await commit(monthly).expect(200);
    const [pending] = await search("UPI/CAFE");
    assert.equal(pending.kind, "PENDING");
    assert.equal((await summary()).totalExpense, 400);
    await api
      .patch("/api/transactions/" + pending.id)
      .set(auth)
      .send({ action: { kind: "MATCHED", linkedId: manual.id } })
      .expect(200);
    assert.equal((await summary()).totalExpense, 400);
    const ledger = (await api.get("/api/ledger").set(auth).expect(200)).body;
    assert.equal(ledger.toCollect, 600);
    assert.equal(ledger.accounts.find((a: { id: string }) => a.id === "bank").change, -1000);
    assert.equal((await send(await start(), 0, posted).expect(200)).body.duplicates, 1);
  } finally {
    await close();
  }
});
