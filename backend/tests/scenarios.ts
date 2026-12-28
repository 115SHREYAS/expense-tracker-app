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
    assert.deepEqual((await get("transactions" + filter)).totals, {
      count: 1,
      grossPaise: 10000,
      personalPaise: 4001,
      movementPaise: -10000,
    });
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
    assert.equal((await get("transactions?id=" + refund.body.id)).totals.personalPaise, -30000);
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
    const period = "transactions?startDate=2026-05-07&endDate=2026-05-07";
    assert.deepEqual((await get(period)).totals, {
      count: 2,
      grossPaise: 340000,
      personalPaise: 0,
      movementPaise: 0,
    });
    assert.equal((await get(period + "&scope=bank")).totals.movementPaise, -170000);
    assert.equal((await get(period + "&accountId=card")).totals.movementPaise, 170000);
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
    const income = { description: "Salary", amount: 1000, type: "CREDIT", date: start };
    const owner = auth("other");
    await api
      .post("/api/transactions")
      .set(owner)
      .send({ ...income, scheduleId: schedule.id })
      .expect(400);
    const salary = (await api.post("/api/transactions").set(owner).send(income).expect(201)).body;
    const salaryPath = "/api/transactions/" + salary.id;
    await api.patch(salaryPath).set(owner).send({ scheduleId: schedule.id }).expect(400);
    assert.equal((await get("analytics/planning", "other")).commitmentsPaise, 49900);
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
    const changed = await api
      .patch("/api/transactions/" + payment.body.id)
      .set(owner)
      .send({ action: { kind: "REVIEW" } })
      .expect(200);
    assert.equal(changed.body.scheduleId, null);
    assert.equal((await get("analytics/planning", "other")).commitmentsPaise, 49900);
  });
  test("salary-day history, README dinner and search beyond the first page", async () => {
    const owner = auth("old");
    const plan = () => get("analytics/planning", "old");
    const read = (query: string) => get("transactions?" + query, "old");
    const post = async (path: string, data: object) =>
      (
        await api
          .post("/api/" + path)
          .set(owner)
          .send(data)
          .expect(201)
      ).body;
    const set = (startDay: number, status = 200) =>
      api.put("/api/analytics/planning").set(owner).send({ startDay }).expect(status);
    const budget = { categoryId: "Dining", year: 2026, month: 11, amount: 900 };
    assert.equal((await plan()).cycle.startDay, 1);
    const legacy = await post("budgets", budget);
    for (const invalid of [0, 32, 1.5]) await set(invalid, 400);
    await set(25);
    assert.equal((await get("analytics/planning", "me")).cycle.startDay, 1);
    assert.deepEqual((await plan()).cycle, {
      startDay: 25,
      startDate: "2026-11-25",
      endDate: "2026-12-24",
      year: 2026,
      month: 11,
    });
    assert.equal((await get("budgets?year=2026&month=11", "old")).budgets.length, 0);
    await api
      .post("/api/budgets")
      .set(owner)
      .send({ ...budget, startDay: 1 })
      .expect(409);
    await api
      .put("/api/budgets/" + legacy.id)
      .set(owner)
      .send({ amount: 1 })
      .expect(404);
    await api
      .delete("/api/budgets/" + legacy.id)
      .set(owner)
      .expect(404);
    await api
      .put("/api/budgets/" + legacy.id)
      .set(auth("me"))
      .send({ amount: 1 })
      .expect(404);
    const changed = await post("budgets", { ...budget, startDay: 25, amount: 1500 });
    const account = await post("ledger/accounts", { name: "Dinner bank", type: "BANK" });
    const payment = (data: object) =>
      post("transactions", {
        date: "2026-11-29",
        type: "DEBIT",
        accountId: account.id,
        categoryId: "Dining",
        ...data,
      });
    const dinner = await payment({
      amount: 600,
      description: "Kaveri Restaurant",
      action: { kind: "EXPENSE", claims: [{ person: "Asha", amount: 300 }] },
    });
    await payment({
      date: "2026-11-30",
      description: "From Asha",
      amount: 100,
      type: "CREDIT",
      action: { kind: "SETTLEMENT", allocations: [{ claimId: dinner.claims[0].id, amount: 100 }] },
    });
    const query = "startDate=2026-11-29&endDate=2026-11-30&accountId=" + account.id;
    const first = await read(query + "&limit=1");
    assert.deepEqual(first.totals, {
      count: 2,
      grossPaise: 70000,
      personalPaise: 30000,
      movementPaise: -50000,
    });
    assert.deepEqual((await read(query + "&limit=1&page=2")).totals, first.totals);
    assert.equal((await read(query + "&merchant=kaveri")).totals.personalPaise, 30000);
    assert.equal((await read(query + "&search=missing")).totals.count, 0);
    assert.equal((await get("ledger", "old")).toCollect, 200);
    await payment({ amount: 90000, description: "Salary", type: "CREDIT", date: "2026-11-25" });
    await payment({ amount: 32200, description: "Rent", date: "2026-12-01" });
    await payment({ amount: 777, description: "Outside", date: "2026-12-25" });
    const bills = await post("ledger/schedules", {
      name: "Bills",
      start: "2026-12-24",
      amount: 18000,
      months: null,
    });
    const goal = await post("goals", { name: "Trip", targetAmount: 20000, targetDate: "2026-12-24" });
    await post("goals/" + goal.id + "/contributions", { amount: 100, date: "2026-12-01" });
    await post("goals/" + goal.id + "/contributions", { amount: 100, date: "2026-12-26" });
    await payment({ date: "2026-12-01", amount: 25, description: "Check", action: { kind: "REVIEW" } });
    await payment({ date: "2026-12-01", amount: 45, description: "Check", action: { kind: "PENDING" } });
    assert.deepEqual((await read("search=Check&limit=1")).totals, {
      count: 2,
      grossPaise: 7000,
      movementPaise: -2500,
      personalPaise: 0,
    });
    const p = await plan();
    assert.deepEqual([p.review, p.pending], [1, 1]);
    assert.deepEqual(
      [
        p.incomePaise,
        p.personalPaise,
        p.commitmentsPaise,
        p.savingsPaise,
        p.availablePaise,
        p.daysLeft,
        p.dailyPaise,
      ],
      [9000000, 3250000, 1800000, 2000000, 1950000, 2, 975000],
    );
    assert.deepEqual([p.goals[0].savedPaise, p.goals[0].neededPaise], [10000, 1990000]);
    const current = (await get("analytics/budget-status", "old"))[0];
    assert.deepEqual([current.budgetId, current.spent], [changed.id, 32500]);
    assert.equal(current.projectedPaise, Math.round((3250000 * 30) / 29));
    const byMonth = await get(
      "analytics/over-time?groupBy=month&startDate=2026-11-25&endDate=2026-12-25",
      "old",
    );
    assert.deepEqual(
      byMonth.map((r: { amount: number }) => r.amount),
      [32500, 777],
    );
    const csv = await api
      .get("/api/transactions/export?basis=personal&startDate=2026-11-25&endDate=2026-12-24")
      .set(owner)
      .expect(200);
    assert.match(csv.text, /Kaveri Restaurant/);
    assert.doesNotMatch(csv.text, /Outside|From Asha/);
    await create({ scheduleId: bills.id }).expect(400);
    const rent = {
      date: "2026-12-23",
      amount: 18000,
      description: "Bills",
      scheduleId: bills.id,
      requestId: "linked-bills",
      action: { kind: "EXPENSE" },
    };
    const posted = await payment(rent);
    assert.equal(posted.scheduleId, bills.id);
    assert.equal((await payment(rent)).id, posted.id);
    const after = await plan();
    assert.equal(after.commitmentsPaise, 0);
    assert.equal(after.availablePaise, p.availablePaise);
    await set(1);
    const saved = (await get("budgets?year=2026&month=11", "old")).budgets[0];
    assert.deepEqual([saved.id, saved.spent, saved.amount], [legacy.id, 300, 900]);
    await api
      .put("/api/budgets/" + legacy.id)
      .set(owner)
      .send({ amount: 1000 })
      .expect(200);
    await api
      .delete("/api/budgets/" + legacy.id)
      .set(owner)
      .expect(200);
    assert.deepEqual((await read(query)).totals, first.totals);
    assert.equal((await get("budgets?year=2026&month=11&startDay=25", "old")).budgets[0].id, changed.id);
  });
  test("groups scope bills to one ledger, preserve repayments and survive retries", async () => {
    const path = "/api/ledger/groups";
    const group = { name: " Weekend ", members: ["Asha", "Ravi"] };
    await api
      .post(path)
      .set(auth())
      .send({ ...group, members: ["Ravi", " ravi "] })
      .expect(400);
    const { body: g } = await api.post(path).set(auth()).send(group).expect(201);
    assert.deepEqual(g.members, group.members);
    assert.equal(g.name, "Weekend");
    const route = path + "/" + g.id;
    assert.deepEqual((await get("ledger", "other")).groups, []);
    await api.put(route).set(auth("other")).send(group).expect(404);
    await api.delete(route).set(auth("other")).expect(404);
    const { body: foreign } = await api.post(path).set(auth("other")).send(group).expect(201);
    const action = { kind: "EXPENSE", claims: [{ person: "Asha", amount: 40.12 }] };
    await create({ groupId: g.id }).expect(400);
    await create({ groupId: foreign.id, action }).expect(400);
    const { body: original } = await create({ groupId: g.id, action }).expect(201);
    await patch(original.id, { action: { kind: "EXPENSE", claims: [] } }).expect(200);
    await patch(original.id, { action }).expect(200);
    const regrouped = (await get("ledger")).claims.find((c: { billId: string }) => c.billId === original.id);
    assert.equal(regrouped.groupId, null);
    const input = { requestId: "trip-expense", action, groupId: g.id };
    const { body: t } = await create(input).expect(201);
    assert.equal((await create(input).expect(201)).body.id, t.id);
    const bill = async () => (await get("ledger")).claims.find((c: { billId: string }) => c.billId === t.id);
    assert.equal((await bill()).groupId, g.id);
    await patch(t.id, { groupId: foreign.id }).expect(400);
    await patch(t.id, { groupId: null, revision: t.revision }).expect(200);
    assert.equal((await bill()).groupId, null);
    await patch(t.id, { groupId: g.id, revision: t.revision }).expect(409);
    await patch(t.id, { groupId: g.id }).expect(200);
    const claimId = (await bill()).id;
    await create({
      amount: 20,
      type: "CREDIT",
      accountId: "bank",
      action: { kind: "SETTLEMENT", allocations: [{ claimId, amount: 20 }] },
    }).expect(201);
    await api
      .put(route)
      .set(auth())
      .send({ ...group, members: ["Ravi"] })
      .expect(200);
    assert.equal((await bill()).person, "Asha");
    await api.delete(route).set(auth()).expect(204);
    const after = await bill();
    assert.equal(after.groupId, null);
    assert.equal(after.remaining, 20.12);
    assert.equal(after.receipts.length, 1);
  });
  const schedule = async (name: string, start = "2026-12-10") =>
    (
      await api
        .post("/api/ledger/schedules")
        .set(auth())
        .send({ name, amount: 50, start, months: 1 })
        .expect(201)
    ).body.id;
  test("a linked card payoff stays paid when paired from the credit side", async () => {
    const date = "2026-12-10";
    const scheduleId = await schedule("Card payoff");
    const debit = (await create({ date, amount: 50, accountId: "bank", scheduleId }).expect(201)).body;
    const credit = (await create({ date, amount: 50, type: "CREDIT" }).expect(201)).body;
    const action = { kind: "TRANSFER", counterId: "bank", pairId: debit.id };
    const read = async (id: string) => (await get("transactions?id=" + id)).transactions[0];
    const unpaid = async () =>
      (await get("analytics/planning")).bills.some((b: { id: string }) => b.id === scheduleId);
    assert.equal(await unpaid(), false);
    await patch(credit.id, { action, scheduleId: await schedule("Other bill") }).expect(400);
    await create({ date: "2026-11-30", amount: 50, type: "CREDIT", action }).expect(400);
    await create({ date: "2026-12-24", amount: 50, type: "CREDIT", action }).expect(400);
    assert.equal(await unpaid(), false);
    assert.equal((await read(debit.id)).scheduleId, scheduleId);
    assert.equal((await read(credit.id)).revision, credit.revision);
    const transfer = (await patch(credit.id, { action, revision: credit.revision }).expect(200)).body;
    assert.equal(transfer.scheduleId, scheduleId);
    const copy = await read(debit.id);
    assert.equal(copy.kind, "MATCHED");
    assert.equal(copy.scheduleId, null);
    assert.equal((await read(credit.id)).scheduleId, scheduleId);
    assert.equal(await unpaid(), false);

    const match = { action: { kind: "MATCHED", linkedId: credit.id } };
    await patch(debit.id, match).expect(200);
    await patch(debit.id, { undo: true, scheduleId }).expect(400);
    await patch(debit.id, { undo: true }).expect(200);
    assert.equal((await read(debit.id)).scheduleId, scheduleId);
    assert.equal((await read(credit.id)).scheduleId, null);
    await patch(credit.id, { undo: true }).expect(200);
    assert.equal((await read(debit.id)).scheduleId, scheduleId);
    assert.equal(await unpaid(), false);

    // The same two movements can also be matched from the bank side in Activity.
    await patch(credit.id, { action: { kind: "TRANSFER", counterId: "bank" }, scheduleId }).expect(200);
    await patch(debit.id, match).expect(400);
    await patch(credit.id, { scheduleId: null }).expect(200);
    await patch(debit.id, match).expect(200);
    assert.equal((await read(debit.id)).scheduleId, null);
    assert.equal((await read(credit.id)).scheduleId, scheduleId);
    assert.equal(await unpaid(), false);

    // A later edit to the posted payment takes precedence over undo history.
    const replacement = await schedule("Replacement");
    await patch(credit.id, { scheduleId: replacement }).expect(200);
    await patch(debit.id, { undo: true }).expect(200);
    assert.equal((await read(debit.id)).scheduleId, null);
    assert.equal((await read(credit.id)).scheduleId, replacement);
    assert.equal(await unpaid(), true);

    await patch(credit.id, { scheduleId: null }).expect(200);
    await patch(debit.id, { scheduleId }).expect(200);
    await patch(debit.id, match).expect(200);
    await patch(credit.id, { scheduleId: null }).expect(200);
    await patch(credit.id, { scheduleId }).expect(200);
    await patch(debit.id, { undo: true }).expect(200);
    assert.equal((await read(debit.id)).scheduleId, null);
    assert.equal((await read(credit.id)).scheduleId, scheduleId);
  });
  test("future bill payments must post together to move their link", async () => {
    const date = "2026-12-24";
    const scheduleId = await schedule("Future payoff", date);
    const debit = (await create({ date, amount: 50, accountId: "bank", scheduleId }).expect(201)).body;
    const action = { kind: "TRANSFER", counterId: "bank", pairId: debit.id };
    const credit = { amount: 50, type: "CREDIT", action };
    await create({ ...credit, date: "2026-12-26" }).expect(400);
    assert.equal((await create({ ...credit, date }).expect(201)).body.scheduleId, scheduleId);
  });
  test("reclassifying the posted bill invalidates the duplicate's undo history", async () => {
    const scheduleId = await schedule("Electricity");
    const payment = { date: "2026-12-10", amount: 50, accountId: "bank" };
    const posted = (await create(payment).expect(201)).body;
    const copy = (await create({ ...payment, scheduleId }).expect(201)).body;
    await patch(copy.id, { action: { kind: "MATCHED", linkedId: posted.id } }).expect(200);
    await patch(posted.id, { action: { kind: "REVIEW" } }).expect(200);
    await patch(posted.id, { action: { kind: "EXPENSE" }, scheduleId }).expect(200);
    assert.equal((await patch(copy.id, { undo: true }).expect(200)).body.scheduleId, null);
    await api.delete("/api/transactions/" + copy.id).set(auth()).expect(200);
    assert.equal((await get("transactions?id=" + posted.id)).transactions[0].scheduleId, scheduleId);
    assert.ok(!(await get("analytics/planning")).bills.some((b: { id: string }) => b.id === scheduleId));
  });
}
