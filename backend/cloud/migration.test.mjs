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
   UPDATE accounts SET verified_on='2026-08-04',verified_balance=899.95,verified_digest='digest';
   INSERT INTO bank_ranges(id,account_id,source,first_day,last_day,opening,balance)
     VALUES('range','bank','SBI','2026-08-03','2026-08-04',1000,899.95);
   INSERT INTO friends(id,user_id,name,name_key) VALUES ('friend','me','Asha','asha');
   INSERT INTO expense_groups(id,user_id,name,name_key,members) VALUES ('g1','me','Trip','trip','["A"]');
   INSERT INTO expense_group_bills(group_id,transaction_id) VALUES ('g1','one');
   UPDATE transactions SET account_id='bank';
   INSERT INTO claims(id,transaction_id,person,amount) VALUES('share','one','A',60);
   INSERT INTO transactions(id,user_id,date,description,type,amount,payment_mode,source,hash,kind,account_id)
    VALUES('receipt','me','2026-08-04','Received','CREDIT',20,'UPI','MANUAL','hash2','SETTLEMENT','bank');
   INSERT INTO settlements(transaction_id,claim_id,amount) VALUES('receipt','share',20);`);
    await pg.exec("UPDATE users SET start_day=25 WHERE id='me'");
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
    assert.equal(db.prepare("SELECT startDay FROM users WHERE id='me'").get().startDay, 25);
    assert.equal(db.prepare("SELECT startDay FROM budgets WHERE id='budget'").get().startDay, 1);
    assert.equal(db.prepare("SELECT verifiedBalance FROM accounts WHERE verifiedOn='2026-08-04'").get().verifiedBalance,89995);
    assert.equal(db.prepare("SELECT balance FROM bank_ranges WHERE firstDay='2026-08-03' AND lastDay='2026-08-04'").get().balance,89995);
    assert.equal(db.prepare("SELECT name FROM friends WHERE userId='me'").get().name, "Asha");
    assert.equal(db.prepare("SELECT groupId FROM expense_group_bills WHERE transactionId='one'").get().groupId, "g1");
    assert.equal(db.prepare("SELECT members FROM expense_groups WHERE id='g1'").get().members, '["A"]');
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

test("deploy protects historical users and keeps mail credentials out of config and logs", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ledger-deploy-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, ".private");
  mkdirSync(dir);
  cpSync("wrangler.json", join(cwd, "wrangler.json"));
  const cfg = JSON.parse(readFileSync("cloud/config.example.json", "utf8"));
  cfg.databaseId = "12121212-1234-4123-8123-123456789abc";
  writeFileSync(join(dir, "config.json"), JSON.stringify(cfg));
  const mock = join(cwd, "node_modules", "wrangler", "bin");
  mkdirSync(mock, { recursive: true });
  writeFileSync(
    join(mock, "wrangler.js"),
    `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const args = process.argv.slice(2);
    assert(!process.env.LEDGER_RESEND_KEY_FILE && !process.env.RESEND_API_KEY);
    const config = JSON.parse(fs.readFileSync("wrangler.live.json"));
    assert.deepEqual(config.secrets.required, ["RESEND_API_KEY", "OTP_SECRET"]);
    assert.deepEqual(config.vars, {
      APP_ORIGIN:"https://expenses.shreyasbuilds.dev",
      EMAIL_FROM:"login@auth.shreyasbuilds.dev",
      SIGNUP_MODE:"email-otp"
    });
    if (args[0] === "d1") {
      assert.equal(args.at(-1), "SELECT COUNT(*) n FROM users WHERE emailVerifiedAt IS NULL OR accessSubject IS NOT NULL");
      console.log(JSON.stringify([{results:[{n:Number(process.env.LEGACY || 0)}]}]));
    } else {
      assert.equal(args[0], "deploy");
      if (process.env.FIRST) {
        assert.equal(args.at(-2), "--secrets-file");
        const bindings = JSON.parse(fs.readFileSync(args.at(-1)));
        assert.equal(bindings.RESEND_API_KEY, "re_test_only_for_mock");
        assert.match(bindings.OTP_SECRET, /^[a-f0-9]{64}$/);
      } else assert(!args.includes("--secrets-file"));
      if (process.env.FAIL) process.exit(1);
      console.log("Mock deployed");
    }
  `,
  );
  const run = (env) =>
    spawnSync(process.execPath, [resolve("cloud/ops.mjs"), "deploy"], {
      cwd,
      encoding: "utf8",
      windowsHide: true,
      env,
    });
  const first = { FIRST: "1", RESEND_API_KEY: "re_test_only_for_mock" };
  const blocked = run({ ...first, LEGACY: "1" });
  assert.match(blocked.stderr, /Refusing to enable public signup/);
  assert(!blocked.stdout.includes("Mock deployed"));
  const failed = run({ ...first, FAIL: "1" });
  assert.notEqual(failed.status, 0);
  assert.deepEqual(readdirSync(dir), ["config.json"]);
  const keyFile = join(cwd, "fixture");
  writeFileSync(keyFile, first.RESEND_API_KEY + "\n");
  for (const env of [first, { FIRST: "1", LEDGER_RESEND_KEY_FILE: keyFile }, {}]) {
    const result = run(env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Mock deployed/);
    assert(
      !(result.stdout + result.stderr + readFileSync(join(cwd, "wrangler.live.json"), "utf8")).includes(
        first.RESEND_API_KEY,
      ),
    );
    assert.deepEqual(readdirSync(dir), ["config.json"]);
  }
});

test("Workers Builds deploys only main to the bound database and reuses both Worker secrets", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ledger-build-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync("wrangler.json", join(cwd, "wrangler.json"));
  cpSync("migrations", join(cwd, "migrations"), { recursive: true });
  mkdirSync(join(cwd, "cloud"));
  cpSync("cloud/config.example.json", join(cwd, "cloud", "config.example.json"));
  const mock = join(cwd, "node_modules", "wrangler", "bin");
  mkdirSync(mock, { recursive: true });
  writeFileSync(
    join(mock, "wrangler.js"),
    `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const args = process.argv.slice(2);
    const cfg = JSON.parse(fs.readFileSync("wrangler.live.json"));
    assert.equal(cfg.d1_databases[0].database_id, process.env.D1_DATABASE_ID);
    assert.deepEqual(cfg.durable_objects.bindings,[{name:"PASSWORDS",class_name:"PasswordHasher"}]);
    assert(cfg.migrations.some(m=>m.new_sqlite_classes.includes("PasswordHasher")));
    assert.deepEqual(cfg.secrets.required, ["RESEND_API_KEY","OTP_SECRET"]);
    assert.deepEqual(cfg.routes,[{pattern:"expenses.shreyasbuilds.dev",custom_domain:true}]);
    assert.equal(args[args.indexOf("--config")+1], "wrangler.live.json");
    const id = "22222222-1234-4123-8123-123456789abc";
    if (args[0] === "deployments") {
      assert.equal(args[1], "status");
      assert(args.includes("--json"));
      console.log(JSON.stringify({versions:[{version_id:id,percentage:process.env.SPLIT ? 50 : 100}]}));
    } else if (args[0] === "versions") {
      assert.deepEqual(args.slice(1,3), ["view",id]);
      assert(args.includes("--json"));
      console.log(JSON.stringify({id,resources:{bindings:[
        {name:"DB",type:"d1",id:process.env.WRONG_DB ? id : process.env.D1_DATABASE_ID},
        {name:"APP_ORIGIN",text:process.env.WRONG_ORIGIN ? "https://other.example.test" : cfg.vars.APP_ORIGIN},
      ]}}));
    } else if (args[0] === "deploy") {
      assert(!args.includes("--secrets-file"));
      assert.equal(args.at(-1), "main " + process.env.WORKERS_CI_COMMIT_SHA);
      console.log("deployed");
    } else {
      assert.equal(args[0], "d1");
      assert(args.includes("--remote"));
      if (args[1] === "migrations") {
        assert.deepEqual(args.slice(2,4), ["apply","DB"]);
        if (process.env.FAIL_MIGRATION) process.exit(1);
        fs.writeFileSync("applied", "yes");
        console.log("migrated");
      } else if (args.at(-1).startsWith("SELECT name FROM d1_migrations")) {
        const names = fs.readdirSync("migrations").filter(f => f.endsWith(".sql")).sort();
        if (process.env.DRIFT) names[0] = "unknown.sql";
        if (!fs.existsSync("applied") || process.env.INCOMPLETE) names.pop();
        console.log(JSON.stringify([{results:names.map(name => ({name}))}]));
      } else if (args.at(-1).includes("sqlite_master")) {
        console.log(JSON.stringify([{results:[{n:process.env.MISSING_INDEX ? 1 : 2}]}]));
      } else {
        assert.equal(args[1], "execute");
        assert(args.at(-1).startsWith("SELECT COUNT(*) n FROM users"));
        console.log(JSON.stringify([{results:[{n:Number(process.env.LEGACY || 0)}]}]));
      }
    }
  `,
  );
  const run = (overrides = {}) =>
    spawnSync(process.execPath, [resolve("cloud/ops.mjs"), "release"], {
      cwd,
      encoding: "utf8",
      windowsHide: true,
      env: {
        WORKERS_CI_COMMIT_SHA: "a".repeat(40),
        WORKERS_CI_BRANCH: "main",
        D1_DATABASE_ID: "12121212-1234-4123-8123-123456789abc",
        ...overrides,
      },
    });
  for (const overrides of [
    { WRONG_DB: "1" },
    { WRONG_ORIGIN: "1" },
    { SPLIT: "1" },
    { DRIFT: "1" },
    { WORKERS_CI_BRANCH: "preview" },
    { WORKERS_CI_COMMIT_SHA: "" },
    { D1_DATABASE_ID: "" },
    { D1_DATABASE_ID: "00000000-0000-0000-0000-000000000000" },
    { RESEND_API_KEY: "re_fixture" },
    { OTP_SECRET: "fixture" },
  ]) {
    const failed = run(overrides);
    assert.notEqual(failed.status, 0);
    assert.doesNotMatch(failed.stdout, /migrated|deployed/);
  }
  for (const overrides of [{ FAIL_MIGRATION: "1" }, { INCOMPLETE: "1" }, { MISSING_INDEX: "1" }, { LEGACY: "1" }]) {
    const failed = run(overrides);
    assert.notEqual(failed.status, 0);
    assert.doesNotMatch(failed.stdout, /deployed/);
  }
  const success = run();
  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, /migrated\s+Pending D1 migrations none\s+deployed/);
  assert.deepEqual(readdirSync(join(cwd, ".private")), []);
});

test("0008 to 0009 preserves a populated ledger, sessions, old reads and encrypted recovery", () => {
  const files = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
  const index = files.indexOf("0009_capture_requests.sql");
  assert.equal(index, 8);
  const sql = (name) => readFileSync("migrations/" + name, "utf8");
  const baseline = files.slice(0, index).map(sql).join("\n") + `
    INSERT INTO users(id,email,emailVerifiedAt,version) VALUES('a','a@example.test',1,34),('b','b@example.test',1,7);
    INSERT INTO user_credentials(userId,username,passwordHash) VALUES('a','diner','fixture');
    INSERT INTO login_sessions VALUES('fixture','a',9999999999,1);
    INSERT INTO accounts(id,userId,name,type,opening,openedOn) VALUES('bank','a','Bank','BANK',100000,'2026-03-01');
    INSERT INTO transactions(id,userId,date,description,amount,type,paymentMode,source,hash,kind,accountId) VALUES
      ('bill','a','2026-03-01','Dinner',60000,'DEBIT','UPI','MANUAL','manual:old','EXPENSE','bank'),
      ('receipt','a','2026-03-02','Asha',10000,'CREDIT','UPI','SBI','original','SETTLEMENT','bank');
    INSERT INTO claims(id,transactionId,person,amount) VALUES('share','bill','Asha',30000);
    INSERT INTO settlements(transactionId,claimId,amount) VALUES('receipt','share',10000);
  `;
  const key = randomBytes(32);
  const backup = seal(baseline, key);
  const before = rehearse(open(backup, key));
  assert.equal(before.report[0].spending, 30000);
  assert.equal(before.report[0].accounts[0].movement, -50000);
  assert.equal(before.report[0].outstanding[0].remaining, 20000);
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(open(backup, key));
    const oldReads = () => ["users", "login_sessions", "user_credentials", "transactions", "claims", "settlements"]
      .map((table) => db.prepare("SELECT * FROM " + table + " ORDER BY rowid").all());
    const original = oldReads();
    db.exec(sql(files[index]));
    assert.deepEqual(oldReads(), original);
    assert.deepEqual(verify(db), before.counts);
    assert.equal(db.prepare("SELECT count(*) n FROM capture_requests").get().n, 0);
    const link = "INSERT INTO capture_requests VALUES('a','manual:new','bill');";
    db.exec(link);
    assert.throws(() => db.exec(link), /UNIQUE/);
    assert.throws(() => db.exec("INSERT INTO capture_requests VALUES('b','manual:new','bill')"), /FOREIGN KEY/);
    assert.deepEqual(oldReads(), original);
    const after = seal(baseline + "\n" + sql(files[index]) + "\n" + link, key);
    assert.deepEqual(rehearse(open(after, key)), before);
    after[after.length - 1] ^= 1;
    assert.throws(() => open(after, key));
  } finally { db.close(); }
});

test("Phase 1 upgrades preserve live read-only grants, refresh history and rollback reads", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const files = readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files.slice(0, 10)) db.exec(readFileSync("migrations/" + file, "utf8"));
    db.exec(`INSERT INTO users(id,email) VALUES ('owner','owner@example.test');
 INSERT INTO categories(id,name) VALUES('food','Dining');
 INSERT INTO budgets(id,userId,categoryId,amount,month,year,createdAt)
 VALUES('old','owner','food',12345,2,2024,'2024-01-10T00:00:00Z');
 INSERT INTO mcp_clients(id,name,redirects,refresh) VALUES ('client','chat','[]',1);
 INSERT INTO mcp_grants(id,userId,clientId,redirect,resource,scope,challenge,accessHash,refreshHash,expiresAt,accessExpiresAt,lastTool)
 VALUES('grant','owner','client','https://chat.example','https://ledger.example/mcp','spending:read','fixture','access','refresh',9999999999,9999999999,'find_payments');
 UPDATE mcp_grants SET refreshHash='rotated';`);
    const old = () =>
      db
        .prepare(
          "SELECT id,userId,accessHash,refreshHash,lastTool FROM mcp_grants WHERE scope='spending:read'",
        )
        .get();
    const snapshot = old();
    for (const file of files.slice(10)) db.exec(readFileSync("migrations/" + file, "utf8"));
    assert.deepEqual(old(), snapshot);
    assert.deepEqual(
      { ...db.prepare("SELECT startDay,createdAt,amount FROM budgets WHERE id='old'").get() },
      { startDay: 1, createdAt: "2024-01-10T00:00:00Z", amount: 12345 },
    );
    db.exec(
      "INSERT INTO budgets(id,userId,categoryId,amount,month,year,startDay) VALUES('new','owner','food',25000,2,2024,31)",
    );
    assert.throws(() => db.exec("UPDATE budgets SET startDay=1 WHERE id='new'"), /UNIQUE/);
    assert.equal(db.prepare("SELECT approved FROM mcp_grants").get().approved, "spending:read");
    assert.equal(db.prepare("SELECT digest FROM mcp_used_refresh").get().digest, "refresh");
    assert.equal(db.prepare("SELECT count(*) n FROM mcp_preferences").get().n, 0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
