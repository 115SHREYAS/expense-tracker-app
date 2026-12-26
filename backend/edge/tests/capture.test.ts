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
