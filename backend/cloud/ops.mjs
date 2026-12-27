import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { z } from "zod";
import { convert, snapshot } from "./migrate.mjs";
import { open, seal, rehearse } from "./archive.mjs";

const [action, arg] = process.argv.slice(2);
const dir = ".private",
  live = "wrangler.live.json",
  file = join(dir, "config.json"),
  archive = join(dir, "migration.enc");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const write = (p, data) => writeFileSync(p, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
const keyPath = process.env.LEDGER_KEY_FILE || join(homedir(), ".expense-tracker", "backup.key");
function key(create = false) {
  if (!existsSync(keyPath) && create) {
    mkdirSync(resolve(keyPath, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 });
    console.log("A new encryption key was created at " + keyPath + ". Store a separate secure copy.");
  }
  const bytes = readFileSync(keyPath);
  assert.equal(bytes.length, 32, "Choose the original 32-byte backup key");
  return bytes;
}
function wrangler(args, capture = false) {
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" };
  for (const name of ["LEDGER_SOURCE_URL", "LEDGER_RESEND_KEY_FILE", "RESEND_API_KEY"]) delete env[name];
  return execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", ...args], {
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    windowsHide: true,
    env,
  });
}
function temporary(run, filename = "ledger.sql") {
  const folder = mkdtempSync(join(dir, "tmp-")),
    path = join(folder, filename);
  try {
    return run(path);
  } finally {
    if (existsSync(path)) unlinkSync(path);
    rmdirSync(folder);
  }
}
function settings(cfg = read(file)) {
  const initialData = z.enum(["fresh", "migration"]).optional().parse(cfg.initialData);
  const signup = z.enum(["email-otp", "private"]).default("private").parse(cfg.signup);
  const owners = z
    .array(z.strictObject({ email: z.email(), legacyId: z.string().min(1).optional() }))
    .min(signup === "email-otp" ? 0 : 1)
    .parse(cfg.owners);
  if (signup === "email-otp") {
    assert.equal(initialData, "fresh", "Public signup requires a fresh database");
    assert.equal(owners.length, 0, "Public signup creates ledgers after OTP verification. Leave owners empty");
  }
  assert(
    !owners.some((o) => o.email.endsWith("@example.com")),
    "Replace the example email with an approved address",
  );
  assert.equal(new Set(owners.map((o) => o.email.toLowerCase())).size, owners.length, "Duplicate owner email");
  if (initialData === "fresh")
    assert(
      owners.every((owner) => !owner.legacyId),
      "Fresh ledgers cannot be linked to historical IDs",
    );
  return { ...cfg, owners, initialData, signup };
}
function buildSettings() {
  assert.equal(process.env.WORKERS_CI_BRANCH, "main", "Production builds must come from main");
  assert(/^[a-f0-9]{40}$/.test(process.env.WORKERS_CI_COMMIT_SHA ?? ""), "Missing build commit");
  assert(
    !process.env.LEDGER_RESEND_KEY_FILE && !process.env.RESEND_API_KEY && !process.env.OTP_SECRET,
    "Keep email credentials in the Worker and out of build variables",
  );
  // A clean checkout has no private state. Only bind the existing database
  // selected for this Worker. Never provision or seed a database in CI.
  const cfg = settings({
    ...read("cloud/config.example.json"),
    databaseId: process.env.D1_DATABASE_ID,
  });
  assert.equal(cfg.signup, "email-otp", "Automatic deployment requires the public email login configuration");
  assert(z.uuid().safeParse(cfg.databaseId).success, "Set D1_DATABASE_ID in Workers Builds");
  return cfg;
}
function checkSource(mode, kind) {
  if (mode === "fresh") assert.equal(kind, "--fresh", "Fresh setup cannot use historical records");
  if (mode === "migration") assert(["--postgres", "--pglite-copy"].includes(kind), "Choose a migration source");
}
function target(cfg, deploy = false) {
  const base = read("wrangler.json");
  const id = z.uuid().parse(cfg.databaseId);
  assert(id !== base.d1_databases[0].database_id, "Set a real D1 database ID");
  base.d1_databases[0].database_id = id;
  if (deploy) {
    assert(
      /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(cfg.hostname) && !cfg.hostname.endsWith("example.com"),
      "Set the application hostname",
    );
    const sender = z.email().safeParse(cfg.emailFrom);
    assert(sender.success, "Set emailFrom to an address on the verified sending domain");
    base.vars = {
      APP_ORIGIN: "https://" + cfg.hostname,
      EMAIL_FROM: sender.data,
      SIGNUP_MODE: cfg.signup,
    };
    // Wrangler rejects deployments missing either binding. Existing secrets
    // are inherited by name without fetching their values.
    base.secrets = { required: ["RESEND_API_KEY", "OTP_SECRET"] };
    base.routes = [{ pattern: cfg.hostname, custom_domain: true }];
  }
  write(live, base);
}
function deployWorker(commit) {
  const args = ["deploy", "--config", live];
  if (commit) return wrangler([...args, "--message", "main " + commit]);
  const keyFile = process.env.LEDGER_RESEND_KEY_FILE;
  const supplied = keyFile ? readFileSync(keyFile, "utf8") : process.env.RESEND_API_KEY;
  if (supplied === undefined) return wrangler(args);
  const apiKey = supplied.trim();
  assert(/^re_[A-Za-z0-9_-]{12,}$/.test(apiKey), "Use a Resend sending API key");
  // Install both bindings atomically on first release. Supplying another
  // key also rotates the code signing secret and invalidates pending codes.
  temporary((path) => {
    write(path, { RESEND_API_KEY: apiKey, OTP_SECRET: randomBytes(32).toString("hex") });
    wrangler([...args, "--secrets-file", path]);
  }, "secrets.json");
}
function remote(cmd, ...args) {
  // D1 export prints a signed link to the entire database. Keep it out
  // of terminal history and deployment logs.
  return wrangler(["d1", cmd, "DB", "--config", live, "--remote", ...args], cmd === "export");
}
async function source(kind) {
  if (kind === "--fresh") return {};
  if (kind === "--postgres") {
    assert(process.env.LEDGER_SOURCE_URL, "Set LEDGER_SOURCE_URL privately for the source database");
    const { Client } = await import("pg");
    const pg = new Client({ connectionString: process.env.LEDGER_SOURCE_URL, connectionTimeoutMillis: 10000 });
    await pg.connect();
    try {
      return await snapshot(pg);
    } finally {
      await pg.end();
    }
  }
  if (kind === "--pglite-copy") {
    const path = process.env.LEDGER_PGLITE_COPY;
    assert(
      path && existsSync(join(path, "PG_VERSION")),
      "Set LEDGER_PGLITE_COPY to an offline copy of the data directory",
    );
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite(path);
    try {
      return await snapshot(pg);
    } finally {
      await pg.close();
    }
  }
  throw new Error("Specify --fresh, --postgres or --pglite-copy");
}
function backup(local = false) {
  return temporary((path) => {
    if (local) wrangler(["d1", "export", "DB", "--local", "--output", path]);
    else remote("export", "--output", path);
    const sql = readFileSync(path);
    const dest = join(dir, (local ? "local-" : "d1-") + Date.now() + ".enc");
    writeFileSync(dest, seal(sql, key(true)), { flag: "wx", mode: 0o600 });
    const result = rehearse(open(readFileSync(dest), key()));
    console.log("Encrypted backup restored in memory and checked", dest, result.counts);
    return result;
  });
}
// Compare the effective build setting with the serving Worker before touching D1.
function checkServingWorker(cfg) {
  const inspect = (...args) => JSON.parse(wrangler([...args, "--config", live, "--json"], true));
  const { versions } = inspect("deployments", "status");
  assert(versions.length === 1 && versions[0].percentage === 100, "Review split deployments before migration");
  const id = z.uuid().parse(versions[0].version_id);
  const version = inspect("versions", "view", id);
  const bindings = (name) => version.resources.bindings.filter((binding) => binding.name === name);
  const db = bindings("DB");
  const origin = bindings("APP_ORIGIN");
  assert(version.id === id, "Unexpected serving version");
  assert(db.length === 1 && db[0].type === "d1" && db[0].id === cfg.databaseId, "Serving D1 binding differs");
  assert(origin.length === 1 && origin[0].text === "https://" + cfg.hostname, "Serving origin differs");
}
// Inspect migration metadata only. Never print financial records or owner identifiers.
function inspectMigrations(complete) {
  const expected = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
  const query = "SELECT name FROM d1_migrations ORDER BY id";
  const applied = JSON.parse(wrangler([
    "d1", "execute", "DB", "--config", live, "--remote", "--json", "--command", query,
  ], true))[0].results.map((row) => row.name);
  assert.deepEqual(applied, expected.slice(0, applied.length), "Unexpected D1 migration history");
  const pending = expected.slice(applied.length);
  console.log("Pending D1 migrations", pending.length ? pending.join(", ") : "none");
  if (complete) assert.equal(pending.length, 0, "Incomplete migration");
  else assert(applied.length >= 8, "Review older D1 schemas separately before upgrading");
  if (!pending.length) {
    const schema = JSON.parse(wrangler([
      "d1", "execute", "DB", "--config", live, "--remote", "--json", "--command",
      "SELECT count(*) n FROM sqlite_master WHERE (type='table' AND name='capture_requests') OR (type='index' AND name='captures_by_payment' AND tbl_name='capture_requests')",
    ], true))[0].results;
    assert.equal(schema[0].n, 2, "Missing capture request table or index");
  }
}
function prepared(cfg) {
  const plan = JSON.parse(open(readFileSync(archive), key()));
  checkSource(cfg.initialData, plan.source);
  assert.deepEqual(plan.owners, cfg.owners, "Owners changed. Prepare a new conversion");
  return plan;
}
async function main() {
  switch (action) {
    case "configure":
      writeFileSync(file, readFileSync("cloud/config.example.json"), { flag: "wx", mode: 0o600 });
      console.log("Edit " + file + " locally. Keep credentials out of this file.");
      break;
    case "owners": {
      checkSource(read(file).initialData, arg);
      assert(["--postgres", "--pglite-copy"].includes(arg), "Choose a source database");
      const data = await source(arg);
      console.table(data.users.map(({ id, email }) => ({ legacyId: id, previousEmail: email })));
      break;
    }
    case "prepare": {
      const { owners, initialData } = settings();
      const kind = arg ?? (initialData === "fresh" ? "--fresh" : undefined);
      checkSource(initialData, kind);
      if (existsSync(archive))
        throw new Error("Move the previous migration.enc to a secure location before preparing another copy");
      const result = convert(await source(kind), owners);
      const data = JSON.stringify({ ...result, owners, source: kind });
      writeFileSync(archive, seal(data, key(true)), { flag: "wx", mode: 0o600 });
      assert.equal(open(readFileSync(archive), key()), data);
      console.log("Verified conversion and encrypted package", result.counts);
      break;
    }
    case "report": {
      const cfg = settings();
      console.log(JSON.stringify(prepared(cfg).report, null, 2));
      break;
    }
    case "provision": {
      const cfg = settings();
      if (!cfg.databaseId) {
        const output = wrangler(
          ["d1", "create", "expense-tracker-db", "--location", "apac", "--no-update-config"],
          true,
        );
        const uuid = output.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)?.[0];
        if (!uuid)
          throw new Error(
            "Find expense-tracker-db in the dashboard and copy its ID to databaseId before continuing",
          );
        cfg.databaseId = uuid;
        write(file, cfg);
      }
      target(cfg);
      wrangler(["d1", "migrations", "apply", "DB", "--remote", "--config", live]);
      break;
    }
    case "install": {
      const cfg = settings(),
        plan = prepared(cfg);
      target(cfg);
      const count = JSON.parse(
        wrangler(
          [
            "d1",
            "execute",
            "DB",
            "--config",
            live,
            "--remote",
            "--json",
            "--command",
            "SELECT COUNT(*) n FROM users",
          ],
          true,
        ),
      )[0].results[0].n;
      assert.equal(count, 0, "Refusing to load into a nonempty database");
      temporary((path) => {
        writeFileSync(path, plan.sql + "\n" + readFileSync("edge/seed.sql", "utf8"), { mode: 0o600 });
        remote("execute", "--file", path, "--yes");
      });
      const result = backup();
      assert.deepEqual(
        JSON.parse(JSON.stringify(result.report)),
        plan.report,
        "D1 totals differ from the verified local copy",
      );
      console.log("D1 matched the conversion report for every ledger.");
      break;
    }
    case "preflight": {
      const cfg = settings();
      target(cfg);
      checkServingWorker(cfg);
      inspectMigrations(false);
      break;
    }
    case "backup":
      assert(!arg || arg === "--local", "Use --local for a development backup or omit it for D1");
      if (arg !== "--local") target(settings());
      backup(arg === "--local");
      break;
    case "restore-test": {
      const restored = rehearse(open(readFileSync(arg), key()));
      console.log("Verified database restore", restored.counts);
      break;
    }
    case "release":
    case "deploy": {
      const automated = action === "release";
      const cfg = automated ? buildSettings() : settings();
      target(cfg, true);
      if (automated) {
        checkServingWorker(cfg);
        inspectMigrations(false);
        wrangler(["d1", "migrations", "apply", "DB", "--remote", "--config", live]);
        inspectMigrations(true);
      }
      // New public accounts are created in D1 after verification. Never require
      // their email addresses in deployment configuration or fetch them here.
      const publicSignup = cfg.signup === "email-otp";
      const users = JSON.parse(
        wrangler(
          [
            "d1",
            "execute",
            "DB",
            "--config",
            live,
            "--remote",
            "--json",
            "--command",
            publicSignup
              ? "SELECT COUNT(*) n FROM users WHERE emailVerifiedAt IS NULL OR accessSubject IS NOT NULL"
              : "SELECT email FROM users",
          ],
          true,
        ),
      )[0].results;
      if (publicSignup) {
        assert.equal(users[0].n, 0, "Refusing to enable public signup over pre-provisioned accounts");
      } else
        assert.deepEqual(
          users.map((u) => u.email.toLowerCase()).sort(),
          cfg.owners.map((u) => u.email.toLowerCase()).sort(),
          "Review D1 owners before deploying",
        );
      deployWorker(automated ? process.env.WORKERS_CI_COMMIT_SHA : undefined);
      break;
    }
    default:
      throw new Error(
        "Use configure, owners, prepare, report, provision, install, preflight, backup, restore-test, deploy or release",
      );
  }
}
main().catch((err) => {
  // Database errors may contain private rows. Keep them out of shell logs.
  console.error(
    err instanceof assert.AssertionError
      ? err.message
      : err.code
        ? "Operation stopped (" + err.code + "). Check the configuration and previous step."
        : err.message,
  );
  process.exitCode = 1;
});
