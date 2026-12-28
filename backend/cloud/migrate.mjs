import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const tables = [
  "users",
  "friends",
  "categories",
  "categorization_rules",
  "accounts",
  "bank_ranges",
  "card_statements",
  "schedules",
  "savings_goals",
  "budgets",
  "transactions",
  "expense_groups",
  "expense_group_bills",
  "transaction_splits",
  "claims",
  "settlements",
  "goal_contributions",
];
const money = new Set(["verifiedBalance", "opening", "total", "minimum", "amount", "targetAmount", "balance"]);
const dates = new Set(["verifiedOn", "firstDay", "lastDay", "date", "closing", "due", "openedOn", "targetDate", "start"]);
const camel = (s) => s.replace(/_([a-z])/g, (_, x) => x.toUpperCase());
function currency(value) {
  const str = String(value);
  if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(str))
    throw new Error("Amount requires manual review. Expected at most two decimals.");
  const [whole, frac = ""] = str.replace("-", "").split(".");
  return (str.startsWith("-") ? -1 : 1) * (Number(whole) * 100 + Number(frac.padEnd(2, "0")));
}
function normalize(field, value) {
  if (value == null) return null;
  if (money.has(field)) return currency(value);
  if (dates.has(field) || field === "createdAt") {
    const text = value instanceof Date ? value.toISOString() : String(value);
    if (dates.has(field)) return text.slice(0, 10);
    return new Date(/Z$|[+-]\d\d:\d\d$/.test(text) ? text : text + "Z").toISOString();
  }
  if (typeof value === "boolean") return Number(value);
  return value;
}

export async function snapshot(pg) {
  // Do not request any old login credentials. Keep timestamps in UTC and read one consistent snapshot.
  await pg.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await pg.query("SET LOCAL TIME ZONE 'UTC'");
    const available = await pg.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public'",
    );
    const names = new Set(available.rows.map((r) => r.table_name));
    for (const table of ["users", "categories", "transactions"])
      assert(names.has(table), "Missing source table " + table);
    const day = await pg.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='start_day'",
    );
    const data = {};
    for (const name of tables) {
      if (!names.has(name)) continue;
      const fields = name === "users" ? "id,email,created_at" + (day.rows.length ? ",start_day" : "") : "*";
      const result = await pg.query(
        "SELECT row_to_json(src)::text AS record FROM (SELECT " + fields + " FROM public." + name + ") src",
      );
      data[name] = result.rows.map((r) => JSON.parse(r.record));
    }
    return data;
  } finally {
    await pg.query("ROLLBACK");
  }
}
function literal(value) {
  if (value == null) return "NULL";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  assert(typeof value === "string" && !value.includes("\0"), "Unsupported field in source database");
  return (
    "'" +
    value.replaceAll("'", "''").replaceAll("\r", "'||char(13)||'").replaceAll("\n", "'||char(10)||'") +
    "'"
  );
}
function insert(name, record) {
  const fields = Object.keys(record);
  return (
    "INSERT INTO " +
    name +
    " (" +
    fields.map((k) => '"' + k + '"').join(",") +
    ") VALUES (" +
    fields.map((k) => literal(record[k])).join(",") +
    ");"
  );
}
export function schema(db) {
  for (const file of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    db.exec(readFileSync("migrations/" + file, "utf8"));
}
export function verify(db) {
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0, "Foreign key mismatch");
  const checks = [
    "SELECT 1 FROM transactions t JOIN schedules s ON t.scheduleId=s.id WHERE t.userId<>s.userId",
    "SELECT 1 FROM transactions t JOIN categories c ON t.categoryId=c.id WHERE c.scope NOT IN ('system','legacy',t.userId)",
    "SELECT 1 FROM transaction_splits x JOIN transactions t ON t.id=x.transactionId JOIN categories c ON c.id=x.categoryId WHERE c.scope NOT IN ('system','legacy',t.userId)",
    "SELECT 1 FROM budgets b JOIN categories c ON c.id=b.categoryId WHERE c.scope NOT IN ('system','legacy',b.userId)",
    "SELECT 1 FROM goal_contributions c JOIN savings_goals g ON c.goalId=g.id JOIN transactions t ON t.id=c.transactionId WHERE g.userId<>t.userId",
    "SELECT 1 FROM claims c JOIN settlements s ON c.id=s.claimId GROUP BY c.id HAVING SUM(s.amount)>c.amount",
    "SELECT 1 FROM transactions t WHERE t.kind IN ('EXPENSE','REFUND','FRIEND') AND (SELECT coalesce(SUM(amount),0) FROM claims WHERE transactionId=t.id)>t.amount",
    "SELECT 1 FROM transactions t WHERE t.isSplit AND t.kind IN ('EXPENSE','REFUND','FRIEND') AND (SELECT coalesce(SUM(amount),0) FROM transaction_splits WHERE transactionId=t.id)<>t.amount-CASE WHEN t.kind='FRIEND' THEN 0 ELSE (SELECT coalesce(SUM(amount),0) FROM claims WHERE transactionId=t.id) END",
    "SELECT 1 FROM transactions t WHERE t.kind='SETTLEMENT' AND t.amount*(CASE WHEN t.type='CREDIT' THEN 1 ELSE -1 END)<>coalesce((SELECT SUM(s.amount*(CASE WHEN b.kind='EXPENSE' THEN 1 ELSE -1 END)) FROM settlements s JOIN claims c ON c.id=s.claimId JOIN transactions b ON b.id=c.transactionId WHERE s.transactionId=t.id),0)",
  ];
  // Older exports predate group assignments.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='expense_group_bills'").get())
    checks.push(
    "SELECT 1 FROM expense_group_bills b JOIN expense_groups g ON b.groupId=g.id JOIN transactions t ON b.transactionId=t.id WHERE g.userId<>t.userId",
    );
  for (const [i, sql] of checks.entries())
    assert(!db.prepare(sql + " LIMIT 1").get(), "Ledger consistency check " + (i + 1) + " failed");
  return db.prepare("SELECT count(*) users,(SELECT count(*) FROM transactions) payments FROM users").get();
}
export function reconcile(db) {
  return db
    .prepare("SELECT id FROM users ORDER BY id")
    .all()
    .map(({ id }) => {
      const one = (query) => db.prepare(query).get(id);
      return {
        id,
        ...one(
          "SELECT count(*) payments,coalesce(SUM(amount),0) gross,coalesce(SUM(CASE WHEN kind='INCOME' THEN amount ELSE 0 END),0) income FROM transactions WHERE userId=?",
        ),
        ...one("SELECT coalesce(SUM(value),0) spending FROM spending WHERE userId=?"),
        ...one("SELECT count(*) budgets,coalesce(SUM(amount),0) budgetLimit FROM budgets WHERE userId=?"),
        ...one(
          "SELECT count(*) goals,coalesce(SUM((SELECT SUM(amount) FROM goal_contributions WHERE goalId=g.id)),0) saved FROM savings_goals g WHERE userId=?",
        ),
        accounts: db
          .prepare(
            "SELECT a.id,a.opening,coalesce(SUM(m.value),0) movement FROM accounts a LEFT JOIN movements m ON a.id=m.accountId AND (a.openedOn IS NULL OR m.date>=a.openedOn) WHERE a.userId=? GROUP BY a.id ORDER BY a.id",
          )
          .all(id),
        outstanding: db
          .prepare(
            "SELECT (t.kind='EXPENSE') receivable,SUM(c.amount-coalesce((SELECT SUM(amount) FROM settlements WHERE claimId=c.id),0)) remaining FROM claims c JOIN transactions t ON t.id=c.transactionId WHERE t.userId=? GROUP BY 1 ORDER BY 1",
          )
          .all(id),
      };
    });
}

