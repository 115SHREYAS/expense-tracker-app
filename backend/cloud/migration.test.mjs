import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { DatabaseSync } from "node:sqlite";
import { snapshot, convert, schema, verify } from "./migrate.mjs";
import { seal, open, rehearse } from "./archive.mjs";

test("pre-ledger and current PostgreSQL records convert without login credentials or amount drift", async () => {
  const pg = new PGlite();
  const owners = [{ legacyId: "me", email: "approved@example.com" }];
  try {
    for (const dir of readdirSync("prisma/migrations")
      .filter((d) => /^\d/.test(d))
      .sort()) {
      if (dir.includes("personal_ledger")) {
        await pg.exec(`INSERT INTO users(id,email,password_hash) VALUES ('me','unverified@test','never-copy');
    INSERT INTO categories(id,name) VALUES('food','Dining');
    INSERT INTO transactions(id,user_id,date,description,type,amount,payment_mode,source,hash,category_id)
    VALUES('one','me','2026-08-03','Friend''s cafe','DEBIT',120.05,'UPI','MANUAL','hash','food');
    INSERT INTO budgets(id,user_id,category_id,amount,month,year) VALUES('budget','me','food',900,8,2026);`);
        const legacy = await snapshot(pg);
        assert(!JSON.stringify(legacy).includes("never-copy"));
        assert.throws(() => convert(legacy, [{ email: "wrong@example.com" }]), /Review every historical/);
        const { sql, report } = convert(legacy, owners);
        assert(!sql.includes("unverified@test"));
        assert.equal(report[0].spending, 12005);
      }
      await pg.exec(readFileSync("prisma/migrations/" + dir + "/migration.sql", "utf8"));
    }
    await pg.exec(`INSERT INTO accounts(id,user_id,name,type,opening,opened_on) VALUES ('bank','me','Bank','BANK',1000,'2026-01-01');
   UPDATE transactions SET account_id='bank';
   INSERT INTO claims(id,transaction_id,person,amount) VALUES('share','one','A',60);
   INSERT INTO transactions(id,user_id,date,description,type,amount,payment_mode,source,hash,kind,account_id)
    VALUES('receipt','me','2026-08-04','Received','CREDIT',20,'UPI','MANUAL','hash2','SETTLEMENT','bank');
   INSERT INTO settlements(transaction_id,claim_id,amount) VALUES('receipt','share',20);`);
    const snapshotData = await snapshot(pg),
      { sql, report } = convert(snapshotData, owners);
    assert.equal(report[0].spending, 6005);
    assert.equal(report[0].income, 0);
    assert.equal(report[0].accounts[0].movement, -10005);
    assert.equal(report[0].outstanding[0].remaining, 4000);
    assert.equal(report[0].budgetLimit, 90000);
    const db = new DatabaseSync(":memory:");
    schema(db);
    db.exec(sql);
    verify(db);
    assert.equal(db.prepare("SELECT date FROM transactions WHERE id='one'").get().date, "2026-08-03");
    db.close();
    const key = randomBytes(32);
    const backup =
      readdirSync("migrations")
        .sort()
        .map((f) => readFileSync("migrations/" + f, "utf8"))
        .join("\n") +
      "\n" +
      sql;
    const encoded = seal(backup, key);
    assert.deepEqual(rehearse(open(encoded, key)).report, report);
    assert.throws(() => open(encoded, randomBytes(32)));
  } finally {
    await pg.close();
  }
});
test("fresh D1 setup creates only explicitly approved users", () => {
  const result = convert({}, [{ email: "owner@test.invalid" }, { email: "other@test.invalid" }]);
  assert.equal(result.counts.users, 2);
  assert.equal(result.counts.payments, 0);
});

test("fresh configuration skips source databases and refuses historical packages", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ledger-fresh-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, ".private");
  mkdirSync(dir);
  cpSync("migrations", join(cwd, "migrations"), { recursive: true });
  mkdirSync(join(cwd, "edge"));
  cpSync("edge/seed.sql", join(cwd, "edge", "seed.sql"));
  const cfg = JSON.parse(readFileSync("cloud/config.example.json", "utf8"));
  assert.equal(cfg.initialData, "fresh");
  assert.equal(cfg.signup, "email-otp");
  assert.deepEqual(cfg.owners, []);
  const configPath = join(dir, "config.json");
  writeFileSync(configPath, JSON.stringify(cfg));
  const keyFile = join(dir, "fixture.key");
  const run = (...args) =>
    spawnSync(process.execPath, [resolve("cloud/ops.mjs"), ...args], {
      cwd,
      encoding: "utf8",
      windowsHide: true,
      env: { LEDGER_KEY_FILE: keyFile },
    });
  for (const source of ["--postgres", "--pglite-copy"]) {
    assert.match(run("owners", source).stderr, /Fresh setup cannot use historical records/);
    assert.match(run("prepare", source).stderr, /Fresh setup cannot use historical records/);
  }
  const prepared = run("prepare");
  assert.equal(prepared.status, 0, prepared.stderr);
  const key = readFileSync(keyFile);
  const path = join(dir, "migration.enc");
  const plan = JSON.parse(open(readFileSync(path), key));
  assert.equal(plan.source, "--fresh");
  assert.deepEqual(plan.counts, { users: 0, payments: 0 });
  assert.equal(plan.sql, "");
  assert.deepEqual(plan.report, []);
  assert.equal(run("report").status, 0);
  for (const source of [undefined, "--postgres", "--pglite-copy"]) {
    writeFileSync(path, seal(JSON.stringify({ ...plan, source }), key));
    assert.match(run("report").stderr, /Fresh setup cannot use historical records/);
  }
  writeFileSync(configPath, JSON.stringify({ ...cfg, owners: [{ email: "someone@test.invalid" }] }));
  assert.match(run("prepare").stderr, /Leave owners empty/);
  writeFileSync(configPath, JSON.stringify({ ...cfg, initialData: "migration" }));
  assert.match(run("prepare", "--postgres").stderr, /requires a fresh database/);
});
