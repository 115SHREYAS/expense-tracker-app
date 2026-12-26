import { test } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { database } from "./database";
import { createApp } from "../app";
import { fixtureUser } from "./fixture-user";
import { today } from "../../src/services/domain";

async function setup(t: import("node:test").TestContext) {
  const { db, close } = await database();
  t.after(close);
  await db.prepare("INSERT INTO users(id,email) VALUES('me','a@test'),('other','b@test')").run();
  await db
    .prepare(
      "INSERT INTO accounts(id,name,type,userId) VALUES('bank','Bank','BANK','me'),('alt','Alt','BANK','me'),('else','Bank','BANK','other')",
    )
    .run();
  const origin = "https://expenses.example.com";
  const api = supertest(createApp({ db, origin, auth: fixtureUser, limit: async () => true }));
  const post = (url: string, body: object, owner = "me") =>
    api
      .post("/api/" + url)
      .set({ origin, "X-Test-User": owner })
      .send(body);
  const row = {
    date: today(),
    description: "Kaveri Restaurant",
    amount: 600,
    type: "DEBIT",
    reference: "00075918",
  };
  const pay = (change: object = {}, owner = "me") =>
    post(
      "transactions",
      {
        ...row,
        accountId: "bank",
        paymentMode: "UPI",
        app: "Samsung Wallet",
        requestId: crypto.randomUUID(),
        ...change,
      },
      owner,
    );
  return { db, post, pay, row };
}

test("two request IDs for one reliable payment return the original split", async (t) => {
  const { db, pay } = await setup(t);
  const first = (
    await pay({
      action: { kind: "EXPENSE", claims: [{ person: "Asha", amount: 300 }] },
    }).expect(201)
  ).body;
  const second = (await pay({ description: "UPI Kaveri" }).expect(201)).body;
  assert.equal(second.id, first.id);
  assert.deepEqual(second.claims, first.claims);
  assert.equal(await db.prepare("SELECT count(*) FROM transactions").first("count(*)"), 1);
});

test("concurrent phones, replay, weak evidence, distinct purchases and owners", async (t) => {
  const { db, pay } = await setup(t);
  const requestId = crypto.randomUUID();
  const [a, b] = await Promise.all([pay({ requestId }).expect(201), pay().expect(201)]);
  assert.equal(a.body.id, b.body.id);
  assert.equal((await pay({ requestId }).expect(201)).body.id, a.body.id);
  await pay({ captured: true, reference: null }).expect(422);
  await pay({ captured: true, amount: 601 }).expect(422);
  await pay({ reference: "00075919" }).expect(201);
  await pay({ accountId: "alt" }).expect(201);
  await pay({ type: "CREDIT" }).expect(201);
  await pay({ requestId, accountId: "else" }, "other").expect(201);
  assert.equal(await db.prepare("SELECT count(*) FROM transactions").first("count(*)"), 5);
});

test("statement first, import race and repeated web preview count each payment once", async (t) => {
  const { db, post, pay, row } = await setup(t);
  async function preview(reference: string) {
    const { batch } = (
      await post("imports", {
        accountId: "bank",
        source: "HDFC",
        total: 1,
      }).expect(200)
    ).body;
    const data = (
      await post("imports/" + batch + "/rows", {
        offset: 0,
        rows: [{ ...row, reference }],
      }).expect(200)
    ).body;
    return { data, commit: () => post("imports/" + batch + "/commit", {}) };
  }
  await (await preview("demo-001")).commit().expect(200);
  const first = (await pay({ reference: "DEMO-001", captured: true }).expect(201)).body;
  assert.equal(first.source, "HDFC");
  const pending = await preview("00075918");
  const [result, phone] = await Promise.all([pending.commit(), pay({ captured: true }).expect(201)]);
  assert.ok([200, 409].includes(result.status));
  const later = await preview("00075918");
  assert.equal(later.data.duplicates, 1);
  await later.commit().expect(200);
  assert.equal((await pay().expect(201)).body.id, phone.body.id);
  assert.equal(await db.prepare("SELECT count(*) FROM transactions").first("count(*)"), 2);
});

test("later statements and device retries leave claims and partial repayments intact", async (t) => {
  const { db, pay, post, row } = await setup(t);
  const bill = (
    await pay({
      captured: true,
      action: {
        kind: "EXPENSE",
        claims: [{ person: "Asha", amount: 300 }],
      },
    }).expect(201)
  ).body;
  const credit = { ...row, type: "CREDIT", amount: 100, reference: "DEMO-002", description: "Asha" };
  await pay({ ...credit, captured: true }).expect(422);
  const receipt = {
    ...credit,
    captured: true,
    action: {
      kind: "SETTLEMENT",
      allocations: [{ claimId: bill.claims[0].id, amount: 100 }],
    },
  };
  const payment = (await pay(receipt).expect(201)).body;
  assert.equal((await pay(receipt).expect(201)).body.id, payment.id);
  const { batch } = (await post("imports", { accountId: "bank", source: "HDFC", total: 2 }).expect(200)).body;
  const result = (await post("imports/" + batch + "/rows", { offset: 0, rows: [row, credit] }).expect(200))
    .body;
  assert.equal(result.duplicates, 2);
  await post("imports/" + batch + "/commit", {}).expect(200);
  const replay = (await pay().expect(201)).body;
  assert.equal(replay.id, bill.id);
  assert.equal(replay.claims[0].id, bill.claims[0].id);
  assert.equal(replay.claims[0].remaining, 200);
  assert.equal(replay.personalAmount, 300);
  assert.equal(await db.prepare("SELECT sum(value) AS net FROM movements").first("net"), -50000);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM transactions").first("n"), 2);
});

test("same identity across chunks is skipped, conflicting paise are pending", async (t) => {
  const { post, row, db } = await setup(t);
  const { batch } = (await post("imports", { accountId: "bank", source: "SBI", total: 3 }).expect(200)).body;
  await post("imports/" + batch + "/rows", { offset: 0, rows: [row] }).expect(200);
  const next = await post("imports/" + batch + "/rows", {
    offset: 1,
    rows: [{ ...row, description: "UPI payment" }, { ...row, amount: 601 }],
  }).expect(200);
  assert.equal(next.body.duplicates, 1);
  assert.equal(next.body.possible, 1);
  await post("imports/" + batch + "/commit", {}).expect(200);
  assert.equal(await db.prepare("SELECT sum(value) AS net FROM movements").first("net"), -60000);
});

test("two concurrent import commits cannot post the same payment twice", async (t) => {
  const { post, row, db } = await setup(t);
  async function preview(source: string) {
    const { batch } = (await post("imports", { accountId: "bank", source, total: 1 }).expect(200)).body;
    const result = await post("imports/" + batch + "/rows", {
      offset: 0,
      rows: [{ ...row, description: source + " / Dinner" }],
    }).expect(200);
    return { duplicates: result.body.duplicates, commit: () => post("imports/" + batch + "/commit", {}) };
  }
  const bank = await preview("HDFC");
  const wallet = await preview("UPI");
  assert.equal(bank.duplicates + wallet.duplicates, 0);
  const commits = await Promise.all([bank.commit(), wallet.commit()]);
  assert.deepEqual(commits.map((r) => r.status).sort(), [200, 409]);
  const again = await preview(commits[0].status === 409 ? "HDFC" : "UPI");
  assert.equal(again.duplicates, 1);
  await again.commit().expect(200);
  assert.equal(await db.prepare("SELECT count(*) n FROM transactions").first("n"), 1);
});
