import { Invalid } from "../src/services/domain";

type Value = string | number | null;
export class Ledger {
  constructor(
    readonly db: D1Database,
    readonly user: string,
  ) {}
  sql(query: string, ...params: Value[]) {
    const statement = this.db.prepare(query);
    return params.length ? statement.bind(...params) : statement;
  }
  async rows<T>(sql: string, ...values: Value[]) {
    return (await this.sql(sql, ...values).all<T>()).results;
  }
  one<T>(sql: string, ...values: Value[]) {
    return this.sql(sql, ...values).first<T>();
  }

  // Read the revision before any validation. A competing writer causes the
  // CHECK constraint to fail, rolling back every statement in the D1 batch.
  async change<T>(plan: (queue: (statement: D1PreparedStatement) => void) => Promise<T>) {
    const owner = await this.one<{ version: number }>("SELECT version FROM users WHERE id=?", this.user);
    if (!owner) throw new Invalid("Unknown account", 403);
    const batch = [
      this.sql(
        "UPDATE users SET version=CASE WHEN version=? THEN version+1 ELSE -1 END WHERE id=?",
        owner.version,
        this.user,
      ),
    ];
    const result = await plan((statement) => batch.push(statement));
    if (batch.length > 1) await this.db.batch(batch);
    return result;
  }
  async owns(table: "expense_groups" | "accounts" | "schedules" | "savings_goals" | "budgets", id: string) {
    return Boolean(await this.one("SELECT id FROM " + table + " WHERE userId=? AND id=?", this.user, id));
  }
  async category(id: string | null) {
    if (
      id &&
      !(await this.one("SELECT id FROM categories WHERE scope IN ('system',?) AND id=?", this.user, id))
    )
      throw new Invalid("Unknown category");
  }
  async account(id: string | null) {
    if (id && !(await this.owns("accounts", id))) throw new Invalid("Choose one of your own accounts");
  }
}
