# Personal Expense Tracker

A web-based tracker for personal spending, bank and card activity, shared bills, repayments, budgets and savings goals. See the [ledger guide](docs/ledger.md) for upgrades, imports and examples.

## Tech Stack

- **Frontend**: React, TypeScript, Tailwind CSS, Recharts, Vite
- **Backend**: Node.js, Express, TypeScript
- **Database**: PostgreSQL with Prisma ORM
- **Auth**: JWT-based authentication with bcrypt

## Project Structure

```
expense-tracker/
├── backend/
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

## Local Setup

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

## Deployment

### Database (Neon.tech)

1. Create a free PostgreSQL database at neon.tech
2. Set `DATABASE_URL` in the backend hosting environment. For local files, Prisma and the API use `.env.<NODE_ENV>` and default to `.env.des`.

### Backend (Render/Railway/Fly.io)

1. Set `NODE_ENV=prod`, `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL` and `PORT`.
2. Build with `npm ci --include=dev && npx prisma generate && npm run build`.
3. Confirm the target and backup, then run `npx prisma migrate deploy` before starting the updated service.
4. Start with `npm start`.

### Frontend (Vercel)

1. Set `VITE_API_URL` to your backend URL (e.g., `https://your-backend.onrender.com/api`)
2. Build command: `npm run build`
3. Output directory: `dist`

## Features

- **Statement upload** supports HDFC and SBI spreadsheets plus the card and Google Pay CSV template.
- **Auto-Categorization**: Rule-based keyword matching with confidence scores
- **Learning** remembers merchant categories for the signed-in user when selected.
- **Manual Entry**: Add cash and other transactions manually
- **Overview** separates personal expenses, income, bank changes, bills due and open shares.
- **People** tracks group and individual shares, partial receipts and net settlements.
- **Accounts** tracks transfers, opening balances, card statements and unbilled activity.
- **Plan** combines category budgets, recurring forecasts and savings goals.
- **Filters**: Filter by date range, category, payment mode, and type

## Extensibility

Bank-specific parsing logic is isolated in `backend/src/parsers/`. To add a new bank:

1. Create a new parser implementing the `BankParser` interface in `parsers/`
2. Add a new upload route in `routes/upload.ts`
3. Add the bank to the `TransactionSource` enum in the Prisma schema
