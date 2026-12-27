import { runJobs } from "./mcp-jobs";
import { httpServerHandler } from "cloudflare:node";
import { env, waitUntil } from "cloudflare:workers";
import { createApp } from "./app";
import { integration } from "./mcp";
import { authRouter } from "./auth";
import { resend } from "./resend";
import { PasswordHasher, passwordService } from "./password-object";
export { PasswordHasher };

interface Bindings {
  DB: D1Database;
  PASSWORDS: DurableObjectNamespace<PasswordHasher>;
  API_LIMIT: RateLimit;
  AUTH_LIMIT: RateLimit;
  RESEND_API_KEY: string;
  OTP_SECRET: string;
  EMAIL_FROM: string;
  APP_ORIGIN: string;
  SIGNUP_MODE?: string;
}
const config = env as unknown as Bindings;
const app = createApp({
  db: config.DB,
  origin: config.APP_ORIGIN,
  auth: authRouter({
    db: config.DB,
    secret: config.OTP_SECRET,
    defer: waitUntil,
    passwords: passwordService(config.PASSWORDS),
    publicSignup: config.SIGNUP_MODE === "email-otp",
    deliver: resend(config.RESEND_API_KEY, config.EMAIL_FROM),
    limit: async (key) => (await config.AUTH_LIMIT.limit({ key })).success,
  }),
  limit: async (key) => (await config.API_LIMIT.limit({ key })).success,
});
app.listen(3001);
const server = httpServerHandler({ port: 3001 });
export default {
  async scheduled(event) {
    await runJobs(config.DB, config.APP_ORIGIN, event.scheduledTime);
  },
  async fetch(request, bindings, ctx) {
    const response = await integration(
      request,
      config.DB,
      config.APP_ORIGIN,
      async (key, auth) => (await (auth ? config.AUTH_LIMIT : config.API_LIMIT).limit({ key })).success,
    );
    return response ?? server.fetch!(request, bindings, ctx);
  },
} satisfies ExportedHandler;
