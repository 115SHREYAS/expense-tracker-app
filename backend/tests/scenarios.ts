import { test } from "node:test";
import assert from "node:assert/strict";
import type supertest from "supertest";
export function scenarios(
  api: ReturnType<typeof supertest>,
  auth: (user?: string) => Record<string, string>,
) {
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
    await create({
      date: "2026-12-15",
      accountId: "bank",
      action: { kind: "TRANSFER", counterId: "card" },
    }).expect(201);
    const state = await get("ledger");
    assert.equal(state.toCollect, 0);
    assert.equal(state.accounts[0].balance, 9000);
    assert.equal(state.accounts[1].statements[0].remaining, 0);
    const card = (date: string) => get("ledger/accounts/card/reconcile?date=" + date);
    assert.equal((await card("2026-11-29")).balance, 6000);
    assert.equal((await card("2026-12-15")).balance, 0);
    assert.equal((await get("ledger/accounts/bank/reconcile?date=2026-11-30")).balance, 13000);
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
      await create({
        amount: 2000,
        action: { kind: "EXPENSE", claims: [{ person: "X", amount: 1000 }] },
      }).expect(201)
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

  test("merchant suggestions, categories and goals belong to their owner", async () => {
    const category = (
      await api.post("/api/categories").set(auth()).send({ name: "Coffee shops" }).expect(201)
    ).body;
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

  test("saved friends are private, unique by name and independent of past bills", async () => {
    const add = (name: string) => api.post("/api/ledger/friends").set(auth()).send({ name });
    await add("   ").expect(400);
    const friend = (await add("  Asha   Rao ").expect(201)).body;
    assert.equal(friend.name, "Asha Rao");
    await add("asha rao").expect(409);
    assert.deepEqual((await get("ledger")).friends, [friend]);
    assert.deepEqual((await get("ledger", "other")).friends, []);
    const path = "/api/ledger/friends/" + friend.id;
    await api.delete(path).set(auth("other")).expect(404);
    const bill = (
      await create({
        amount: 300,
        action: { kind: "EXPENSE", claims: [{ person: friend.name, amount: 150 }] },
      }).expect(201)
    ).body;
    await api.delete(path).set(auth()).expect(204);
    const ledger = await get("ledger");
    assert.deepEqual(ledger.friends, []);
    const share = ledger.claims.find((c: { billId: string }) => c.billId === bill.id);
    assert.equal(share.person, "Asha Rao");
    assert.equal(share.remaining, 150);
  });

  test("a verified closing is scoped, exact and invalidated by earlier activity only", async () => {
    const name = "Synthetic";
    const id = (await api.post("/api/ledger/accounts").set(auth()).send({ name, type: "BANK" }).expect(201))
      .body.id;
    const path = "ledger/accounts/" + id;
    const date = "2026-06-15";
    const check = (day = date) => get(path + "/reconcile?date=" + day);
    const save = (token: string, balance: number, user = "me") =>
      api
        .post("/api/" + path + "/reconcile")
        .set(auth(user))
        .send({ date, token, balance });
    const open = (opening: number) =>
      api
        .put("/api/" + path)
        .set(auth())
        .send({ name, opening, openedOn: date })
        .expect(200);
    const empty = await check();
    assert.equal(empty.balance, null);
    await save(empty.token, 0).expect(400);
    await api
      .get("/api/" + path + "/reconcile?date=" + date)
      .set(auth("other"))
      .expect(400);
    await api
      .get("/api/" + path + "/reconcile?date=2099-01-01")
      .set(auth())
      .expect(400);
    await open(0);
    assert.equal((await check("2026-06-14")).balance, null);
    await create({ accountId: id, date: "2026-06-14", amount: 1 }).expect(201);
    await create({ accountId: id, date, amount: 0.11 }).expect(201);
    const first = await check();
    assert.equal(first.balance, -0.11);
    assert.equal(first.entries.length, 1);
    await save(first.token, -0.1).expect(400);
    await save(first.token, -0.11, "other").expect(400);
    await save(first.token, -0.11).expect(200);
    const status = async () =>
      (await get("ledger")).accounts.find((a: { id: string }) => a.id === id).verified;
    await create({ accountId: id, date: "2026-06-16", amount: 2 }).expect(201);
    assert.deepEqual(await status(), { date, balance: -0.11, stale: false });
    await create({ accountId: id, date, amount: 0.1 }).expect(201);
    await create({ accountId: id, date, type: "CREDIT", amount: 0.1 }).expect(201);
    assert.equal((await status()).stale, true);
    await save(first.token, -0.11).expect(409);
    await save((await check()).token, -0.11).expect(200);
    await open(100);
    assert.equal((await status()).stale, true);
    assert.equal((await check()).balance, 99.89);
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
}
