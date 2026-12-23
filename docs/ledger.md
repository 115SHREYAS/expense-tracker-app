# Personal ledger

The web app separates personal spending, account movement and obligations. All money is in INR. You can use sharing without connecting any external service.

## First run and upgrades

The API and web app must be updated together. Use Node 22.12+ or 24 and PostgreSQL. Confirm the target database and take a backup before upgrading existing data. Prisma uses the environment selected by `NODE_ENV` and defaults to `.env.des`. Set `DATABASE_URL` and a private `JWT_SECRET` for that environment. A database reset is unnecessary.

Run the following from the repository root in PowerShell after selecting the intended environment.

```powershell
Set-Location backend
npm ci
npm run prisma:generate
npx prisma migrate deploy
npm run build
npm test
Set-Location ../frontend
npm ci
npm run build
npm run lint
```

For an empty local development database, run `npm run prisma:seed` in the backend to create default categories and merchant rules. This script targets the DES environment. Start each app with `npm run dev` in its own directory. The tests use temporary PGlite databases and synthetic records.

The [migration](../backend/prisma/migrations/20261223000000_personal_ledger/migration.sql) follows the savings goals migration. It preserves existing payment IDs and category allocations, converts currency columns to two decimal places, and changes import uniqueness to be per user. Legacy purchases default to expenses. Salary credits default to income. Other historical credits, selected movement categories and unbalanced category splits go to **Needs review**. Old custom categories and learned rules have no recorded owner, so the migration removes them from the shared picker and automatic suggestions. Existing references are retained.

After upgrading, use **Accounts → Review** to assign historical records. Choose the actual funding account before importing overlapping periods. Check **Activity → Filters → Needs review** and **Pending** across all dates. Verify old dates around month boundaries against the original statement. The migration keeps historical timestamps because their original time zone is unknown. For a rollback, restore the pre-upgrade database snapshot with the matching prior application version.

## Record a shared dinner

1. Add your bank account and credit card under **Accounts**. Opening amounts are optional. A positive opening card amount means debt.
2. Import the purchase or add ₹6,000 in **Activity**. Choose the card as the account. UPI can be the method and Google Pay the app even for a card purchase.
3. On an existing row, choose **Edit or share → Share with people**. Equal starts with you and five others. Custom accepts exact amounts, percentages or item rows. Repeat a name to group items. Enter any tax, discount or tip in the final shares. Rounding goes to participants in stable order, beginning with you.
4. If Splitwise already holds the detail, use **I know my share**, enter ₹1,000 and optionally name the group and enter a unique external bill reference. This keeps one ₹5,000 group balance. Use equal or custom sharing for individual balances.
5. For an imported ₹1,000 receipt, open that row, choose **Repayment** and select the matching share. Use **People → Record receipt** only when a payment is missing from Activity. Edit the amount for a partial receipt. For a net settlement, select both the money owed to you and what you owe. The difference must equal the actual payment.
6. Record paying the card as **Transfer** from the bank to the card. If the matching card credit is already in Activity, select it as the other side. If it arrives later, use **Match existing payment** on the credit and choose the original transfer.

The expected result is ₹1,000 in dining, no income and no second expense on payoff. When another person paid, use **People → Someone paid for me** and record only your cost. A subsequent payment to them is a repayment.

**Undo match** releases a linked receipt or transfer. For a paired transfer, undo the matched copy first. Detach repayments before changing the people or amounts on the original bill. A category correction alone keeps settled shares intact. **Divide by category** allocates your own portion only.

## Imports and planning

- HDFC and SBI use the existing statement spreadsheet layouts. SBI supports the password field. For cards and Google Pay, adapt verified transactions to the [CSV template](../frontend/public/payments.csv). Replace the example rows, keep the headings, use ISO dates and positive amounts, and include stable references when available. The template is for manual import. There is no automatic Google Pay or Splitwise connection.
- **Preview import** shows counts and a sample. Exact repeated rows for the same account and source are skipped. Potential duplicates enter **Pending** and affect no totals. These include same-amount Google Pay and bank entries on the same account within a day of each other. Confirm the match or classify each genuine payment separately. A linked duplicate stays visible, and you can still share the original purchase. **Needs review** changes the account balance while keeping income and spending unchanged.
- **Refund** links a credit to an expense and reduces spending on the refund date. If friends already settled, share the refund to track the amount you owe them. For a reversed payment, link the credit and retain any successful retry as a separate purchase.
- **Accounts → Add statement** uses issuer totals and dates. Entering a statement does not create an expense. Outstanding and remaining amounts are estimates based on recorded payments and purchases. Verify them with the issuer. An unknown opening balance shows net change only.
- **Plan → Recurring** tracks monthly forecasts, including fixed-length EMIs. Link a posted entry to a forecast in Activity to advance the current month. Record loan principal as a transfer and interest or fees as separate expenses. Forecasts do not move money or initiate payments.
- A goal contribution records progress. You can also associate a transfer with a goal. Use one method for each contribution. **Personal spending** CSV exports signed category allocations, while **All movements** includes original amounts and treatments.

## Implementation notes

[Ledger calculations](../backend/src/services/ledger.ts) derive balanced postings from each stored transaction, category allocation, claim and settlement. Each event balances in integer paise. [Classification](../backend/src/services/classify.ts) enforces ownership, repayment limits, refund limits and matching rules. Writes lock the owning user within a database transaction. New manual requests have a retry ID. Editing a stale version returns a conflict.

This version uses a current-state ledger. It does not retain an immutable audit history of every prior edit. The account view scans the user's recorded history to calculate balances. Measure that query on large histories before adding high-volume feeds. The original [pre-implementation review](./expense-tracker-review.md) describes the previous behaviour and proposed longer-term design.
