import { runJobs } from "./mcp-jobs";
import { Router } from "express";
import { authRouter } from "./auth";
// Only referenced by wrangler.demo.json. The deployable Worker has no demo identity.
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app";
import { integration } from "./mcp";
import { PasswordHasher, passwordService } from "./password-object";
import { randomBytes } from "node:crypto";
export { PasswordHasher };

const origin = "http://127.0.0.1:8787";
const { DEMO_DB: db, PASSWORDS } = env as unknown as {
  DEMO_DB: D1Database;
  PASSWORDS: DurableObjectNamespace<PasswordHasher>;
};
if (!db) throw new Error("Use the dedicated local D1 configuration");
// One-shot test inbox available only to a client holding the local challenge.
const mail = new Map<string, { code: string; expires: number }>();
const auth = Router();
auth.post("/auth/demo-mail", (req, res) => {
  const id = req.body?.challengeId;
  const message = mail.get(id);
  mail.delete(id);
  if (!message || message.expires < Date.now()) {
    res.sendStatus(404);
    return;
  }
  res.json({ code: message.code });
});
// workerd only permits randomness during a request. Keep this local key
// in the same isolate as the one-shot test inbox.
let routes: Router | undefined;
auth.use((req, res, next) => {
  routes ??= authRouter({
    db,
    localDemo: true,
    publicSignup: true,
    secret: randomBytes(32).toString("hex"),
    passwords: passwordService(PASSWORDS),
    limit: async () => true,
    deliver: async (_email, message, id) => {
      if (message.kind === "notice") return;
      const { code } = message;
      for (const [key, message] of mail) if (message.expires < Date.now()) mail.delete(key);
      mail.set(id, { code, expires: Date.now() + 60_000 });
    },
  });
  return routes(req, res, next);
});
const app = createApp({ db, origin, auth, limit: async () => true });
app.listen(3001);
const server = httpServerHandler({ port: 3001 });
export default {
  async scheduled(event) {
    await runJobs(db, origin, event.scheduledTime);
  },
  async fetch(request, bindings, ctx) {
    if (new URL(request.url).origin !== origin || request.headers.get("host") !== "127.0.0.1:8787")
      return new Response("Loopback only", { status: 403 });
    return (
      (await integration(request, db, origin, async () => true)) ?? server.fetch!(request, bindings, ctx)
    );
  },
} satisfies ExportedHandler;
