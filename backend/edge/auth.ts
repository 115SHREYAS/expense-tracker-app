import { Router, type Request } from "express";
import { z } from "zod";
import { Invalid } from "../src/services/domain";
import { address, emailLogin, sessionSeconds, verification, type EmailOptions } from "./email-login";

interface AuthOptions extends EmailOptions {
  limit: (key: string) => Promise<boolean>;
  localDemo?: boolean;
}
const requestCode = z.strictObject({ email: address });
export function authRouter(options: AuthOptions) {
  const router = Router();
  const login = emailLogin(options);
  const secure = !options.localDemo;
  const name = secure ? "__Host-expense_session" : "expense_demo_session";
  const cookie = { secure, httpOnly: true, path: "/", sameSite: "strict" as const };
  const read = (req: Request) => {
    const value = req
      .get("cookie")
      ?.split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(name + "="))
      ?.slice(name.length + 1);
    return value && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
  };
  const network = (req: Request) => req.get("cf-connecting-ip") || req.ip || "unknown";
  router.use(["/auth/request", "/auth/verify"], async (req, _res, next) => {
    if (!(await options.limit(network(req))))
      throw new Invalid("Too many attempts. Try again in a minute.", 429);
    next();
  });
  router.post("/auth/request", async (req, res) => {
    const { email } = requestCode.parse(req.body);
    res.json(await login.request(email, network(req)));
  });
  router.post("/auth/verify", async (req, res) => {
    const { token, user } = await login.verify(verification.parse(req.body));
    res.cookie(name, token, { ...cookie, maxAge: sessionSeconds * 1000 }).json({ user });
  });
  router.post("/auth/logout", async (req, res) => {
    const token = read(req);
    if (token) await login.logout(token);
    res.clearCookie(name, cookie).sendStatus(204);
  });
  router.use(async (req, res, next) => {
    const token = read(req);
    const user = token && (await login.current(token));
    if (!user) throw new Invalid("Sign in to open your ledger", 401);
    res.locals.user = user;
    next();
  });
  return router;
}
