# Personal Expense Tracker

A web-based tracker for personal spending, bank and card activity, shared bills, repayments, budgets and savings goals. See the [ledger guide](docs/ledger.md) for upgrades, imports and examples.

## Cloudflare hosting

[Workers Builds](docs/cloudflare-setup.md#deploy-changes-from-github) runs the Cloudflare test suite and deploys pushes to `main` to [expenses.shreyasbuilds.dev](https://expenses.shreyasbuilds.dev). Changes on other branches stay out of production.

One Cloudflare Worker serves React and the Express API with D1 storage. Verify your email with a six-digit code, then choose a username and password to create a private ledger. Sign in with your email or username and password. If you used email codes before, select **Set up your password** with your existing email to keep the same ledger. **Forgot password?** sends a fresh recovery code. The [setup and recovery guide](docs/cloudflare-setup.md) covers the sender domain, free plan limits, deployment, backups and rollback.

For a separate local demo, run these commands from the repository root with Node 24.

```sh
npm ci --prefix frontend
cd backend
npm ci
npm run prisma:generate
npm run cloud:demo
```

Visit [the local demo](http://127.0.0.1:8787) and select **Set up your password** for `demo@local.invalid`, or **Create account** with a new synthetic email. The local page displays a test code without sending email. Use a disposable test password. Run `npm run cloud:test` in the backend for the Cloudflare suite.

## Project Structure

```
expense-tracker/
├── backend/
│   ├── edge/                   # Express, D1 and email sign-in
│   ├── migrations/             # D1 schema and import staging
│   ├── cloud/                  # Conversion, deployment and backups
│   ├── prisma/
│   │   ├── schema.prisma      # Database schema
│   │   └── seed.ts            # Default categories & rules
│   └── src/
│       ├── index.ts            # Express server entry
│       ├── middleware/auth.ts   # JWT auth middleware
│       ├── routes/             # API routes
│       ├── parsers/            # Bank statement parsers
│       ├── services/           # Business logic
│       └── utils/              # Shared utilities
├── frontend/
│   └── src/
│       ├── components/         # Reusable components
│       ├── context/            # Auth context
│       ├── lib/                # API client
│       └── pages/              # Page components
└── README.md
```

## Local PostgreSQL setup

### Prerequisites

- Node.js 22.12+ or 24
- PostgreSQL database (or use Neon.tech free tier)

### Backend

```bash
cd backend
cp .env.example .env.des
# Set DATABASE_URL and JWT_SECRET in .env.des for local development

npm install
npx prisma generate
npx prisma migrate deploy
npm run prisma:seed
npm run dev
```

The backend runs on `http://localhost:3001`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

The frontend runs on `http://localhost:5173` and proxies API requests to the backend.

## Features

- **Statement upload** supports HDFC and SBI spreadsheets, a credit card CSV template and a manual UPI template for missing payments.
- **Auto-Categorization**: Rule-based keyword matching with confidence scores
- **Learning** remembers merchant categories for the signed-in user when selected.
- **Manual Entry**: Add cash and other transactions manually
- **Overview** separates personal expenses, income, bank changes, bills due and open shares.
- **People** saves friends, filters bills by friend and tracks shares, partial receipts and net settlements.
- **Accounts** tracks transfers, opening balances, card statements and unbilled activity.
- **Plan** combines category budgets, recurring forecasts and savings goals.
- **Filters**: Filter by date range, category, payment mode, and type

## Statement formats

Import the statement for the account that paid. Google Pay, Samsung Wallet and PhonePe can all use the same account. You only need its statement once. See [which file to use](docs/ledger.md#which-file-to-use) for supported formats and matching.

The Cloudflare build reads spreadsheets in [a browser worker](frontend/src/lib/statement.worker.ts). The [D1 import routes](backend/edge/imports.ts) validate and reconcile normalized payments. The original PostgreSQL server uses [server-side parsers](backend/src/parsers/) for local development.
