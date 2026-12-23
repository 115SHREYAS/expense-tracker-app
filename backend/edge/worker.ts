import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app";
import { access } from "./access";

interface Bindings {
  DB: D1Database;
  API_LIMIT: RateLimit;
  ACCESS_TEAM: string;
  ACCESS_AUD: string;
  APP_ORIGIN: string;
  SIGNUP_MODE?: string;
}
const config = env as unknown as Bindings;
const app = createApp({
  db: config.DB,
  origin: config.APP_ORIGIN,
  verify: access(config.ACCESS_TEAM, config.ACCESS_AUD),
  publicSignup: config.SIGNUP_MODE === "email-otp",
  limit: async (key) => (await config.API_LIMIT.limit({ key })).success,
});
app.listen(3001);
export default httpServerHandler({ port: 3001 });
