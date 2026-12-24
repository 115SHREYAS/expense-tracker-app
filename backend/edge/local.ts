import { Router } from "express";
import { authRouter } from "./auth";
// Only referenced by wrangler.demo.json. The deployable Worker has no demo identity.
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app";
export { PasswordHasher } from "./password-object";

const origin = "http://127.0.0.1:8787";
const db = (env as unknown as { DEMO_DB: D1Database }).DEMO_DB;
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
auth.use(
  authRouter({
    db,
    localDemo: true,
    publicSignup: true,
    secret: "loopback-only-email-code-fixture-unusable-on-live",
    limit: async () => true,
    deliver: async (_email, code, id) => {
      for (const [key, message] of mail) if (message.expires < Date.now()) mail.delete(key);
      mail.set(id, { code, expires: Date.now() + 60_000 });
    },
  }),
);
const app = createApp({ db, origin, auth, limit: async () => true });
app.listen(3001);
const server = httpServerHandler({ port: 3001 });
export default {
  async fetch(request, bindings, ctx) {
    if (new URL(request.url).origin !== origin || request.headers.get("host") !== "127.0.0.1:8787")
      return new Response("Loopback only", { status: 403 });
    return server.fetch!(request, bindings, ctx);
  },
} satisfies ExportedHandler;
