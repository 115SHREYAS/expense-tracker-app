// Local-only acceptance test. Run from backend with tsx, never bundled with the Worker.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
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
    (await promisify(execFile)("adb", ["-s", serial, ...args], { timeout: 240000 })).stdout.trim();
  assert.equal(await adb("shell", "getprop", "ro.kernel.qemu"), "1");
  assert.equal(await adb("emu", "avd", "name").then((s) => s.split(/\s/)[0]), "Expense_API_35");
  assert.doesNotMatch(await adb("reverse", "--list"), /tcp:8787/);
  const capture = process.argv[3] === "capture";
  const upgrade = process.argv[4] === "upgrade";
  const pkg = capture ? "dev.expense.tracker.personal.debug" : "dev.expense.tracker.debug";
  const listener = pkg + "/dev.expense.tracker.capture.TestListener";
  const grants = ["android.permission.POST_NOTIFICATIONS", "android.permission.RECEIVE_SMS"];
  const revoke = async () => {
    await adb("shell", "cmd", "notification", "disallow_listener", listener);
    for (const permission of grants) await adb("shell", "pm", "revoke", pkg, permission);
  };
  // Start with the saved earlier debug app/test pair on this isolated AVD.
  // Replace in place only after a queued create (capture) or a queued edit (manual).
  const upgradeDebug = async () => {
    const version = async () => (await adb("shell", "dumpsys", "package", pkg)).match(/versionCode=(\d+)/)?.[1];
    const old = Number(await version());
    const target = Number(readFileSync("../android/app/build.gradle", "utf8").match(/versionCode (\d+)/)?.[1]);
    assert.ok(old >= 12 && target > old, "Install the previous debug pair first");
    const flavor = capture ? "personal" : "play";
    const root = "../android/app/build/outputs/apk/";
    for (const apk of [
      flavor + "/debug/app-" + flavor + "-debug.apk",
      "androidTest/" + flavor + "/debug/app-" + flavor + "-debug-androidTest.apk",
    ]) assert.match(await adb("install", "-r", root + apk), /Success/);
    assert.equal(Number(await version()), target);
    console.log("Updated debug pair in place from code", old, "to", target, "while offline");
  };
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
      stage === "ledger"
        ? "dev.expense.tracker.LedgerJourneyTest"
        : ["alerts", "approve", "repay", "review", "trial", "revoked"].includes(stage)
          ? "dev.expense.tracker.CaptureJourneyTest"
          : "dev.expense.tracker.MobileJourneyTest",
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
    if (process.argv[3] === "documents") {
      const { stdout } = await promisify(execFile)(
        process.platform === "win32" ? "python" : "python3",
        ["-B", "../android/tools/emulator_documents.py", serial],
        { timeout: 300000 },
      );
      console.log(stdout);
      const payments = await db.prepare("SELECT amount,reference,app FROM transactions").all();
      assert.deepEqual(payments.results, [{ amount: 4207, reference: "00075918", app: "Samsung Wallet" }]);
      console.log("D1 confirmed one payment, amount 4207 paise.");
      return;
    }
    if (process.argv[3] === "ledger") {
      await run("ledger");
      const session = await fetch(url + "auth/login", {
        method: "POST",
        headers: { origin, "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "diner", password }),
      });
      const cookie = session.headers
        .getSetCookie()
        .find((c) => c.startsWith("expense_demo_session="))!
        .split(";")[0];
      const load = async (path: string) => {
        const response = await fetch(url + path, { headers: { origin, cookie } });
        assert.equal(response.status, 200);
        return response.json();
      };
      const ledger = (await load("ledger")) as {
        accounts: { balance: number; type: string; verified: { balance: number; stale: boolean } | null }[];
        toCollect: number;
        schedules: { next: string | null }[];
      };
      const summary = (await load("analytics/summary")) as {
        totalExpense: number;
        totalIncome: number;
        bankChange: number;
        transactionCount: number;
      };
      assert.equal(ledger.toCollect, 5200);
      assert.equal(ledger.accounts.find((a) => a.type === "CARD")?.balance, 0);
      assert.equal(ledger.accounts.find((a) => a.type === "BANK")?.balance, -5499.99);
      const verified = ledger.accounts.find((a) => a.type === "BANK")?.verified;
      assert.equal(verified?.stale, false);
      assert.equal(verified?.balance, -5499.99);
      const { goals } = (await load("goals")) as { goals: { savedAmount: number }[] };
      assert.equal(goals[0].savedAmount, 10.01);
      const [budget] = (await load("analytics/budget-status")) as { amount: number; spent: number }[];
      assert.equal(budget.spent, 1000);
      assert.equal(budget.amount, 1250.01);
      assert.equal(ledger.schedules[0].next, null);
      assert.equal(summary.totalIncome, 0);
      assert.equal(summary.totalExpense, 1300);
      assert.equal(summary.bankChange, -6500);
      assert.equal(summary.transactionCount, 5);
      console.log(
        "Web confirmed both statement orders, payoff, undo/rematch and forecast. Spending 1300, owed 5200, bank -5499.99.",
      );
      return;
    }
    await disconnect();
    if (capture) {
      for (const permission of grants) await adb("shell", "pm", "grant", pkg, permission);
      await adb("shell", "cmd", "notification", "allow_listener", listener);
      await run("alerts");
      await adb("shell", "am", "start", "-W", "-n", pkg + "/dev.expense.tracker.MainActivity");
      const sms = "INR 600 debited A/c XX4321 at Kaveri Restaurant via UPI Ref DEMO-001";
      assert.match(await adb("emu", "sms", "send", "5550", sms), /OK/);
      await delay(6000);
      await run("approve");
      if (upgrade) await upgradeDebug();
    } else await run("offline");
    if (capture && upgrade) {
      await run("mask");
      await run("maskedRestart");
      // The dedicated AVD is still disconnected. Verify the original approval
      // again after a full boot, before giving WorkManager any route to D1.
      const bootId = () => adb("shell", "cat", "/proc/sys/kernel/random/boot_id");
      const before = await bootId();
      await adb("reboot");
      for (let i = 0; i < 120; i++) {
        await delay(2000);
        try {
          if ((await bootId()) !== before && (await adb("shell", "getprop", "sys.boot_completed")) === "1")
            break;
        } catch {
          // adbd disconnects during boot.
        }
      }
      assert.notEqual(await bootId(), before);
      assert.equal(await adb("shell", "getprop", "sys.boot_completed"), "1");
      assert.equal((await adb("emu", "avd", "name")).split(/\s/)[0], "Expense_API_35");
      console.log("Rebooted offline with the approval still queued");
    }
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
    // The server commit precedes the cache transaction and WorkManager completion.
    // Let the worker finish before the next instrumentation force-stop. Otherwise
    // the next approval can sit behind an interrupted worker's exponential backoff.
    if (upgrade) {
      await delay(12000);
      await checkBackground();
      assert.equal(await db.prepare("SELECT COUNT(*) n FROM transactions").first("n"), 1);
    }
    await run(capture ? "repay" : "sync");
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
      ledger: { accounts: { id: string; balance: number }[]; toCollect: number };
      "analytics/summary": { totalExpense: number; totalIncome: number };
      transactions: {
        total: number;
        transactions: {
          id: string;
          date: string;
          description: string;
          amount: number;
          type: string;
          revision: number;
          categoryId: string;
          hash: string;
          reference: string;
        }[];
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
    if (capture) {
      const check = async () => {
        const ledger = await web("ledger");
        assert.equal(ledger.accounts[0].balance, 500.01);
        assert.equal(ledger.toCollect, 200);
        const summary = await web("analytics/summary");
        assert.equal(summary.totalExpense, 300);
        assert.equal(summary.totalIncome, 0);
        const { total, transactions } = await web("transactions");
        assert.equal(total, 2);
        const bill = transactions.find((t) => t.reference === "DEMO-001")!;
        assert.equal(bill.hash, "manual:" + requestId);
        assert.equal(transactions.find((t) => t.reference === "DEMO-002")?.amount, 100);
        return { transactions, accountId: ledger.accounts[0].id };
      };
      const { transactions, accountId } = await check();
      const post = async (path: string, data: object) => {
        const response = await fetch(url + "imports" + path, {
          method: "POST",
          headers: { origin, cookie, "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        assert.equal(response.status, 200);
        return response.json() as Promise<{ batch: string; duplicates: number }>;
      };
      const { batch } = await post("", { source: "HDFC", accountId, total: 2 });
      const rows = transactions.map(({ amount, type, date, reference }) => ({
        amount,
        type,
        date: date.slice(0, 10),
        reference,
        description: "UPI/" + reference,
      }));
      assert.equal((await post("/" + batch + "/rows", { offset: 0, rows })).duplicates, 2);
      await post("/" + batch + "/commit", {});
      await check();
      console.log("Web statement preserved spending 300, bank change -500, owed 200, income 0");
      await run("review");
      await check();
      await run("trial");
      assert.equal((await web("analytics/summary")).totalExpense, 300);
      await revoke();
      await run("revoked");
    } else {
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
      if (upgrade) await upgradeDebug();
      await web("transactions/" + bill.id, { revision: bill.revision, categoryId: "system-1" });
      await connect();
      await run("conflict");
      assert.equal((await web("transactions")).transactions[0].categoryId, "system-1");
    }
    await db.prepare("UPDATE login_sessions SET expiresAt=unixepoch()-1").run();
    await run("expired");
    await run("logout");
    // Instrumentation force-stops the target. Reopen normally to let WorkManager
    // recover the persisted revocation, including its backoff on slow emulators.
    await adb("shell", "am", "start", "-W", "-n", pkg + "/dev.expense.tracker.MainActivity");
    for (let i = 0; i < 120; i++) {
      if (!(await db.prepare("SELECT COUNT(*) n FROM login_sessions WHERE userId='other'").first("n"))) break;
      await delay(1000);
    }
    assert.equal(
      await db.prepare("SELECT COUNT(*) n FROM login_sessions WHERE userId='other'").first("n"),
      0,
    );
    console.log("Passed process death, offline retry, expiry, switching users and logout");
  } finally {
    server.close();
    if (capture) await revoke();
    if (connected) await adb("reverse", "--remove", "tcp:8787");
    await close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
