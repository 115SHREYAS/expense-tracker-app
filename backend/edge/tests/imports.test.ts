import { test } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { database } from "./database";
import { createApp } from "../app";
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
        verify: async (x) => ({ email: x + "@test", subject: x }),
        limit: async () => true,
      }),
    );
    const auth = { origin, "Cf-Access-Jwt-Assertion": "a" };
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
      .set({ ...auth, "Cf-Access-Jwt-Assertion": "b" })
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
  } finally {
    await close();
  }
});
