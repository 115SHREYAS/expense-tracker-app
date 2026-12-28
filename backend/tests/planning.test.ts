import { test } from "node:test";
import assert from "node:assert/strict";
import { cycleAt, cycleFor, daysBetween, indiaToday, shift } from "../src/services/cycle";
import { planning, type Goal } from "../src/services/planning";

test("India cutoff, independent anchors, exclusive next start and year rollover", () => {
  assert.equal(indiaToday(new Date("2026-12-24T18:29:59Z")), "2026-12-24");
  assert.equal(indiaToday(new Date("2026-12-24T18:30Z")), "2026-12-25");
  for (const [date, day, first, last] of [
    ["2027-01-24", 25, "2026-12-25", "2027-01-24"],
    ["2024-02-28", 31, "2024-01-31", "2024-02-28"],
    ["2024-02-29", 31, "2024-02-29", "2024-03-30"],
    ["2025-03-01", 30, "2025-02-28", "2025-03-29"],
    ["2026-02-28", 1, "2026-02-01", "2026-02-28"],
  ] as const) {
    const cycle = cycleFor(date, day);
    assert.deepEqual([cycle.startDate, cycle.endDate], [first, last]);
    assert.deepEqual(cycleFor(shift(last, 1), day), cycleFor(date, day, 1));
    assert.deepEqual(cycleFor(shift(first, -1), day), cycleFor(date, day, -1));
  }
});

test("all start days form contiguous financial months across leap and ordinary years", () => {
  for (let index = 1999 * 12; index < 2033 * 12; index++) {
    const last = new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();
    for (let day = 1; day <= 31; day++) {
      const current = cycleAt(index, day);
      const next = cycleAt(index + 1, day);
      assert.equal(Number(current.startDate.slice(-2)), Math.min(day, last));
      assert.equal(shift(current.endDate, 1), next.startDate);
      assert.deepEqual(cycleFor(current.startDate, day), current);
      assert.deepEqual(cycleFor(current.endDate, day), current);
      assert.ok([28, 29, 30, 31].includes(daysBetween(current.startDate, next.startDate)));
    }
  }
});

const actuals = { incomePaise: 9000000, personalPaise: 3250000, pending: 1, review: 1 };
const goal: Goal = {
  id: "g",
  name: "Trip",
  targetDate: "2027-01-24",
  targetPaise: 2000000,
  savedPaise: 0,
  contributedPaise: 0,
};
const rent = { id: "rent", name: "Rent", start: "2026-12-31", amountPaise: 1800000, months: 1, matched: [] };

test("safe to spend, overdue unpaid bill, matched bill, final day, deficit and missing income", () => {
  const plan = planning("2027-01-07", 25, actuals, [rent], [goal]);
  assert.deepEqual([plan.availablePaise, plan.daysLeft, plan.dailyPaise], [1950000, 18, 108333]);
  const final = planning("2027-01-24", 25, actuals, [{ ...rent, matched: ["2026-12"] }], [goal]);
  assert.deepEqual([final.commitmentsPaise, final.daysLeft, final.dailyPaise], [0, 1, 3750000]);
  const deficit = planning("2027-01-24", 25, { ...actuals, incomePaise: 1 }, [], []);
  assert.deepEqual([deficit.availablePaise, deficit.dailyPaise], [-3249999, 0]);
  assert.equal(planning("2027-01-24", 25, { ...actuals, incomePaise: 0 }, [], []).dailyPaise, null);
});

test("pace includes target cycle, rounds up, nets deposits and stops reserving for inactive goals", () => {
  const g = { ...goal, targetDate: "2024-03-31", targetPaise: 1001, savedPaise: 150, contributedPaise: 50 };
  const plan = planning(
    "2024-02-29",
    31,
    actuals,
    [],
    [g, { ...g, targetDate: null }, { ...g, targetDate: "2024-02-28" }, { ...g, savedPaise: 1001 }],
  );
  assert.deepEqual(
    plan.goals.map((x) => [x.status, x.cycles, x.quotaPaise, x.neededPaise]),
    [
      ["active", 2, 451, 401],
      ["undated", 0, 0, 0],
      ["overdue", 0, 0, 0],
      ["complete", 0, 0, 0],
    ],
  );
  assert.equal(plan.savingsPaise, 601);
  const two = planning("2024-02-29", 31, actuals, [{ ...rent, start: "2024-02-29", months: 2 }], []);
  assert.deepEqual(
    two.bills.map((b) => b.due),
    ["2024-02-29", "2024-03-29"],
  );
});
