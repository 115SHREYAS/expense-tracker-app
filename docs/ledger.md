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

## Set up and check balances

From **Overview → Set up account**, add an account and choose the first day to track. Enter the balance before any payments on that date. For a card or loan, enter debt as positive. Leave the date and amount blank together to import first. **Skip for now** hides the prompt in this browser. Resume under **Accounts → Add account**, **Continue setup** or **Check balance**.

For a new bank account, **Use this month’s statement** previews payments through today and lets you confirm the opening before saving the account and payments together. For any other date range, save the account first.

Use **Import statement** for the account that funded the payments. A complete HDFC or SBI sequence with at least two rows and one consistent order can suggest an opening on the first payment date and a close on the last. Check the dates, select **Review suggested opening** and save only if correct. Reimporting an overlapping file can supply these figures even when payments were already imported. Existing openings stay in place. Older imports without saved statement figures can be checked manually.

Choose a statement or enter an end date and closing amount. The check includes the full account movement of shared purchases, transfers and payments awaiting classification. It excludes matched copies and pending payments. Resolve pending payments in Activity. If a payment is missing, add it only after checking the account and statement. Payments before the start remain in Activity and are excluded from the balance.

**Verify balance** saves the most recent matching close without creating transactions. Changes to the opening or earlier account movements flag that check for review. A later payment leaves it intact. Card issuer estimates remain separate from the tracker’s debt calculation.

The PostgreSQL and D1 reconciliation migrations add optional verification fields and a table for statement figures. Existing accounts start unverified. Apply the matching migration before starting the updated API.

## Friends

Add friends in **People**. Select a name to see balances and bills for that person, including settled bills when **Show settled** is on. Names also work for past bills. Matching ignores case and repeated spaces, so give people who share a name distinct labels. Removing a saved friend leaves all bills and repayments intact.

Choose **New split bill** to enter a purchase once. For a purchase already in Activity, open **Edit or share** on the original. Select saved friends or type names for a one-off split.

## Record a shared dinner

1. Add your bank account and credit card under **Accounts**. Opening amounts are optional. A positive opening card amount means debt.
2. Import the purchase or add ₹6,000 in **Activity**. Choose the card as the account. UPI can be the method and Google Pay the app even for a card purchase.
3. On an existing row, choose **Edit or share → Share with people**. For an equal split, select five friends to divide the bill six ways including yourself. Custom accepts exact amounts, percentages or item rows. Repeat a name to group items. Enter any tax, discount or tip in the final shares. Rounding goes to participants in stable order, beginning with you.
4. If Splitwise already holds the detail, use **I know my share**, enter ₹1,000 and optionally name the group and enter a unique external bill reference. This keeps one ₹5,000 group balance. Use equal or custom sharing for individual balances.
5. For an imported ₹1,000 receipt, open that row, choose **Repayment** and select the matching share. Use **People → Record receipt** only when a payment is missing from Activity. Edit the amount for a partial receipt. For a net settlement, select both the money owed to you and what you owe. The difference must equal the actual payment.
6. Record paying the card as **Transfer** from the bank to the card. If the matching card credit is already in Activity, select it as the other side. If it arrives later, use **Match existing payment** on the credit and choose the original transfer.

The expected result is ₹1,000 in dining, no income and no second expense on payoff. When another person paid, use **People → Someone paid for me** and record only your cost. A subsequent payment to them is a repayment.

**Undo match** releases a linked receipt or transfer. For a paired transfer, undo the matched copy first. Detach repayments before changing the people or amounts on the original bill. A category correction alone keeps settled shares intact. **Divide by category** allocates your own portion only.

## Which file to use

Start in **Activity → Import**. Choose one account per file. There is no background sync. After you select a file, the tracker reads each payment, suggests a payment method and category, and checks for repeats. Preview the results before confirming.

| Where the payment posted | File to use | Account to select |
| --- | --- | --- |
| HDFC bank account | HDFC XLS or XLSX | The matching bank account |
| SBI bank account | SBI XLSX, with the password if needed | The matching bank account |
| Credit card, including UPI on a RuPay card | Convert the card transactions to the [card CSV template](../frontend/public/payments.csv) | That credit card |
| Missing UPI payments without a usable statement | Add one in Activity or fill the [manual UPI template](../frontend/public/upi.csv) | The bank, card or wallet that paid |

For example, if Samsung Wallet and Google Pay both use HDFC savings, upload that HDFC statement once. The bank is the source, HDFC savings is the account, UPI is the payment method, and Samsung Wallet or Google Pay is an optional app label. Bank descriptions often omit the app. In **Activity → Edit or share**, set the method and app on the existing payment. Search Activity by app name to find tagged rows. A card purchase belongs to the card. Record the bank payment of the card bill as a transfer.