export function convert(source, owners) {
  const db = new DatabaseSync(":memory:");
  try {
    schema(db);
    const data = {};
    for (const table of tables) {
      const fields = new Set(
        db
          .prepare("PRAGMA table_info(" + table + ")")
          .all()
          .map((c) => c.name),
      );
      data[table] = (source[table] ?? []).map((row) => {
        const record = {};
        for (const [k, v] of Object.entries(row)) {
          const f = camel(k);
          if (table === "users" && !["id", "email", "createdAt", "startDay"].includes(f)) continue;
          assert(fields.has(f), "Unmapped column " + table + "." + k);
          record[f] = normalize(f, v);
        }
        return record;
      });
    }
    assert(owners.length > 0 || Object.keys(source).length === 0, "Historical ledgers require owner mappings");
    for (const u of data.users) {
      const matches = owners.filter((o) => o.legacyId === u.id);
      assert(matches.length === 1, "Review every historical user ID in owners before conversion");
      u.email = matches[0].email.toLowerCase();
    }
    for (const owner of owners) {
      if (owner.legacyId)
        assert(
          data.users.some((u) => u.id === owner.legacyId),
          "Unknown historical owner ID",
        );
      else data.users.push({ id: randomUUID(), email: owner.email.toLowerCase() });
    }
    for (const c of data.categories) c.scope ??= c.isCustom ? "legacy" : "system";
    for (const r of data.categorization_rules) r.scope ??= r.createdFromUserEdit ? "legacy" : "system";
    const categories = new Map(data.categories.map((c) => [c.id, c.name]));
    const splits = new Map();
    for (const s of data.transaction_splits)
      splits.set(s.transactionId, (splits.get(s.transactionId) ?? 0) + s.amount);
    for (const t of data.transactions) {
      const name = categories.get(t.categoryId);
      t.kind ??=
        (t.isSplit && splits.get(t.id) !== t.amount) ||
        ["Transfer", "ATM Withdrawal", "Investment"].includes(name)
          ? "REVIEW"
          : t.type === "DEBIT"
            ? "EXPENSE"
            : name === "Salary"
              ? "INCOME"
              : "REVIEW";
    }
    // Resolve references in dependency order, including duplicates linked to refunds.
    const pending = new Map(data.transactions.map((t) => [t.id, t])),
      ordered = [],
      visiting = new Set();
    function visit(t) {
      if (!pending.has(t.id)) return;
      assert(!visiting.has(t.id), "Cyclic payment link");
      visiting.add(t.id);
      if (pending.has(t.linkedId)) visit(pending.get(t.linkedId));
      ordered.push(t);
      pending.delete(t.id);
    }
    for (const t of data.transactions) visit(t);
    assert.equal(ordered.length, data.transactions.length, "Duplicate payment IDs");
    data.transactions = ordered;
    const sql = tables.flatMap((table) => data[table].map((row) => insert(table, row))).join("\n");
    db.exec(sql);
    for (const table of tables)
      assert.equal(
        db.prepare("SELECT count(*) n FROM " + table).get().n,
        data[table].length,
        "Unexpected count in " + table,
      );
    db.exec(readFileSync("edge/seed.sql", "utf8"));
    const counts = verify(db);
    return { sql, counts, report: reconcile(db) };
  } finally {
    db.close();
  }
}
