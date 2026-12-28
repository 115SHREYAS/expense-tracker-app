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

Open **Overview → Start guided setup** or **Account → Guided setup** on the web. Confirm the financial month, add your account, record income received this cycle, reserve recurring bills and add a savings goal. Each step is optional and saves independently. Imported salary already in Activity counts once. Avoid entering it again. A target date gives your goal a savings pace.

To set up a balance, add an account and choose the first day to track. Enter the balance before any payments on that date. For a card or loan, enter debt as positive. Leave the date and amount blank together to import first. **Skip for now** hides the prompt in this browser. Resume under **Accounts → Add account**, **Continue setup** or **Check balance**.

For a new bank account, **Use this month’s statement** previews payments through today and lets you confirm the opening before saving the account and payments together. For any other date range, save the account first.

Use **Import statement** for the account that funded the payments. A complete HDFC or SBI sequence with at least two rows and one consistent order can suggest an opening on the first payment date and a close on the last. Check the dates, select **Review suggested opening** and save only if correct. Reimporting an overlapping file can supply these figures even when payments were already imported. Existing openings stay in place. Older imports without saved statement figures can be checked manually.

Choose a statement or enter an end date and closing amount. The check includes the full account movement of shared purchases, transfers and payments awaiting classification. It excludes matched copies and pending payments. Resolve pending payments in Activity. If a payment is missing, add it only after checking the account and statement. Payments before the start remain in Activity and are excluded from the balance.

**Verify balance** saves the most recent matching close without creating transactions. Changes to the opening or earlier account movements flag that check for review. A later payment leaves it intact. Card issuer estimates remain separate from the tracker’s debt calculation.

The PostgreSQL and D1 reconciliation migrations add optional verification fields and a table for statement figures. Existing accounts start unverified. Apply the matching migration before starting the updated API.

## Friends

Use **People → New group** for recurring splits. Enter one name per line, excluding yourself. The group is private to your ledger. It syncs across your devices without inviting anyone. Select the group before **New split bill** to prefill the other participants. You can change the participants for one bill or use **Bill group** to assign an existing split in Activity. Editing the member list affects future splits. Removing a group keeps all payments and repayments under **All bills**.

**Net by person** offsets opposite shares within the selected group or across all bills when no group is selected. If you paid ₹600 for three people including yourself, Asha’s share is ₹200. If Asha also paid ₹250.15 for you, you owe Asha ₹50.15. Choose **Record net** after paying. Partial repayments offset the opposite shares first and apply the transfer to the oldest remaining bills. Equal opposite shares show as even and remain in the bill history without creating a zero-value payment.

**Reminder** prepares text you can copy. **Pay via UPI** lets you enter a recipient ID, review the amount and choose a payment app or copy the details. Confirm the recipient in the payment app. Returning from the app leaves balances unchanged. Record the payment once or match it in Activity if already imported. Expense Tracker does not store the recipient ID from this step.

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

## Everyday web controls

Use **Add transaction** (the plus on smaller screens) from any ledger page. Enter the full amount, select the type, describe the payment and check the account and date. With one account it is selected for you. Use **More details** for the payment app and reference. After saving, the active page refreshes with its current filters.

For a quick expense, pick a category and leave the description blank to use its name. Tap the calculator beside the amount or type an expression like `120+25*2`. Multiplication and division come first. The final amount rounds to the nearest paise. Select **Use** to return to the amount or save the displayed result directly.

Successful manual expenses remember the last account and payment method and up to four recent category choices per user in this browser. To clear these defaults and turn them off, uncheck **Remember account, method and recent categories** under **More details** and save the expense. No amount, merchant, note or reference is stored in these preferences.

**Hide amounts** masks money on ledger screens for this browser tab, including after reload. Charts and sensitive forms require **Show amounts**. Names, descriptions and dates stay visible. This is a display preference. It does not lock the account or redact stored data.

## Reviewing imports and planning