For either CSV, keep the headers, replace the examples with completed payments, and use YYYY-MM-DD dates, positive rupee amounts and DEBIT or CREDIT. Preserve the UPI transaction ID as text in Reference when available. The UPI template accepts an optional App per row, including Samsung Wallet, Google Pay, PhonePe, Paytm or another name. Separate files by funding account. Older five-column templates also work, with the app left blank.

[Google Pay India](https://support.google.com/pay/india/answer/7430307?hl=en) offers a PDF statement under **See transaction history → More → Get Statement**. [Samsung India](https://www.samsung.com/in/samsung-pay/) describes viewing UPI history under **Bank Card → Transactions → View all**. Use those histories to check details against the statement. The tracker cannot read these screens, PDFs or Google Takeout archives directly.

## Reviewing imports and planning

- **Preview import** shows counts and a sample. Exact repeats from the same source and account are skipped. A repeated reference with the same amount and direction can flag a possible match. Across a manual UPI file and a statement on the same account, the same amount and direction within one day also flags a match, even with different descriptions. These checks work in either upload order. They can miss delayed payments without matching references.
- **Pending** rows affect no totals. Check the ID and amount in Activity. Use **Match existing payment** for a copy, or classify each genuine payment separately. A linked copy stays visible. **Needs review** changes the account balance while keeping income and spending unchanged.
- **Manual payment followed by a statement**. Choose the actual account when entering the payment and include the transaction reference if available. For a ₹900 dinner shared three ways, enter the full ₹900 and split it. A same-account ₹900 debit posted within one day is held as a possible copy. Match it to the original manual entry to retain your ₹300 expense and ₹600 receivable. In the hosted Worker, entering the manual payment after import also triggers review if one reference is weak and the account, amount, direction and one-day window agree. Check the original in Activity before retrying. An unassigned entry or a longer posting delay can escape detection.
- **Refund** links a credit to an expense and reduces spending on the refund date. If friends already settled, share the refund to track the amount you owe them. For a reversed payment, link the credit and retain any successful retry as a separate purchase.
- **Accounts → Add statement** uses issuer totals and dates. Entering a statement does not create an expense. Outstanding and remaining amounts are estimates based on recorded payments and purchases. Verify them with the issuer. An unknown opening balance shows net change only.
- **Plan → Recurring** tracks monthly forecasts, including fixed-length EMIs. Link a posted entry to a forecast in Activity to advance the current month. Record loan principal as a transfer and interest or fees as separate expenses. Forecasts do not move money or initiate payments.
- A goal contribution records progress. You can also associate a transfer with a goal. Use one method for each contribution. **Personal spending** CSV exports signed category allocations, while **All movements** includes original amounts and treatments.

## Reviewing phone alerts

An alert in the [personal Android Inbox](../android/SMS-BETA.md) changes no totals. Review and confirm a payment or match an existing Activity row. If the statement came first, edit that original row to split the bill or classify a repayment. Confirming a matching alert leaves existing allocations intact.

The Worker compares owner, funding account, direction, integer paise and a reliable reference. References are compared as uppercase strings with leading zeros preserved. Distinct reliable references can represent separate purchases. When one side lacks a reliable reference, the same amount and direction on that account within one day of an approved capture requires review, whichever arrived first. A possible copy submitted from the phone stays out of totals. Check the original before retrying. Reconcile missing or delayed alerts against the statement.

The Worker requires [D1 migration 0009](../backend/migrations/0009_capture_requests.sql). Its owner-scoped links bind new approval request IDs to transactions, including pre-existing statement matches, in the same version-checked batch. A retry can recover the same transaction even after a subsequent account correction. Deleting the transaction removes its links. There is no backfill for earlier approvals. No raw messages, notification keys or source settings enter D1.

## Implementation notes

[Ledger calculations](../backend/src/services/ledger.ts) derive balanced postings from each stored transaction, category allocation, claim and settlement. Each event balances in integer paise. [Classification](../backend/src/services/classify.ts) enforces ownership, repayment limits, refund limits and matching rules. Writes lock the owning user within a database transaction. New manual requests have a retry ID. Editing a stale version returns a conflict.

This version uses a current-state ledger. It does not retain an immutable audit history of every prior edit. The account view scans the user's recorded history to calculate balances. Measure that query on large histories before adding high-volume feeds. The original [pre-implementation review](./expense-tracker-review.md) describes the previous behaviour and proposed longer-term design.

### Retry links from Android 0.9.0

The existing 0009 table also stores manual match aliases and a digest binding a mobile PATCH request UUID to its target, revision and validated edit. Replays return the current row without reapplying a stale change. Only capture links contribute to weak-alert detection. An alert matching the opposite side of a transfer needs review even when the issuers supply different references. Check the original transfer before adding a payment.
