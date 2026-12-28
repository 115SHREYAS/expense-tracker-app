# <img src="frontend/public/mark.svg" width="30" height="30" alt=""> Expense Tracker

Track personal spending, shared bills and account balances in Indian rupees. Import a bank statement or enter a payment by hand, then split it with friends, match repayments and see how much of your monthly budget is left.

[Open the app](https://expenses.shreyasbuilds.dev) · [Run locally](#run-locally) · [Try a shared bill](#try-a-shared-bill) · [Ledger guide](docs/ledger.md) · [Android roadmap](docs/android-roadmap.md) · [Deployment and recovery](docs/cloudflare-setup.md)

## How the ledger works

If you pay ₹600 for dinner and split it equally with a friend, your bank balance falls by ₹600. Only **₹300 counts as your spending**. The other ₹300 is money your friend owes you. Repayments reduce that balance without adding income. Paying off a credit card works as a transfer, so the purchase counts just once.

| View | What you can do |
| --- | --- |
| **Overview** | Customise sections and compare spending pace, income and bank balances. Inspect safe-to-spend and a daily allowance alongside upcoming card bills and outstanding shares. |
| **Activity** | Add or import payments, review suggested categories, match duplicates and export personal spending or all movements as CSV. |
| **Accounts** | Track bank accounts, cards, cash and wallets. Set opening balances, record transfers and check unbilled card activity. |
| **People** | Split bills with private groups, review net balances, copy reminders and open a UPI app. Record full or partial repayments. |
| **Plan** | Choose a financial month start day, set category budgets, forecast recurring payments and EMIs, and track savings pace. |
| **Connected Apps** | In the Cloudflare build, compare spending with an AI chat, approve drafts, manage scheduled reports and revoke access. See the [MCP guide](docs/mcp.md). |

[Financial months and planning](docs/ledger.md#financial-months-and-planning) explains budget history, allowance assumptions and search totals.

## Run locally

The quickest way to try the app is the local Cloudflare Worker. It runs the React frontend and Express API together using a local D1 database. You only need **Node.js 24 and npm**. No Cloudflare account, email service or PostgreSQL server is required.

Run these commands from the repository root.

```sh
npm ci --prefix frontend
cd backend
npm ci
npm run prisma:generate
npm run cloud:demo
```

1. Open [http://127.0.0.1:8787](http://127.0.0.1:8787). Use this exact address because the demo only accepts this origin.
2. Choose **Set up your password** and enter `demo@local.invalid`. To start a separate ledger, choose **Create account** with another made-up email address.
3. Enter the six-digit code shown on the page, then choose a username and a disposable password. The demo sends no email.

Stop the demo with `Ctrl+C`. Wrangler keeps the database locally. Run `npm run cloud:demo` again from `backend/` and choose **Sign in** with your saved credentials.

## Try a shared bill

Use the two sample payments in [upi.csv](frontend/public/upi.csv) to try the dinner example in an empty demo ledger.

1. In **Accounts → Add account**, create a bank account. Leave the opening balance and date blank to track the change in balance.
2. Go to **Activity → Import → Manual UPI CSV**. Select the account and choose **Download CSV template**. Upload the file unchanged.
3. Choose **Preview import**. Expect two new payments, with the credit marked **Needs review**. Select **Confirm import → Review transactions**.
4. Open the ₹600 **Kaveri Restaurant** debit. Choose **Edit or share → Share with people**, select **Equal**, enter `Asha` as the only other person and save.
5. Open the ₹100 **From Asha** credit. Choose **Edit payment**, set **Treatment** to **Repayment**, select Asha’s dinner share and save the ₹100 allocation.

Check **People** to see that Asha still owes ₹200. **Accounts** shows a net decrease of ₹500, while the dinner in **Activity** counts as ₹300 of personal spending. The sample payments are dated 29–30 November 2026.

## Import your own statements

Use one file per funding account, up to 10 MB. If Google Pay and PhonePe both draw from the same HDFC account, import the HDFC statement once. You can tag the payment app separately in **Activity**.

| Statement source | Accepted file | Account to select |
| --- | --- | --- |
| HDFC Bank | XLS or XLSX | Bank account |
| SBI | XLSX, with a password if needed | Bank account |
| Credit card CSV | [Card template](frontend/public/payments.csv) | Credit card, including RuPay UPI purchases |
| Manual UPI CSV | [UPI template](frontend/public/upi.csv) for missing payments | Bank account, card or wallet |

For CSV imports, keep the headers and replace the sample rows. Use `YYYY-MM-DD` dates, positive rupee amounts and `DEBIT` or `CREDIT`. The app skips exact repeats from the same source and account. **Pending** payments affect no posted totals until you resolve them. **Needs review** payments already affect the account balance.

See the [ledger guide](docs/ledger.md#reviewing-imports-and-planning) for matching, refunds, card payments and recurring expenses.

## Develop with PostgreSQL

Use this setup for the standalone Node.js API with Prisma and the Vite development server. It has its own database and email/password accounts. For an existing database, read the [upgrade instructions](docs/ledger.md#first-run-and-upgrades) before applying migrations.

Start with Node.js 24, npm and an empty PostgreSQL database. Copy [backend/.env.example](backend/.env.example) to `backend/.env.des`. Set `DATABASE_URL` to the development database and replace `JWT_SECRET` with a private random value. Prisma defaults to `.env.des` when `NODE_ENV` is unset.

**Terminal 1** — Start the API from the repository root.

```sh
cd backend
npm ci
npm run prisma:generate
npx prisma migrate deploy
npm run prisma:seed
npm run dev
```

**Terminal 2** — Start the frontend from the repository root.

```sh
cd frontend
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) and choose **Create an account**. Vite proxies `/api` to port 3001. Check the [API health endpoint](http://localhost:3001/api/health) if the frontend cannot connect.

## Development checks

Install the frontend and backend dependencies and generate the Prisma client before running these checks.

| Directory | Command | What it checks |
| --- | --- | --- |
| `backend/` | `npm run cloud:test` | Cloudflare build, statement parsing, Worker smoke tests, migrations and D1 API tests |
| `backend/` | `npm test` | Ledger scenarios against temporary PGlite databases |
| `backend/` | `npm run build` | TypeScript compilation for the Node.js API |
| `frontend/` | `npm run lint` | ESLint rules |
| `frontend/` | `npm run build` | TypeScript and the production Vite build |

Both backends use the [shared ledger logic](backend/src/services/). The [Cloudflare Worker](backend/edge/) receives payment rows parsed by a [browser worker](frontend/src/lib/statement.worker.ts). The [Node.js API](backend/src/) parses spreadsheets [on the server](backend/src/parsers/).

## Hosting and account access

[Workers Builds](docs/cloudflare-setup.md#deploy-changes-from-github) runs the Cloudflare checks and deploys successful builds from `main` to [expenses.shreyasbuilds.dev](https://expenses.shreyasbuilds.dev). Other branches stay out of production.

On the hosted app, **Create account** sends a verification code by email. If you previously signed in with email codes, choose **Set up your password** with your original email to keep your ledger. Use **Forgot password?** for recovery.

The Cloudflare guide covers [email delivery](docs/cloudflare-setup.md#set-up-email-delivery), [deployment](docs/cloudflare-setup.md#deploy-and-verify) and [backups and recovery](docs/cloudflare-setup.md#backups-and-recovery).
