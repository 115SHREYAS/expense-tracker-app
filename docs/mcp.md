# Ask a chat about your spending

The Cloudflare Worker and its local demo provide two read-only tools. An approved chat can see payment descriptions, dates, amounts, categories, account names and IDs, and shared bill totals across your ledger. Descriptions may contain personal information. Choose a client you trust with that data.

## Connect, check an answer and disconnect

1. Open your account menu in Expense Tracker and choose **Connected Apps**. Copy the server address ending in `/mcp`.
2. Add a remote Streamable HTTP server in a compatible chat. Choose OAuth and let the client register automatically. Never paste a password, browser cookie or phone token into chat.
3. Sign in to Expense Tracker if prompted. Check the account and callback domain. The client supplies its own display name. Choose **Allow read access** only for a connection you started. **Deny** returns to the app without granting access.
4. Try “How much did I spend personally last month? Break it down by category and include Activity links.” Open a link to verify the dates, account, individual payments and allocations. Use “Find my payments at Kaveri Restaurant on 29–30 November 2026” for the [sample dinner](../README.md#try-a-shared-bill).
5. Return to **Connected Apps** and choose **Refresh** to check the last successful tool and time. **Disconnect** removes that approval, including refresh access. Other connections remain independent. The chat may retain information it already received. Signing out of the web app leaves approvals in place. A password reset removes them.

## Local setup

Use Node 24 and the [local demo instructions](../README.md#run-locally). The demo applies [migration 0010](../backend/migrations/0010_connected_apps.sql) to local D1. Use synthetic data and a client running on the same computer with `http://127.0.0.1:8787/mcp`. A hosted chat cannot reach this loopback server. The separate PostgreSQL development server and Android client do not host MCP.

For a repeatable integration check from the repository root, run

```sh
npm ci --prefix frontend
cd backend
npm ci
npm run prisma:generate
npm run cloud:test
```

The [packaged Worker check](../backend/edge/mcp.smoke.mjs) uses disposable Miniflare D1, browser and phone session fixtures, the official TypeScript v2 OAuth client and both v2 and v1 Streamable HTTP clients. It exercises registration, consent, discovery, calls, Activity filters, expiry, replay and revocation. To rerun the Worker tests after building the Cloudflare frontend, use `npm run edge:smoke` in `backend`.

## Reading the results

Both tools require inclusive `startDate` and `endDate` ledger dates in `YYYY-MM-DD` format, up to 366 days. Optionally supply one exact `accountName` or an `accountId` from a payment. All currency fields use integer INR paise. Divide by 100 for rupees.

* `summarize_spending` returns signed personal totals and categories, gross expenses paid before sharing, gross refunds, repayments received, current receivables for bills in the period, bank change and counts of pending and review entries. Personal amounts use D1 spending allocations. Refunds reduce spending on their posting date. Card payoffs affect bank movement only. Outstanding shares include later settlements, even when those receipts fall outside the query dates.
* `find_payments` optionally matches a literal `merchant` substring in the description. It returns the newest 10 rows by default, up to `limit` 25. When `hasMore` is true, narrow the range or use Activity. Each payment has an unsigned face amount, direction, treatment, signed personal allocations and a direct link. Transfers, repayments, pending and matched copies contribute zero personal spending. Use the summary for period totals.

For the sample dinner, expect 60000 gross paid, 30000 personal, 10000 repaid, 20000 still outstanding and −50000 bank change. Compare the merchant search with the full two-day period so the separate repayment is visible.

## Client and hosting requirements

* The Worker uses the [official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) v2.6.0 for [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). The [2026-07-28 protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) supports per-request metadata and `server/discover`. The same handler serves `2025-11-25` clients using `initialize`. Neither path needs session affinity. No ledger writes, dashboards or background tasks are exposed.
* Clients need [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), dynamic public client registration with token endpoint authentication method `none`, authorization code with S256 PKCE and `resource` equal to the exact MCP URL on authorization and token requests. Register an HTTPS or local loopback callback. The Worker accepts server-side requests without Origin and browser requests from its own origin. Cross-origin browser clients, confidential clients and client metadata document registration are outside this version.
* The Worker implements the grant lifecycle in D1 with SDK metadata schemas. Each approval grants only `spending:read`. Codes expire in two minutes, access tokens in one hour. Registering for `refresh_token` allows rotation for up to 30 days. Redeeming an already used valid code or refresh token revokes that connection. The database holds credential digests. Last use records only the tool name and time. Keep tokens, request bodies and authorization URLs out of diagnostics. Treat database backups as sensitive.
* Hosted setup uses the existing HTTPS `APP_ORIGIN` without a trailing slash, rate limit bindings, web login and D1 migration 0010. Worker-first routes cover `/mcp`, `/oauth/*`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`. The app serves consent at `/connect`. An unauthenticated MCP request should return 401 with a resource metadata challenge, and discovery should return JSON.

Before a production rollout, check those routes through the intended hostname and repeat the consent, query and disconnect flow with the target chat and a synthetic ledger. Confirm it displays Activity links and stops retrieving data after disconnect. Local SDK tests do not establish compatibility with a specific hosted chat or production edge configuration.
