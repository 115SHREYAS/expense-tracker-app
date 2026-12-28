import { test } from "node:test";
import assert from "node:assert/strict";
import supertest from "supertest";
import { database } from "./database";
import { createApp } from "../app";
import { fixtureUser } from "./fixture-user";
import { today } from "../../src/services/domain";

test("Android and web agree on shares, payoff, reversal, matching, verification and forecasts", async (t) => {
  const { db, close } = await database();
  t.after(close);
  await db.prepare("INSERT INTO users(id,email) VALUES('me','me@test'),('other','other@test')").run();
  const origin = "https://expenses.example.test";
  const api = supertest(createApp({ db, origin, auth: fixtureUser, limit: async () => true }));
  const phone = { "X-Expense-Client": "android", "X-Test-User": "me" };
  const web = { origin, "X-Test-User": "me" };
  const get = async (path: string, headers: Record<string, string> = phone) =>
    (
      await api
        .get("/api/" + path)
        .set(headers)
        .expect(200)
    ).body;
  const post = async (path: string, body: object, code = 201) =>
    (
      await api
        .post("/api/" + path)
        .set(phone)
        .send(body)
        .expect(code)
    ).body;
  const edit = async (row: { id: string; revision: number }, body: object, code = 200) =>
    (
      await api
        .patch("/api/transactions/" + row.id)
        .set(phone)
        .send({ revision: row.revision, ...body })
        .expect(code)
    ).body;
  const date = today();
  assert.equal((await get("analytics/planning")).cycle.startDay, 1);
  await api.put("/api/analytics/planning").set(phone).send({ startDay: 31 }).expect(200);
  assert.deepEqual(
    (await get("ledger?planning=1")).planning.cycle,
    (await get("analytics/planning", web)).cycle,
  );
  assert.equal((await get("ledger?planning=1")).planning.cycle.startDay, 31);
  assert.equal((await get("ledger")).planning, undefined);
  await api.put("/api/analytics/planning").set(web).send({ startDay: 1 }).expect(200);
  const account = async (type: string, opening: number) =>
    (
      await post("ledger/accounts", {
        type,
        name: type,
        opening,
        openedOn: date,
      })
    ).id;
  const bank = await account("BANK", 10000.01),
    card = await account("CARD", 0),
    cash = await account("CASH", 0);
  const payment = (accountId: string, amount: number, type: string, action: object, code = 201) =>
    post(
      "transactions",
      {
        date,
        amount,
        accountId,
        description: "Dinner",
        type,
        action,
        categoryId: "system-1",
        requestId: crypto.randomUUID(),
      },
      code,
    );
  await post("ledger/friends", { name: "Asha" });
  const group = await post("ledger/groups", {name: "Trip", members: ["Asha"]});
  const groupPath = "/api/ledger/groups/" + group.id;
  assert.deepEqual((await get("ledger", web)).groups, [group]);
  await api.put(groupPath).set(phone).send({name: "Weekend",members:["Asha","Bea"]}).expect(200);
  assert.equal((await get("ledger", web)).groups[0].name,"Weekend");
  const category = await post("categories", {name: "Camping", icon: "tag"});
  assert.ok((await get("categories", web)).some((c: {id:string}) => c.id === category.id));
  await api.delete(groupPath).set(phone).expect(204);
  assert.deepEqual((await get("ledger", web)).groups, []);
  const claims = ["Asha", "Bea", "Chen", "Dev", "Eli"].map((person) => ({
    person,
    amount: 1000,
  }));
  const dinner = await payment(card, 6000, "DEBIT", {
    kind: "EXPENSE",
    claims,
  });
  const receipt = {
    kind: "SETTLEMENT",
    allocations: [{ claimId: dinner.claims[0].id, amount: 999.99 }],
  };
  const received = await payment(bank, 999.99, "CREDIT", receipt);
  await payment(bank, 999.99, "CREDIT", receipt, 422);
  assert.equal((await get("ledger", web)).toCollect, 4000.01);
  await edit(received, { undo: true });
  assert.equal((await get("ledger")).toCollect, 5000);
  await post(
    "ledger/statements",
    { accountId: card, closing: date, due: date, total: 6000, minimum: 500 },
    200,
  );
  const payoff = await payment(bank, 6000, "DEBIT", {
    kind: "TRANSFER",
    counterId: card,
  });
  const copy = await payment(card, 6000, "CREDIT", { kind: "REVIEW" });
  const match = await edit(copy, {
    action: { kind: "MATCHED", linkedId: payoff.id },
  });
  const balance = async (id: string) =>
    (await get("ledger", web)).accounts.find((a: { id: string }) => a.id === id).balance;
  assert.equal(await balance(card), 0);
  await edit(payoff, { undo: true }, 409);
  const undone = await edit(match, { undo: true });
  assert.equal(await balance(card), -6000);
  await edit(undone, { action: { kind: "MATCHED", linkedId: payoff.id } });
  assert.equal(await balance(card), 0);
  const goal = await post("goals", { name: "Trip", targetAmount: 1000 });
  await payment(bank, 100.01, "DEBIT", {
    kind: "TRANSFER",
    counterId: cash,
    goalId: goal.id,
  });
  assert.equal(await balance(cash), 100.01);
  assert.equal((await get("goals", web)).goals[0].savedAmount, 100.01);
  const schedule = await post("ledger/schedules", {
    name: "EMI",
    amount: 6000,
    start: date,
    months: 1,
  });
  const linked = await edit(payoff, { scheduleId: schedule.id });
  assert.equal((await get("ledger", web)).schedules[0].next, null);
  const plan = (await get("ledger?planning=1")).planning;
  assert.deepEqual(
    [plan.commitmentsPaise, plan.personalPaise, plan.savingsPaise, plan.dailyPaise],
    [0, 100000, 10001, null],
  );
  await edit(linked, { scheduleId: null });
  assert.equal((await get("analytics/planning", web)).commitmentsPaise, 600000);
  assert.equal((await get("ledger")).schedules[0].next.slice(0, 10), date);
  const splitPath = "transactions/" + dinner.id + "/split";
  const splits = [
    { categoryId: "system-0", amount: "999.99" },
    { categoryId: "system-1", amount: "0.01" },
  ];
  const divided = await post(splitPath, { revision: dinner.revision, splits }, 200);
  assert.equal(divided.personalAmount, 1000);
  assert.deepEqual(divided.claims, dinner.claims);
  await post(splitPath, { revision: dinner.revision, splits }, 409);
  await api.delete("/api/" + splitPath).set(phone).send({ revision: dinner.revision }).expect(409);
  await api.delete("/api/" + splitPath).set(phone).send({ revision: divided.revision }).expect(200);
  const [year, month] = date.split("-");
  await post("budgets", { year, month, amount: 1100, categoryId: "system-1" });
  assert.equal((await get("budgets?year=" + year + "&month=" + month)).budgets[0].spent, 1000);
  const overview = async () => (await get("analytics/overview")).summary;
  assert.equal((await overview()).totalExpense, 1000);
  assert.equal((await overview()).totalIncome, 0);
  assert.equal(await balance(bank), 4899.99);
  const path = "ledger/accounts/" + bank + "/reconcile";
  const { token } = await get(path + "?date=" + date);
  await post(path, { date, token, balance: 4899.99 }, 200);
  const reversal = await payment(bank, 0.01, "DEBIT", { kind: "EXPENSE" });
  await payment(bank, 0.01, "CREDIT", {
    kind: "REFUND",
    linkedId: reversal.id,
  });
  assert.equal((await overview()).totalExpense, 1000);
  assert.equal(
    (await get("ledger")).accounts.find((a: { id: string }) => a.id === bank).verified.stale,
    true,
  );
  await post(path, { date, token, balance: 4899.99 }, 409);
  assert.deepEqual(await get("ledger"), await get("ledger", web));
  const fund = await post("goals/" + goal.id + "/contributions", { amount: "0.01", date });
  assert.equal(fund.savedAmount, 100.02);
  const other = { ...phone, "X-Test-User": "other" };
  await api.put("/api/ledger/accounts/" + bank).set(other)
    .send({ name: "Wrong", opening: "25", openedOn: date }).expect(400);
  await api.delete("/api/goals/" + goal.id).set(other).expect(404);
  await api.delete("/api/ledger/friends/" + (await get("ledger")).friends[0].id).set(phone).expect(204);
  assert.equal((await get("ledger", web)).toCollect, 5000);
  await api
    .get("/api/transactions/export?basis=personal")
    .set(phone)
    .expect(200)
    .expect("X-Ledger-Version", /\d+/);
  await api
    .get("/api/goals")
    .set({ ...phone, origin })
    .expect(403);
  await api
    .post("/api/imports")
    .set({ ...phone, cookie: "sample=x" })
    .send({})
    .expect(403);
  await api
    .delete("/api/transactions/" + dinner.id)
    .set(phone)
    .expect(403);
  await api
    .post("/api/transactions/" + dinner.id + "/split")
    .set(phone)
    .send({})
    .expect(400);
  assert.deepEqual((await get("goals", { ...phone, "X-Test-User": "other" })).goals, []);
});

