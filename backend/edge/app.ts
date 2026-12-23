import { imports } from "./imports";
import express from "express";
import { z } from "zod";
import { Invalid } from "../src/services/domain";
import { Ledger } from "./db";
import { transactions } from "./transactions";
import { accounts } from "./accounts";
import { reports } from "./reports";
import { goals } from "./goals";
import type { Identity } from "./access";

export interface Dependencies {
  db: D1Database;
  origin: string;
  verify: (assertion: string) => Promise<Identity>;
  limit: (user: string) => Promise<boolean>;
  publicSignup?: boolean;
}

type User = { id: string; email: string; createdAt: string };

async function findUser(deps: Dependencies, identity: Identity, startSession: boolean) {
  const { email, subject } = identity;
  const lookup = deps.db
    .prepare(
      "SELECT id,email,createdAt FROM users WHERE email=? AND " +
        (deps.publicSignup ? "accessSubject=?" : "(accessSubject IS NULL OR accessSubject=?)"),
    )
    .bind(email, subject);
  if (!startSession || !deps.publicSignup) return lookup.first<User>();

  // Concurrent tabs may start the same session. Neither an email collision nor
  // a reissued Access identity may overwrite the binding of a previous owner.
  const [, result] = await deps.db.batch<User>([
    deps.db
      .prepare("INSERT INTO users(id,email,accessSubject) VALUES(?,?,?) ON CONFLICT DO NOTHING")
      .bind(crypto.randomUUID(), email, subject),
    lookup,
  ]);
  return result.results[0];
}

export function createApp(deps: Dependencies) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use(async (req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    const assertion = req.get("Cf-Access-Jwt-Assertion");
    if (!assertion) throw new Invalid("Sign in with Cloudflare Access", 401);
    if (!["GET", "HEAD"].includes(req.method)) {
      if (!deps.origin || req.get("origin") !== deps.origin) throw new Invalid("Origin not allowed", 403);
      if (req.method !== "DELETE" && !req.is("application/json")) throw new Invalid("Send JSON", 415);
    }
    const identity = await deps.verify(assertion);
    if (!(await deps.limit(identity.email))) throw new Invalid("Too many requests. Try again shortly.", 429);
    res.locals.identity = identity;
    next();
  });
  app.use(express.json({ limit: "128kb" }));
  app.post("/api/auth/session", async (req, res) => {
    z.strictObject({}).parse(req.body);
    const user = await findUser(deps, res.locals.identity, true);
    if (!user) throw new Invalid("Could not link this verified identity to a ledger", 403);
    res.json({ user });
  });
  app.use(async (_, res, next) => {
    const user = await findUser(deps, res.locals.identity, false);
    if (!user) throw new Invalid("Sign in to open your ledger", 403);
    res.locals.user = user;
    res.locals.ledger = new Ledger(deps.db, user.id);
    next();
  });
  app.get("/api/auth/me", (_, res) => {
    res.json({ user: res.locals.user });
  });
  app.get("/api/health", (_, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/imports", imports);
  app.use("/api/transactions", transactions);
  app.use("/api/ledger", accounts);
  app.use("/api", reports, goals);
  app.use((_, res) => {
    res.status(404).json({ error: "Unknown endpoint" });
  });
  const errors: express.ErrorRequestHandler = (err: unknown, _, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof Invalid) res.status(err.status).json({ error: err.message });
    else if (err instanceof z.ZodError)
      res.status(400).json({ error: err.issues[0]?.message ?? "Check your input" });
    else if (err instanceof Error && /fresh_revision|invalid_receipt/.test(err.message))
      res.status(409).json({ error: "The ledger changed. Refresh before trying again." });
    else if (err instanceof Error && /UNIQUE constraint failed/.test(err.message))
      res.status(409).json({ error: "This name, bill or record already exists" });
    else if (err instanceof Error && "status" in err && (err.status === 400 || err.status === 413))
      res.status(err.status).json({ error: "Invalid or oversized request" });
    else {
      console.error("Ledger operation failed", err instanceof Error ? err.name : "unknown");
      res.status(500).json({ error: "Could not complete this operation" });
    }
  };
  app.use(errors);
  return app;
}
