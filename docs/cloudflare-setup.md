# Cloudflare setup for the expense tracker

One Cloudflare Worker serves React and the Express API at `expenses.shreyasbuilds.dev`. A fresh installation adds shared categories and merchant rules. Resend delivers verification codes and password reset confirmations from `login@auth.shreyasbuilds.dev`. The target for 2–3 users is ₹0 per month within the free quotas, plus the existing domain renewal at Name.com. Skip Cloudflare Zero Trust and Access enrollment.

For the Android cutover follow the [production hold, preflight, backup and rollback procedure](android-rollout.md) first. Automatic upgrades require an existing ordered migration history through at least 0008.

## Deploy changes from GitHub

Cloudflare Workers Builds uses [`115SHREYAS/expense-tracker-app`](https://github.com/115SHREYAS/expense-tracker-app) as its source. Push or merge a reviewed commit into `main` to publish it. Other branches and pull requests do not deploy. The Worker serves the previous version if build tests fail. The database is shared across versions, so changes to its schema must remain compatible with the previous Worker until the release is verified.

In Cloudflare, open **Workers & Pages → expense-tracker → Builds** to check the commit, logs and deployment result. In **Settings → Builds**, use these [Workers Builds settings](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) if you reconnect the repository.

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Preview builds | Disabled |
| Root directory | `backend` |
| Build command | `npm ci --no-audit --no-fund && npm run cloud:build` |
| Deploy command | `npm run cloud:release` |
| Build variables | `NODE_VERSION=24`, `SKIP_DEPENDENCY_INSTALL=true`, `D1_DATABASE_ID` set to the existing `expense-tracker-db` ID |

The build installs both lockfiles, generates Prisma types, builds React, checks and packages the Worker, and runs the Cloudflare tests. The release checks the branch and commit, applies pending migrations, verifies ledger ownership and publishes a version labeled with the commit SHA. It takes the hostname and sender from [the checked-in configuration](../backend/cloud/config.example.json). It does not create a database, import history or reseed data.

### Deployment token

Use a dedicated API token under **Settings → Builds**. In the [Cloudflare token editor](https://dash.cloudflare.com/profile/api-tokens), restrict account resources to the account that owns `expense-tracker` and zone resources to `shreyasbuilds.dev`. Avoid the broad read-only template.

| Scope | Permission | Purpose |
| --- | --- | --- |
| Account | Workers Editor (previously Workers Scripts Edit) | Upload the frontend and publish the existing Worker |
| Account | D1 Edit | Apply migrations and check ledger ownership |
| Account | Account Settings Read | Look up the deployment account |
| Zone | Zone Read | Look up the app's zone |
| Zone | Workers Routes Edit | Manage changes to the custom domain |

If a build passes its tests and fails at `assets-upload-session`, check [Worker edit access](https://developers.cloudflare.com/workers/authorization/workers/) for the token selected in Builds. A successful D1 check only confirms database access. When replacing a token, verify a new push reaches **Deployments** before revoking the previous token.

Keep the Resend key and OTP secret on the Worker. Wrangler inherits both during releases. Keep `.private`, `wrangler.live.json` and backups local.

### Upgrade an existing email-code deployment

1. Test the upgrade with synthetic accounts on an isolated Workers Free deployment using a separate D1 database and controlled inboxes. Verify setup, normal login, reset and logout. Check CPU errors, Durable Object latency, Resend delivery and isolation between accounts. Stop if full-cost hashing fails. The local emulator cannot certify production CPU limits.
2. Release the additive D1 migration and the SQLite-backed `PasswordHasher` binding first, with the original sign-in still active. Verify that Workers Builds succeeded and that existing sessions and ledgers still work. Keep the existing database, domain, `OTP_SECRET` and `RESEND_API_KEY`. No password key or external authentication provider is required.
3. Release the password API and React screens together. Keep `signup: "email-otp"` in the public configuration. This setting enables email-verified registration. Old login codes expire at cutover. Ask users with an older tab open to refresh and choose **Set up your password**. Verify one existing account before onboarding others.
4. Record the working password-capable version. [Cloudflare restricts rollbacks across Durable Object class changes](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/). After the first account upgrades, use a compatible password-capable version or ship a fix forward. The earlier OTP-only build cannot sign upgraded users in. Keep the D1 tables and binding in place. Never delete credentials to recover access.

## Set up email delivery

1. Check that `shreyasbuilds.dev` is **Active** in the [Cloudflare dashboard](https://dash.cloudflare.com/). Once Cloudflare hosts DNS, leave the nameservers at Name.com as they are. Keep `expenses.shreyasbuilds.dev` free for the [Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Cloudflare creates the app's DNS record and certificate at deployment. If a record exists, check its purpose before changing it.
2. Create a [free Resend account](https://www.resend.com/products/transactional-emails). In [Domains](https://resend.com/domains) add **`auth.shreyasbuilds.dev`**. Use **Sign in to Cloudflare** and review the proposed sending records, or copy the exact DKIM and SPF records from Resend into Cloudflare DNS. The default names within the zone are `resend._domainkey.auth` (TXT) and `send.auth` (MX and TXT). Follow [Resend's Cloudflare instructions](https://resend.com/docs/guides/dns/cloudflare). Leave receiving disabled and preserve existing root mail records.
3. Wait for Resend to show **Verified**. In [API Keys](https://resend.com/api-keys), choose **Create API Key → Sending access** and restrict the key to `auth.shreyasbuilds.dev`. [Sending access](https://resend.com/docs/dashboard/api-keys/permissions) is sufficient. Save the key in a password manager. Keep it out of chat, frontend variables, source files and command history.
4. In the backend directory, run `npx wrangler login --use-keyring` and approve Cloudflare's browser prompt. On Windows, allow Wrangler to install its keyring helper when prompted. Check the selected account with `npx wrangler whoami`. Use the account that owns the zone. Stay on Workers Free.

### How sign-in works

- **Create account** verifies a new email, then saves a username and password. The account is created only at the last step. Usernames accept 3–24 ASCII letters, digits or underscores and are unique regardless of case. If a name is taken, try another during the same verification window.
- **Set up your password** is for existing users. Use the original email to verify ownership. Setup adds credentials to the same D1 user ID, replaces earlier sessions and opens the original ledger. Existing sessions can start this process from the banner.
- **Sign in** accepts your email or username plus password. A private [SQLite-backed Durable Object](https://developers.cloudflare.com/durable-objects/platform/pricing/) handles Argon2id hashing and comparison. D1 stores the encoded hash, cost parameters and a unique salt. Passwords accept 8–128 Unicode characters, including spaces. Common passwords are checked locally against the zxcvbn password dictionary.
- **Forgot password?** uses the registered email. After verification the app offers setup for accounts without credentials or reset for accounts with credentials. Reset keeps the username, revokes all sessions, sends a confirmation and requires a fresh sign-in.

Verification requests return the same message regardless of account eligibility. Signup, setup and reset codes have separate purposes. A code expires after 10 minutes, five wrong guesses, successful use or delivery of a replacement. Verification gives a separate single-use cookie for 10 minutes. It cannot open the ledger. D1 stores keyed hashes for pending addresses, network identifiers and codes. Each login session lasts 24 hours and uses an HttpOnly, Secure, SameSite=Strict cookie. Signing out revokes that session in D1.

The app sends Resend the recipient, code and email content. Financial records stay out of emails. The production Worker has no test inbox. Public signup is for a fresh database. Deployment refuses pre-existing unverified users and accounts bound to older Access identities.

## Test without a Cloudflare account

Use Node 24 and npm. Run these commands from the project root. The shared ledger uses generated Prisma types for type checking. The deployed Worker contains no Prisma client, Postgres driver or workbook parser.

```sh
npm ci --prefix frontend
cd backend
npm ci
npm run prisma:generate
npm run cloud:test
npm run cloud:demo
```

Open [the local demo](http://127.0.0.1:8787) and select **Set up your password** for `demo@local.invalid`. Use the test code that appears on the page. Try **Create account** with another synthetic address for an empty ledger. Use disposable credentials. The [local Worker](../backend/edge/local.ts) accepts only this loopback origin and keeps its one-use inbox in memory. The demo database stays in local Wrangler state. Stop it with Ctrl+C. The regular Node and Vite servers can run alongside it with their existing password login.

The Cloudflare suite builds the app, tests spreadsheet imports, runs the packaged Worker against a simulated Resend API and exercises the ledger and login against local D1. It checks deployment configuration, conversion from two historical schemas and encrypted recovery. Use `npm test` in the backend for PostgreSQL scenarios.

## Prepare an empty database

All remaining commands run in `backend`. Run `npm run cloud -- configure` once if `.private/config.json` does not exist. Check the ignored settings against the [example](../backend/cloud/config.example.json). Use `initialData: "fresh"`, `signup: "email-otp"` and `owners: []`. Set `emailFrom` to the address on the verified domain. Leave `databaseId` empty until first provisioning.

Run the preparation command once per installation. If `.private/migration.enc` already exists, run only the report command. Fresh mode skips the old databases and rejects historical packages, including packages with no source label. Keep the encryption key as described below.

```sh
npm run cloud -- prepare --fresh
npm run cloud -- report
```

The report should be `[]` because no one has signed in yet. Continue to [deployment](#deploy-and-verify). The installer adds the default categories and merchant rules. Leave old hosting and databases intact during verification.

<details>
<summary>Optional historical migration for a separate deployment</summary>

Only for a separate migration, change `signup` to `private` and `initialData` to `migration`. Map each historical account to an independently verified email in `owners` with its `legacyId`. The old registration system accepted unverified emails. Choose one source, back it up separately and rehearse on an offline copy. Pause old writes before the final snapshot. Keep the original available for rollback. The conversion package has no password hashes.

**PostgreSQL** with `LEDGER_SOURCE_URL` supplied privately to the current process. Use a read-only connection with verified TLS for hosted databases. The owners command prints historical IDs and email addresses on your device. Review them and edit the mappings before the prepare command.

```sh
npm run cloud -- owners --postgres
npm run cloud -- prepare --postgres
```

**Local PGlite** with `LEDGER_PGLITE_COPY` set to a separate, consistent offline copy of the database directory. Opening the copy may create local engine files. Keep the running development database separate.

```sh
npm run cloud -- owners --pglite-copy
npm run cloud -- prepare --pglite-copy
```

Preparation rehearses the conversion in memory, preserves IDs and hashes, converts currency to integer paise and rejects excess precision. Older ambiguous movements are marked for review. Legacy user rules with unclear ownership remain inactive. The SQL and reconciliation report are encrypted in `.private/migration.enc`. To repeat the process, move the previous package to private storage first.

```sh
npm run cloud -- report
```

Check counts, signed account movements, spending, outstanding shares, budgets and goals against the source. Report amounts are in paise. If both sources contain real history, reconcile them before installation. The importer handles a single consistent snapshot.

</details>

## Deploy and verify

1. Run `npm run cloud -- provision`. This creates `expense-tracker-db` with the [Asia-Pacific location hint](https://developers.cloudflare.com/d1/configuration/data-location/) and records its ID in your private configuration. A location hint does not guarantee storage in India. With a database ID already set, the command applies migrations to that database. Verify the ID before running it.
2. Run `npm run cloud -- install` once. This loads the prepared package and default categories, exports the new database, restores that export in memory and compares the results with the local reconciliation report. Installation refuses a database with existing users. Stop if any comparison fails.
3. Run `npm run cloud:test` before publishing. For the first release, supply the restricted key in a secure file outside the checkout and point `LEDGER_RESEND_KEY_FILE` at it for `npm run cloud:deploy`. The command builds the frontend and Worker, runs the packaged sign-in test and checks D1 ownership. For a manual PowerShell deployment after a successful full test, you can also enter the key at a masked prompt for the deployment step alone.

```powershell
$secureKey = Read-Host "Resend sending key" -AsSecureString
try {
    $env:RESEND_API_KEY = [System.Net.NetworkCredential]::new("", $secureKey).Password
    node cloud/ops.mjs deploy
} finally {
    Remove-Item Env:RESEND_API_KEY -ErrorAction SilentlyContinue
    $secureKey.Dispose()
}
```

The deployment helper creates a random 32-byte `OTP_SECRET` and uploads it with `RESEND_API_KEY` as [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/). The ignored, temporary secrets file is removed after Wrangler exits. Use a trusted device and check for leftover files under `.private/tmp-*` if the process is interrupted. The helper leaves any input file you supplied under your control. Only `frontend/dist` is published as static assets. The live Wrangler configuration is ignored by Git. Workers.dev and preview URLs are disabled.

4. Check that the homepage displays sign-in and a signed-out request to `/api/auth/me` returns 401. Use two inboxes you control. Verify delivery, wrong-code rejection, ledger isolation, persistence after signing out and back in, and direct navigation to `/accounts`.
5. Try a ₹6,000 card dinner split with five other people in a test ledger. Personal spending should be ₹1,000. Record five ₹1,000 repayments and pay off the card from the bank. Expect ₹0 repayment income, ₹0 outstanding claims and a net bank change of −₹1,000. Check real balances, imports and CSV exports before enabling new writes.
6. Keep old hosting until validation is complete. Reconcile any new writes before reverting a cutover. Retire old resources only after keeping recoverable backups and approving the shutdown.

For a manual recovery deployment, take a backup, run `npm run cloud:test`, apply pending migrations with `npm run cloud -- provision` and run `npm run cloud:deploy` with both local key variables unset. Omit the initial install. Wrangler reuses both required Worker secrets. Supplying a new sending key rotates the OTP secret and invalidates outstanding codes. Verify delivery before revoking the old provider key.

## Backups and recovery

```sh
npm run cloud -- backup
npm run cloud -- restore-test .private/d1-REPLACE_WITH_TIMESTAMP.enc
```

Backups use [Wrangler D1 export](https://developers.cloudflare.com/d1/best-practices/import-export-data/). Each export uses a short-lived plaintext file under the ignored private folder. Run on a trusted device with encrypted storage. Check for leftover SQL files if the process is interrupted. The script compresses and encrypts the export with AES-256-GCM and rehearses a restore in memory. It never replaces a live database during a check.

The first conversion or backup generates a random 32-byte key in `~/.expense-tracker/backup.key`, or at `LEDGER_KEY_FILE` if set. Keep a secure copy of the key separately from the encrypted archives. Loss of the key prevents recovery. Save encrypted copies off-device regularly. Backups are manual. D1 Free also has [seven days of Time Travel](https://developers.cloudflare.com/d1/platform/limits/).

After an actual database recovery, keep the app offline while you verify the restored ledger. Clear the restored `email_codes` and `login_sessions` tables before reopening sign-in so the restore cannot reactivate a used code or a signed-out session.

## Free-tier operating limits

- [Resend Free](https://resend.com/docs/knowledge-base/account-quotas-and-limits) allows up to 100 emails a day and 3,000 a month. In a rolling 24 hours the app limits signup to 60 sends, stops sending codes at 80 total attempts and permits reset confirmations up to 90 total. Failed deliveries count. Codes are limited to five per email and twelve per IP per hour, at least one minute apart per email. Monitor Resend usage, especially if other apps share the account.
- Authentication endpoints have a per-location limit of 20 requests per minute per IP. Failed password attempts share one 15-minute window across email and username, allowing five per account and IP pair and twenty per account overall. Recovery remains available while password attempts are throttled.
- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 requests per day with 10 ms of CPU per HTTP request. This app has a [per-location rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) of 240 authenticated API requests per minute per user. Measure actual CPU use on the live deployment.
- [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) allows 5 million rows read and 100,000 rows written per day. Index updates count. Each free database is limited to 500 MB. Quota exhaustion can interrupt service.
- Files and workbook passwords stay on the device in Cloudflare mode. Preview sends up to 50 normalized payments per request, with a limit of 5,000 rows and 10 MB per statement. Only a confirmed batch enters the ledger. Previews expire after an hour and the next preview removes expired staging data. If the ledger changes, make a new preview. Repeating a confirmed batch is safe. Google Pay and card data use the CSV template. Shared bills can reference external records, with no automatic Splitwise or Google Pay account connection.
- CSV exports fetch 75 payments at a time and stop on concurrent ledger changes. Summaries and card balances use D1 aggregations. Repayment edits use [atomic batches](https://developers.cloudflare.com/d1/worker-api/d1-database/) with a per-owner version check and an additional database constraint on overpayment.
- Use the Free plans and avoid enabling paid add-ons. The existing domain registration remains separate. Local tests cannot prove that all workloads fit the production CPU allowance.
