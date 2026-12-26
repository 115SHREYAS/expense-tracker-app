// Local-only acceptance test. Run from backend with tsx, never bundled with the Worker.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../app";
import { authRouter } from "../auth";
import { hashPassword, matchesPassword } from "../password-hash";
import { database } from "./database";

async function main() {
  const serial = process.argv[2];
  assert.match(serial, /^emulator-\d+$/);
  const adb = async (...args: string[]) =>
    (await promisify(execFile)("adb", ["-s", serial, ...args], { timeout: 150000 })).stdout.trim();
  assert.equal(await adb("shell", "getprop", "ro.kernel.qemu"), "1");
  assert.equal(await adb("emu", "avd", "name").then((s) => s.split(/\s/)[0]), "Expense_API_35");
  assert.doesNotMatch(await adb("reverse", "--list"), /tcp:8787/);
  const pkg = "dev.expense.tracker.debug";
  const run = async (stage: string) => {
    await adb("shell", "am", "force-stop", pkg);
    console.log("Starting", stage);
    const output = await adb(
      "shell",
      "am",
      "instrument",
      "-w",
      "-e",
      "class",
      "dev.expense.tracker.MobileJourneyTest",
      "-e",
      "journey",
      stage,
      pkg + ".test/androidx.test.runner.AndroidJUnitRunner",
    );
    console.log(output);
    assert.match(output, /OK \(1 test\)/);
  };
  const { db, close } = await database();
  const origin = "http://127.0.0.1:8787";
  const limit = async () => true;
  const auth = authRouter({
    db,
    localDemo: true,
    publicSignup: false,
    limit,
    secret: randomBytes(32).toString("hex"),
    passwords: { hash: async (p) => hashPassword(p), matches: async (p, h) => matchesPassword(p, h) },
    deliver: async () => {
      throw new Error("Mail is disabled");
    },
  });
  const server = createApp({ db, origin, auth, limit }).listen(0, "127.0.0.1");
  let connected = false;
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port + "/api/";
    const connect = async () => {
      await adb("reverse", "tcp:8787", "tcp:" + address.port);
      connected = true;
    };
    const disconnect = async () => {
      await adb("reverse", "--remove", "tcp:8787");
      connected = false;
    };
    const password = "local-fixture-only";
    for (const name of ["diner", "other"]) {
      await db.batch([
        db
          .prepare("INSERT INTO users(id,email,emailVerifiedAt) VALUES(?,?,unixepoch())")
          .bind(name, name + "@example.test"),
        db
          .prepare("INSERT INTO user_credentials(userId,username,passwordHash) VALUES(?,?,?)")
          .bind(name, name, hashPassword(password)),
      ]);
    }
    // The dedicated AVD holds only fixtures. A fresh app sandbox also resets WorkManager.
    await adb("shell", "pm", "clear", pkg);
    await connect();
    await run("setup");
    await disconnect();
    await run("offline");
    await run("restart");
    const requestId = await adb("shell", "run-as", pkg, "cat", "files/journey-id");
    assert.match(requestId, /^[a-f0-9-]{36}$/);
    // Instrumentation force-stops its target. Start normally while still offline so
    // Android can schedule the pending work, then leave the app in the background.
    const launch = await adb("shell", "am", "start", "-W", "-n", pkg + "/dev.expense.tracker.MainActivity");
    assert.match(launch, /Status: ok/);
    await adb("shell", "input", "keyevent", "KEYCODE_HOME");
    // Outlast the 25-second HTTP timeout before restoring the route. A foreground
    // refresh must not be the reason this test sees a transaction in D1.
    await delay(26000);
    const checkBackground = async () => {
      const resumed = (await adb("shell", "dumpsys", "activity", "activities"))
        .split("\n")
        .filter((line) => /ResumedActivity[:=]/.test(line));
      assert.ok(
        resumed.length && resumed.every((line) => !line.includes(pkg)),
        "Expected the launcher in front",
      );
    };
    await checkBackground();
    assert.equal(await db.prepare("SELECT COUNT(*) n FROM transactions").first("n"), 0);
    await connect();
    console.log("Waiting for background retry without reopening the app");
    for (let i = 0; i < 150; i++) {
      if (await db.prepare("SELECT COUNT(*) n FROM transactions").first("n")) break;
      await delay(2000);
    }
    assert.equal(await db.prepare("SELECT COUNT(*) n FROM transactions").first("n"), 1);
    await checkBackground();
    console.log("WorkManager posted one transaction in the background");
    await run("sync");
    const login = await fetch(url + "auth/login", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "diner", password }),
    });
    const cookie = login.headers
      .getSetCookie()
      .find((c) => c.startsWith("expense_demo_session="))!
      .split(";")[0];
    type WebResults = {
      ledger: { accounts: { balance: number }[]; toCollect: number };
      "analytics/summary": { totalExpense: number };
      transactions: {
        total: number;
        transactions: { id: string; revision: number; categoryId: string; hash: string; reference: string }[];
      };
    };
    const web = async <P extends string>(path: P, patch?: object) => {
      const response = await fetch(url + path, {
        method: patch ? "PATCH" : "GET",
        headers: { origin, cookie, "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      assert.equal(response.status, 200);
      return response.json() as Promise<P extends keyof WebResults ? WebResults[P] : unknown>;
    };
    const { accounts, toCollect } = await web("ledger");
    assert.equal(accounts[0].balance, 400);
    assert.equal(toCollect, 300);
    assert.equal((await web("analytics/summary")).totalExpense, 300.01);
    const { transactions, total } = await web("transactions");
    assert.equal(total, 1);
    const bill = transactions[0];
    assert.equal(bill.reference, "00075918");
    assert.equal(bill.hash, "manual:" + requestId);
    console.log("Web ledger confirmed one split, balance 400, owed 300 and spending 300.01", bill.hash);
    await disconnect();
    await run("edit");
    await web("transactions/" + bill.id, { revision: bill.revision, categoryId: "system-1" });
    await connect();
    await run("conflict");
    assert.equal((await web("transactions")).transactions[0].categoryId, "system-1");
    await db.prepare("UPDATE login_sessions SET expiresAt=unixepoch()-1").run();
    await run("expired");
    await run("logout");
    for (let i = 0; i < 40; i++) {
      if (!(await db.prepare("SELECT COUNT(*) n FROM login_sessions WHERE userId='other'").first("n"))) break;
      await delay(250);
    }
    assert.equal(
      await db.prepare("SELECT COUNT(*) n FROM login_sessions WHERE userId='other'").first("n"),
      0,
    );
    console.log("Passed process death, offline retry, conflict, expiry, switching users and logout");
  } finally {
    server.close();
    if (connected) await adb("reverse", "--remove", "tcp:8787");
    await close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
