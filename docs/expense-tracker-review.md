# Expense Tracker redesign review

20 December 2026 · Web app and API · Branch `redesign/ledger`, including local changes

**The current app reported ₹12,000 in expenses for a dinner that cost the user ₹1,000.** This happened after recording both the ₹6,000 card purchase and the ₹6,000 card payment. The app also counted ₹5,000 of repayments as income. Its existing Split action divides a purchase between categories and has no way to assign a share to a person.

Build the app around three questions. What did I spend? What moved through my accounts? Who still owes whom? Each has a different answer. A statement shows money moving. It rarely tells you how much of the purchase was yours.

Start with a **Shared bill** action on any existing payment. Give someone who already uses Splitwise a shortcut called **I know my share**. They should be able to enter ₹1,000 once and go back to their day. Names, contacts, group setup and a second copy of the split are optional.

[Try the interactive dinner example](./shared-dinner.html). It uses fictional data and runs locally. Select a payer, record repayments and mark the credit card paid. Choose **Overview** to inspect the bank entries and open balances. The comparison assumes that each recorded movement is present in the current app.

Jump to [screen design](#screens-and-visual-hierarchy), [everyday cases](#everyday-cases-to-support), [code findings](#how-the-current-code-works), [internal design](#internal-design) or [delivery order](#delivery-order-and-acceptance-checks).

## What I reproduced

I ran the existing Express route handlers against a temporary in-memory PostgreSQL database using PGlite, the project's Prisma client and its SQL migrations. I used fictional users, manual entries and generated spreadsheets. These checks exercised the business logic directly, bypassing HTTP, authentication and file transport. I reviewed the React source separately. The API and web TypeScript checks passed. I found no first-party mobile application source in either mobile directory.

### Dinner for six

You and five friends share ₹6,000 equally. You pay by card on 29 November. Three people repay you by UPI on 30 November, two on 2 December. You pay the entire card bill from your bank on 15 December. Assume no other activity, fees or opening balances.

| After each step | Your dining spend to date | Friends still owe | Card outstanding | Change in bank balance to date |
|---|---:|---:|---:|---:|
| You pay the restaurant | ₹1,000 | ₹5,000 | ₹6,000 | ₹0 |
| Three friends repay | ₹1,000 | ₹2,000 | ₹6,000 | +₹3,000 |
| Last two repay | ₹1,000 | ₹0 | ₹6,000 | +₹5,000 |
| You pay the card bill | ₹1,000 | ₹0 | ₹0 | −₹1,000 |

**Income is ₹0 throughout.** November uses ₹1,000 of the dining budget. December uses ₹0. The card issuer is still owed ₹6,000 even if all five friends have paid you.

The current API returned **₹6,000 expenses and ₹5,000 income** before card payment. After recording the card payment as a debit in Transfer, expenses rose to **₹12,000**. This happens when both the purchase and the repayment are recorded. Importing only a bank statement gives a different problem. You see the card repayment but cannot tell how much went on dinner, groceries or earlier months.

### Other results from those checks

| Scenario | Observed today | Required result |
|---|---|---|
| ₹3,000 dining budget, dinner initially assigned to Dining | ₹6,000 used | ₹1,000 used, ₹2,000 left |
| Workaround using ₹1,000 Dining and ₹5,000 Other | Budget shows ₹1,000, expenses stay ₹6,000. Dining filter returns zero rows and filtered CSV contains only headers | One matching bill with ₹1,000 allocated, gross amount visible in details |
| Remove the category split from the web flow | Original Dining category becomes empty | Restore the prior category or let me choose |
| Self-transfer ₹15,000, withdraw ₹2,000, spend ₹150 cash on a ride | ₹17,150 expenses and ₹15,000 income | ₹150 transport expense, ₹1,850 left in cash, ₹0 income |
| ₹1,800 purchase and ₹600 refund | ₹1,800 expenses and ₹600 income | ₹1,200 net category spend, ₹0 income |
| ₹250 UPI debit reversed, successful ₹250 retry | ₹500 expenses and ₹250 income | ₹250 spend once. Show the failed attempt in history |
| Two ₹50 tea purchases on the same day with identical narration, different references, separate uploads | Exact repeat was correctly skipped. The distinct second HDFC entry and a matching SBI example were also skipped | Retain distinct payments. Ask about ambiguous matches |
| Import a 1 September bank row | With the process in Asia/Kolkata the daily chart used 31 August and the 1 September filter missed it. With UTC both worked | Bank date stays 1 September in charts, filters, budgets and exports |
| One synthetic user corrects a merchant's category | A second user's new entry inherited the correction | Keep each user's learned rules and custom categories private |

The workaround also shows why subtracting all credits from all debits is unreliable. Once everyone repays you, the difference can look right while the dining report and income are both wrong. A repayment next month makes even that shortcut misleading.

## The experience to build

### The shortest path from a bank row to a shared expense

1. Open **Kaveri Restaurant · ₹6,000** and choose **Share with people**. Keep **Divide by category** as a separate action. Either can be used on the same bill.
2. Choose **I know my share**, **Equal**, or **Custom**. For Equal, show “You + 5 others = 6 people”. For Custom, allow exact amounts, percentages or item shares and allocate tax, discounts and tips explicitly. Include an option for “I only paid”, with a ₹0 share.
3. Preview **₹1,000 to Dining** and **₹5,000 owed to you**. Save with a group name such as “Flatmates” or add people. If a Splitwise record already exists, link it here. Keep the bank amount intact.
4. When a ₹1,000 credit arrives, suggest **Repayment for Kaveri?** Show sender, account, date and why it matched. Offer **Match**, **Choose another bill**, **Income**, and **Decide later**. A matching amount alone is weak evidence. Allow undo.
5. If someone paid for you, start in **People** without a bank row. Record your cost when you ate. The later UPI debit closes what you owe.

Many users will settle a whole trip at once. If Asha owes you ₹1,000 for dinner and you owe her ₹400 for a cab, a single ₹600 transfer can settle both. Keep both original expenses and explain the ₹400 offset. A simplified group may even pay through a different person. Never mark every member paid based solely on the net amount.

### Screens and visual hierarchy

Keep the existing Carbon theme, Geist typography, rupee formatting, dark mode and responsive layout. The biggest visual change should be **which number leads on each screen**. Use large tabular figures for the selected measure and smaller text to explain where it came from.

| Destination | First thing to show | Most useful action |
|---|---|---|
| **Overview** | This month's personal spend, budget left for budgeted categories, next bill due and amount awaiting review | Tap any number to see exactly which entries contributed |
| **Activity** | Merchant and your share, followed by gross payment, funding account and settlement status | Open a row to split, match, transfer, refund or correct it. Keep search, import and export here |
| **Accounts** | Bank, cash, wallets and cards with last reconciled dates | Import to a specific account, inspect a statement and pair card payments |
| **People** | Separate “Owed to you” and “You owe” lists by person or group, oldest open items first | Allocate a receipt, record cash, settle several bills or inspect the history |
| **Plan** | Monthly budgets, recurring charges, upcoming EMIs and savings goals | Preview the next pay cycle. Link a goal contribution to an existing transfer |

**Overview sketch for 30 November** with only the example dinner and a ₹3,000 dining budget.

```text
November                                      2 friends unpaid
My spending        ₹1,000          Dining left          ₹2,000
Bank change       +₹3,000          Card outstanding     ₹6,000

Activity                                         Your share
Kaveri Restaurant                                    ₹1,000
₹6,000 paid by card                 ₹2,000 still to collect
```

Keep unpaid shares in People. Reserve the review count for real records that need a decision.

On desktop, keep Activity visible beside a detail panel. On phones, put the five destinations in bottom navigation and open details in a sheet with a reachable save button. Show both “₹6,000 paid” and “₹1,000 yours” in a single row. Replace the scissors-only action with a labelled menu. Use the six-seat view for small equal groups, and an amount-first list for unequal or large groups.

Use the existing charcoal `#16171B`, paper `#FAFAFA`, muted text `#5F606B` and orange `#FF9148` for the primary action. Add deep teal `#097061` for confirmed repayments. Use text and checkmarks along with colour. Support keyboard focus, 44 px touch targets and an amount privacy toggle. Default to **This month** so budgets line up. Keep the spending chart under Spending and rename today's “Net balance” to **Net movement** until opening balances are available.

### Everyday cases to support

| When this happens | Product behaviour |
|---|---|
| Google Pay merchant QR funded by a RuPay credit card | Show Google Pay as the app, UPI as the payment method, and the card as the funding account. One purchase, no immediate bank debit |
| Statement closes at ₹8,000, you pay ₹3,000, then spend ₹1,200 | With no other adjustments show ₹5,000 left on that statement, ₹1,200 unbilled, ₹6,200 outstanding. Preserve the original statement and issuer-supplied due date and minimum |
| You import just the bank side of a card payment | Show cash out and a prompt to add or link the card. Flag missing purchase history so the app cannot imply full spending coverage |
| A ₹12,000 phone goes onto EMI | Count the purchase once. Track scheduled principal under commitments. Post interest, taxes on fees and charges separately as incurred. Explain conversions and reversals |
| You top up a wallet, UPI Lite or withdraw cash | Transfer between your accounts. Count the actual purchases. Flag missing wallet history and allow cash reconciliation |
| A friend pays ₹400 now and ₹600 later, or overpays | Reduce the open amount each time. Leave excess unapplied for review. A forgiven balance needs an explicit gift or write-off |
| Employer covers a taxi, or a landlord returns a deposit | Track the recoverable amount until paid back. Charge only a confirmed personal portion or deduction to spending |
| Shared order gets a ₹600 refund after everyone settled | For an equal six-way refund, reduce your cost by ₹100 and show ₹500 due back to friends. A failed payment reversal cancels the original instead |
| Salary, cashback, SIP, loan proceeds or savings transfer | Recognise salary as income. Keep rewards separate or link a discount. Track investments, loan principal and savings as balance changes. Count fees and interest separately |
| Subscription renews or autopay fails | Forecast it once. Match the actual debit to the schedule. Show failed or pending attempts separately until confirmed |
| Three people share a ₹100 item | Allocate ₹33.34, ₹33.33 and ₹33.33 using a stable remainder rule. Show who received the extra paisa |

## How the current code works

The React app exposes Dashboard, Transactions, Upload and Budgets. Express also mounts a goals API, though the [web router](../frontend/src/App.tsx#L29) has no goals route yet. The [API routes](../backend/src/index.ts#L81) include goals and there is a [draft page](../frontend/src/pages/Goals.tsx#L25). Keep that work and decide whether a contribution earmarks money or records a real transfer.

Manual entries and HDFC/SBI imports each create a `Transaction`. It stores an amount, debit or credit direction, payment mode and optional category. There is no funding account, card liability, counterparty balance or settlement link. `UPI` and `CARD` are mutually exclusive values in the [schema](../backend/prisma/schema.prisma#L65). The [classifier](../backend/src/services/categorization.ts#L28) chooses UPI first if the description contains `UPI` or `@`.

The [split editor](../frontend/src/components/SplitModal.tsx#L20) sends category IDs and amounts to `POST /api/transactions/:id/split`. The [server](../backend/src/routes/transactions.ts#L197) checks ownership, requires at least two distinct categories and checks their total against the original amount. One database transaction replaces the allocations, clears the parent category and sets `isSplit`. The original amount remains intact.

The [dashboard](../frontend/src/pages/Dashboard.tsx#L37) fetches summary, categories, spending over time and recent transactions separately. [Summary](../backend/src/routes/analytics.ts#L12) counts every debit as expense and every credit as income. The [trend](../backend/src/routes/analytics.ts#L105) sums full debits. Category totals, the [budget preview](../backend/src/routes/analytics.ts#L146) and the [budgets page](../backend/src/routes/budgets.ts#L29) substitute category allocations for split debits.

For the ₹6,000 dinner, the displayed net happens to be correct once everyone pays in the same period, before the card payment. Both headline totals remain inflated by ₹5,000. The [list filter](../backend/src/routes/transactions.ts#L27) and [CSV filter](../backend/src/routes/transactions.ts#L69) inspect only the parent category, which splitting clears. A budget can include an allocation that disappears from the filtered list and export.

### Other places to fix

- **Import identity.** [HDFC](../backend/src/parsers/hdfc-parser.ts#L88) and [SBI](../backend/src/parsers/sbi-parser.ts#L102) use references in fingerprints, but the [parser result](../backend/src/parsers/base-parser.ts#L1) drops the reference. The [fallback](../backend/src/routes/upload.ts#L51) ignores account, bank and reference. The [database](../backend/prisma/schema.prisma#L76) makes the fingerprint globally unique even though the lookup is per user. Both upload routes insert rows one at a time. A late error can leave part of a file committed.
- **Dates and money.** [Parsers](../backend/src/parsers/hdfc-parser.ts#L105) create local midnight while [daily grouping](../backend/src/routes/analytics.ts#L126) and [CSV](../backend/src/routes/transactions.ts#L87) use UTC. Money uses floating-point columns and the [API](../backend/src/routes/transactions.ts#L228) tolerates a small mismatch. Store exact paise and keep the statement's calendar date.
- **User boundaries.** [Learning](../backend/src/services/categorization.ts#L37) stores the longest token globally, which can be a reference or personal name. [Custom categories](../backend/src/routes/categories.ts#L7) are also global. Separate read-only defaults from user-owned records. Avoid learning raw references, account identifiers or contact names by default.
- **Freshness.** The [add button](../frontend/src/pages/Dashboard.tsx#L160) refreshes the dashboard while the [budget widget](../frontend/src/pages/Dashboard.tsx#L86) has an independent loader. Refresh all affected totals after a write. The [chart heading](../frontend/src/components/Charts.tsx#L45) currently pairs a period difference with a spending series. Give each chart the same measure as its headline.

## Internal design

Keep React, Express, Prisma and PostgreSQL. Add one accounting module within the API. The frontend supplies intent and renders the result. It never has to decide whether to subtract a reimbursement from an expense.

### What callers need

The following is a proposed interface. IDs come from the signed-in user's workspace. Amounts are integer paise encoded as decimal strings on the wire.

```ts
await ledger.share(ctx, {
  paymentId: "card-row-17", on: "2026-11-29",
  personal: [{ category: "dining", paise: "100000" }],
  recoverable: [{ group: "flatmates", paise: "500000" }],
  requestId: "share-17", expectedVersion: 1
})
await ledger.settle(ctx, {
  paymentId: "upi-row-82",
  allocations: [{ claim: "flatmates-dinner", paise: "100000" }],
  requestId: "receipt-82"
})
const report = await ledger.report(ctx, {
  from: "2026-11-01", until: "2026-12-01", basis: "personal"
})
```

A second input form for `share` accepts a bill without a payment, with what each person paid and owed. Use a discriminated union for these two inputs. A claim is an amount recoverable from someone or payable to them. A posting is one side of a balanced entry.

| Owner | Records and invariants |
|---|---|
| Imports | `SourceRecord` keeps owner, account, source, batch, external ID or reference, original narration, amount, direction, status, booking date and available balance evidence. Keep the source intact. Allow several records to support one event |
| Accounts | `Account` holds kind, currency, opening balance and date. Separate funding account, payment method, app and import source. `CardStatement` holds issuer figures, close date, due date, minimum and linked payments |
| Ledger | `Event` holds kind, effective date, state, revision and correction link. `Posting` holds event, ledger account, signed paise and optional category or claim. Each confirmed event sums to zero per currency. Commit all lines and links atomically |
| Sharing | `BillShare` holds a person's or group's paid and owed amounts. Total paid and total owed must each equal the bill. `Claim` points to a person or a group. `SettlementAllocation` links payments and claims many-to-many. Derive open amounts from the history |
| Reporting | One set of queries for personal expenses, income, cash movement, claims and card balances. Filter by owner and calendar date. Index by owner/account/date, group or person, and source identity. Use the same queries for charts, budgets, activity detail and export |

**How to post this particular bill.** The entries below use debit and credit in the accounting sense. Users see the plain-language labels from the first table.

| Event | Debit | Credit |
|---|---|---|
| Card purchase | Dining ₹1,000 and amount owed by friends ₹5,000 | Card liability ₹6,000 |
| A friend repays | Bank ₹1,000 | Amount owed by friends ₹1,000 |
| Pay card bill | Card liability ₹6,000 | Bank ₹6,000 |
| Alternative where Asha paid | Dining ₹1,000 | Amount owed to Asha ₹1,000 |
| Pay Asha | Amount owed to Asha ₹1,000 | Bank ₹1,000 |

When someone splits a previously imported expense, replace its accounting treatment in one revision. Reverse the old full expense and apply the new split together. Keep one underlying payment. If an incoming credit was already marked income, matching it to a claim must remove that income in the same operation. Undo restores the previous classification. If the user later itemises a group claim, replace the group amount with its members' balances so the total stays unchanged.

**Reporting rules.** Personal spending sums signed expense postings including linked refunds. Income uses income postings. Bank movement sums only the chosen bank accounts. A combined liquid balance includes cash and tracked wallets, so internal transfers cancel. Keep card debt and uncollected money separate from spendable cash. Only present an actual balance with an opening balance or verified snapshot and a coverage date.

Use purchase date for consumption, booking date for bank activity and statement date for billing. Use date-only fields for statement days, separate instants for timed events and a user time zone with Asia/Kolkata as the proposed default. Query from an inclusive first day to an exclusive next day. By default show a refund as negative spend when it posts, linked back to the original purchase. This keeps prior months stable. If a category goes negative, use a signed bar or list in place of a donut.

For a category filter, show the matched amount and the full bill once in details. Offer separate **Statement CSV** and **Personal spending CSV**. The latter has one row per personal allocation with event ID, category and signed amount. Only the matching allocations should contribute to a filtered sum.

### Import, review and external services

1. **Stage the file.** Select the exact account. Preserve references, validate dates and amounts, check opening and closing arithmetic where available, and report rejected rows. Preview new rows, definite repeats, possible matches and unresolved movements before committing. Batch category lookups.
2. **Match evidence.** Use a scoped unique source ID where reliable. Otherwise compare account, reference, amount, direction and nearby booking dates. An exact repeated upload should be safe to retry. Never discard a row just because the narration, date and amount match. A bank debit and a card credit can be two sides of a transfer. A bank row and Google Pay receipt can describe the same side. A shared bill describes ownership.
3. **Control ambiguity.** Offer match, keep separate and undo. Preserve real posted bank movements even while their purpose is under review. Show the value and count still unclassified alongside confirmed totals. Keep pending authorisations out of posted spend. When a source is edited or deleted, retain the old version and review any change to already settled amounts.
4. **Use local sharing first.** Google Pay lets users [request shares](https://support.google.com/pay/india/answer/11420982?hl=en-IN) and [settle several group expenses together](https://support.google.com/pay/india/answer/12025420?hl=en-IN). Its [history covers Google Pay activity](https://support.google.com/pay/india/answer/7430307?hl=en-IN). Support voluntary statement import or reference entry, using [UPI IDs and amounts](https://support.google.com/pay/india/answer/16919844?hl=en) to reconcile. Do not assume automatic access to personal history or infer a split from a bank narration.
5. **Add optional Splitwise reconciliation.** Start with user-confirmed linking. If permitted, map external expense IDs, paid shares, owed shares and revisions into existing bills. Reimporting updates the link. A settlement recorded externally should not invent a bank deposit. Handle [simplified debts](https://feedback.splitwise.com/forums/162446-general/suggestions/9044746-reallocate-payments-upon-settling-up-to-minimize-t) at group level. The [Splitwise API terms](https://dev.splitwise.com/) restrict commercial use of the self-serve API. Resolve commercial access before promising sync.
6. **Use issuer data for cards.** Support [RuPay-funded UPI merchant purchases](https://support.google.com/pay/india/answer/15003395?hl=en-IN). Keep [statement amounts and minimum due](https://www.sbicard.com/en/faq/balance-outstanding-amount-due.page) distinct from [current outstanding and unbilled activity](https://www.sbicard.com/en/personal/benefits/easy-access-channels/yono.page). Show the last statement date and label estimates. A scheduled autopay remains pending until matched.

## Delivery order and acceptance checks

| Order | Deliverable | Release check |
|---|---|---|
| 1. Restore trust | Fix allocation filters and CSV, scope rules and imports, centralise date and money validation, refresh budgets after writes | Two unrelated users remain independent. Two real ₹50 purchases survive a repeated import. September 1 stays September 1 in both time zones |
| 2. Ship the dinner flow | Add accounts and balanced entries behind a flag. Ship manual sharing, “I know my share”, partial repayments, matching and undo with one reporting path | ₹1,000 in November Dining across every screen and export. Five repayments and a card payment add ₹0 to income and expenses. Recording a friend's purchase works with no bank row |
| 3. Reconcile accounts | Add card statement imports and reminders, transfers, wallets, refunds, EMI schedules and review inbox | Matching either side first converges on one event. Duplicate submissions, late reversals and corrections preserve totals. A ₹600 net settlement can close ₹1,000 against ₹400 |
| 4. Automate selectively | Add recurring forecasts, goals linked to transfers, per-user merchant rules and optional provider imports | A forecast matched to a payment counts once. A provider resync, edit or deletion cannot silently change a confirmed split |

**Migration.** Add new tables alongside existing records. Preserve each original ID and amount. Convert to paise using decimal arithmetic and flag amounts that require rounding. Carry existing category splits forward as categories only. Ask for account mapping where the bank source is ambiguous. Treat historical transfers, refunds and unknown credits as review candidates. Do not guess friends, opening balances, past time zones or the owner of legacy global rules.

Backfill in restartable batches. Compare both reporting paths by account, date and category in parallel. Require every difference to be explained by a reviewed classification or rounding correction. Keep the old read path available behind a switch until reconciliation is complete. Enforce request IDs, version checks and allocation limits in database transactions so retries and concurrent matches cannot apply a repayment twice.

**Why this design.** Adding a personal amount to each existing bank row would handle the simplest dinner. It gives no natural home to an expense a friend paid, multiple repayments against multiple bills or two sides of a card payment. A small balanced ledger costs more migration work, but it keeps those rules in one place. Start with the dinner and the card payoff as permanent regression fixtures before changing the dashboard.
