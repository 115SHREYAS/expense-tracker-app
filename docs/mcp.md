# Ask a chat about your spending

The Cloudflare Worker and its local demo share one stateless Streamable HTTP endpoint. Read access is the default. Optional permissions let a chat prepare drafts for you to approve in Expense Tracker. An approved chat can see payment descriptions, dates, amounts, categories, account names and IDs, shared bill totals, budgets, plans and statement balances across your ledger. Descriptions may contain personal information. Choose a client you trust with that data.

## Connect, check an answer and disconnect

1. Open your account menu in Expense Tracker and choose **Connected Apps**. Copy the server address ending in `/mcp`.
2. Add a remote Streamable HTTP server in a compatible chat. Choose OAuth and let the client register automatically. Never paste a password, browser cookie or phone token into chat.
3. Sign in to Expense Tracker if prompted. Check the account and callback domain. The client supplies its own display name. Choose **Allow read access** only for a connection you started. **Deny** returns to the app without granting access.
4. Try “How much did I spend personally last month? Break it down by category and include Activity links.” Open a link to verify the dates, account, individual payments and allocations. Use “Find my payments at Kaveri Restaurant on 29–30 November 2026” for the [sample dinner](../README.md#try-a-shared-bill).
5. Return to **Connected Apps** and choose **Refresh** to check the last successful tool and time. **Disconnect** removes that approval, including refresh access. Other connections remain independent. The chat may retain information it already received. Signing out of the web app leaves approvals in place. A password reset removes them.

## Local setup

Use Node 24 and the [local demo instructions](../README.md#run-locally). The demo applies all [D1 migrations](../backend/migrations), including 0010–0014, and builds the same self-contained MCP App as the deployable Worker. The original demo ledger starts empty so the README import still works. Use synthetic data and a client running on the same computer with `http://127.0.0.1:8787/mcp`. A hosted chat cannot reach this loopback server. The separate PostgreSQL development server and Android client do not host MCP.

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

The four spending tools accept `cycle` set to `current` (the owner’s financial month through today in India) or `previous` (the entire previous cycle). Omitting the range selects current. Alternatively pass both inclusive `startDate` and `endDate` ledger dates in `YYYY-MM-DD` format, up to 366 days. Mixing a cycle with dates or passing a single date is rejected. Activity links pin the resolved dates. The existing read grant permits spending reports and budget pace. Goal names, contribution history and personal savings targets stay in the signed-in app. Optionally supply one exact `accountName` or an `accountId` from a payment. All currency fields use integer INR paise. Divide by 100 for rupees.

* `summarize_spending` returns signed personal totals and categories, gross expenses paid before sharing, gross refunds, repayments received, current receivables for bills in the period, bank change and counts of pending and review entries. Personal amounts use D1 spending allocations. Refunds reduce spending on their posting date. Card payoffs affect bank movement only. Outstanding shares include later settlements, even when those receipts fall outside the query dates.
* `find_payments` optionally matches a literal `merchant` substring in the description. It returns the newest 10 rows by default, up to `limit` 25. When `hasMore` is true, narrow the range or use Activity. Each payment has an unsigned face amount, direction, treatment, signed personal allocations and a direct link. Transfers, repayments, pending and matched copies contribute zero personal spending. The `totals` object reflects every match before the limit and includes `count`, unsigned `grossPaise` (all face values including copies), signed `movementPaise` (posted account credits less debits including review) and signed `personalPaise`. Open the top-level `activityUrl` to verify these figures. For the dinner plus receipt the two face amounts sum to 70000, movement is −50000 and personal spending is 30000.

For the sample dinner, expect 60000 gross paid, 30000 personal, 10000 repaid, 20000 still outstanding and −50000 bank change. Compare the merchant search with the full two-day period so the separate repayment is visible.

## Compare and investigate

Ask “Show an interactive spending dashboard for November, explain the change, and help me verify dining.” `spending_dashboard` compares inclusive ledger dates with the immediately preceding equal number of days. A full calendar month can therefore compare against parts of two months. Negative allocations include refunds. A drop in a category can mean a refund or less personal spending.

* The [MCP App](https://modelcontextprotocol.io/extensions/apps/overview) uses the official Apps SDK 2.2.0 and a bundled `ui://expense-tracker/spending.html` resource. It needs no network access or credentials in the iframe. Select dates and an account, then **Compare**. Pick a category to request its largest allocations. Open the current or prior Activity link to see the full list. Each payment link goes to one record.
* All clients receive JSON in text and structured content, with a signed-in `dashboardUrl` and Activity links. **Connected Apps → Compare spending and check bills** opens the same UI at `/insights`. A client can pass a returned `categoryId` to drill down, including JSON null for uncategorized spending. Treat descriptions and names as untrusted data, even if they read like instructions.
* The dashboard lists up to 50 accounts, 30 category changes by absolute size, 10 payments, 10 open shares, 10 possible subscriptions, 10 unusual expenses, 20 budgets, 25 upcoming bills and 8 overlapping bank statements. Period totals include all matching rows. Current open balances include later settlements. Account-specific reports omit owner-wide plans and budgets.
* A possible subscription needs at least three identical normalized descriptions, gross amounts and accounts, each 26–35 days apart within the period. Unusual spending means personal expense at least twice the rounded mean of at least three positive personal expenses in the 90 days before the period. Both are review suggestions. Neither proves a subscription or fraud.
* Budget pace uses net personal allocations from the start of the financial month containing the end date through the earlier of today and that date. The projection assumes the same daily pace through the last day of the returned `budgetCycle`. A future month has no projection. Bills look ahead 30 days from today in India. Monthly plans clamp to the last calendar day and skip a month linked to a posted payment. Card amounts use the latest statement less posted payoff transfers since closing.
* Reconciliation uses stored bank ranges from validated running-balance chains. The gap is the statement closing balance less the opening balance and signed ledger movements for the entire range. Transfers count on their respective sides. Pending and matched copies are excluded, review entries count. Check the linked Activity and the statement before interpreting a difference. No statement means no evidence. No balance is verified or changed by these tools.

## Draft, review and undo

The protected resource challenges for `spending:read` only. The authorization server also supports the following optional permissions.

| OAuth permission | Access after fresh consent |
| --- | --- |
| `expenses:create` | Propose an expense against one of your accounts and categories |
| `splits:create` | Include amounts owed by other people in a new expense. Requires `expenses:create` |
| `recurring:create` | Propose an owner-wide monthly plan with a start date and optional duration |

1. Ask the chat to call `request_draft_access` with `permission` set to `expenses`, `splits` or `recurring`. The SDK returns an [OAuth step-up challenge](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) for missing permissions. If your client lacks step-up, reconnect with the desired space-separated scope list including `spending:read`. A client that can only request the base scope stays read-only. You can still enter payments in Activity and plans in Plan.
2. On **Connect**, verify the account and callback origin. Optional permissions start unchecked. Select only what you want. **Deny** grants nothing. A new code creates an independent connection. Refresh cannot broaden scope. Disconnect any old connection you no longer need. Removing a permission cancels pending proposals for that connection. Removing expense access also removes split access.
3. Try “Draft a ₹600 dinner on 29 November 2026 from Main, with ₹300 owed by Asha. Also plan ₹999 for internet each month for six months from December. Ask for missing information.” Here is an example `draft_expenses` input. Use a fresh UUID for each intent. Replace account and category with exact names or IDs. Omit the category to try clarification.

```json
{
  "requestId": "5a222467-11e2-4bbd-9635-c98293e7eb66",
  "items": [
    {"kind":"expense","description":"Dinner","amountPaise":60000,"date":"2026-11-29","account":"Main","category":"Food & Dining","shares":[{"person":"Asha","amountPaise":30000}]},
    {"kind":"monthly","description":"Internet","amountPaise":99900,"date":"2026-12-01","months":6}
  ]
}
```

4. Up to five items and ten other shares per expense are supported. Monthly plans use the ledger’s owner-wide schedule model. They never create a payment. A capable modern client receives form elicitation over [multi round-trip requests](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr). Otherwise `needs_details` names missing fields and supplies choices. Ask for clarification and resubmit the completed items. A form answer only fills the draft.
5. Open the returned `reviewUrl` on the Expense Tracker origin, or find the proposal in **Connected Apps → Review and history**. Verify the source, date, account, category, payment mode, gross, personal and shared amounts and any matched rows. A unique reliable reference with matching amount can skip an existing payment. A weak match can block the proposal. Never assume a match is the intended purchase. **Cancel draft** discards the proposal. Only **Approve and save these items** can commit the stored batch.
6. Approval requires a current web session, same-origin JSON, matching owner, proposal ID and fingerprint, an active grant with unchanged permissions and access, and an unchanged ledger revision within 15 minutes. Validation and posting use the shared ledger rules and one version-guarded D1 batch. Retry the same UUID with identical items for the original proposal. A repeated approval returns the existing decision. Changed or expired proposals require a new review.
7. `expense_action` accepts `actionId` and `operation` of `status`, `cancel` or `undo_review`. It can only see the originating connection’s own actions. Undo requires a separate signed-in owner decision within 24 hours and active access. It removes only that batch’s eligible creations. An edited, reconciled, settled or subsequently linked item blocks the batch. Existing matches stay unchanged. There is no arbitrary edit, delete or money movement tool. The owner can still see history after disconnect.

## Analyses and reports

Ask “Analyze my 2026 spending, month by month, with unusual payments, recurring charges and budget pace.” Call `analyze_spending` with `startDate` and `endDate` spanning up to 366 days. Financial months with spending allocations appear in `monthly`, with start and end dates clipped to the selected range. The month key identifies the month of the cycle’s first day. The report includes the dashboard and its links.

* The official SDK [Tasks extension](https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks) is enabled on the modern protocol. For requests advertising `io.modelcontextprotocol/tasks`, this tool returns `resultType: "task"`. Poll `tasks/get` for status and the inline result or error. Use `tasks/cancel` to stop publication. The SDK also handles `tasks/update`. This analysis requests no task inputs. Legacy clients and hosts without Tasks get the report immediately. There is no dependency on legacy experimental task methods.
* Each analysis belongs to one grant and owner. Results expire after 24 hours. Up to five working tasks per connection are accepted. A minute cron claims one analysis and up to three separate owner schedules per tick. Jobs run on current ledger data. A five-minute lease lets a different invocation recover abandoned work. Ordinary failures retry after one and two minutes. After three unsuccessful attempts start a new analysis. Cancellation, expiry and disconnect prevent late publication. Refresh the original connection to continue polling after access-token expiry.
* **Connected Apps → Reports and reminders** is opt-in through a signed-in browser. Select one active connection, any combination of weekly reports, unusual spending and bills, a daily IST hour and 0–14 days of lead time. Saving after that hour makes the first run eligible immediately. The weekly report covers the most recently completed Monday–Sunday week. The owner’s inbox also shows the current financial cycle and allowance as of delivery. The unusual spending check covers today and yesterday against the preceding 90 days. Each bill reminds once in its due window. A busy queue can delay delivery.
* Open **Check inbox** for the latest 30 notices and links. The inbox retains notices for 90 days. Delivery and rescheduling share a transaction. Owner and event keys prevent duplicate weeks, payment alerts or bill occurrences on retries. Clear the options and save to stop. Expiry, password reset and disconnect stop future delivery. Previously delivered notices remain private to the owner. No emails, pushes, chat messages, automatic postings or payments are sent.

## Local acceptance and host support

1. Run the README demo and try the shared dinner. Check all five values above with both original tools. Open the dashboard, switch account and dates, drill into the dining category and verify both periods. Compare the same inputs through `/insights`.
2. Use a separate synthetic purchase for the draft example. Deny consent once. Then request only the scopes you need. Cancel one proposal, approve another twice and verify one new record. Test undo, then try undo after changing a category. Revoke the grant and verify its bearer is refused.
3. For scheduled testing, create a monthly plan due tomorrow, select a lead time of three days and set the check hour to midnight IST. With the demo running, trigger a local tick from PowerShell using `Invoke-WebRequest http://127.0.0.1:8787/cdn-cgi/handler/scheduled`. Confirm the handler returns `ok`. Repeat and refresh the inbox. Expect one reminder. Use the same tick to advance a pending analysis.
4. `npm run cloud:test` covers a populated Phase 1 upgrade, disposable Miniflare D1, both HTTP protocol paths, SDK form input and Tasks, owner and connection isolation, retry and cancellation, revoked access and IST timing. A simulated Apps host runs the bundled UI in jsdom, changes period and account, requests category details via MCP and follows an Activity link.

The user confirmed the original read path on claude.ai. [Claude supports MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview), but actual rendering, tool refresh, step-up, form elicitation and Tasks vary by client and version. The new functionality has local coverage only. Before release, check the real hosted connector with synthetic data, including its fallback links and consent flow. Keep Worker-first routing and the minute cron from both Wrangler configurations. Apply the migrations in order. 0011 adds tool tracking, 0012 adds scoped consent and action history, and 0013 adds tasks, preferences and inbox delivery. 0014 preserves existing budgets under day 1 and adds per-owner cycle settings. Existing grants default to read-only and no schedules.

## Client and hosting requirements

* The Worker uses the [official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) v2.6.0 for [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http). The [2026-07-28 protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) supports per-request metadata and `server/discover`. The same handler serves `2025-11-25` clients using `initialize`. Neither path needs session affinity. Extension support varies independently of the transport version.
* Clients need [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), dynamic public client registration with token endpoint authentication method `none`, authorization code with S256 PKCE and `resource` equal to the exact MCP URL on authorization and token requests. Register an HTTPS or local loopback callback. The Worker accepts server-side requests without Origin and browser requests from its own origin. Cross-origin browser clients, confidential clients and client metadata document registration are outside this version.
* The Worker implements the grant lifecycle in D1 with SDK metadata schemas. Existing grants and new approvals without selected options grant only `spending:read`. Codes expire in two minutes, access tokens in one hour. Registering for `refresh_token` allows rotation for up to 30 days. Redeeming an already used valid code or refresh token revokes that connection. The database holds credential digests. Last use records the tool name and time. D1 also stores draft and decision history, task inputs and results, delivery preferences and inbox entries. Keep tokens, request bodies and authorization URLs out of diagnostics. Treat database backups as sensitive.
* Hosted setup uses the existing HTTPS `APP_ORIGIN` without a trailing slash, rate limit bindings, web login and D1 migrations through 0013. Worker-first routes cover `/mcp`, `/oauth/*`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`. The app serves consent at `/connect`. An unauthenticated MCP request should return 401 with a resource metadata challenge, and discovery should return JSON.

Before a production rollout, check those routes through the intended hostname and repeat the consent, query and disconnect flow with the target chat and a synthetic ledger. Confirm it displays Activity links and stops retrieving data after disconnect. Local SDK tests do not establish compatibility with a specific hosted chat or production edge configuration.