- **Preview import** shows counts and a sample. Exact repeats from the same source and account are skipped. A repeated reference with the same amount and direction can flag a possible match. Across a manual UPI file and a statement on the same account, the same amount and direction within one day also flags a match, even with different descriptions. These checks work in either upload order. They can miss delayed payments without matching references.
- **Pending** rows affect no posted totals. Check the ID and amount in Activity. Use **Match existing payment** for a copy, or classify each genuine payment separately. A linked copy stays visible. **Needs review** changes the account balance while keeping income and spending unchanged.
- **Manual payment followed by a statement**. Choose the actual account when entering the payment and include the transaction reference if available. For a ₹900 dinner shared three ways, enter the full ₹900 and split it. A same-account ₹900 debit posted within one day is held as a possible copy. Match it to the original manual entry to retain your ₹300 expense and ₹600 receivable. In the hosted Worker, entering the manual payment after import also triggers review if one reference is weak and the account, amount, direction and one-day window agree. Check the original in Activity before retrying. An unassigned entry or a longer posting delay can escape detection.
- **Refund** links a credit to an expense and reduces spending on the refund date. If friends already settled, share the refund to track the amount you owe them. For a reversed payment, link the credit and retain any successful retry as a separate purchase.
- **Accounts → Add statement** uses issuer totals and dates. Entering a statement does not create an expense. Outstanding and remaining amounts are estimates based on recorded payments and purchases. Verify them with the issuer. An unknown opening balance shows net change only.
- **Plan → Recurring** tracks monthly forecasts, including fixed-length EMIs. Link a posted entry to a forecast in Activity to advance the current month. Record loan principal as a transfer and interest or fees as separate expenses. Forecasts do not move money or initiate payments.
- A goal contribution records progress. You can also associate a transfer with a goal. Use one method for each contribution. **Personal spending** CSV exports signed category allocations, while **All movements** includes original amounts and treatments.

## Financial months and planning

Open **Plan → Budgets → Change** to preview the current and next financial months. The default is day 1. Day 25 covers 25 December through 24 January, with the next cycle beginning on 25 January. Each anchor uses the last available day if the chosen day is missing. Day 31 can start on 29 February and then 31 March. All dates use the India ledger calendar.

A change takes effect immediately. Each budget belongs to its owner, category, start day and the month and year of its first date. **Budget history** shows the other sets read-only. Switch back to a day to resume editing that set. Existing budgets start on day 1. Payments, contribution dates, statement ranges and recurring due dates stay unchanged. A budget’s spent amount includes entries in the full cycle. Its projection uses only spending through today and assumes an unchanged daily rate.

**Overview → Customise** sets the accent colour and visible sections for this account in this browser. Hiding a section leaves its calculations in place. **New category** in the payment editor creates a private category immediately, even if you abandon the payment.

**Spending pace** divides personal spending by elapsed cycle days, including today and days without transactions. On the web the comparison uses the same number of days in both cycles, capped at the shorter period. A missing comparison is shown separately. After seven days, the largest day is highlighted if it reaches twice the average with negative days counted as zero for this check. Select its date to verify the entries in Activity.

**Overview** shows this cycle through today, or the full previous cycle. The year-to-date view still starts on 1 January and groups entries into financial months. **Activity → Filters** offers the two full cycles and accepts manual dates. Choose **Apply filters** to update results. Remove individual filters above the totals. Expand **All totals and calculation** to check the other measures. Export uses the same dates and filters. Search totals cover all matching pages, including when no results match.

- **Gross face value** adds each original amount once, including pending and matched copies. It measures the rows found.
- **Net account movement** adds posted credits and subtracts debits in the selected accounts. It includes review entries. Pending, matched copies, bills paid by a friend and unassigned movements add nothing. Both legs of a transfer cancel across all accounts. The bank view sums only bank legs unless a specific account is selected.
- **Net personal spending** uses your share and subtracts refunds. Selecting a category counts only its allocation, while gross and account movement still refer to the whole payment.

### Safe to spend and goal pace

The estimate starts with recorded income through today. It subtracts net personal spending, unmatched scheduled amounts due in this cycle (including overdue occurrences), and this cycle’s savings. It excludes opening balances, future income, pending entries, items needing review, repayment receipts, transfers and card payoffs. Card purchases already count on the purchase date. Check outstanding statements separately for cash needs. Category budgets are limits and never create another deduction.

