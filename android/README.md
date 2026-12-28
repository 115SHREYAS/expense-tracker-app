# Expense Tracker for Android

## Background SMS and mobile sessions · 1.0.2

The [personal APK](RELEASE.md) uses code 17 for an in-place update from code 15 or 16. A bank SMS can start the app without an open screen. Capture can use an optional local SMS enrollment independently of login and queue recovery. See [background SMS checks](SMS-BETA.md#check-background-sms-capture) for setup and diagnostics.

## Personal release candidate · 1.0.0

The [personal APK](RELEASE.md) uses code 15 and the existing SMS package. Code 14 is the 0.9.0 integration build. Both are unsigned and require the original Windows identity. [Production rollout](../docs/android-rollout.md) and [Galaxy acceptance](GALAXY.md) are pending. Keep automatic posting off.

The profile menu shows queue counts and the last refresh in Indian time. Activity lists individual changes. The app checkpoints up to 50 queued changes per snapshot and keeps deeper pages for an unchanged ledger. Review rejected payments before retrying. An external bill already used on another payment needs review. Other payments can continue syncing.

### Connected groups and overview

In **People**, create a private group, then select it before adding a split or recording what someone else paid. Filtering by group limits the per-person balance and repayment allocations to those bills. **Reminder** copies a draft after review. **Pay via UPI** opens a chooser only when you tap **Open UPI app**. Confirm the recipient and amount there. Record successful transfers separately or match the imported payment in Activity. Removing a group leaves all bills and repayments available.

Use **Plan → New category** for private categories and **Customise overview** for chart colour and optional sections. Display settings stay on this device for the signed-in account. The current cycle shows daily spending pace and a high-spend day when there is enough history. The previous-cycle comparison is available on the web.

### Debug builds

The native app has two separate paths. **Open demo** works without a server in debug builds. It uses sample data dated 30 November 2026 and resets on sign-out or process death. **Sign in to local server** uses a test ledger shared with the web app. Debug builds contact only the device’s loopback address. Use synthetic credentials and transactions.

## Hosted integration · 0.9.0

See [verification](VERIFICATION.md), the [Galaxy checklist](GALAXY.md) and [approval and rollback procedure](../docs/android-rollout.md). New mobile clients check protocol 1 and owner before sending queued payments. A ledger revision change during refresh, subsequent paging or rule comparison requires a new snapshot. Reopen or refresh Activity. Existing offline entries keep their Room UUIDs. Use the web sign-in link for password reset.

With Node 24, both npm lockfiles installed and loopback port 8787 free, run `bash gradlew -PhostJourney=true :app:testPersonalDebugUnitTest --tests '*HostJourneyTest'` from android. This optional host test launches its own disposable Node/Miniflare service and uses no device or real account. The separate emulator journeys exercise Android system services.

## Personal milestone · 0.6.0

Code 13 retains the 0.5.3 personal package, Room schema and signing identity. [Verification](VERIFICATION.md) records the installer and local checks. The connected ledger remembers Hide amounts on this installation. Show amounts before entering or reviewing a payment. This setting also applies after changing accounts on the same installation. The demo has a separate, temporary setting. Biometric unlock still gates access independently.

Long amounts and enlarged type use stacked summaries. Search starts a new result list when filters change. A missing page in the offline cache is distinguished from an empty search. Select a new file after a provider grant expires. Export prepares a private, unlinked temporary copy before writing the chosen CSV. A cancelled write may leave a partial document at the selected destination. Delete that document if necessary.

Automatic posting remains disabled. Every suggestion, receipt and rule preview still needs a decision. Keep Android security protections enabled. The hosted origin requires mobile protocol 1 and D1 through 0009. Play publication is deferred.

## Phase 5 · 0.5.3

See the [Phase 5 guide](PHASE5.md) for local suggestions, Plan alerts, the home widget, Quick Settings, voice, bundled image recognition, sharing and rule previews. Automatic posting stays disabled. Review each payment. The manual queue, five ledger sections, optional personal capture and demo remain available. The personal package now requests optional generic notifications only after the user selects phone notices in Plan. Play keeps reminders in the app.

## Personal payment capture · 0.4.2

For a phone demo, use **playDebug → Open demo → Activity → Inbox → Paste sample SMS → Use example → Create draft**. Open City Cafe to review ₹42.07, choose a sample funding account and confirm or ignore the draft. The example is fictional. The demo cannot read incoming SMS and resets when the session ends.

See the [personal capture guide](SMS-BETA.md) for opt-in bank SMS and payment notifications on the phone. The personal APK requires the compatible HTTPS ledger and D1 migrations through 0009. Play publication is deferred. Keep Play Protect on.

## Full ledger · 0.4.0

Use a synthetic account on the local Worker built from this checkout. The offline demo keeps its sample data and manual entry. The following features use the connected ledger.

The connected app reads the [financial month and allowance](../docs/ledger.md#financial-months-and-planning) with the ledger snapshot. With Worker migration 0014, choose **Plan → Change day** to preview and save a day from 1 to 31. Open **Plan → Budget history** while connected and choose a saved start day to inspect current or earlier cycles. History is read-only. Overview includes an allowance breakdown and Plan shows goal pace. Activity filters can select the current or previous cycle for search and CSV. Totals include every match in the server snapshot, excluding unsynced edits. Cached responses and servers without planning data retain calendar months and omit unavailable figures.

- **Plan → Guided setup** covers the salary day, an account, received income, recurring bills and a savings goal. Each step saves independently. Check Activity before recording income that may already be imported.
- **Add transaction → Calculator** opens a keypad. Multiplication and division come first, and the final amount rounds to the nearest paise. Choose **Use** to copy it to the payment. Leave the description of a manual expense blank to use the selected category name. Under **More details**, clear the checkbox and save to forget the account, method and recent category IDs for this user. These choices stay on this device. Captured drafts keep their own review flow.
- **Plan → Review** opens a reserved bill. Check up to 100 same-amount entries in its calendar month through the last synced date. Choose the original payment and confirm **Link payment**, or record a missing expense. You can also link a bill from a new expense or transfer. The estimate updates after sync. For a different amount, edit the original payment in Activity.
- **Overview** shows daily or monthly spending, signed category totals, upcoming payments and budgets. Refunds reduce spending on the credit date. Hide amounts also hides the charts.
- **Activity** → expand a payment → **Edit or share**. Keep the current treatment to correct the account, app, method, category or forecast without replacing shares. Choose another treatment to share an expense, record a repayment, link a refund or match a copy. **Divide by category** applies to your share only. Remove that division before reclassifying. Use **Undo match** on a paired copy first. Undo receipts before changing a bill’s shares.
- **Accounts** → **Check balance**. Choose an imported statement or enter a date and close. Save the opening separately if needed. A card or loan opening is positive for debt. Compare the totals and resolve pending rows before verifying. Changes to earlier movements can mark a verified balance for review. A cash withdrawal needs a cash account. Card payoffs and withdrawals use transfers, which add no spending. Pair an existing opposite entry or match it later. Issuer statements show estimated dues and never initiate a payment.
- **People** → **New split bill**. Enter the full amount and the other people’s shares. Equal divides the bill including you. Percentage rounds cumulative shares in paise. Item combines repeated names. Amount accepts exact rupees. The remainder is yours. For an existing payment use Activity instead. **Someone paid for me** records your portion without touching an account. A receipt or repayment offsets opposing shares and applies the remainder to the oldest bills. Reduce the suggested amount for a partial payment. **Bills and receipts** lets you settle one share or undo an entire receipt.
- **Plan** sets current-cycle category budgets, monthly bills and fixed-length EMIs. In Activity, change **No forecast** to the matching bill. Clear that selection to reopen the month. Record loan principal as a transfer and interest separately. Track a goal through a transfer or **Record progress**. Using both for one payment doubles its progress.

Transaction creates and ordinary payment edits queue in Room with a request ID or revision. Review rejected changes in Activity. Account setup, verification, category divisions, payment lookups, saved friends, plan setup and file operations need a connection. If a setup request loses its response, refresh and check the ledger before submitting again.

### Import and export

From **Activity → Import statement**, choose the source and the funding account. HDFC accepts XLS or XLSX. SBI accepts XLSX with an optional password. For card and manual UPI CSV use the [card](../frontend/public/payments.csv) and [UPI](../frontend/public/upi.csv) headers. Keep leading zeros in references. Choose the file before entering the password.

The app bundles the web statement parser and runs it in a local worker with network and file access disabled in WebView. No browser login or server-side decryption is involved. **Preview import** sends parsed rows in groups of up to 50 to the authenticated staging API. Review the sample and counts before **Confirm import**. Starting over leaves uncommitted staging data subject to the Worker's preview expiry. Re-preview after conflicting activity. The limit is 10 MB and 5,000 payments. A matching reference can return an existing payment. Check or share that row in Activity. Pending affects no totals. Needs review affects the account only. Inbox stays separate.

**Export CSV** uses the current search and filters across all pages. Choose signed personal category allocations or all original movements. The app checks the ledger version on every page, including the last one. If the version changes or the next offset stops advancing, the app stops before opening the destination for writing. Refresh Activity and start the export again. CSV is unencrypted. Use a private destination. The system document picker requires no broad storage permission.

## Try the compact layout

- Tap **+ Add transaction** above the bottom tabs. The list scrolls behind the button. Scroll to the end to bring the last row fully into view. If you have no accounts, the button says **+ New account** instead.
- Enter the amount and description, check the account and method, then save. Expand **More details** for the app and reference. Connected accounts can change the date here.
- Tap the period beside **My spending** to change the range or switch between a line and bars. The figure above the chart is your own spending. Expand a row to see the payment details. A shared payment shows your part above the full amount paid.
- Search in Activity. A connected ledger also has a **Filters** sheet for account, category and type. Tap **Load more** for the next 50 entries.
- The eye hides amounts. The profile menu has theme settings and sign-out. Compatible devices can enable biometric unlock for a connected session.
- The selected tab lifts slightly as the highlight slides into place. Tap Activity again from Inbox to return to the list. The Add button hides in Inbox and while the keyboard is open. Both floating controls disappear in editors.
- Buttons and links compress on press. The phone gives a light tap on tab and picker changes and a confirmation after a successful save, subject to Android's haptic settings. A local save can still be waiting to sync.

## Run the shared ledger locally

1. Follow the [local web setup](../README.md#run-locally) and run `npm --prefix backend run cloud:demo`. Use only a local test user. Create its credentials in the local web app.
2. Install playDebug on a test emulator. Run `adb -s emulator-5554 reverse tcp:8787 tcp:8787`. Choose **Sign in to local server**. The local Worker checks the loopback host. The Android debug network configuration permits cleartext only for 127.0.0.1.
3. Open Accounts, choose **New account**, and save a bank account with ₹1,000.01 as the opening balance. Account setup needs a connection.
4. Remove the connection with `adb -s emulator-5554 reverse --remove tcp:8787`. Add a ₹600.01 expense, choose **Split equally**, enter Asha and save. Look under Activity for **Waiting to sync**. Confirmed totals stay unchanged. Force-stop and reopen the app to check persistence.
5. Restore the reverse mapping, then choose **Refresh** in the profile menu. Compare the web ledger with Android. Spending should be ₹300.01, the bank balance ₹400 and Asha’s share ₹300. The first spare paisa goes to the payer.
6. Disconnect and change the category from a transaction’s expanded row. Edit that same row on the web before reconnecting. Review the conflict in Activity. Keep the web version or choose a category again against the refreshed revision.

Remove the reverse mapping when finished. The local test harness described below creates its own isolated database and does not require a running web server.

### Storage and sessions

Room stores a snapshot, Activity pages and a queue scoped to the server and user. The database is in the app sandbox with backups disabled. The [Android 12+ rules](app/src/main/res/xml/data_extraction_rules.xml) also exclude local files, preferences and databases from cloud backup and device transfer. Finish syncing and review local drafts before changing phones. Ledger rows are not separately encrypted. Sign-out clears cached reads and preserves unsent changes for that same user. WorkManager receives a random session identifier. It can retry after the network returns. If biometric unlock is enabled, queued work resumes after unlock. After the Worker update, new Android sessions expire 30 days after login. Existing sessions keep their original deadline. Web sessions last 24 hours. Sign in again to resume sync after expiry. Password resets on the web revoke sessions. Offline sign-out queues revocation and removes the local sign-in.

The Worker accepts the Android header only on specific routes, rejects browser credentials on that path and uses separate bearer and cookie digests. Android stores the bearer encrypted using a Keystore key. A biometric session uses a per-use key and locks when the app leaves the foreground. The password stays in memory during sign-in.

Release builds require an explicit HTTPS origin, for example `-PexpenseServer=https://ledger.example.test/`. Without one they show a configuration message. Debug APKs always use loopback. No build here needs live financial data.

## Synthetic capture on the emulator

Use **personalDebug only on the disposable emulator**. Its connected controls require an emulator with a local loopback ledger and a synthetic address ending in `@example.test`. The standard playDebug, playRelease and personalRelease builds exclude the listener, SMS receiver and related permission prompts. Keep Play Protect enabled. Use playDebug for manual entry and the offline demo without these permissions.

1. Sign in, set up a bank account, then open **Activity → Inbox → Manage capture**. Capture starts off. Select payment apps and banks for notifications and select bank SMS senders separately. Android grants broad notification access and delivers incoming SMS. The emulator accepts only its own fixture notifications and the fixed test SMS. Both use the same local payment parser as the phone. It never queries SMS history. Android may redact or withhold alerts.
2. Grant only the channels you want in Android settings. The optional Inbox notice contains no payment details. **Pause capture** stops both paths. Uncheck sources or revoke access in Android settings to stop a channel. Manual entry stays available. Check the last capture time and use **Clear drafts** to remove unapproved items. Clearing leaves queued payments alone.
3. Review grouped alerts in Inbox. Select the funding account yourself, check the date and method, and use **Edit** for the reference, date or app. A masked suffix is only a hint. **Split equally** accepts names separated by commas. Choose a credit type explicitly. Repayment applies to one synced share, and a refund needs the original expense. For transfers, card payoffs and EMIs, check Activity and Accounts first. Match an existing movement or create the transfer explicitly before dismissing the draft.
4. **Confirm** queues a structured transaction. **Match existing** closes the draft against a payment with the same amount and direction in the loaded Activity rows. Load more or change filters first if needed. This is a local decision and leaves the web payment untouched. **Ignore** removes the draft. A possible duplicate rejected during sync returns to Inbox for review.

Room schema 2 adds an encrypted Inbox per server and user. AES-GCM uses a separate Android Keystore key, a fresh IV and the owner as authenticated data. The Inbox holds structured fields, source preferences, the most recent capture time and up to 512 decided payment identities to suppress repeats. The original alert body stays out of app storage, logs and requests. The app uses the alert receipt time in India. Check the transaction date when reviewing delayed alerts. Unapproved drafts stay on the device. Confirm moves the draft to an encrypted waiting list and puts the approved fields into the existing Room queue in one transaction. As with manual entry, that queue and synced ledger cache use app sandbox storage. A lost response reuses the saved UUID. Sign-out stops capture. By default, expiry and biometric lock also stop capture. [Optional local SMS enrollment](SMS-BETA.md#keep-capturing-after-login-expiry) permits selected SMS drafts through expiry or lock. It stores an encrypted owner and session identifier without credentials. Only the same account can recover its drafts.

The Worker compares user, account, direction, integer paise and a case-normalized reference with leading zeros intact. A candidate token has 6–32 ASCII letters, digits or hyphens, starts with a letter or digit and includes a nonzero digit. Distinct reliable references stay separate. A conflicting amount on the same reference needs review. A captured payment with weak evidence near a same-amount payment on that account returns to Inbox. A matching statement row counts as a duplicate, preserving the original split and repayments. If another write wins during preview, refresh the statement preview. See [verification](VERIFICATION.md) for the exact synthetic coverage.

## Offline capture demo

For a phone, use the **playDebug** APK built after the notification listener was moved to personalDebug. It can replay every sample from the Inbox without reading device notifications or SMS. Keep Play Protect enabled. [Google's warning guide](https://developers.google.com/android/play-protect/warning-dev-guidance?hl=en) explains why even declaring a listener can trigger an installation block. Reserve personalDebug for the disposable emulator.

- Use the eye in the header to hide amounts. The profile menu has System, Light and Dark modes and Sign out.
- Add a transaction in rupees. Amounts are stored in integer paise. The prototype supports expenses, income, a repayment from Asha and refunds. A split assigns the odd paise to you.
- Open **Activity → Inbox** or the Inbox shortcut on Overview. One PhonePe sample is preloaded. Expand **Test alerts** and tap **Replay alert** in the demo. No permission is needed.
- Replay **Samsung Pay · Dinner**, **HDFC · Bank** and **HDFC · Sms** in any order. They share a reliable reference, account, amount and direction. Expect one Kaveri Restaurant draft with three sources. Overview stays unchanged. Repeat alerts also stay suppressed after a decision.
- Open Kaveri Restaurant, check the details, choose **Split equally with Asha** and confirm. Spending rises by ₹300, bank change falls by ₹600, and Asha owes another ₹300. Replay **Google Pay · Repayment**, choose Repayment and confirm. Compared with the starting ledger, the bank change is now −₹500, owed is +₹200 and income is unchanged.
- Try **Samsung Wallet · Tap** with **SBI · Card** for a contactless purchase. **Incomplete** requires a funding account and method. Verify uncertain matches manually or Ignore the draft. **Failed** is discarded. No alert posts automatically.

## Build

With Node 22.12+ or 24, run `npm ci --prefix frontend` once from the repository root. Gradle bundles the statement reader from those locked dependencies and generates synthetic workbooks only for instrumentation tests.

Open this directory as a Gradle project, or run the commands below from `android/`. Use JDK 17, Android SDK Platform 37.0, Build Tools 36.0.0, platform-tools and the included Gradle 9.4.1 wrapper. Point `ANDROID_HOME` at the SDK or use Android Studio's local SDK setting. In PowerShell replace `bash gradlew` with `.\gradlew.bat`. The first build needs network access to obtain dependencies.

```sh
bash gradlew :app:assemblePersonalDebug :app:assemblePlayDebug
bash gradlew :app:assemblePlayDebugAndroidTest :app:assemblePersonalDebugAndroidTest :app:assemblePersonalBenchmark :benchmark:assembleBenchmark
bash gradlew :app:assemblePersonalRelease :app:assemblePlayRelease
python tools/check_manifests.py --apks
python -B tools/test_manifests.py
```

| Build | Application ID | Capture capabilities |
| --- | --- | --- |
| personalDebug | dev.expense.tracker.personal.debug | Local emulator capture, source selection, demo replay and test sender |
| playDebug | dev.expense.tracker.debug | Replay and pasted sample text. No notification listener, notification permission or SMS access |
| smsRelease | dev.expense.tracker.sms | Personal phone APK. Opt-in incoming SMS and protected notification listener, optional Plan notices, no history or injection |
| personalRelease / playRelease | dev.expense.tracker.personal / dev.expense.tracker | HTTPS ledger when configured, no injection, listener or SMS |
| personalBenchmark | dev.expense.tracker.personal.benchmark | Non-debuggable, shell-profileable test target. Fixed burst receiver guarded by DUMP |

The phone demo APK is `app/build/outputs/apk/play/debug/app-play-debug.apk`. Both debug builds have distinct application IDs. Use only local test records. The benchmark APK uses a development signing key. Keep all debug and benchmark packages out of Play releases.

## Verification

```sh
bash gradlew :app:testPersonalDebugUnitTest :app:lintPersonalDebug
bash gradlew :app:connectedPlayDebugAndroidTest
bash gradlew :app:connectedPersonalDebugAndroidTest
```

The first command includes Room isolation, amount conversion, parser, duplicate handling, accounting and native Robolectric Compose screenshot comparisons. The screenshot baseline covers Overview at 360 × 800 dp and 412 × 892 dp in both themes on API 34 at mdpi. Inspect actual PNGs under `app/build/screenshots` before recording. The same test renders Activity, Add and stress cases with 140% text, a long merchant, ₹1,23,456.78 and 300 dp reserved for the keyboard. To intentionally update the reference images, run `bash gradlew :app:testPersonalDebugUnitTest -PrecordScreenshots`, inspect all four images under `app/src/test/screenshots` and run again without the flag.

The Overview comparison allows native renderer rounding at edges on up to 0.125% of pixels, with an absolute difference of at most 4 per RGB channel. Dimensions, alpha and flat fills must match. Host tests also check the Quick Settings unlock callback on API 33 and 34, large-text tab names and touch targets, editor focus and the position of a visible Inbox row after each pair of alerts.

For the real keyboard check, install playDebug and sign out on the disposable 320 dpi Expense_API_35 emulator. Run `python -B tools/emulator_keyboard.py emulator-5554 --sections`. Inspect the five tabs, Inbox and Add at both widths in light and dark mode under `app/build/keyboard`. The script temporarily changes the display size, theme, keyboard visibility and font scale and restores them on exit.

Both instrumentation suites exercise the demo, manual entry, search, privacy, theme selection, split review, credit classification and dismissal. Only personalDebug has a system notification test. It requires optional access. Use a **disposable API 35 AVD without accounts or personal messages**. Android notification access is broad. In the offline demo the listener only accepts this package’s sample channel and a known fixture token. The demo SMS receiver requires sender 5550 and the exact fixture text. Connected emulator capture also checks the synthetic account and selected sources. Neither path logs or stores raw messages. Revoking permissions leaves manual entry and replay available.

```sh
sdkmanager "emulator" "platform-tools" "system-images;android-35;default;x86_64"
avdmanager create avd -n Expense_API_35 -k "system-images;android-35;default;x86_64" -d pixel_4
emulator -avd Expense_API_35 -no-snapshot -gpu host
```

For automated runs on Windows, stop Gradle first and add `-no-window` to the emulator command. Keep Gradle builds and emulator tests sequential on low-memory machines. After boot, use the serial from `adb devices`. Install personalDebug first. The following script restarts the app on the test AVD, grants temporary access, uses the UI to post a Samsung Pay test notification, sends the matching SMS using the emulator console, replays the HDFC bank notification and compares the draft count and spending. It revokes any permissions it added.

```sh
python tools/emulator_capture.py emulator-5554
```

For the notification coverage of all providers, install the personalDebug app and test APKs first. If the sandbox was cleared, launch the app before granting access so Android can bind the listener. Wait for binding before starting instrumentation on the disposable emulator. Use a single connected target. Revoke access after the run, including on failure.

```sh
adb install -r app/build/outputs/apk/personal/debug/app-personal-debug.apk
adb install -r app/build/outputs/apk/androidTest/personal/debug/app-personal-debug-androidTest.apk
adb shell am start -W -n dev.expense.tracker.personal.debug/dev.expense.tracker.MainActivity
adb shell pm grant dev.expense.tracker.personal.debug android.permission.POST_NOTIFICATIONS
adb shell cmd notification allow_listener dev.expense.tracker.personal.debug/dev.expense.tracker.capture.TestListener
adb shell am instrument -w dev.expense.tracker.personal.debug.test/androidx.test.runner.AndroidJUnitRunner
adb shell cmd notification disallow_listener dev.expense.tracker.personal.debug/dev.expense.tracker.capture.TestListener
adb shell pm revoke dev.expense.tracker.personal.debug android.permission.POST_NOTIFICATIONS
```

For a manual SMS check, grant RECEIVE_SMS to personalDebug on that emulator and open the offline demo Inbox. For the connected test account, select HDFC under Incoming bank SMS first. Run the console command below. Revoke RECEIVE_SMS after the test.

```sh
adb emu sms send 5550 "INR 600 debited A/c XX4321 at Kaveri Restaurant via UPI Ref DEMO-001"
```

## Cross-client acceptance test

Install playDebug and its test APK on the disposable **Expense_API_35** emulator. The script clears that emulator’s playDebug app data and owns its port 8787 mapping for the run. Leave that mapping free. From `backend/` run the following command.

```sh
npx --no-install tsx edge/tests/android-journey.ts emulator-5554
```

It starts the Worker’s Express routes with a temporary Miniflare D1 database. Each step launches a fresh instrumentation process. It disconnects the emulator, saves an equal split and checks the offline queue after a force-stop. It starts the app offline, presses Home and restores the connection. The script waits for the transaction in D1 before opening the app again, then compares Android with the web API using a web cookie. It also exercises a stale category change, expiry, a different user and logout. The packaged Worker test in `npm run cloud:test` covers password reset, replaying a create and header isolation.

For the Phase 4 journey, use the Play debug pair and run `npx --no-install tsx edge/tests/android-journey.ts emulator-5554 ledger` from `backend/`. This has the same disposable AVD and sandbox requirements. The separate `StatementReaderTest` exercises both CSV templates, both HDFC formats and correct and incorrect SBI passwords in the packaged parser.

To exercise the Android 15 document picker, run `npx --no-install tsx edge/tests/android-journey.ts emulator-5554 documents` from `backend/` on the same disposable AVD. This requires Python 3, English DocumentsUI and the default Downloads location. The test writes a synthetic UPI CSV, confirms the preview through the UI, checks the exported file and removes both files.

For the connected capture journey, install personalDebug and its test APK on the same disposable emulator. Use a fresh test sandbox without existing grants. From `backend/` run

```sh
npx --no-install tsx edge/tests/android-journey.ts emulator-5554 capture
```

This clears only the emulator’s personalDebug app data, grants temporary access and sends test notifications and an emulator SMS. It checks grouping, an offline approval and process restart, WorkManager retry, repayment, a cookie-authenticated HDFC statement import, incomplete details, local matching and dismissal, clearing drafts, revocation, expiry, account switching and logout. It removes temporary access and the port mapping on exit. The harness is outside the APK. It never needs a real provider app or production database.

### Local upgrade test

Save the previous **debug** app and instrumentation APKs before building. Install that pair on the disposable AVD. Build both new pairs without installing them. Run the matching command from the backend folder. These tests clear the initial synthetic sandbox, then install the current higher code with `adb install -r` while the route is disconnected. The upgrade itself preserves app data.

```sh
npx --no-install tsx edge/tests/android-journey.ts emulator-5554 manual upgrade
npx --no-install tsx edge/tests/android-journey.ts emulator-5554 capture upgrade
```

The manual test upgrades Play debug with an existing synced payment and an offline category change. A web edit must still produce a revision conflict. The personal debug test upgrades with an encrypted approval waiting to sync. It exercises the privacy switch across process death before restoring the route. Use fresh isolated databases for each run. The personal release is verified separately without connecting it to a test account.

## Benchmarks

Use a physical Android 12+ 60 Hz midrange device and a Galaxy at 120 Hz separately. Record model, OS version, refresh rate, build and battery/thermal state. The benchmark flavor auto-opens a deterministic 10,000-entry sample and 250 drafts. Cold starts include reconstructing the in-memory sample. This benchmark uses the offline fixture. It does not measure connected startup or background sync.

```sh
bash gradlew :benchmark:connectedBenchmarkAndroidTest -Pandroid.testInstrumentationRunnerArguments.class=dev.expense.benchmark.JourneyBenchmark
python tools/benchmark_report.py path/to/benchmarkData.json --feedback path/to/feedback.json --check
```

Archive the JSON and Perfetto traces under `benchmark/build/outputs/connected_android_test_additional_output` for each device. The suite requires the packaged Baseline Profile with partial compilation, 30 cold starts and 10 runs per interaction. Inspect input dispatch through the first frame showing feedback for tab, Add, Confirm and search. Frame timing alone cannot establish input latency. Inspect missed-frame clusters and verify that new inbox rows preserve the visible anchor. The burst has 25 distinct references, each sent twice. Expect 275 drafts and 10,000 transactions. Measure the connected ledger separately with sync running.

For each run set, save an independent JSON object with keys `switchTab`, `add`, `confirm` and `search`. Each value is an array of at least ten positive durations in milliseconds measured in Perfetto. Keep the trace and measurement notes for each value. The report uses nearest-rank p95. With `--check` it fails incomplete data or missed numeric targets. Without feedback data it can summarize frames and startup but leaves feedback open. Confirm device, refresh rate, actual visible changes and sync conditions separately. Run `python -B tools/test_benchmark_report.py` to test the checks with synthetic numbers.

[The roadmap](../docs/android-roadmap.md) sets targets of p95 ≤ 1.5 s to fully drawn, p95 ≤ 100 ms for interaction feedback and ≥ 99% of frames on time in each journey. No emulator timing qualifies for those targets.

Use this one-iteration dry run on the disposable emulator to validate selectors, fixture counts, startup reporting and trace collection. Suppress emulator warnings only for local functional checks and profile collection.

```sh
adb install -r app/build/outputs/apk/personal/benchmark/app-personal-benchmark.apk
adb install -r benchmark/build/outputs/apk/benchmark/benchmark-benchmark.apk
adb shell am instrument -w -r -e class dev.expense.benchmark.JourneyBenchmark -e androidx.benchmark.dryRunMode.enable true -e androidx.benchmark.suppressErrors EMULATOR dev.expense.benchmark/androidx.test.runner.AndroidJUnitRunner
adb pull /storage/emulated/0/Android/media/dev.expense.benchmark benchmark/build/phase6
```

### App Baseline Profile

Use the same benchmark target and runner on an isolated API 35 emulator. The profile journey opens Overview, Activity, Inbox, a payment review and the Add shortcut. It never confirms a payment. Run it separately from timing tests.

```sh
adb shell am instrument -w -e class dev.expense.benchmark.LedgerProfile -e androidx.benchmark.suppressErrors EMULATOR dev.expense.benchmark/androidx.test.runner.AndroidJUnitRunner
adb pull /sdcard/Android/media/dev.expense.benchmark/LedgerProfile_startupActivityReviewAndQuickEntry-baseline-prof.txt benchmark/build/collected.txt
```

Review the output before replacing [the app rules](app/src/main/baseline-prof.txt). Exclude synthetic classes and signatures referencing BurstReceiver, SampleLedger, Samples, Fixture or AlertParser. Rebuild and run `python -B tools/check_profile.py path/to/app.apk`. It checks uncompressed profile and metadata assets, DEX checksums, table sizes, and startup or post-startup flags for the six navigation and editor methods. The check is specific to the current AGP profile format. This verifies packaging. The profile comes from the synthetic app and does not establish connected startup latency or ART compilation on a phone.

## Project layout

- `app/src/main` contains UI and ViewModel, in-memory sample ledger, structured draft and payment identity. Activity uses stable IDs and incremental pages. Chart grouping, sample creation, filtering, parsing and ledger mutations run on background dispatchers.
- `app/src/testAlerts` holds the synthetic grammar and fixtures shared only by debug and benchmark. The shared replay menu lives in `src/debug`. The test notification controls, sender, listener and emulator SMS receiver live in `src/personalDebug`.
- `app/src/bankSms` holds the parser used by the paste demo, connected emulator fixtures and phone. Only `src/sms` contains the phone receiver and payment listener. The phone and personalDebug share `src/captureSettings`.
- `app/src/benchmark` and `benchmark/` contain the fixed burst workload and Macrobenchmark tests.
- The mark, sunset and Lucide paths follow the existing web app. Geist and Geist Mono are the web font subsets converted from WOFF2 to TrueType. See `licenses/`.

The `sync` package contains the Room cache, Retrofit API, WorkManager retry logic and Keystore session handling. The capture journey imports through the web API. The ledger journey stages and commits from Android. Physical delivery, hosted rollout and Play distribution remain unverified.
