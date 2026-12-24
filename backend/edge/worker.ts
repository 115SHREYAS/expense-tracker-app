import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app";
import { authRouter } from "./auth";
import { resend } from "./resend";
export { PasswordHasher } from "./password-object";

interface Bindings {
  DB: D1Database;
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
    publicSignup: config.SIGNUP_MODE === "email-otp",
    deliver: resend(config.RESEND_API_KEY, config.EMAIL_FROM),
    limit: async (key) => (await config.AUTH_LIMIT.limit({ key })).success,
  }),
  limit: async (key) => (await config.API_LIMIT.limit({ key })).success,
});
app.listen(3001);
export default httpServerHandler({ port: 3001 });