On the web, open **Overview → Bills this cycle** or **Plan → Summary → Unpaid bills**. Review the date and account before choosing **Link payment**. Suggestions check up to 100 same-amount entries in the bill’s calendar month through today. Only unlinked expenses and transfers appear. For a different amount, edit the original payment in Activity. Use **Record a new expense** only if the payment is missing. Confirm the date, especially for an overdue bill.

Link a posted payment to its recurring plan to clear that calendar month’s occurrence. There is no automatic match by description or amount. A schedule for a transfer or card payoff also reserves money until linked, so avoid creating a second plan for a purchase already counted. Unlinked payments can make the estimate conservative.

For each active dated goal, divide its outstanding amount at cycle start by the number of cycles through the target date, counting both this cycle and the target cycle. Round the quota up to the nearest paise. Current deposits fill it. Reserve deposits already made plus only the unfilled part of each quota. For example, saving ₹4,000 toward a ₹10,000 quota leaves ₹6,000 to set aside. Deposits beyond quota remain reserved. Completed, undated and overdue goals have no additional quota. Future contributions count from their ledger date. Record a deposit manually or link a transfer once.

With ₹90,000 received, ₹32,500 personal spending, ₹18,000 unpaid plans and ₹20,000 savings, ₹19,500 remains. Divide by the remaining days including today and round down to the paise. With 18 days left that gives ₹1,083.33 per day. On the final day the full positive balance is available. A deficit gives zero allowance. Without recorded income the daily estimate is unavailable.

### API and upgrades

Apply [D1 migration 0014](../backend/migrations/0014_salary_cycles.sql) after 0013 or the [Prisma migration](../backend/prisma/migrations/20261227000000_salary_cycles/migration.sql) on PostgreSQL before starting the new backend. D1 copies the existing budget rows into a table with the expanded unique key. No transaction rows are rewritten.

Authenticated `GET /api/analytics/planning` returns the current cycle, India date, budget start days, goal pace, pending and review counts, commitments and allowance in integer paise. `PUT` to that path takes only `{"startDay":25}`. Budget reads accept an optional `startDay` for history. New budget writes may send the expected day to detect stale forms. Omission uses the active setting. Existing explicit date filters and the default all-time Activity search remain available.

## Reviewing phone alerts

An alert in the [personal Android Inbox](../android/SMS-BETA.md) changes no totals. Review and confirm a payment or match an existing Activity row. If the statement came first, edit that original row to split the bill or classify a repayment. Confirming a matching alert leaves existing allocations intact.

The Worker compares owner, funding account, direction, integer paise and a reliable reference. References are compared as uppercase strings with leading zeros preserved. Distinct reliable references can represent separate purchases. When one side lacks a reliable reference, the same amount and direction on that account within one day of an approved capture requires review, whichever arrived first. A possible copy submitted from the phone stays out of totals. Check the original before retrying. Reconcile missing or delayed alerts against the statement.

The Worker requires [D1 migration 0009](../backend/migrations/0009_capture_requests.sql). Its owner-scoped links bind new approval request IDs to transactions, including pre-existing statement matches, in the same version-checked batch. A retry can recover the same transaction even after a subsequent account correction. Deleting the transaction removes its links. There is no backfill for earlier approvals. No raw messages, notification keys or source settings enter D1.

## Implementation notes

[Ledger calculations](../backend/src/services/ledger.ts) derive balanced postings from each stored transaction, category allocation, claim and settlement. Each event balances in integer paise. [Classification](../backend/src/services/classify.ts) enforces ownership, repayment limits, refund limits and matching rules. Writes lock the owning user within a database transaction. New manual requests have a retry ID. Editing a stale version returns a conflict.

This version uses a current-state ledger. It does not retain an immutable audit history of every prior edit. The account view scans the user's recorded history to calculate balances. Measure that query on large histories before adding high-volume feeds. The original [pre-implementation review](./expense-tracker-review.md) describes the previous behaviour and proposed longer-term design.

### Retry links from Android 0.9.0

The existing 0009 table also stores manual match aliases and a digest binding a mobile PATCH request UUID to its target, revision and validated edit. Replays return the current row without reapplying a stale change. Only capture links contribute to weak-alert detection. An alert matching the opposite side of a transfer needs review even when the issuers supply different references. Check the original transfer before adding a payment.
