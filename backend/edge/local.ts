// Only referenced by wrangler.demo.json. The deployable Worker has no demo identity.
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app";

const origin = "http://127.0.0.1:8787";
const db = (env as unknown as { DEMO_DB: D1Database }).DEMO_DB;
if (!db) throw new Error("Use the dedicated local D1 configuration");
const app = createApp({
  db,
  origin,
  verify: async () => ({ email: "demo@local.invalid", subject: "demo" }),
  limit: async () => true,
});
app.listen(3001);
const server = httpServerHandler({ port: 3001 });
export default {
  async fetch(request, bindings, ctx) {
    if (new URL(request.url).origin !== origin || request.headers.get("host") !== "127.0.0.1:8787")
      return new Response("Loopback only", { status: 403 });
    const copy = new Request(request) as typeof request;
    copy.headers.set("Cf-Access-Jwt-Assertion", "local");
    return server.fetch!(copy, bindings, ctx);
  },
} satisfies ExportedHandler;
