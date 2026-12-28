import { automation } from "./mcp-jobs";
import { actions } from "./mcp-actions";
import { dashboard, dashboardInput } from "./insights";
import { imports } from "./imports";
import express from "express";
import { z } from "zod";
import { Invalid } from "../src/services/domain";
import { Ledger } from "./db";
import { transactions } from "./transactions";
import { accounts } from "./accounts";
import { reports } from "./reports";
import { goals } from "./goals";
import { connectedApps } from "./mcp-oauth";

export interface Dependencies {
  db: D1Database;
  origin: string;
  auth: express.RequestHandler;
  limit: (user: string) => Promise<boolean>;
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
    // Native requests never consume ambient browser credentials. Keep the exception
    // small, even if more web routes are added later.
    if (req.get("x-expense-client") === "android") {
      if (["origin", "cookie", "sec-fetch-site"].some((h) => req.get(h) !== undefined))
        throw new Invalid("Browser credentials not allowed", 403);
      const allowed =
        (req.method === "GET" &&
          [
            "/api/auth/me",
            "/api/transactions",
            "/api/analytics/overview",
            "/api/analytics/planning",
            "/api/ledger",
            "/api/categories",
            "/api/budgets",
            "/api/goals",
            "/api/transactions/export",
          ].includes(req.path)) ||
        (["GET", "POST"].includes(req.method) &&
          /^\/api\/ledger\/accounts\/[\w-]+\/reconcile$/.test(req.path)) ||
        (req.method === "POST" &&
          [
            "/api/auth/mobile/login",
            "/api/auth/mobile/logout",
            "/api/transactions",
            "/api/ledger/accounts",
            "/api/ledger/friends",
            "/api/ledger/groups",
            "/api/categories",
            "/api/ledger/statements",
            "/api/ledger/schedules",
            "/api/budgets",
            "/api/goals",
            "/api/imports",
          ].includes(req.path)) ||
        (req.method === "POST" &&
          /^\/api\/(imports\/[\w-]+\/(rows|commit)|goals\/[\w-]+\/contributions)$/.test(req.path)) ||
        (req.method === "PUT" && req.path === "/api/analytics/planning") ||
        (req.method === "PUT" &&
          /^\/api\/(ledger\/(accounts|groups)|budgets|goals)\/[\w-]+$/.test(req.path)) ||
        (req.method === "DELETE" &&
          /^\/api\/(ledger\/(friends|groups|schedules)|budgets|goals)\/[\w-]+$/.test(req.path)) ||
        (["POST", "DELETE"].includes(req.method) && /^\/api\/transactions\/[\w-]+\/split$/.test(req.path)) ||
        (req.method === "PATCH" && /^\/api\/transactions\/[a-zA-Z0-9_-]+$/.test(req.path));
      if (!allowed) throw new Invalid("Unsupported mobile request", 403);
      res.locals.mobile = true;
    }
    if (!["GET", "HEAD"].includes(req.method)) {
      if (!res.locals.mobile && (!deps.origin || req.get("origin") !== deps.origin))
        throw new Invalid("Origin not allowed", 403);
      if (req.method !== "DELETE" && !req.is("application/json")) throw new Invalid("Send JSON", 415);
    }
    next();
  });
  app.use(express.json({ limit: "128kb" }));
  app.use("/api", deps.auth);
  app.use("/api", async (_, res, next) => {
    const user = res.locals.user;
    if (!user?.id) throw new Invalid("Sign in to open your ledger", 401);
    if (!(await deps.limit(user.id))) throw new Invalid("Too many requests. Try again shortly.", 429);
    res.locals.ledger = new Ledger(deps.db, user.id);
    next();
  });
  app.use("/api/transactions", (req, res, next) => {
    if (res.locals.mobile) {
      if (req.method === "POST" && req.path === "/")
        z.object({ requestId: z.string().uuid() }).parse(req.body);
      if (req.method === "PATCH" || req.path.endsWith("/split"))
        z.object({ revision: z.number().int().positive() }).parse(req.body);
    }
    next();
  });
  app.get("/api/auth/me", async (_, res) => {
    if (res.locals.mobile) {
      const ledger: Ledger = res.locals.ledger;
      // Refuse to advertise sync until the owner-scoped retry table is available.
      const state = await ledger.one<{ version: number }>(
        "SELECT version FROM users WHERE id=? AND EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='capture_requests')",
        ledger.user,
      );
      if (!state) throw new Invalid("Sync is temporarily unavailable", 503);
      res.json({ user: res.locals.user, syncProtocol: 1, ledgerVersion: state.version });
      return;
    }
    res.json({ user: res.locals.user });
  });
  app.get("/api/health", (_, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/connected-apps/reports", automation);
  app.use("/api/connected-apps/actions", actions);
  app.post("/api/insights", async (req, res) => {
    res.json(await dashboard(res.locals.ledger, deps.origin, dashboardInput.parse(req.body)));
  });
  app.use("/api/connected-apps", connectedApps(deps.origin));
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
    else if (
      res.locals.mobile &&
      err instanceof Error &&
      /UNIQUE constraint failed: .*externalBill/.test(err.message)
    )
      res
        .status(422)
        .json({ error: "This external bill is already in Activity. Check the original payment." });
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
