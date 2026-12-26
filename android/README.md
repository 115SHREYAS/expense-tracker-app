# Expense Tracker for Android

The native app has two separate paths. **Open demo** works without a server in debug builds. It uses sample data dated 30 November 2026 and resets on sign-out or process death. **Sign in to local server** uses a test ledger shared with the web app. Debug builds contact only the device’s loopback address. Use synthetic credentials and transactions.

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

Room stores a snapshot, Activity pages and a queue scoped to the server and user. The database is in the app sandbox with backups disabled. Ledger rows are not separately encrypted. Sign-out clears cached reads and preserves unsent changes for that same user. WorkManager receives a random session identifier. It can retry after the network returns. If biometric unlock is enabled, queued work resumes after unlock. If the 24-hour session expires, sign in again. Password resets on the web revoke sessions. Offline sign-out queues revocation and removes the local sign-in.

The Worker accepts the Android header only on specific routes, rejects browser credentials on that path and uses separate bearer and cookie digests. Android stores the bearer encrypted using a Keystore key. A biometric session uses a per-use key and locks when the app leaves the foreground. The password stays in memory during sign-in.

Release builds require an explicit HTTPS origin, for example `-PexpenseServer=https://ledger.example.test/`. Without one they show a configuration message. Debug APKs always use loopback. No build here needs live financial data.

## Personal capture beta · 0.3.0

Use **personalDebug only on the disposable emulator**. The connected controls require an emulator with a local loopback ledger and a synthetic address ending in `@example.test`. Neither Play build nor either release includes the listener, SMS receiver or system permission prompts. Keep Play Protect enabled. Use playDebug for manual entry and the offline demo without these permissions.

1. Sign in, set up a bank account, then open **Activity → Inbox → Manage capture**. Capture starts off. Select payment apps and banks for notifications and select bank SMS senders separately. Android grants broad notification access and delivers incoming SMS. The app checks the package or sender and your choices before parsing locally. It never queries SMS history. Android may redact or withhold alerts.
2. Grant only the channels you want in Android settings. The optional Inbox notice contains no payment details. **Pause capture** stops both paths. Uncheck sources or revoke access in Android settings to stop a channel. Manual entry stays available. Check the last capture time and use **Clear drafts** to remove unapproved items. Clearing leaves queued payments alone.
3. Review grouped alerts in Inbox. Select the funding account yourself, check the date and method, and use **Edit** for the reference, date or app. A masked suffix is only a hint. **Split equally** accepts names separated by commas. Choose a credit type explicitly. Repayment applies to one synced share, and a refund needs the original expense. Check transfers, card payoffs and EMI on the web before treating them as expenses.
4. **Confirm** queues a structured transaction. **Match existing** closes the draft against a payment with the same amount and direction in the loaded Activity rows. Load more or change filters first if needed. This is a local decision and leaves the web payment untouched. **Ignore** removes the draft. A possible duplicate rejected during sync returns to Inbox for review.

Room schema 2 adds an encrypted Inbox per server and user. AES-GCM uses a separate Android Keystore key, a fresh IV and the owner as authenticated data. The Inbox holds structured fields, source preferences, the most recent capture time and up to 512 decided payment identities to suppress repeats. The original alert body stays out of app storage, logs and requests. The app uses the alert receipt time in India. Check the transaction date when reviewing delayed alerts. Unapproved drafts stay on the device. Confirm moves the draft to an encrypted waiting list and puts the approved fields into the existing Room queue in one transaction. As with manual entry, that queue and synced ledger cache use app sandbox storage. A lost response reuses the saved UUID. Sign-out and expiry stop capture. The same user can recover their drafts after signing in and must opt in again. A locked biometric session does not capture.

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
| playDebug | dev.expense.tracker.debug | Offline replay only. No notification listener, notification permission or SMS |
| personalRelease / playRelease | dev.expense.tracker.personal / dev.expense.tracker | HTTPS ledger when configured, no injection, listener or SMS |
| personalBenchmark | dev.expense.tracker.personal.benchmark | Non-debuggable, shell-profileable test target. Fixed burst receiver guarded by DUMP |

The phone APK is `app/build/outputs/apk/play/debug/app-play-debug.apk`. Copy it to the phone's Downloads folder and open it in the file manager. Both debug builds have distinct application IDs. Use only local test records. The benchmark APK uses a development signing key. No build is intended for Play submission.

## Verification

```sh
bash gradlew :app:testPersonalDebugUnitTest :app:lintPersonalDebug
bash gradlew :app:connectedPlayDebugAndroidTest
bash gradlew :app:connectedPersonalDebugAndroidTest
```

The first command includes Room isolation, amount conversion, parser, duplicate handling, accounting and native Robolectric Compose screenshot comparisons. The screenshot baseline covers Overview at 360 × 800 dp and 412 × 892 dp in both themes on API 34 at mdpi. Inspect actual PNGs under `app/build/screenshots` before recording. The same test renders Activity, Add and stress cases with 140% text, a long merchant, ₹1,23,456.78 and 300 dp reserved for the keyboard. To intentionally update the reference images, run `bash gradlew :app:testPersonalDebugUnitTest -PrecordScreenshots`, inspect all four images under `app/src/test/screenshots` and run again without the flag.

