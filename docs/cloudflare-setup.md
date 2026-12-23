# Cloudflare setup for the expense tracker

Deployment guide for an app expecting 2–3 users · 23 December 2026

The app will use `expenses.shreyasbuilds.dev`. One Cloudflare Worker serves React and the Express API. D1 starts with zero users, zero financial records, and the default categories and merchant rules. Anyone who verifies their email with a one-time PIN can create a private ledger. The hosting target is ₹0 per month within the free quotas. Domain renewal stays with your registrar.

### What a new user sees

1. Open the app, enter an email address on Cloudflare's sign-in page and request a PIN.
2. Enter the code from that inbox. Cloudflare Access handles sending and checking the PIN. The app never receives the PIN.
3. The app creates a ledger on the first verified visit. Future visits open the same ledger. An active Access session can be reused until it expires or the user signs out.

The [Cloudflare Zero Trust Free plan](https://www.cloudflare.com/plans/) includes 50 users across the organization. Open signup allows people outside your expected group to use those seats. Monitor [seat usage](https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/) and review capacity before sharing the address broadly.

## Prepare the domain and sign-in policy

Use the same [Cloudflare account](https://dash.cloudflare.com/) throughout. The names below are suggestions.

1. **Check the domain.** If `shreyasbuilds.dev` already shows **Active** under **Domains**, skip the DNS migration. Otherwise select **Domains → Onboard a domain**, enter `shreyasbuilds.dev` and select **Free**. Keep the domain at your current registrar.
   - Save a copy of the current DNS records. Compare the scan with the original, especially website, mail, verification and existing subdomain records. Preserve the current hosting destinations.
   - For a standard nameserver change, follow [Cloudflare's domain guide](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/). If DNSSEC is enabled, disable it at the registrar before switching nameservers. In [Name.com](https://www.name.com/support/articles/360021183313-viewing-your-domain-nameservers), open the domain and choose **Manage Nameservers**. Set the two nameservers assigned by Cloudflare, wait for **Active**, verify the site and email, then re-enable DNSSEC through Cloudflare and complete the registrar step.
   - Leave `expenses.shreyasbuilds.dev` unused until deployment. Cloudflare creates its DNS record and certificate when the [Worker custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) is attached. If a record appears before launch, check its purpose before making any changes.
2. **Enable Zero Trust Free.** Open **Zero Trust**, choose a team name if creating an organization and select **Free**. Note the team domain, for example `myteam.cloudflareaccess.com`. [Cloudflare's onboarding guide](https://developers.cloudflare.com/cloudflare-one/setup/) says payment details are required even on Free, with no charge for that plan. Enter them only in Cloudflare. If this is a concern, pause here. Local development can proceed independently.
3. **Enable email sign-in.** In **Zero Trust → Integrations → Identity providers**, select **Add new identity provider → One-time PIN** if missing. Cloudflare sends the codes. [One-time PIN instructions](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)
4. **Allow verified signups.** Under **Zero Trust → Access controls → Policies → Add a policy**, create `Expense Tracker Email OTP`. Select action **Allow**, then **Include → Login Methods → One-time PIN**. Use this single Include rule and save. Keep the policy specific to the expense tracker. Leave **Bypass**, **Everyone** and additional email or domain rules out. Cloudflare documents that [this Include rule matches anyone who verifies by PIN](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/common-policies/).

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

Open [the local demo](http://127.0.0.1:8787). The separate [demo entry](../backend/edge/local.ts) signs in a demo user only on that loopback origin. The database stays in the local Wrangler state. Use synthetic records here. Stop it with Ctrl+C. The regular Node and Vite servers can run alongside it.

The Cloudflare test command builds the React app and Worker, reads generated spreadsheets including an encrypted SBI file, exercises the packaged Worker with a local signing key and checks the API against Miniflare D1. It also tests conversion from two historical schema versions and encrypted recovery. Use `npm test` in the backend to compare the PostgreSQL scenarios.

## Protect the hostname with email OTP

Once the domain is active, create a [self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for the entire hostname before deployment. Select **Access controls → Applications → Add an application → Self-hosted**. Set the subdomain to `expenses`, select `shreyasbuilds.dev`, leave the path blank and attach only `Expense Tracker Email OTP`. In the application's login methods, turn off accepting all identity providers and select only **One-time PIN**. Confirm that no other Access application bypasses this hostname or the API.

Copy the **Application Audience (AUD) Tag** and the Zero Trust team domain. Access enforces the PIN requirement. The Worker [verifies each signed assertion](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and requires the app origin for writes. The session endpoint accepts an empty JSON object and uses the verified email and Access subject from the assertion. Password signup, password login and browser bearer tokens are disabled in the Cloudflare build.

All commands below run in `backend`. Use the same free Cloudflare account for DNS, Zero Trust, Workers and D1. Run the first command once per checkout. Skip it if `.private/config.json` already exists.

```sh
npm run cloud -- configure
npx wrangler login
npx wrangler whoami
```

Edit the ignored `.private/config.json` using the [example](../backend/cloud/config.example.json). Keep `hostname` set to `expenses.shreyasbuilds.dev`, `initialData` set to `fresh`, `signup` set to `email-otp`, and `owners` set to `[]`. Leave `databaseId` empty for the first provisioning. Enter the team domain without a scheme and the application audience tag. Keep passwords, database URLs, PINs, API tokens and encryption keys out of this file and chat.

## Start with empty ledgers

Run the preparation command once per installation. If `.private/migration.enc` already exists, run only the report command. Fresh mode skips the old databases and rejects historical packages, including packages with no source label. Keep the encryption key as described below.

```sh
npm run cloud -- prepare --fresh
npm run cloud -- report
```

The report should be `[]` because no one has signed in yet. Continue to [deployment](#deploy-and-verify). The installer adds the default categories and merchant rules. Leave old hosting and databases intact during verification.

<details>
<summary>Optional historical migration for a separate deployment</summary>

Only for a separate migration, change `signup` to `private` and `initialData` to `migration`. Restrict the Access policy to the approved emails, then map each historical account to an independently verified email in `owners` with its `legacyId`. The old registration system accepted unverified emails. Choose one source, back it up separately and rehearse on an offline copy. Pause old writes before the final snapshot. Keep the original available for rollback. The conversion package has no password hashes.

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
3. Confirm the OTP-only policy covers the entire hostname. Run `npm run cloud:deploy -- --access-ready`. The command builds the frontend and API, checks the packaged Worker, rejects unbound historical users and deploys the [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Public workers.dev and preview URLs are disabled. Leave the default zero UUID in the checked-in [Wrangler config](../backend/wrangler.json). The CLI generates a separate, ignored live config. Only `frontend/dist` is published as static assets.
4. Verify that a signed-out visit to the homepage or `/api/auth/me` requires Access. Confirm that an incorrect PIN fails. Sign in with two separate test inboxes and verify that each can see only its own activity. Sign out and back in to check that records persist. Test direct navigation to `/accounts`.
5. Try a ₹6,000 card dinner split with five other people in a test ledger. Personal spending should be ₹1,000. Record five ₹1,000 repayments and pay off the card from the bank. Expect ₹0 repayment income, ₹0 outstanding claims and a net bank change of −₹1,000. Check real balances, imports and CSV exports before enabling new writes.
6. Keep old hosting until validation is complete. Reconcile any new writes before reverting a cutover. Retire old resources only after keeping recoverable backups and approving the shutdown.

For later releases, take a backup, run `npm run cloud:test`, apply pending migrations with `npm run cloud -- provision`, then run the deploy command. Skip the initial install. [Removing and re-adding an Access user changes their subject ID](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/). The old ledger stays locked if the subject changes, even for the same email. Verify ownership and plan recovery before removing users or enabling automatic removal of inactive users.

## Backups and recovery

```sh
npm run cloud -- backup
npm run cloud -- restore-test .private/d1-REPLACE_WITH_TIMESTAMP.enc
```

Backups use [Wrangler D1 export](https://developers.cloudflare.com/d1/best-practices/import-export-data/). Each export uses a short-lived plaintext file under the ignored private folder. Run on a trusted device with encrypted storage. Check for leftover SQL files if the process is interrupted. The script compresses and encrypts the export with AES-256-GCM and rehearses a restore in memory. It never replaces a live database during a check.

The first conversion or backup generates a random 32-byte key in `~/.expense-tracker/backup.key`, or at `LEDGER_KEY_FILE` if set. Keep a secure copy of the key separately from the encrypted archives. Loss of the key prevents recovery. Save encrypted copies off-device regularly. Backups are manual. D1 Free also has [seven days of Time Travel](https://developers.cloudflare.com/d1/platform/limits/).

## Free-tier operating limits

- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 requests per day with 10 ms of CPU per HTTP request. This app has a [per-location rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) of 240 authenticated API requests per minute per email. Measure actual CPU use on the live deployment.
- [D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) allows 5 million rows read and 100,000 rows written per day. Index updates count. Each free database is limited to 500 MB. Quota exhaustion can interrupt service.
- Files and workbook passwords stay on the device in Cloudflare mode. Preview sends up to 50 normalized payments per request, with a limit of 5,000 rows and 10 MB per statement. Only a confirmed batch enters the ledger. Previews expire after an hour and the next preview removes expired staging data. If the ledger changes, make a new preview. Repeating a confirmed batch is safe. Google Pay and card data use the CSV template. Shared bills can reference external records, with no automatic Splitwise or Google Pay account connection.
- CSV exports fetch 75 payments at a time and stop on concurrent ledger changes. Summaries and card balances use D1 aggregations. Repayment edits use [atomic batches](https://developers.cloudflare.com/d1/worker-api/d1-database/) with a per-owner version check and an additional database constraint on overpayment.
- Use the Free plans and avoid enabling paid add-ons. The existing domain registration remains separate. Local tests cannot prove that all workloads fit the production CPU allowance.