test("lost mobile PATCH reply can be recovered without overwriting a newer web revision", async (t) => {
  const { db, close } = await database();
  t.after(close);
  await db.prepare("INSERT INTO users(id,email) VALUES('me','me@test'),('other','other@test')").run();
  const origin = "https://example.test";
  const api = supertest(createApp({ db, origin, auth: fixtureUser, limit: async () => true }));
  const phone = { "X-Expense-Client": "android", "X-Test-User": "me" };
  const path = "/api/transactions";
  const original = (await api.post(path).set(phone).send({
    date: today(), type: "DEBIT", description: "Test", amount: "42.07", requestId: crypto.randomUUID(),
  }).expect(201)).body;
  const url = path + "/" + original.id;
  const change = { revision: original.revision, requestId: crypto.randomUUID(), app: "Samsung Wallet" };
  const saved = (await api.patch(url).set(phone).send(change).expect(200)).body;
  const web = (await api.patch(url).set({ origin, "X-Test-User": "me" })
    .send({ revision: saved.revision, app: "PhonePe" }).expect(200)).body;
  const replay = (await api.patch(url).set(phone).send(change).expect(200)).body;
  assert.equal(replay.revision, web.revision);
  assert.equal(replay.app, "PhonePe");
  await api.patch(url).set(phone).send({ ...change, app: "Other" }).expect(409);
  await api.patch(url).set(phone).send({ ...change, requestId: crypto.randomUUID() }).expect(409);
  await api.patch(url).set({ ...phone, "X-Test-User": "other" }).send(change).expect(404);
});