For the real keyboard check, install playDebug and sign out on the disposable 320 dpi Expense_API_35 emulator. Run `python -B tools/emulator_keyboard.py emulator-5554`. Inspect the four Add screens under `app/build/keyboard`. The script temporarily changes the display size, theme, keyboard visibility and font scale and restores them on exit.

Both instrumentation suites exercise the demo, manual entry, search, privacy, theme selection, split review, credit classification and dismissal. Only personalDebug has a system notification test. It requires optional access. Use a **disposable API 35 AVD without accounts or personal messages**. Android notification access is broad. In the offline demo the listener only accepts this package’s sample channel and a known fixture token. The demo SMS receiver requires sender 5550 and the exact fixture text. Connected capture adds the selected package and bank sender allowlists and rejects group summaries. Neither path logs or stores raw messages. Revoking permissions leaves manual entry and replay available.

```sh
sdkmanager "emulator" "platform-tools" "system-images;android-35;default;x86_64"
avdmanager create avd -n Expense_API_35 -k "system-images;android-35;default;x86_64" -d pixel_4
emulator -avd Expense_API_35 -no-snapshot -gpu host
```

For automated runs on Windows, stop Gradle first and add `-no-window` to the emulator command. Keep Gradle builds and emulator tests sequential on low-memory machines. After boot, use the serial from `adb devices`. Install personalDebug first. The following script restarts the app on the test AVD, grants temporary access, uses the UI to post a Samsung Pay test notification, sends the matching SMS using the emulator console, replays the HDFC bank notification and compares the draft count and spending. It revokes any permissions it added.

```sh
python tools/emulator_capture.py emulator-5554
```

For the notification coverage of all providers, install both test APKs first and grant access on the disposable emulator. Use a single connected target. Revoke access after the run, including on failure.

```sh
adb install -r app/build/outputs/apk/personal/debug/app-personal-debug.apk
adb install -r app/build/outputs/apk/androidTest/personal/debug/app-personal-debug-androidTest.apk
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

For the connected capture journey, install personalDebug and its test APK on the same disposable emulator. Use a fresh test sandbox without existing grants. From `backend/` run

```sh
npx --no-install tsx edge/tests/android-journey.ts emulator-5554 capture
```

This clears only the emulator’s personalDebug app data, grants temporary access and sends test notifications and an emulator SMS. It checks grouping, an offline approval and process restart, WorkManager retry, repayment, a cookie-authenticated HDFC statement import, incomplete details, local matching and dismissal, clearing drafts, revocation, expiry, account switching and logout. It removes temporary access and the port mapping on exit. The harness is outside the APK. It never needs a real provider app or production database.

## Benchmarks

Use a physical Android 12+ 60 Hz midrange device and a Galaxy at 120 Hz separately. Record model, OS version, refresh rate, build and battery/thermal state. The benchmark flavor auto-opens a deterministic 10,000-entry sample and 250 drafts. Cold starts include reconstructing the in-memory sample. This benchmark uses the offline fixture. It does not measure connected startup or background sync.

```sh
bash gradlew :benchmark:connectedBenchmarkAndroidTest
python tools/benchmark_report.py path/to/benchmarkData.json
```

Archive the JSON and Perfetto traces under `benchmark/build/outputs/connected_android_test_additional_output` for each device. The suite uses full compilation, 30 cold starts and 10 runs per interaction. Inspect input dispatch through the first frame showing feedback for tab, Add, Confirm and search. Frame timing alone cannot establish input latency. Inspect missed-frame clusters and verify that new inbox rows preserve the visible anchor. The burst has 25 distinct references, each sent twice. Expect 275 drafts and 10,000 transactions. Measure the connected ledger separately with sync running.

[The roadmap](../docs/android-roadmap.md) sets targets of p95 ≤ 1.5 s to fully drawn, p95 ≤ 100 ms for interaction feedback and ≥ 99% of frames on time in each journey. No emulator timing qualifies for those targets.

Use this one-iteration dry run on the disposable emulator to validate selectors, fixture counts, startup reporting and trace collection. Only this functional check suppresses the emulator warning.

```sh
adb install -r app/build/outputs/apk/personal/benchmark/app-personal-benchmark.apk
adb install -r benchmark/build/outputs/apk/benchmark/benchmark-benchmark.apk
adb shell am instrument -w -r -e androidx.benchmark.dryRunMode.enable true -e androidx.benchmark.suppressErrors EMULATOR dev.expense.benchmark/androidx.test.runner.AndroidJUnitRunner
adb pull /storage/emulated/0/Android/media/dev.expense.benchmark benchmark/build/phase1
```

## Project layout

- `app/src/main` contains UI and ViewModel, in-memory sample ledger, structured draft and payment identity. Activity uses stable IDs and incremental pages. Chart grouping, sample creation, filtering, parsing and ledger mutations run on background dispatchers.
- `app/src/testAlerts` holds the synthetic grammar and fixtures shared only by debug and benchmark. The shared replay menu lives in `src/debug`. The notification controls, sender, listener and SMS receiver live in `src/personalDebug`.
- `app/src/benchmark` and `benchmark/` contain the fixed burst workload and Macrobenchmark tests.
- The mark, sunset and Lucide paths follow the existing web app. Geist and Geist Mono are the web font subsets converted from WOFF2 to TrueType. See `licenses/`.

The `sync` package contains the Room cache, Retrofit API, WorkManager retry logic and Keystore session handling. The capture journey imports through the web API. Android statement import, production capture and Play distribution remain future work.
