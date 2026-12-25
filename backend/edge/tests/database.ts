import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";

export async function database() {
  const mf = new Miniflare({
    modules: true,
    script: "export default {fetch(){return new Response()}}",
    d1Databases: ["DB"],
    compatibilityDate: "2026-06-01",
  });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  try {
    for (const file of [
      ...readdirSync("migrations")
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => "migrations/" + f),
      "edge/seed.sql",
    ]) {
      const sql = readFileSync(file, "utf8").replace(/^--.*$/gm, "");
      const statements = sql.split(/;\s*(?=CREATE |INSERT |ALTER |DROP |$)/).filter((s) => s.trim());
      await db.batch(statements.map((s) => db.prepare(s)));
    }
    return { db, close: () => mf.dispose() };
  } catch (e) {
    await mf.dispose();
    throw e;
  }
}
