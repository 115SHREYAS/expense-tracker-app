// Started by the opt-in Android host test. One process, ephemeral D1, no mail or external services.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createApp } from "../app";
import { authRouter } from "../auth";
import { hashPassword, matchesPassword } from "../password-hash";
import { database } from "./database";

async function serve() {
  const { db, close } = await database();
  try {
    const limit = async () => true;
    const auth = authRouter({
      db, limit, publicSignup: false, localDemo: true,
      secret: randomBytes(32).toString("hex"),
      passwords: { hash: async (p) => hashPassword(p), matches: async (p, h) => matchesPassword(p, h) },
      deliver: async () => { throw new Error("Mail disabled"); },
    });
    for (const id of ["diner", "other"]) {
      await db.batch([
        db.prepare("INSERT INTO users(id,email,emailVerifiedAt) VALUES(?,?,unixepoch())").bind(id, id + "@example.test"),
        db.prepare("INSERT INTO user_credentials(userId,username,passwordHash) VALUES(?,?,?)")
          .bind(id, id, hashPassword("local-fixture-only")),
      ]);
    }
    const server = createApp({ db, origin: "http://127.0.0.1:8787", auth, limit }).listen(8787, "127.0.0.1");
    await once(server, "listening");
    try {
      console.log("fixture-ready");
      process.stdin.resume();
      await once(process.stdin, "end");
    } finally {
      server.close();
      server.closeAllConnections();
    }
  } finally { await close(); }
}
serve().catch(() => { console.error("Local fixture failed. Check dependencies and loopback port 8787."); process.exitCode = 1; });
