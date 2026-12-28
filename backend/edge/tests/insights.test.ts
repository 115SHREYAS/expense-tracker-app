import { test } from "node:test";
import assert from "node:assert/strict";
import { Ledger } from "../db";
import { bills, dashboard } from "../insights";
import { runJobs } from "../mcp-jobs";
import { database } from "./database";

test("IST delivery respects month-end plans, paid bills, anomaly baseline, privacy and replay", async () => {
  const { db, close } = await database();
  const origin = "https://ledger.example";
  try {
    const l = new Ledger(db, "owner");
    await db.batch([
      l.sql("INSERT INTO users(id,email) VALUES('owner','a@test'),('other','b@test')"),
      l.sql(
        "INSERT INTO accounts(id,userId,name,type) VALUES ('bank','owner','Main','BANK'),('card','owner','Card','CARD'),('private','other','Private','BANK')",
      ),
      l.sql(
        "INSERT INTO schedules VALUES('rent','owner','Rent',20000,'2027-01-31',3),('private','other','Secret',100,'2027-02-27',1),('paid','owner','Paid',100,'2027-02-28',1)",
      ),
      l.sql("INSERT INTO card_statements VALUES('cardbill','card','2027-02-10','2027-02-28',60000,10000)"),
      l.sql(`INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind,accountId,counterId,scheduleId) VALUES
    ('a','owner','2026-12-01','Video',100,'DEBIT','CARD','MANUAL','a','EXPENSE','bank',NULL,NULL),
    ('b','owner','2027-01-01','Video',100,'DEBIT','CARD','MANUAL','b','EXPENSE','bank',NULL,NULL),
    ('c','owner','2027-02-01','Video',100,'DEBIT','CARD','MANUAL','c','EXPENSE','bank',NULL,'paid'),
    ('d','owner','2027-02-25','<img onerror=alert()>',10000,'DEBIT','CARD','MANUAL','d','EXPENSE','bank',NULL,NULL),
    ('e','owner','2027-02-25','Card payoff',40000,'DEBIT','BANK','MANUAL','e','TRANSFER','bank','card',NULL),
    ('f','other','2027-02-25','Secret',50000,'DEBIT','CARD','MANUAL','f','EXPENSE','private',NULL,NULL)`),
      l.sql("INSERT INTO claims VALUES('share','d','Private person',6000)"),
      l.sql("INSERT INTO mcp_clients(id,name,redirects,refresh) VALUES('c','Assistant','[]',1)"),
      l.sql(
        "INSERT INTO mcp_grants(id,userId,clientId,redirect,resource,scope,challenge,expiresAt) VALUES('g','owner','c','https://chat.example',?,'spending:read','stub',unixepoch()+3600)",
        origin + "/mcp",
      ),
      l.sql("INSERT INTO mcp_preferences VALUES('owner','g','v1',1,1,1,0,3,0)"),
    ]);
    const data = await dashboard(l, origin, { startDate: "2026-12-01", endDate: "2027-02-25" }, "2027-02-25");
    assert.equal(data.possibleSubscriptions[0].occurrences, 3);
    assert.deepEqual(
      data.upcoming.map((x) => [x.name, x.due, x.remainingPaise]),
      [
        ["Card", "2027-02-28", 20000],
        ["Rent", "2027-02-28", 20000],
      ],
    );
    assert.doesNotMatch(JSON.stringify(data), /Secret|Private/);
    assert.deepEqual(
      (await bills(l, origin, "2027-03-01", "2027-04-02")).map((x) => x.due),
      ["2027-03-31"],
    );
    await l.sql("UPDATE users SET startDay=25 WHERE id='owner'").run();
    const cycle = await dashboard(l, origin, { cycle: "current" }, "2027-02-25");
    assert.equal(cycle.current.startDate, "2027-02-25");
    assert.equal(cycle.elapsedDays, 1);
    assert.equal(cycle.budgetCycle.endDate, "2027-03-24");
    const tick = (iso: string) => runJobs(db, origin, Date.parse(iso));
    const inbox = () =>
      l.rows<{ event: string; message: string }>("SELECT event,message FROM mcp_inbox ORDER BY event");
    await tick("2027-02-24T18:29Z");
    const weekly = await inbox();
    assert.equal(weekly.length, 1);
    assert.equal(weekly[0].event, "week:2027-02-22");
    assert.match(weekly[0].message, /Cycle 2027-01-25 – 2027-02-24/);
    await tick("2027-02-24T18:30Z");
    const sent = await inbox();
    assert.equal(sent.length, 4);
    assert.match(sent.find((x) => x.event.startsWith("unusual"))!.message, /40\.00 personal/);
    await l.sql("UPDATE mcp_preferences SET available=0").run();
    await tick("2027-02-24T18:31Z");
    assert.deepEqual(await inbox(), sent);
    await l.sql("DELETE FROM mcp_grants WHERE id='g'").run();
    await tick("2027-03-29T04:00Z");
    assert.deepEqual(await inbox(), sent);
  } finally {
    await close();
  }
});
