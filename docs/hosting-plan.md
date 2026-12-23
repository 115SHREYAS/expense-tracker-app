# Archived alternative with Cloudflare Pages and Neon

23 December 2026 · Personal use by 2–3 people · Existing domain

Follow the [Cloudflare deployment guide](./cloudflare-setup.md) for the implemented hosting setup. This earlier option keeps the PostgreSQL backend and uses a second provider. Its database instructions apply only to Neon.

## Earlier recommendation

Use **Cloudflare Pages Free** for the React app and **a new Neon Free project in Singapore** for the Node.js API and PostgreSQL. The target is $0 per month for hosting, including HTTPS and two subdomains. The existing domain still has its usual renewal cost. This plan replaces the earlier paid recommendation.

| Address | What runs there | Free plan |
| --- | --- | --- |
| `expenses.example.com` | Vite build served by Cloudflare Pages | [Unlimited static requests](https://developers.cloudflare.com/pages/functions/pricing/) and [500 builds/month](https://developers.cloudflare.com/pages/platform/limits/). |
| `api.example.com/api` | Express with a Fetch adapter on Neon Functions | [1 million calls, 10 active and 400 waiting capacity-hours per project per month](https://neon.com/functions). Custom domains and TLS are included. |
| Private application data | Neon PostgreSQL in the same project | [1 GB per project, 100 compute unit hours per month and 5 GB monthly public transfer](https://neon.com/docs/introduction/plans). The API and database share the transfer quota. |

The two addresses are examples. Leave the rest of the domain, including its email records, alone. Both providers support CNAME records at the current DNS provider. No domain transfer is needed. [Pages subdomains](https://developers.cloudflare.com/pages/configuration/custom-domains/) · [Neon Functions domains](https://neon.com/docs/compute/functions/custom-domains)

### Staying at $0

- Select a **Free** organization for the new Neon project. Check the plan even if you already have a Neon account. [Neon Free](https://neon.com/pricing) requires no card and has no trial deadline. Exhausting monthly database compute or public transfer suspends compute until reset. Running out of storage prevents writes that need more space. Keep the project on Free and accept interruptions if limits are reached.
- Three people opening the tracker three times a day, with ten API calls each time, would make about 2,700 calls in 30 days. At an illustrative 100 KB outbound per call, that is about 270 MB. These are planning assumptions. An old transaction history, large exports or repeated imports could use more. Check actual database size before moving and review compute, storage and transfer usage after the first week.
- Allow idle services to sleep. Avoid uptime pings that query the database. Neon Free suspends idle database compute after five minutes. The first request may take longer. Show a waking state and retry safe reads. Use the existing request ID for a repeated manual payment.
- Keep statements in memory during imports. Avoid an object storage bucket, a dedicated background server, paid monitoring and paid build runners. Restrict account creation to the intended users on the API. An email typed into a public sign-up form is not proof of identity. Use existing accounts or one-time invitations and disable open registration.
- Keep encrypted database exports on a device you control and test restoring them. Free [restore history](https://neon.com/docs/introduction/plans) covers up to six hours and 1 GB of changes. Take a backup before major imports or migrations and regularly thereafter. A spending CSV omits account and settlement relationships.

## Compatibility check

The [ledger](../backend/src/services/ledger.ts#L59) uses a PostgreSQL transaction and row lock to prevent duplicate repayments. The [SBI importer](../backend/src/parsers/sbi-parser.ts) supports password-protected Excel files. [Neon Functions](https://neon.com/docs/compute/functions/overview) offers Node.js 24 in Singapore, with [2 GiB per isolate](https://neon.com/docs/compute/functions/reference/runtime-limits). This preserves PostgreSQL and most of the current Node code.

A temporary local prototype bundled the Express API as an ES module and wrapped it using [srvx toFetchHandler](https://srvx.h3.dev/guide/node). After guarding the Node-only startup check, the bundled health route responded. With an isolated PGlite database, registration, login, a ₹6,000 dinner shared six ways, and a 10,000-row synthetic SBI spreadsheet preview worked through the adapter. The file was about 2 MB. No user records were used. No hosted instance was tested and the prototype did not change application code.

Two changes are needed before deploying.

1. Separate the local `app.listen` launcher from the imported Express app. The CommonJS `require.main === module` check in [index.ts](../backend/src/index.ts) failed inside the ES module bundle. Export a function handler that accepts a Web Request and returns a Web Response. Keep development startup intact.
2. The adapter returned an empty client IP in local tests. The current [Express limiter](https://express-rate-limit.mintlify.app/reference/error-codes) logged an error and different users could share one limit. Use authenticated user IDs for private routes, shared login throttling and only verified proxy metadata. Test that one person's login attempts cannot lock out another. Reject missing JWT secrets at startup and remove the fallback in [auth](../backend/src/routes/auth.ts) and [verification](../backend/src/middleware/auth.ts).

## Deployment sequence

1. Prepare a clean release including the two new migrations, ledger code, tests, lockfiles and CSV template currently in the working tree. Keep local environment files, account data and statements out of the release.
2. Create a fresh Neon Free project in AWS Singapore with Postgres and Functions. Use a separate empty test project for synthetic data. Keep the existing database untouched during rehearsal. Apply migrations using a direct connection in the release process. Use a restricted database role for the API with a small connection pool. Check interactive transactions against real Postgres. [Neon connection variables](https://neon.com/docs/compute/functions/environment-variables)
3. In the backend, run `npm ci`, `npm run prisma:generate`, `npm run build` and `npm test`. Add and bundle the Fetch entry with the application. Set `NODE_ENV=prod`, a new server-only `JWT_SECRET` and the exact `FRONTEND_URL`. Deploy the [Neon Function](https://neon.com/docs/compute/functions/deploy) with the CLI. Use its generated URL for testing first. Register the API subdomain and add the CNAME Neon supplies. If using Cloudflare DNS, keep this record DNS-only for certificate validation.
4. On Cloudflare Pages set the repository root directory to `frontend`, build with `npm run build`, and publish `dist`. Set `VITE_API_URL=https://api.example.com/api` using the real API host. Add the website subdomain through Pages before creating its CNAME. Port the [Vercel security headers](../frontend/vercel.json) to `frontend/public/_headers`. Keep API responses private and uncached.
5. Verify deep links, CORS preflights, authentication, account isolation, protected SBI files, imports near the 10 MiB application limit, CSV downloads and waking from idle. Test both the custom API domain and the native Function URL. The [function endpoint is public](https://neon.com/docs/compute/functions/authentication), so the API must enforce authorization on both. Check the database through an authenticated read. The current health route only checks the process.

## Free alternatives

**Easiest fallback** — Keep Pages and Neon Postgres. Run the existing Node server on a [Render Free web service](https://render.com/docs/free) if the function adapter fails staging. This avoids needing a Fetch adapter. A free service sleeps after 15 idle minutes and may take about a minute to wake. Use a free workspace without a payment method to avoid bandwidth or build overages. If a card is required, skip this fallback. Render's free Postgres expires after 30 days.

**Cloudflare only** — Feasible with a larger rewrite. [Containers require Workers Paid](https://developers.cloudflare.com/containers/). A free design would move spreadsheet parsing into the browser and redesign writes using [SQLite Durable Object transactions](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) or guarded [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/). The [free Worker CPU budget](https://developers.cloudflare.com/workers/platform/pricing/) is 10 ms per invocation. [Prisma 7's D1 connector](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/sqlite#cloudflare-d1) lacks the interactive transactions this app uses. Occasional traffic reduces total calls, but each import still needs to fit the runtime limits.

## Switching over and retiring the old hosting

1. **Identify the authoritative data.** Local settings reference Vercel and Neon. Confirm the active API provider, domains, DNS, scheduled jobs, environment and database in the hosting dashboards. The development database hostname failed to resolve earlier. That does not establish the state of production. The temporary local PGlite database is separate. Export it separately if anyone entered records there.
2. **Rehearse a restore.** Keep an encrypted independent [PostgreSQL archive](https://www.postgresql.org/docs/current/app-pgdump.html) of the source including migration history. [Restore](https://www.postgresql.org/docs/current/app-pgrestore.html) to a clean, isolated target, verify the migration history against the schema and resolve any drift. Run [Prisma migrate deploy](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/development-and-production) once in the release job. For a deliberately empty database, apply all migrations and seed the default categories. The existing `prisma:seed` script forces DES, so use a target-specific seed job.
3. **Verify both history and new operations.** Compare per-user counts, raw debit and credit totals, category totals, account balances, open claims, budgets and goals. Explain differences caused by review classifications and rounding. Run the [regression suite](../backend/tests/ledger.test.ts) plus real PostgreSQL staging tests for concurrent repayments, upload retries, protected SBI files, cross-user isolation and direct links. Check ₹6,000 split six ways, five receipts and a card payoff. Expect ₹1,000 spending, ₹0 income and ₹0 remaining to collect.
4. **Cut over with one writer.** Pause old writes, take a final export, repeat the tested restore and migration into the clean production target, then repeat reconciliation. Test with a staging hostname before switching the public domain. Check sign-in, statement import, reports and exports. Rotate secrets and expect users to sign in again.
5. **Plan rollback before accepting writes.** Before any new writes, routing can return to the old stack. After new writes, pause writes again and reconcile changes before switching databases. Keep a verified local backup and the prior release for a suggested seven-day rollback window. If the old hosting charges for staying online, use the tested offline restore as the rollback path and stop billable resources once the cutover is confirmed.
6. **Decommission only verified resources.** After reconciliation and the rollback window, retire the old deployment jobs, API and frontend, revoke credentials, remove obsolete DNS records and cancel unused billing. Delete the old database last, after confirming the retained backup and obtaining explicit approval. Check for shared projects and unrelated databases before closing accounts.
