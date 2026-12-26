# Android development roadmap

Build a new **Kotlin + Jetpack Compose** app for personal use first, then release it on Google Play. Start from an empty Android project. Share the hosted Cloudflare Worker, D1 ledger and web design language. Leave the earlier mobile projects retired.

**Status — 0.6.0 personal hardening and local verification.** The [Android app](../android/README.md) includes a demo, a connected ledger and optional capture for synthetic accounts on a disposable emulator. The separate [0.6.0 personal APK](../android/SMS-BETA.md) retains opt-in incoming SMS and payment notifications. [Phase 5](../android/PHASE5.md) adds suggestions, reminders, shortcuts, local image recognition and rule previews. No real rule has qualified. Automatic posting remains disabled. Hosted deployment through D1 migration 0009 and physical phone tests are reserved for 0.9.0. Play publication is deferred. See [verification](../android/VERIFICATION.md) for tested journeys and outstanding device checks. The [existing test baseline](#existing-test-baseline) covers the web app and API. Apply the [performance targets](#performance-targets) to each journey as it becomes available.

| Phase | Milestone | What you can try |
| --- | --- | --- |
| 1 | Working prototype | Navigate a sample ledger and replay synthetic alerts. |
| 2 | Connected app | Add and split an expense offline, then see it on the web. |
| 3 | First personal beta | Review a Samsung Pay purchase once, even if the bank also sends an alert. |
| 4 | Full ledger | Reconcile statements, settle bills and plan spending from the phone. |
| **5** | **Optional automation** | **Preview rules, scan receipts and enable trusted shortcuts.** |
| **0.6.0** | **Personal app polish and reliability** | **Check compact layouts, offline upgrades, privacy and Baseline Profiles.** |
| 0.9.0 | Hosted and device validation | Verify the hosted ledger, phone behavior and performance on hardware. |
| Later | Play release | Use the app with every capture permission turned off. |

## Phase 1 — Build the interface and start capture testing

- Create an `android/` project with Compose, Material 3, ViewModels, StateFlow and Hilt. Keep the local database, API client and capture code separate from the screens.
- Build sign-in, Overview, Activity, Add transaction and a capture inbox with synthetic data. Use the [web design checklist](#web-design-checklist). Include empty, offline, loading, error and hidden-amount states.
- Create [build variants](https://developer.android.com/build/build-variants) for personal testing and Play. Put the experimental SMS receiver and its permission in the personal variant only. Keep synthetic alert injection in test builds only. Check the merged manifests in CI.
- Start parser tests immediately with synthetic bank, UPI and card alerts. Exercise the Android listener with a test notification sender and simulate incoming messages using the [emulator SMS console](https://developer.android.com/studio/run/emulator-console). Keep this test data isolated from real accounts.
- Set up Compose UI tests, screenshot comparisons and startup and scrolling benchmarks. Record the first results before adding network traffic.

**Done when** the main flow works offline with sample data, the first screenshot review passes in both themes, and a simulated payment reaches the inbox without changing any totals.

## Phase 2 — Connect the personal ledger

- Add revocable mobile sessions to the Worker. Preserve the [browser origin checks](../backend/edge/app.ts) and [web cookie flow](../backend/edge/auth.ts). Test sign-in, expiry, password reset, sign-out and switching users. Protect credentials with [Android Keystore](https://developer.android.com/privacy-and-security/keystore) and offer biometric unlock.
- Use Retrofit and OkHttp to fetch Overview, accounts, categories, people, budgets and paged Activity. Use [Room for local reads](https://developer.android.com/topic/architecture/data-layer/offline-first) and [WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent) to retry queued writes. Keep each user's cache, drafts and sync work isolated.
- Support account setup, search, filters, manual entry, category edits and equal splits. Show offline changes as waiting to sync. Reuse one persistent `requestId` per create. Send the saved `revision` on edits and ask the user to resolve conflicts.
- Store amounts in integer paise. Convert at the [API boundary](../backend/src/services/actions.ts), preserve leading zeros in references and use Indian calendar dates. Refresh affected pages and totals after writes and when the app resumes.

**Done when** an offline dinner survives process death, syncs once after reconnection and shows the same split, balance and amount owed on both clients. A stale edit cannot overwrite a newer web change.

## Phase 3 — Ship the personal capture beta

- Offer separate, optional controls for bank and payment app notifications and incoming bank SMS. Explain the scope before requesting access. Let users pick sources, pause capture, inspect the last successful capture and clear drafts.
- Implement [notification access](https://developer.android.com/reference/android/service/notification/NotificationListenerService) and test incoming SMS where Android permits it. Start with HDFC and SBI, then ICICI, Axis and card issuers. Test **Samsung Pay / Samsung Wallet**, Google Pay, PhonePe, Paytm and BHIM. Record coverage separately for every source.
- Parse on the phone. Keep amount, direction, time, merchant, masked account hint, method, app and reference when available. Discard OTPs, offers, payment requests, failures and unrelated messages. Keep raw text out of storage, logs and network requests. Display a generic lock-screen notice.
- Create an encrypted, user-scoped draft. Offer **Confirm**, **Edit**, **Split**, **Match existing** and **Ignore**. Only approved, structured transactions sync. Keep the phone inbox separate from ledger **Pending** and **Needs review** entries.
- Group matching alerts into one draft with one stable request ID. Check for existing entries again on the server in the same transaction as the write. Hold ambiguous matches for review. Cover concurrent imports and two devices approving the same payment in the [capture checks](#capture-checks).

**Done when** the Samsung dinner scenario passes on a compatible Galaxy, including duplicate alerts, missing alert details, offline approval and a subsequent web statement import. Confirm that sign-out stops capture and that denying or revoking access leaves manual entry usable.

## Phase 4 — Bring all five web sections to Android

- **Overview and Activity** — Finish charts, category breakdowns, editing, CSV export and statement previews. Support HDFC XLS/XLSX, protected SBI XLSX, card CSV and manual UPI CSV using the existing [import flow](../backend/edge/imports.ts).
- **Accounts** — Add opening balances, statement reconciliation, cash withdrawals, transfers, card dues, refunds and reversals. A card payoff moves money between accounts and adds no expense.
- **People** — Save friends, split by item, amount or percentage, suggest settlements and support partial repayments and undo.
- **Plan** — Add category budgets, recurring bills, EMI forecasts and savings goals. Link forecasts to actual payments.

**Done when** both clients reproduce the [ledger scenarios](ledger.md) to the paise, including reversing a match and importing a statement before or after a phone entry.

## Phase 5 — Add shortcuts and opt-in automation

- Suggest categories from prior corrections, friends for splits, repayments for credits, subscriptions and recurring payments. Offer budget warnings, unusual-spend alerts, bill reminders and a daily digest with quiet hours.
- Add a home-screen widget, Quick Settings entry, voice entry, on-device [receipt OCR](https://developers.google.com/ml-kit/vision/text-recognition/v2/android) and [sharing](https://developer.android.com/develop/ui/compose/sharing/receive) for receipts, screenshots and statements. Apply the same privacy and duplicate checks to each entry point.
- Trial automatic posting in preview mode first. Compare suggestions with confirmed transactions and statements for a full statement cycle. Record missed payments, incorrect amounts, wrong accounts, false merges and duplicate postings by source.

**Done when** each eligible rule has been checked against confirmed payments for a full cycle with no false postings or duplicates. Enable only rules the user selects and provide undo. Keep incomplete, ambiguous or changed formats in the inbox. Keep automatic posting off by default.

## Phase 6 — Prepare the Play release

- Run the full device, privacy, offline, migration and performance checks. Generate [Baseline Profiles](https://developer.android.com/topic/performance/baselineprofiles/overview) for startup, Activity, quick entry and review. Verify a signed release build against the personal beta.
- Prepare privacy disclosures, account and data deletion, Data safety and the [financial features declaration](https://support.google.com/googleplay/android-developer/answer/13849271?hl=en). Check [consent requirements](https://support.google.com/googleplay/android-developer/answer/10144311) for background access.
- Ship a Play build without SMS permissions while approval is outstanding. Apply separately if the app meets the [SMS-based money management exception](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en). Keep notification access optional and retain manual, share and import paths regardless of the outcome.
- Start with internal testers, expand to closed testing and then stage the public rollout. Pause rollout for balance discrepancies, duplicate writes, privacy failures, crashes or performance regressions.

**Done when** the Play build passes all checks with permissions denied and with each approved source enabled. Verify that switching builds cannot duplicate an already-synced payment or lose unsynced work.

**Later research** — Evaluate opt-in email receipts and [India's Account Aggregator framework](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12936) separately. Assess provider access, consent and regulated partner eligibility before committing to bank feeds.

## Web design checklist

Use the phone layout of the current web app as the reference. Map the [web theme](../frontend/src/index.css) to Compose tokens and keep system, light and dark modes. Preserve the orange action color across devices.

| Element | Light | Dark |
| --- | --- | --- |
| Canvas and surface | `#FAFAFA` · `#FFFFFF` | `#131417` · `#1B1C20` |
| Text and secondary text | `#16171B` · `#5F606B` | `#F7F7F8` · `#A5A5AE` |
| Primary button and label | `#FF9148` · `#201305` | `#FF9148` · `#201305` |
| Active link and divider | `#A74106` · `#DFDFE4` | `#FF9B58` · `#303137` |

- **Navigation.** Keep [Overview, Activity, Accounts, People and Plan](../frontend/src/components/Layout.tsx) in a floating bottom bar. Center **+ Add transaction** over the scrolling content just above the tabs. Leave room at the end of each list for the last item to scroll above the button. Put Inbox under Activity with a count and a shortcut from Overview. Keep the [brand mark](../frontend/public/mark.svg), page title, Hide amounts and profile controls in the top bar. Use the [wide sunset image](../frontend/public/sunset-wide.webp) on sign-in.
- **Hierarchy.** Follow the [mobile Overview](../frontend/src/pages/Dashboard.css). Lead with My spending, the period selector and a compact trend chart. Follow with Income, Bank change, Owed to you now, upcoming items, recent activity and budgets. Use 16 dp side margins, thin dividers, 12 dp panel corners and flat rows.
- **Typography.** Use Geist for labels and headings, Geist Mono for transaction amounts and tabular digits for totals. Start with 28 sp page titles, 36 sp spending totals and 14 sp body text. Keep merchant and category left-aligned, signed rupee amounts and dates right-aligned. Match the [web split display](../frontend/src/components/Sharing.tsx) with the personal share above the full amount paid.
- **Review.** Compare screenshots with the same fixture at 360 and 412 dp in both themes. Check large text, TalkBack, 48 dp touch targets, reduced motion, long names and ₹1,23,456.78. Allow rows to grow. Keep amounts hidden across navigation, recents, widgets and notifications when privacy mode is on.

## Capture checks

Start with synthetic fixtures in Phase 1. Repeat on a physical Samsung Galaxy and a non-Samsung Android phone as capabilities allow. Record Android version, app version, source, payment method and result. Distinguish simulated, observed on device, unavailable and untested. Never promise coverage from a provider name alone.

**Samsung Pay is part of [Samsung Wallet](https://www.samsung.com/in/samsung-pay/).** Recognize both names and store `Samsung Wallet` to match the [web picker](../frontend/src/components/AddTransaction.tsx). Keep the app, payment method and funding account independent. Test [UPI](https://www.samsung.com/in/samsung-pay/upi/) and contactless card payments separately. If the alert omits the account or method, ask during review. If no usable alert arrives, offer sharing, manual entry or statement import.

| Test | Expected result |
| --- | --- |
| Samsung Wallet, bank notification and SMS report the same debit in any order | One draft when account, direction, amount and reliable reference agree. A later statement can match it without changing totals. |
| Two ₹600 purchases at the same merchant | Keep distinct references separate. With weak evidence, suggest a match for review. Never merge on amount and time alone. |
| Statement first, delayed alert later, repeated notification updates, concurrent approvals on two devices | Link to an existing payment or hold for review. Preserve splits and repayments. Replaying a confirmed request returns the same payment. |
| Failed payment, successful retry, subsequent reversal or refund | Ignore the failure. Record the purchase once and suggest linking the credit to it. Never classify an unknown credit as income automatically. |
| ATM withdrawal, salary, IMPS, NEFT, RTGS, card payoff and EMI | Suggest the appropriate treatment. Require confirmation for ambiguous transfers and loan components. |
| OTP, promotion, grouped alerts, unrelated app, redacted text, denied or revoked access | No sensitive text retained or sent. No invented transaction. Manual entry remains available. |
| Offline approval, app restart, reboot, battery saver, expired session and account switch | Resume eligible queued work for the original user only. Check for missed payments against a statement. Do not assume Android delivers every alert. |

Use [the sample dinner](../frontend/public/upi.csv) as the cross-client acceptance test. A ₹600 Samsung Wallet payment split with Asha moves the bank balance by −₹600 and counts ₹300 as spending. After her ₹100 Google Pay repayment, the net bank change is −₹500, ₹200 is still owed and income stays at ₹0. Repeat after importing matching statement rows.

The inbox holds local drafts outside the ledger. In the [existing ledger](ledger.md#reviewing-imports-and-planning), Pending affects no totals and Needs review already changes the account balance. Keep all three states distinct.

Android can [redact sensitive notifications](https://developer.android.com/about/versions/15/behavior-changes-all) and restrict [incoming SMS permissions](https://developer.android.com/reference/android/Manifest.permission#RECEIVE_SMS). Use approved device and emulator test paths. If access is unavailable, continue fixture tests and flag the live path as unverified. Account for [Play Protect restrictions in India](https://blog.google/intl/en-in/products/launching-enhanced-fraud-protection-pilot-in-india/) when distributing test builds.

## Performance targets

These are proposed release criteria. Measure a release-like build on a midrange 60 Hz phone and a 120 Hz Galaxy at its high refresh rate. Use the same 10,000 synthetic transactions and 250 inbox drafts for each run. Test with and without background sync. Use emulators for functional checks and physical devices for timing.

| Journey | Target | Measurement |
| --- | --- | --- |
| Cold launch to usable cached Overview | p95 ≤ 1.5 s | 30 launches per device. Report fully drawn only when cached totals and actions are usable. Measure biometric prompts separately. |
| Tab switch, tap Add, press Confirm, type in search | p95 ≤ 100 ms to first visible feedback | Trace input to the frame showing the response. Track sync completion separately. |
| Scroll Activity and Inbox, open a split, change chart periods | At least 99% of frames meet the device deadline per journey | Run each journey ten times. On Android 12+, count frames with positive `frameOverrunMs`. Inspect clusters of missed frames even when the overall result passes. |
| Receive a burst of 50 test alerts while scrolling | Same frame target, zero lost queued drafts, zero duplicate postings | Include repeated and distinct events. Verify expected counts and keep the visible row anchored. |

Use [Macrobenchmark](https://developer.android.com/topic/performance/benchmarking/macrobenchmark-metrics) and Perfetto traces. Save device, build, refresh rate, percentiles and traces with each milestone. Reproduce and fix missed targets before advancing. Investigate any reproducible freeze, crash or unresponsive screen.

Keep disk, network, parsing, OCR and chart aggregation off the main thread. Render cached rows immediately, update changed rows by stable ID, page long lists and preserve scroll position. Defer expensive work until needed. Avoid full-screen reloads, chart replay and automatic scrolling when new alerts arrive. Follow the [Compose performance guidance](https://developer.android.com/develop/ui/compose/performance/bestpractices).

## Existing test baseline

At revision `2e5c9e23`, 61 local checks passed across [statement parsing](../frontend/tests/statement.test.mjs), Worker and migration tests, [D1](../backend/edge/tests/imports.test.ts) and [PostgreSQL ledger scenarios](../backend/tests/scenarios.ts). Reproduce after installing dependencies using the [development checks](../README.md#development-checks).

```sh
npm --prefix backend run prisma:generate
npm --prefix backend run cloud:test
npm --prefix backend test
```

A separate local D1 experiment confirmed that the [create endpoint](../backend/edge/transactions.ts) accepts both Samsung Wallet UPI and card entries, preserves a leading-zero reference and returns the same entry on a retry. Before Phase 3, a subsequent HDFC import flagged the UPI copy as pending. The current Worker skips an exact match. The original experiment also produced two expenses for different request IDs with the same payment identity. [Phase 3 regression tests](../backend/edge/tests/capture.test.ts) now cover that failure, concurrent devices, import races and preserving the original split. Device capture and Android performance still need measurement.
