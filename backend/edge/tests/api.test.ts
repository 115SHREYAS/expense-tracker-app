import { before, after, test, mock } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { scenarios } from "../../tests/scenarios";
import { database } from "./database";
import { createApp } from "../app";
import { fixtureUser } from "./fixture-user";

let local: Awaited<ReturnType<typeof database>>;
const origin = "https://expenses.example.com";
const api = supertest(
  createApp({
    get db() {
      return local.db;
    },
    origin,
    auth: fixtureUser,
    limit: async () => true,
  }),
);
const auth = (id = "me") => ({ "X-Test-User": id, origin });

before(async () => {
  local = await database();
  mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 23, 8) });
  const db = local.db;
  await db.batch([
    db.prepare(
      "INSERT INTO users(id,email) VALUES('me','me@test'),('other','other@test'),('old','old@test'),('importer','importer@test')",
    ),
    db.prepare("INSERT INTO categories(id,name) VALUES('Dining','Dining'),('Travel','Travel')"),
    db.prepare(
      "INSERT INTO accounts(id,userId,name,type,opening,openedOn) VALUES('bank','me','Bank','BANK',1000000,'2026-01-01'),('card','me','Card','CARD',0,'2026-01-01'),('cash','other','Cash','CASH',NULL,NULL),('bank2','importer','Savings','BANK',NULL,NULL)",
    ),
    db.prepare(
      "INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind) VALUES('historical','old','2025-11-02','Old lunch',2500,'DEBIT','CASH','MANUAL','orig','EXPENSE')",
    ),
  ]);
});
after(async () => {
  mock.timers.reset();
  await local?.close();
});
scenarios(api, auth);
test("ledger routes require a user and reject cross-origin edits", async () => {
  await api.get("/api/auth/me").expect(401);
  await api.get("/api/auth/me").set(auth("nobody")).expect(403);
  await api.post("/api/transactions").set(auth()).set("Origin", "https://bad.example").send({}).expect(403);
  await api.post("/api/auth/register").set(auth()).send({}).expect(404);
  await api
    .get("/api/auth/me")
    .set(auth())
    .expect("Cache-Control", /no-store/)
    .expect(200);
});
test("concurrent attempts to pay the last 10 paise commit only once", async () => {
  const create = (data: object) =>
    api
      .post("/api/transactions")
      .set(auth("other"))
      .send({ date: "2026-01-01", amount: 0.1, description: "Test", accountId: "cash", ...data });
  const bill = await create({
    type: "DEBIT",
    action: { kind: "EXPENSE", claims: [{ person: "A", amount: 0.1 }] },
  }).expect(201);
  const pay = () =>
    create({
      type: "CREDIT",
      action: { kind: "SETTLEMENT", allocations: [{ claimId: bill.body.claims[0].id, amount: 0.1 }] },
    });
  const attempts = await Promise.all([pay(), pay()]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [201, 409]);
  const list = await api.get("/api/transactions?search=Test").set(auth("other")).expect(200);
  assert.equal(list.body.total, 2);
});

test("CSV continuation has one header and stops when another payment changes the ledger", async () => {
  const db = local.db;
  await db
    .prepare(
      "WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<76) INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind) SELECT 'csv-'||n,'old','2025-01-01','CSV-',100,'DEBIT','CARD','MANUAL','csv-'||n,'EXPENSE' FROM seq",
    )
    .run();
  const lastPage = await api
    .get("/api/transactions?search=CSV-&page=4&limit=25")
    .set(auth("old"))
    .expect(200);
  assert.equal(lastPage.body.transactions.length, 1);
  assert.deepEqual(lastPage.body.totals, {
    count: 76,
    grossPaise: 7600,
    personalPaise: 7600,
    movementPaise: 0,
  });
  const start = "/api/transactions/export?search=CSV-";
  const first = await api.get(start).set(auth("old")).expect(200);
  const url =
    start + "&offset=" + first.headers["x-next-offset"] + "&version=" + first.headers["x-ledger-version"];
  const last = await api.get(url).set(auth("old")).expect(200);
  assert.equal((first.text + last.text).split("\r\n").length, 77);
  await db.prepare("UPDATE users SET version=version+1 WHERE id='old'").run();
  await api.get(url).set(auth("old")).expect(409);
});
