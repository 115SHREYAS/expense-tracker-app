import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { Invalid } from "../src/services/domain";
import { address, verification } from "./email-codes";
import {
  credentials,
  emailLogin,
  enrollment,
  mobileSessionSeconds,
  reset,
  sessionSeconds,
  type AuthOptions,
  type LoginUser,
} from "./email-login";

interface RouterOptions extends AuthOptions {
  limit: (key: string) => Promise<boolean>;
  localDemo?: boolean;
}
const requestCode = z.strictObject({ email: address });
export function authRouter(options: RouterOptions) {
  const router = Router();
  const login = emailLogin(options);
  const secure = !options.localDemo;
  const name = secure ? "__Host-expense_session" : "expense_demo_session";
  const grantName = secure ? "__Host-expense_verification" : "expense_demo_verification";
  const cookie = {
    secure,
    httpOnly: true,
    path: "/",
    sameSite: "strict" as const,
  };
  function read(req: Request, key: string) {
    const value = req
      .get("cookie")
      ?.split(";")
      .map((item) => item.trim())
      .find((item) => item.startsWith(key + "="))
      ?.slice(key.length + 1);
    return value && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
  }
  const network = (req: Request) => req.get("cf-connecting-ip") || req.ip || "unknown";
  const signIn = (res: Response, { user, token }: { user: LoginUser; token: string }) =>
    res
      .clearCookie(grantName, cookie)
      .cookie(name, token, { ...cookie, maxAge: sessionSeconds * 1000 })
      .json({ user });

  router.use(
    ["/auth/mobile/login", "/auth/login", "/auth/signup", "/auth/recovery", "/auth/setup", "/auth/reset"],
    async (req, _res, next) => {
      if (!(await options.limit(network(req))))
        throw new Invalid("Too many attempts. Try again in a minute.", 429);
      next();
    },
  );
  router.use(async (req, res, next) => {
    if (!res.locals.mobile) return next();
    if (req.path === "/auth/mobile/login") {
      const session = await login.login(credentials.parse(req.body), network(req), true);
      res.json({ ...session, expiresIn: mobileSessionSeconds });
      return;
    }
    const bearer = /^Bearer ([0-9a-f]{64})$/.exec(req.get("authorization") ?? "");
    if (!bearer) throw new Invalid("Sign in again", 401);
    const token = "mobile:" + bearer[1];
    if (req.path === "/auth/mobile/logout") {
      await login.logout(token);
      res.sendStatus(204);
      return;
    }
    const user = await login.current(token);
    if (!user) throw new Invalid("Sign in again", 401);
    res.locals.user = user;
    next("router");
  });
  router.post("/auth/login", async (req, res) => {
    signIn(res, await login.login(credentials.parse(req.body), network(req)));
  });
  for (const flow of ["signup", "recovery"] as const) {
    router.post("/auth/" + flow + "/request", async (req, res) => {
      const { email } = requestCode.parse(req.body);
      res.json(await login.request(flow, email, network(req)));
    });
    router.post("/auth/" + flow + "/verify", async (req, res) => {
      const { grant, purpose } = await login.verify(flow, verification.parse(req.body));
      res.cookie(grantName, grant, { ...cookie, maxAge: 600_000 }).json({ purpose });
    });
  }
  for (const purpose of ["signup", "setup", "reset"] as const) {
    router.post("/auth/" + purpose + "/complete", async (req, res) => {
      const input =
        purpose === "reset"
          ? { purpose, data: reset.parse(req.body) }
          : { purpose, data: enrollment.parse(req.body) };
      const session = await login.complete(input, read(req, grantName) ?? "");
      if (session) signIn(res, session);
      else res.clearCookie(grantName, cookie).clearCookie(name, cookie).sendStatus(204);
    });
  }
  router.post("/auth/logout", async (req, res) => {
    const token = read(req, name);
    if (token) await login.logout(token);
    res.clearCookie(grantName, cookie).clearCookie(name, cookie).sendStatus(204);
  });
  router.use(async (req, res, next) => {
    const token = read(req, name);
    const user = token && (await login.current(token));
    if (!user) throw new Invalid("Sign in to open your ledger", 401);
    res.locals.user = user;
    next();
  });
  return router;
}
