import { test } from "node:test";
import assert from "node:assert/strict";
import { database } from "./database";
import { Ledger } from "../db";

test("D1 protects paise, owners and competing edits across entire batches", async () => {
  const { db, close } = await database();
  try {
    const l = new Ledger(db, "me");
    const exec = (s: string) => l.sql(s).run();
    await exec("INSERT INTO users(id,email) VALUES('me','me@test'),('other','other@test')");
    await exec("INSERT INTO accounts(id,userId,name,type) VALUES('bank','other','Bank','BANK')");
    await assert.rejects(
      exec(
        "INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind,accountId) VALUES('x','me','2026-01-01','Test',100,'DEBIT','BANK','MANUAL','h','EXPENSE','bank')",
      ),
      /FOREIGN KEY/,
    );
    await assert.rejects(
      exec("INSERT INTO schedules(id,userId,name,amount,start) VALUES('s','me','a',1.1,'2020-01-01')"),
      /INTEGER/,
    );
    await assert.rejects(
      l.change(async (queue) => {
        queue(l.sql("INSERT INTO categories(id,name) VALUES('loser','loser')"));
        await l.change(async (commit) =>
          commit(l.sql("INSERT INTO categories(id,name) VALUES('winner','winner')")),
        );
      }),
      /fresh_revision/,
    );
    assert.deepEqual(await l.rows("SELECT id FROM categories WHERE id IN ('winner','loser')"), [
      { id: "winner" },
    ]);
    assert.equal((await l.rows("SELECT id FROM categories WHERE scope='system'")).length, 15);
  } finally {
    await close();
  }
});
