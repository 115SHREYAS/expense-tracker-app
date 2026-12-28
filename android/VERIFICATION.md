# Android verification

## 1.0.2 · code 17, background SMS capture and sessions

The release tests exercise local expiry with and without enrollment, simulated biometric lock, pause, SMS renewal for the same owner, account isolation, sign-out and revocation. They use synthetic accounts and a simulated Keystore. Two regression tests reproduced a login blocking the stop control and a late server rejection missing a restored session. Both passed after the fixes. The packaged Worker smoke test verifies the 30-day mobile deadline in D1 and in the login response, the 24-hour web cookie and revocation. No live server update or physical phone test was performed.


The 1.0.0 parser accepted the multiline ₹1.00 HDFC debit with a synthetic `AD-HDFCBK-S` header. The release receiver could lose it while waiting for unrelated queue recovery during a cold start. A controlled delay in that step left the old Inbox empty after the broadcast finished. The updated receiver saved the draft while recovery was still blocked. This demonstrates a failure mode. The cause of any particular missed delivery on a physical phone remains unverified.

Run the [SMS release test](SMS-BETA.md#local-build-and-device-checklist) with the opt-in build. Robolectric uses the release manifest, a synthetic 3GPP SMS, a test application that injects the ledger, and temporary AES keys in place of hardware Keystore. No Activity opens. The test reopens Room to check the encrypted Inbox and verifies repeat delivery, a second distinct reference, an OTP, a bank without consent and an empty sync queue.

For a device check, install the signed update over 1.0.0 and verify the active session and HDFC SMS selection. Leave the tracker and check the next naturally occurring payment against **Last bank SMS checked** and the Inbox. Record the outcome without names, account digits, SMS text or references. The host test cannot confirm carrier delivery, device battery policy or hardware Keystore behaviour.

## 1.0.0 · code 15, personal release candidate

**Local checks passed. Production and device acceptance remain open.** Work stayed on release/android-0.4.2 on sh-remote-1. The [unsigned builds and Windows instructions](RELEASE.md) retain dev.expense.tracker.sms. No signing key was available here. No main integration, deployment, remote migration, live financial data access or phone access took place.

### Tested on Linux

- Personal and Play debug host suites each passed 54/54 with no skips, including the loopback integration test. Node 24, JDK 17, SDK 37.0, Build Tools 36.0.0, Gradle 9.4.1. From android with both lockfiles installed and port 8787 free run `bash gradlew -PhostJourney=true :app:testPersonalDebugUnitTest :app:testPlayDebugUnitTest`. This includes the Room, parser, rule preview, CSV, voice, privacy, accessibility and screenshot checks. The host renders cover two widths, both themes, large text and synthetic keyboard space. No new reference images were recorded.
- The extended Room test reopened 52 queued jobs. The first 50 checkpointed, including a duplicate bill held for review. Payment 51 reached D1. A simulated HTTP 429 interrupted POST 52. Reopening Room retained precisely jobs 51 and 52. Replaying both left 51 unique new payments plus the original dinner. The duplicate bill and a separate stale edit were visible for review. No lost queued items or extra postings in this test. Refresh at the same ledger version kept page two. A subsequent write invalidated that page. The second account remained empty.
- React build and lint, Worker type check and dry-run bundle passed. All 79 checks passed across statement and sharing tests (9), migration and operations (6), packaged Worker (1), D1 (44) and PGlite (19). Includes statement-first weak manual duplicates and the 10,000-payment replay fixture. The [additional rollback rehearsal](../docs/android-rollout.md#local-rollback-rehearsal) switched actual packaged Workers over one ephemeral D1. Browser claims and the original transaction survived rollback and a forward retry.
- Built both debug apps, both instrumentation APKs, all three release variants, SMS bundle, benchmark target and runner. Personal debug lint found 0 errors and 11 warnings about tooling, Compose conventions, unused resources and KTX suggestions. Manifest checks, packaged code checks and 13 negative tests passed. The Play variants excluded restricted capture permissions and components. Six required ART methods and 16 KB ZIP alignment passed for each release APK and the benchmark target. Debug and instrumentation APK signatures verified with their development keys.
- Both transferred personal files passed SHA-256, origin, package, SDK, permission, receiver, listener, backup, cleartext, code, OCR, alignment and profile checks. A wrong digest and the previous code 13 build were rejected. apksigner confirmed both are unsigned. The 1.0.0 APK is 53,126,787 bytes, SHA-256 `ca2dc1c48ae721313fce5c8ca04c6b2fe9df4aef0bddb6c165be63d30242eed3`. Windows PowerShell, DPAPI and personal signatures have not been tested here.

### Remaining gates

- Follow [rollout and rollback](../docs/android-rollout.md). The live schema, outstanding migrations, actual backup and previous Worker version are unconfirmed. Verify against the approved hosted environment before using the app. No synthetic fixtures on production.
- No KVM or CPU virtualization on this VM. No emulator or physical runs for these builds. Earlier 0.6.0 results below are historical. Run both instrumented suites, upgrade, process death, WorkManager after reboot, keyboard and document tests on a disposable accelerated AVD. Run the [Galaxy checklist](GALAXY.md) on authorized hardware, including Keystore, grants, biometric lock, source delivery, background limits and actual upgrades.
- The [Macrobenchmark runner](README.md#benchmarks) now requires the Baseline Profile. Three synthetic tests of the report thresholds passed. Startup p95 ≤1,500 ms, visible feedback p95 ≤100 ms and ≥99% frames on time are **unmeasured** at both 60 and 120 Hz. Measure offline and connected separately. The 10,000-entry, 250-draft, 50-alert host test covers grouping and stationary scroll anchoring only.
- Review a real statement cycle separately. Keep posting disabled. Synthetic comparisons can never qualify a live rule.

## 0.9.0 · code 14, local integration

Starting at dc8e592 with the five local 0.6.0 follow-ups preserved. Anonymous checks only on the hosted origin. [Rollout and rollback](../docs/android-rollout.md) and [Galaxy acceptance](GALAXY.md) remain open. No live D1, real account, production backup, push, deployment, signing or phone access.

- Personal debug 54/54 with the opt-in host journey. Real Retrofit and Room in Robolectric connected to loopback Worker Express routes and fresh Miniflare D1. A committed ₹600.01 create survived database reopen before acknowledgement. Wrong-owner sync failed closed. One payment, ₹400 balance, ₹300.01 spending and ₹300 due. Exact PATCH replay succeeded, a different stale edit was held, CSV preserved the reference, logout returned 401 on reuse. Host fixtures use an in-memory AES key. This does not exercise Android Keystore, system process death or scheduling.
- Three new tests first reproduced duplicate manual match retries, a transfer credit recorded again and an accepted edit replay reported as stale. All passed after fixes. Node 24 isolated builds passed React, type check, dry-run Worker, 9 statement/sharing, 6 migration/recovery, 1 packaged Worker, 43 D1 and 19 PGlite checks. Includes mobile expiry, web reset, browser header rejection, statement orders, card payoff, reconciliation, claims, refunds and plan totals. With 10,000 seeded rows, 50 paired approvals plus retries produced 25 new payments, 50 retry links, 10,025 rows and ₹25,000 total spending.
- Local Wrangler applied 0001–0009, exported and encrypted a populated test DB, then restored it in memory twice with one user and one payment. Separate 0008 upgrade fixture preserved users, sessions, split, repayment, IDs and balances. Foreign-owner links and corrupt archives were rejected. Mock deployments blocked drift, incomplete history and a missing index. These are isolated tests.
- Unsigned personal APK SHA-256 `f8d4240dca79334d6932ab0c80c9549ac24a641e746b5ccdefba163bd1a033d0`. Package dev.expense.tracker.sms, min 26, target 36. APK and bundle code, SMS manifest, 16 KB alignment and six ART profile methods passed. Emulator acceleration check returned 3, no KVM. No connected instrumentation, timing or physical claims.

## 0.6.0 · Linux follow-up to `d0269f51`

**Device verification remains open.** The signed Windows installer below predates the backup and export edits. Build a fresh SMS release on Windows with the intended HTTPS origin and the existing dedicated personal key. Verify its certificate against 0.5.3, repeat the packaging checks and record a new hash. Keep the existing installers. Linux release builds use the CI placeholder `https://ledger.example.test/` and are unsigned.

### Local checks

- Fast-forwarded `release/android-0.4.2` from `28e3d91a` to `d0269f51669ccc4b1bf61e16ccc3f76555fc7940`. Debian 13 x86_64, four virtual CPUs, 7.8 GiB RAM. Used Temurin 17, Node 24, locked npm dependencies, the Gradle 9.4.1 wrapper, SDK Platform 37.0 and Build Tools 36.0.0.
- The original personalDebug host suite passed 41/42, including all three Room tests and dock animation. The Overview comparison failed on all four images. Reviewed all 52 renders covering both widths and themes, the system-bar layout, enlarged text, long merchant and split, Inbox, review, Add and simulated keyboard space. The four reference images are unchanged. Linux differed on 285–332 pixels per Overview, at most four RGB levels per channel. The comparison now bounds edge rounding and tests rejection of changed flat fills, opacity, larger differences and excessive drift.
- Both updated debug host suites passed 51/51 each, with byte-identical sets of 52 renders. Personal debug lint reported zero errors and ten warnings after the scoped tile exception and backup rules. Both debug apps and instrumentation APKs assembled. Confirmed both test APKs contain `UpgradeStorageTest` and only personalDebug includes `NotificationTest`.
- Built all six app variants, the benchmark runner and the unsigned SMS bundle. Release vital lint, all six merged manifests, packaged code and 13 negative manifest tests passed. Checked 16 KB alignment and all six required ART profile methods in each release and the benchmark app. Inspected packaged cloud backup and device transfer exclusions. The local unsigned SMS APK from `593c07d` is 53,126,791 bytes, SHA-256 `ae49b0931c64cb5ba70f083b6ea88077eb5ddcad01f0b7f710fbe05eeed254bb`. It is only for build verification.
- The host CSV tests used synthetic response pages and real temporary files. They covered two pages with matching filters, paise and leading zeros, a stale or missing final version, a repeated offset, cancellation, session loss before opening the destination and stopping mid-copy. The destination can still contain a partial file if interrupted during copying. Real DocumentsUI and provider grants remain untested here.
- Robolectric exercised the actual tile click with a simulated SystemUI unlock callback on API 33 and 34. Only an explicit Add intent was issued after unlock, with an immutable activity PendingIntent on 34. The 360 dp host check at 140% text verified accessible names and 48 dp targets for all five tabs, hidden amounts, Next from Amount to Description and preserving both fields on repeated quick entry. In the 10,000-entry fixture, a visible draft stayed at the same vertical coordinate through 25 pairs of alerts. The count rose from 250 to 275 with no ledger writes. This checks a stationary, scrolled list.
- In an isolated checkout of the tracked web and backend files, Prisma generation, the frontend build, Worker type check and dry-run bundle passed. All 73 synthetic checks passed across statements and sharing (9), migrations (5), packaged Worker (1), D1 (39) and PGlite (19). No hosted migration or deployment.

### Resume here

The VM has no `/dev/kvm` or VMX/SVM flags. The installed emulator returned code 3 from `-accel-check` and requires hardware acceleration. No AVD was started, no permissions granted and no ports mapped.

1. On a host with acceleration, build both debug pairs and the benchmark pair before boot. Stop Gradle. Use only a disposable `Expense_API_35` with host graphics, no snapshots and no window. Run [both debug instrumentation suites](README.md#verification), including `UpgradeStorageTest`. Restrict synthetic grants and injection to personalDebug.
2. Use isolated Miniflare/D1 for the [ledger and documents journeys](README.md#cross-client-acceptance-test). Exercise the system tile and run `python3 -B tools/emulator_keyboard.py emulator-5554 --sections` with Play debug signed out. Inspect 360 and 412 dp, both themes, 140% text, keyboard, focus and accessibility.
3. Run the [Macrobenchmark dry run](README.md#benchmarks) and inspect Perfetto traces, including scroll anchoring during the burst. Revoke temporary grants, remove mappings and shut down the AVD. No physical performance targets are signed off. Hosted rollout through migration 0009 and phone tests including 60/120 Hz, TalkBack, biometrics and provider delivery remain deferred to 0.9.0. Automatic posting stays disabled.

## 0.6.0 Windows checkpoint · 27 December 2026

**Verification is incomplete.** This is a local handoff after six implementation commits from `8216b9a0` through `69ff2082`, based on `28e3d91a`. No push, publication, live writes or physical device. Keep automatic posting disabled. Hosted deployment including D1 migration 0009 and physical tests remain separate work for 0.9.0.

### Completed here

- Signed personal installer at `E:\expense-android-tools\ExpenseTracker-0.6.0-PersonalSMS.apk`, 53,182,950 bytes. SHA-256 `7D563990DF164517EFC57EC5D8C395AA3D0AFC0C7CC944F3E7576FAEDB02C8BC`. Package `dev.expense.tracker.sms`, code 13, minimum API 26, target 36, non-debuggable. Verified v2/v3, a single signer matching 0.5.3, certificate SHA-256 `91074c607f0d96b7d6a926bee94a0aff423d503a4ccb25d66a90b6acf1eecee2`, 16 KB alignment, packaged code and ART profile. Preserved 0.5.3 and checked its hash. The release was inspected without installing it. Signing credentials and installers remain outside Git.
- Built all six app variants, both debug test APKs, the benchmark runner and unsigned SMS bundle. Release vital lint, merged manifests, packaged code checks, and ten negative manifest tests passed. Play variants exclude incoming SMS, posting permission and notification listeners. Profile collection on the synthetic API 35 benchmark app stabilized after eight iterations. The packaged profile checker found all six required methods in all three releases and the benchmark APK.
- Both [in-place debug upgrade journeys](README.md#local-upgrade-test) passed with synthetic users and temporary Miniflare D1. Personal debug grouped three sources, upgraded an offline approval, retained hidden amounts through process death and recovered the queue after reboot. WorkManager posted one transaction in the background. The first run timed out waiting for repayment after the harness force-stop. The rerun allowed local commit time and passed repayment, statement replay, review, trial and undo, revocation, expiry, account switch and logout. Web totals were ₹300 spending, −₹500 bank movement, ₹200 owed and zero income.
- Play debug synced the dinner once and updated with a queued category edit. The web client confirmed ₹300.01 spending, ₹400 balance and ₹300 owed. The stale edit could not overwrite a web change. No reverse mapping or listener remained, SMS and notification grants were false, and the emulator was shut down.

Two Windows personalDebug host runs passed 37/42. Windows Application Control blocked Robolectric's native DLL. Initial lint reported one error and 11 warnings before the scoped tile exception. The Linux follow-up above covers those checks with security protections enabled.

The original Windows machine has the build environment script under `E:\expense-android-tools` and the previous debug APK pairs and logs in its `temp\phase6` folder. On another machine the matching code 12 debug pair can be rebuilt from `28e3d91a` with the same local debug signing identity used for code 13. The signed personal release uses a separate dedicated identity. Never use a Play upload key for it.

## Phase 5 · 0.5.3 · 26 December 2026

[Feature guide](PHASE5.md) · [Personal build](SMS-BETA.md). Local synthetic testing only. No hosted rollout, upload or physical device. Migration 0009 remains a hosted prerequisite. Automatic posting is off in every variant. There is no receiver-to-post path. The enable control is gated off independently of the local comparison. A future release needs independent qualification and explicit user selection before connecting automatic writes.

### Personal installer

- `E:\expense-android-tools\ExpenseTracker-0.5.3-PersonalSMS.apk` · SHA-256 `B55214BDAC9501AA1E57DE7FA3B3327289B00E4F29C4DB8F1CC49F8B755C6BE1`.
- `dev.expense.tracker.sms`, non-debuggable, code 12 after 8, minimum API 26, target 36. The new and preserved 0.4.2 APKs each verified with v2 and v3 and one signer. Matching certificate SHA-256 `91074c607f0d96b7d6a926bee94a0aff423d503a4ccb25d66a90b6acf1eecee2`. The original APK hash was unchanged. The 0.5.3 APK passed zip alignment with 16 KB native pages and packaged code checks. The signed build was inspected without installing it.
- All six app variants, the unsigned personal SMS bundle and both debug instrumentation APKs built. Release vital lint, six manifest and APK checks, the bundle check and seven negative permission tests passed. Play has no SMS, notification posting or listener access. Neither speech nor file import adds microphone or broad storage permissions. The bundled OCR engine increased the universal installer to about 53 MB.

### Host and ledger

- All 40 personalDebug host tests passed. This includes prior Room migration, encrypted restart, burst and approval races, account isolation, leading zeros, split paise, dates and both screenshot tests. The four Overview baselines were unchanged. Inspected Add in dark mode and the light 360 dp keyboard stress render at 140%.
- 0.5.0 covered accepted category corrections, prior split companions, partial and exact repayments, fixed and variable monthly payments, warning thresholds, quiet hours, due dates, digest and re-consent.
- 0.5.1 covered speech parsing, conflicting numbers, cancellation and edit preservation. The OS speech recognizer and actual offline language support remain unverified.
- 0.5.2 covered invalid streams, totals, directions, failed payments and references. The on-device engine processed generated PNGs in instrumentation. An external sender sharing into a locked or cold app still needs physical checks.
- 0.5.3 covered a complete simulated month, incomplete dates, overflow, changed formats, source isolation, incorrect accounts and amounts, false merges, duplicate and false postings, missed payments, ambiguous previews, original request ownership and revision-safe undo. A clean synthetic result could not enable automatic posting.
- Nine web statement and sharing tests, five migration checks, 19 PGlite ledger tests and 38 D1 tests passed. The additional focused D1 rule test then verified request binding, a revision-checked return to Pending, stale undo rejection and replay without restoring spending.
- Worker type checking passed. The existing local Miniflare bundle initially reproduced the previously seen consumed-body error when comparing two invalid logins. The harness now reads the first body before issuing the next request and preserves both status and body comparisons. Two runs then passed, including browser origin restrictions, cookie isolation, password reset and mobile revocation. No Worker runtime code changed.

### Disposable Expense_API_35

Android 15 x86_64 with host graphics, no snapshots. Only synthetic debug accounts used loopback and temporary Miniflare databases. The Play instrumentation run exercised nine ordinary tests, including the two image tests, six Compose tests and the packaged statement parser. Personal added one notification test. Journey entry points skip unless given their stage argument. The system registered both widget providers. Added the Play Quick Settings tile, clicked it, verified Add with voice entry appeared and restored the tile list.

- The Play ledger journey saved the large-payment threshold and checked the suggested split friend. A reviewed image of the same dinner preserved the two payments and ₹200 receivable. Both statement orders, payoff, undo/rematch, reconciliation and forecasts passed. The cookie API confirmed ₹1,300 spending, ₹5,200 owed and a −₹5,499.99 bank balance. The document picker journey confirmed and exported one ₹42.07 payment with its reference.
- The ten-stage personal journey grouped Samsung Wallet, HDFC notification and emulator SMS. An offline approval survived restart and WorkManager wrote one transaction in the background. The web statement preserved ₹300 spending, −₹500 bank movement, ₹200 owed and no income. A separate PhonePe preview left the queue empty until explicit test approval. The trial compared a synthetic debit, checked the digest key across retries and returned the approved row to Pending. The first run reached logout but exceeded the ten-second server check. The harness now reopens the force-stopped target and allows WorkManager backoff. The complete rerun passed including revocation, expiry, isolated second account and zero remaining sessions for that user.
- Verified that SMS and posting grants were false, no listener or reverse mapping remained and the emulator was shut down. Real widget placement and tap, speech delivery, physical upgrades, notification timing under battery controls, TalkBack, provider delivery, Play Protect, biometrics, real cycle qualification and 60/120 Hz measurements remain pending.

## Personal payment capture · 0.4.2 · 26 December 2026

The [capture guide](SMS-BETA.md) covers consent, Android settings and the upgrade. No production rollout, Play upload, phone access or live records were used. The embedded HTTPS origin matches the 0.4.1 configuration. The hosted Worker still needs separate verification and the [D1 request migration](../backend/migrations/0009_capture_requests.sql).

- **Personal installer** — `E:\expense-android-tools\ExpenseTracker-0.4.2-PersonalSMS.apk`. Package `dev.expense.tracker.sms`, code 8, minimum API 26, target 36, non-debuggable. SHA-256 `28844AA438FF9040DB70C18D951ECD59EF5D833335421397713C1F943A4EF5B1`.
- **Signing** — `apksigner verify --verbose --print-certs` verified v2 and v3 with one signer on both 0.4.1 and 0.4.2. Both certificates have SHA-256 `91074c607f0d96b7d6a926bee94a0aff423d503a4ccb25d66a90b6acf1eecee2`. The APK passed alignment and DEX checks. The phone listener requires the system binding permission and the incoming receiver requires the system SMS broadcast permission. No SMS history, sending, notification posting permission or synthetic sender is included.
- **Host** — All 33 personalDebug tests passed, including Room upgrade, owner isolation, encrypted restart, a 50-event burst, approval races, repeated notification identities, masked accounts, paise, India dates, the sample paste demo and four unchanged Overview screenshot comparisons at 360 and 412 dp in light and dark modes.
- **Synthetic sources** — The shared parser accepted test alerts for Samsung Wallet / Samsung Pay, Google Pay, PhonePe, Paytm, BHIM, HDFC, SBI, ICICI, Axis, SBI Card and Amex. It distinguished contactless card from UPI, grouped all six arrival orders of the three dinner alerts, preserved leading zeros and discarded mixed senders, split OTPs, redactions, failures and conflicting amounts. The multipart check used ordered strings in memory. These tests do not establish provider wording or OS delivery.
- **Local D1** — Nine focused tests passed. For both statement orders, the approved ₹600 dinner and ₹100 receipt produced two payments, ₹300 spending, −₹500 bank movement, ₹200 still owed by Asha and zero income. When the statement arrived first, the test classified the original rows with explicit revision-checked edits. Replays preserved their claims. The suite also covered a lost response followed by an account change, concurrent devices, competing imports, conflicting paise, cross-owner isolation and weak manual matches in either order.
- **Packaging** — All six app variants and both debug instrumentation APKs built. All six merged manifests, packaged DEX checks including the unsigned SMS bundle, and six negative test methods passed. The Play variants exclude capture permissions and services. No screenshot baselines changed.
- **Worker and statements** — The Worker type check, dry-run bundle, nine statement and sharing tests, and 38 D1 tests (including the nine focused tests) passed. The packaged Worker smoke test reached an already-consumed Miniflare response body at the invalid-login comparison on the first run. Two unchanged reruns passed, covering cookies, origin checks, bearer isolation and revocation.
- **Disposable emulator** — Android 15 API 35 x86_64, 360 × 800 dp, host graphics, no snapshots. Play debug passed six tests including the packaged statement parser. Personal debug passed six including notifications from its own fixture sender. The nine-stage personalDebug journey exercised source selection, muting, pause and resume, three grouped alerts including emulator SMS, offline split approval, process restart, one background WorkManager write, partial receipt, repeated web import, manual match, ignore, clear, permission revocation, session expiry, account switching and sign-out. The cookie client confirmed the same dinner totals. Listener access, SMS and notification grants, and the loopback mapping were removed. Both debug builds used synthetic data. The signed phone release was inspected without installing it.
- **Connected Play debug** — The Phase 4 journey passed against another temporary database. The cookie client confirmed both statement orders, card payoff, undo and rematch, and the forecast with ₹1,300 spending, ₹5,200 owed and a −₹5,499.99 bank balance. All eight manual-entry stages passed, including an offline ₹600.01 split, a single background retry after restart, ₹300.01 personal spending, ₹300 due, a ₹400 balance and rejection of a stale category edit. Verified cleanup before shutting down the disposable AVD.
- **Still unverified** — Physical upgrade and data retention, Android permission prompts, Play Protect, actual package IDs, bank headers, multipart broadcasts, redaction, OEM delivery, battery saver, reboot, biometric enrollment and lock, TalkBack, large text in the new sheet, and 60/120 Hz timing. No physical performance claims follow from the emulator.

## Incoming SMS beta · 0.4.1 · 26 December 2026

Version code 7. The [SMS review build](SMS-BETA.md) targets API 36. It uses the project's documented HTTPS origin. No live sign-in, server updates, financial records, Play upload or physical device were involved.

- Built the SMS release APK and Android App Bundle, including release vital lint. The merged manifest and package checks passed. The phone receiver requires the system broadcast permission. This variant requests incoming SMS without history, sending, a notification listener or test injection. The signed bundle passed the DEX checks and strict JAR verification against the new local upload certificate.
- Built playDebug and verified its v2 signature against the 0.4.0 signing certificate. All 29 playDebug host tests passed. They covered the four existing screenshot comparisons, encrypted Inbox, migration, source filters, masked accounts, rupee parsing, leading-zero references, duplicate grouping, credits with balances, OTP rejection and the Compose paste demo. A synthetic ₹42.07 draft left the ledger unchanged. No screenshot baselines changed.
- The six available merged manifests and five negative test methods passed. Only smsRelease and playDebug were rebuilt locally at 0.4.1. CI includes the other four variants and the opt-in SMS bundle checks.
- Physical SMS receipt, bank-specific wording, carrier header formats, multipart delivery, background restrictions, permission UI, Play Protect and connected HTTPS operation remain unverified. The previous emulator tests used the separate personalDebug receiver. A locked biometric session cannot capture. For distribution, verify the hosted API, complete the Play review process and follow the [phone checklist](SMS-BETA.md).

| Local file under `E:\expense-android-tools` | SHA-256 |
| --- | --- |
| `ExpenseTracker-0.4.1-PlayDebug.apk` | `9AA66B70F5AB40478845202949EC78E20A3C8C20EB0BB5B24567C31D899040BA` |
| `ExpenseTracker-0.4.1-SMS-PlayUpload.aab` | `4AD046FD2512B8E72477441AF04002CB6632FD030DDB86B3A757A3DE066E6E64` |

## Phase 4 · 0.4.0 · 26 December 2026

Version code 6. All entries, documents, notification senders and accounts were synthetic. The connected journeys use a disposable Android 15 x86_64 API 35 emulator at 360 × 800 dp, host graphics, loopback and a temporary Miniflare D1 database. The cookie client exercises the web API. It does not automate a browser.

### Android

- All 24 host tests passed, including Room migration, queue isolation, encryption, the capture regressions, split calculations and net repayments. The percentage test includes a half-paisa boundary where the old web calculation rounded 29% of 50 paise to 14. The two clients now return 15.
- The four Overview screenshots matched without replacing any baselines. Reviewed the demo at 360 and 412 dp, light and dark, including 140% Overview and Activity, a long name and ₹1,23,456.78. Rows scroll behind the translucent Add button. The first enlarged Overview row requires scrolling at 360 dp. Inspected the connected People and Activity screens on the emulator.
- Play debug passed five shared UI tests and the packaged local parser test. It read HDFC XLS and XLSX, protected SBI XLSX, card CSV and UPI CSV. The incorrect SBI password failed. The two CSV paths preserved leading zeros and paise. The test supplies bytes to the parser directly.
- A separate [document picker journey](tools/emulator_documents.py) used the Android 15 Files app on Play debug with biometric locking off. It selected a synthetic UPI CSV, previewed and confirmed the import, then exported through the system picker. The exported row and the single D1 payment both retained ₹42.07, reference `00075918` and Samsung Wallet. The test removed both files.
- Personal debug passed the five shared tests and the synthetic notification provider test together after launching the app before the listener grant. Two attempts immediately after clearing the sandbox timed out waiting for the listener to bind. The connected capture journey passed all nine stages, including the emulator SMS, grouped notification sources, offline restart, WorkManager, receipt, repeated web statement, incomplete details, review, revocation, expiry and user switching. The web ledger still showed ₹300 spending, −₹500 bank change, ₹200 owed and zero income. Verified that listener access, incoming SMS and notification grants were removed.
- The eight-stage Play journey passed on both the initial and final 0.4.0 Play debug builds. A ₹600.01 dinner survived process death and synced in the background once. The web API agreed on ₹400 bank balance, ₹300.01 spending and ₹300 owed. The stale category edit was rejected.

### Cross-client ledger

The [ledger journey](../backend/edge/tests/android-journey.ts) ran against the final Play debug APK and a fresh temporary database. The [Android test](app/src/androidTest/java/dev/expense/tracker/LedgerJourneyTest.kt) used Compose for account setup, saving a friend, entering a percentage split, recording the partial receipt and creating the EMI. It used the app’s connected repository, WorkManager and Room cache for subsequent operations. A second client signed in with a web cookie and checked the results.

1. A bank opened with ₹1,000.01. Assigning 50% of ₹600.01 to Asha gave her ₹300.01 and left ₹300 personal spending. Her ₹100.01 receipt left ₹200 due. Both HDFC rows staged as duplicates with an opening of ₹1,000.01 and close of ₹500.01.
2. The card CSV arrived before a phone create for the same reference. The Worker returned the existing transaction ID. Splitting ₹6,000 six ways added ₹1,000 in Food & Dining and ₹5,000 owed. Paying off the card from the bank added no spending. Linking the transfer completed a one-month forecast.
3. A subsequent card statement credit was Pending. The first test incorrectly waited for a zero balance alone and attempted an undo with a stale revision. The server rejected it. The corrected test waited for a new revision after each change and observed Pending → Matched → Pending → Matched. The card stayed at ₹0 and personal spending at ₹1,300 across all three changes.
4. The all-movements CSV had five payments and retained the leading-zero reference. The personal CSV contained two expense lines. Android verified the bank close. The cookie client confirmed ₹1,300 spending, ₹0 income, ₹5,200 owed, −₹6,500 bank change, a verified −₹5,499.99 bank balance and zero card debt. Both clients reported ₹1,000 spent against a ₹1,250.01 budget and ₹10.01 saved.

### Worker and web checks

All 69 automated checks passed. The frontend had nine parser and sharing tests. Six packaged Worker and migration checks covered real cookie and bearer sessions, including rejecting browser headers on mobile imports and preventing another user from staging rows in the batch. The 35 D1 tests included category division and removal with stale revisions, conflicting receipts, a one-paisa reversal, two competing imports and a paired card credit. Nineteen backend checks ran on temporary PGlite databases. The Cloudflare frontend build, Worker type check and dry-run bundle passed. Frontend lint passed. No deployment or remote database writes took place.

### Packaging

Built both debug apps and their test APKs, both unsigned releases, personalBenchmark and its runner. The five app manifests and DEX checks passed, including the absence of capture in Play and both releases. Each app packaged the statement worker and excluded the workbook fixtures. Six forbidden permission and service cases were rejected. Personal debug lint finished with zero errors and 11 warnings. Two new warnings concern naming of Compose functions that return values.

Both debug installers were copied without overwriting previous versions. Android Build Tools 36.0.0 verified APK Signature Scheme v2 and the same signing certificate as the respective 0.3.0 installer. The copies matched their build outputs byte for byte.

| Local file under `E:\expense-android-tools` | SHA-256 |
| --- | --- |
| `ExpenseTracker-0.4.0-PlayDebug.apk` | `074FF0F6432CA9D3E6C6FA80DB12DA3C4C14ACEE0D1F1F79258C32D554C424EA` |
| `ExpenseTracker-0.4.0-PersonalDebug-EmulatorOnly.apk` | `CDBD84095C3AC44457A39969AD56415B04A708B4AEDDA97FFA7652D405377AE4` |

### Scope and remaining checks

The new editors run on a connected account. The offline demo remains a sample ledger. Transaction creates and standard edits can queue, while setup, file transfers, category divisions and verification need a connection. The tests do not establish device-specific document provider behavior, biometric locking across a picker, every edit form at large text, TalkBack, Play Protect installation, Galaxy delivery, physical haptics or physical 60 Hz and 120 Hz performance. Use the [roadmap targets](../docs/android-roadmap.md#performance-targets) on hardware before release. No real devices or financial records were used.

## Personal capture beta · 0.3.0 · 26 December 2026

Version code 5. All records, senders and account credentials were synthetic. The connected capture journey used Android 15, API 35, x86_64, the disposable Expense_API_35 emulator at 360 × 800 dp with host graphics and the Worker routes backed by temporary Miniflare D1. No real provider apps, phones, production database or deployment were involved. See the [Android guide](README.md) for setup and commands.

### What the tests established

- The first new D1 regression failed on the original create route. Two request IDs for the same account, direction, ₹600 and reference `00075918` returned different transaction IDs. The fixed route checks the identity inside the ledger’s version-guarded change. A competing write rolls back the batch and the create retries against the new version. A stale statement preview requires another preview. An exact match keeps the original claim IDs and settlements. Ambiguous captured creates return HTTP 422 to the phone for review.
- On personalDebug the test started with capture off, selected Samsung Wallet in the settings sheet, paused and resumed, then enabled HDFC and Google Pay through the repository. Two test notifications and one incoming emulator SMS became one draft. The test saved its UUID before approval. The app was offline when it confirmed the ₹600 dinner split with Asha. A new process recovered the same ID and unchanged spending. D1 still had zero payments.
- With the launcher in front, reconnecting the loopback route let WorkManager post exactly one dinner. The original UUID matched the transaction hash. A repeated dinner alert produced no new payment. The test classified a ₹100 Google Pay credit as a repayment against Asha’s share. Both the emulator and the cookie-authenticated web API showed ₹300 spending, −₹500 bank change, ₹200 owed and ₹0 income. The subsequent HDFC statement preview recognized both rows as duplicates. Committing it left the totals and two transactions intact.
- The full nine-stage capture run also exercised a Samsung Wallet notification missing both account and method. Confirm required a method. Edit exposed the date. Match existing closed the draft against the loaded dinner. Ignore removed a simulated card draft, Clear drafts emptied the remaining Inbox and the web totals and count stayed unchanged.
- The harness revoked the listener, SMS and notification permissions. Manual Add still opened. Server session expiry prompted sign-in. Another user saw an empty ledger and no opted-in sources. Sign-out removed their server session.
- All 22 Android host tests passed, including a schema 1 to 2 migration that kept a cached snapshot and unsent request. The eight-stage Play journey also preserved the manual ₹600.01 split through offline restart and reconnect, detected a stale category edit and kept the web version. The five shared UI tests passed on both debug variants. A sixth personalDebug test sent synthetic alerts through the system notification listener. Host coverage includes the six dinner source orders, weak matches, distinct references, exact paise, credits and a concurrent Room burst with 25 distinct references sent twice. Reopening the database recovered 25 drafts, and four competing approvals queued one request. A copied ciphertext could not be opened for a different user. Host encryption tests use a test AES key. The connected emulator journey used Android Keystore.
- Reviewed the 360 and 412 dp demo Inbox renders across light, dark and 140% text, plus compact Overview and large-text Activity. The four Overview baselines matched unchanged. The animated tabs and translucent Add overlay passed the existing checks. PersonalDebug lint reported zero errors and nine warnings, including one new URI helper suggestion.

All 67 backend and statement checks passed. The final cloud test run covered 8 statement tests, 6 Worker and migration tests and 34 D1 tests, including the six new capture regressions. The separate backend suite passed 19 tests. The Worker TypeScript check passed. In the concurrent import test one commit succeeded, the other needed a new preview, and the new preview recognized the duplicate.

### Synthetic source coverage

| Source | Evidence in this build |
| --- | --- |
| Samsung Pay / Samsung Wallet | UPI dinner in connected Inbox, normalized to Samsung Wallet. Contactless card paired with SBI in demo. |
| HDFC | Connected notification and SMS from emulator sender 5550 grouped with the dinner. Matching web statement rows skipped. |
| SBI | Simulated card debit with leading-zero reference through the demo listener. |
| Google Pay | Connected UPI repayment and demo credit classification. |
| PhonePe | Simulated UPI debit and leading-zero UTR through the demo listener. |
| Paytm | Simulated UPI debit with RRN through the demo listener. |
| BHIM | Simulated UPI debit through the demo listener. |
| ICICI | Synthetic card notification and SMS parser inputs on host. |
| Axis | Synthetic card notification and SMS parser inputs, plus treatment hints on host. |
| SBI Card | Synthetic card notification and SMS parser inputs on host. |
| Amex | Synthetic card notification and SMS parser inputs on host. |

The notification sender uses this app’s test channel and a fixture identifier. Provider package names, bank sender codes and real message formats remain unverified. The parser is deliberately narrow. It accepts one currency amount, a supported direction and a merchant. SMS tests use single-part messages. Android delivery, redaction, grouping and missed-alert behavior can differ on real devices. The app uses the delivery time and treats the last four account digits as a hint. Weak repeats without a usable reference or account suffix can appear as separate drafts. Confirm the account and date. Match existing operates on loaded rows. ATM, card payoff, transfer and EMI suggestions still need web review.

### Installers and remaining checks

Built both debug apps and their instrumentation APKs, both unsigned releases, personalBenchmark and the benchmark runner. All five merged manifests and APKs passed the permission and code checks. The six negative cases rejected SMS receive/read, notification posting, contacts, accessibility and listener access on Play. Only personalDebug contains the listener, SMS receiver and provider adapters. Neither release includes alert replay. The benchmark runner was built without running timing measurements.

Both copies match their respective Gradle outputs and passed APK Signature Scheme v2 verification. Earlier installers remain in place.

| File under `E:\expense-android-tools` | SHA-256 |
| --- | --- |
| `ExpenseTracker-0.3.0-PlayDebug.apk` | `2C5DF6AA76DF1C94ECD27980D7D2CADAE95A9D2911E4C580603100C87E952CBC` |
| `ExpenseTracker-0.3.0-PersonalDebug-EmulatorOnly.apk` | `72FD151AEE97F7019032D3224022C033807E0848AB510E7842E9B330A4EF252F` |

Keep personalDebug on the disposable emulator. Physical sign-off remains open for a compatible Galaxy with Samsung Wallet UPI and contactless card payments, a second Android phone, Play Protect installation of playDebug, permission denial and redaction, reboot and battery saver, biometric unlock, TalkBack, touch targets and haptics. The emulator runs do not establish the roadmap’s physical 60 Hz and 120 Hz startup, input or frame targets. Test 10,000 entries and 250 drafts with and without sync, including a 50-alert burst, on release-like hardware before claiming those targets.


## Add transaction overlay · 0.2.2 · 26 December 2026

The phone build is `ExpenseTracker-0.2.2-PlayDebug.apk` (version code 4). Android's `apksigner` verified its v2 signature. The copy matches the build output with SHA-256 `BF7BBC70B5FABE098DA2E52AB1400152B117B9F134E49BE900DB0530D1B55AFC`. The previous installers remain unchanged.

The **+ Add transaction** button floats over Overview, Activity, Accounts, People and Plan. The edges are translucent and the list fades underneath it. The label changes to **+ New account** when initial setup is needed. The button keeps a 48 dp minimum tap target. Each scrollable adds space at the end based on the measured button height, including at larger text sizes.

Reviewed Overview in light and dark at 360 and 412 dp before replacing the four screenshot baselines. Also checked the layout with system bars, Activity and 140% text. All 17 host tests passed, including the tab motion and updated Overview comparisons. PersonalDebug lint reported zero errors and eight warnings. The permission checks, negative cases and packaged capture checks passed. Only playDebug and its test APK were rebuilt for this revision.

The Windows emulator process exited twice with SwiftShader. Running the same API 35 AVD with host graphics and the same APK completed all five UI tests. The Activity test checked that the list extends behind the button, the button stays fixed during a scroll and the last payment clears it. Reviewed the emulator's Overview and Activity at 360 dp. Search hid Add while the keyboard was visible and restored it on dismissal. Tab selection and Add remained usable with animations off. Physical haptics and frame timings remain unverified.

All eight stages of the isolated D1 journey passed. The new button opened account setup on an empty ledger and then opened transaction entry offline. The dinner synced once in the background after restart. Web totals, conflict handling, expiry, account switching and logout passed.

The results below describe earlier builds. The previous square button screenshots are in commit `d7a67458`. Links to the Overview baselines show the current version.

## Floating controls · 0.2.1 · 26 December 2026

The phone build is `ExpenseTracker-0.2.1-PlayDebug.apk` (version code 3). It updates the same playDebug app. Both previous installers remain unchanged. Android's `apksigner` verified its v2 signature and the copy matched the build output. SHA-256 is `0502C9F7BFE8B894A7D24953EF140002F96FFF5BDD2C45050FA847A4B52BD2FC`.

The 52 dp Add button sits above the rounded bottom bar. The layout reserves space for both controls. The current [360 dp](app/src/test/screenshots/overview-360-light.png) and [412 dp](app/src/test/screenshots/overview-412-dark.png) examples show the new placement. Checked light and dark renders at both widths before updating the four Overview baselines. Also reviewed Activity, large text, the long split payment and Add with a simulated keyboard inset.

The full-height renders omit system bars. On a 360 × 800 dp emulator the system bars took 72 dp, cutting through the second payment's date. Overview now shortens the chart by 18 dp when the remaining page height is below 550 dp. Four extra renders under `app/build/screenshots/system-bars-*.png` reserve the 72 dp. Two complete payments fit at 360 dp and three at 412 dp with the default font size.

All 17 host tests passed. The animation test taps Plan from Overview and samples the selection highlight across successive frames. It checks the start, an intermediate position and the destination. PersonalDebug lint finished with zero errors and eight warnings. The manifest and packaged-code checks passed, including the six negative permission cases. Only playDebug and its instrumentation APK were rebuilt for this UI revision.

The final playDebug installed on the disposable API 35 emulator and passed all five shared UI tests. Checked the centered button, 48 dp minimum targets, selected states, editor return and Inbox navigation. The emulator's System UI briefly stopped responding during startup and recovered after choosing Wait. A separate check confirmed that the actual search keyboard hid Add, closing it restored Add and Plan and Add worked with animator duration scale set to zero. The 360 dp emulator showed both recent payments in full. Physical haptic feedback and frame timing still need a phone.

The earlier Phase 2 results below cover 0.2.0. Its screenshots are in commit `5fc370f3`. The screenshot links below point to the latest baselines.

## Phase 2 · 0.2.0 · 26 December 2026

All checks used synthetic records. The Android journey ran against the Worker’s Express routes and a temporary Miniflare D1 instance. The separate Worker suite used a local bundle. No production deployment or live ledger access took place. See [the Android guide](README.md) for the local setup, build and test commands.

The phone build is `ExpenseTracker-Phase2-PlayDebug.apk` (version code 2). Android's `apksigner` verified the v2 signature. The copy matched the build output byte for byte. Its SHA-256 digest is `18FCEEAA601DBB23C1477136CCE294942533464A42ADF885AC28BDA58677BB1A`. The original offline APK was left intact. Both playDebug versions use the same Android application ID, so installing the new build updates the existing demo.

### Compact screens

Compared 24 before and 24 after renders across 360 × 800 and 412 × 892 dp, light and dark. The set covers Overview, Activity, Add, 140% text, a long merchant, a ₹1,23,456.78 split and a 300 dp keyboard inset. Inspected the renders before replacing the four Overview baselines. The original Overview images are in commit `918ab4e6`.

On the 360 dp sample at default text size, the spending total moved up about 100 dp. Three complete recent payments now fit above the tabs, up from one. Add stays in the header. Chart settings sit with the period, filters open from Activity, and references and payment apps sit under More details. At large sizes amounts stack below the merchant and the five tabs use icons with accessibility labels.

| Overview | Light | Dark |
| --- | --- | --- |
| 360 × 800 dp | [Light](app/src/test/screenshots/overview-360-light.png) | [Dark](app/src/test/screenshots/overview-360-dark.png) |
| 412 × 892 dp | [Light](app/src/test/screenshots/overview-412-light.png) | [Dark](app/src/test/screenshots/overview-412-dark.png) |

Also inspected four screenshots on the API 35 emulator with the actual number keyboard and 140% text. The entered amount and description remained visible in both themes at both widths. Lower fields scroll. The script restored the emulator settings.

### Shared dinner

The [Android journey](../backend/edge/tests/android-journey.ts) created a ₹1,000.01 account and disconnected the local route. A ₹600.01 Samsung Wallet payment to Kaveri Restaurant appeared as waiting in Activity. The request ID survived a force-stop. D1 held zero transactions while offline and one after reconnecting. Its `manual:` identifier matched the saved request ID. The reference remained `00075918`.

For the final run we launched the app again offline, pressed Home and waited longer than the HTTP timeout. We restored the local route and observed the WorkManager retry write one transaction to D1 while the launcher was still in front. Only then did we reopen the app. This checks recovery after losing access to the server. Airplane mode and device-specific battery restrictions remain untested.

Android showed a bank change of −₹600.01. Android and the cookie-authenticated web API agreed on the ₹400 balance, ₹300.01 personal spending and ₹300 due from Asha. A queued Groceries edit could not overwrite a newer Transport edit from the web. Choosing **Keep web version** cleared the conflict. Expiring the session prompted sign-in. A second user saw no accounts or payments and signing out removed their server session.

### Regression checks

- All 16 Android host tests passed, including Room isolation after reopening, exact paise, Indian dates, paging, screenshot comparisons, accounting and duplicate handling.
- On the disposable Android 15 x86_64 emulator, playDebug passed four shared UI tests without permission grants. PersonalDebug passed five with temporary access. A separate Samsung Pay notification, HDFC test SMS and HDFC replay produced one draft and no spending change. Temporary access was revoked.
- All 61 backend and statement checks passed across the 8 statement tests, 6 Worker and migration tests, 28 D1 tests and 19 backend tests. Coverage includes mobile expiry, revocation, password reset, cookie and origin restrictions, duplicate creates and user isolation.
- Built the five app variants, instrumentation APKs and benchmark runner. Checked merged manifests and packaged capture code. The permission checks rejected six forbidden additions. Phase 2 permits network access, WorkManager and biometric permissions. Only personalDebug includes the notification listener, notification permission and SMS receiver. Both releases exclude fixture replay. The connected Inbox has no test controls.
- After correcting the Compose activity lookup and debug loopback configuration, rebuilt playDebug and its tests and reran the host suite and personalDebug lint. Lint reported zero errors and eight warnings about Gradle, Compose conventions, backup configuration, unused chart icons and preference helpers. The personalDebug emulator tests and the other variant builds preceded those two corrections.

### Checks still needed

Phone installation with Play Protect, biometric enrollment and unlock, TalkBack, a full touch-target audit and physical 60 Hz and 120 Hz measurements remain open. The benchmark uses the sample ledger. Measure startup, input, frame timing and sync on hardware before claiming the [performance targets](../docs/android-roadmap.md#performance-targets). The emulator results establish functionality only.

---

# Phase 1 archive

The findings below describe the earlier offline-only 0.1.0 build. Its permission list and timing data apply to that version. The image links now open the current baselines.

Tested locally on 26 December 2026 with app 0.1.0, JDK 17 and Gradle 9.4.1. The [build and test instructions](README.md) include the install paths, permission setup and benchmark commands. All ledger data came from fixtures. The date in the sample account is 30 November 2026.

## Build and isolation

- Assembled personal and Play debug APKs, both unsigned release APKs, instrumentation APKs and the two benchmark APKs. The debug and benchmark builds use development signing keys.
- Android lint on personalDebug completed with zero errors and 16 warnings covering target SDK and dependency versions, two Compose conventions and Android 12 backup configuration. Gradle also reported deprecated features ahead of Gradle 10.
- Checked all five merged app manifests and the corresponding APKs with `python tools/check_manifests.py --apks`. Only personalDebug includes optional telephony, RECEIVE_SMS, the SMS receiver, POST_NOTIFICATIONS and the test notification listener. Only the benchmark target includes the fixed burst receiver. Both releases exclude the parser and alert fixtures. All five lack INTERNET permission.
- The [CI workflow](../.github/workflows/android.yml) runs these checks on Android changes. Results here are from the local build.

### Phone installation

The original playDebug APK declared a notification listener. A phone installation produced [Google Play Protect's sensitive data warning](https://developers.google.com/android/play-protect/warning-dev-guidance?hl=en). The revised playDebug keeps local replay and excludes the listener, sender and permission prompts. Android's `apksigner` verified the new APK. Its packaged manifest requests only the app's own signature-protected receiver permission. Negative tests on temporary manifests detected an unexpected listener, accessibility service, SMS permission and notification permission. The Android 15 emulator lacks Google Play services, so the Play Protect result on the phone still needs confirmation.

## Ledger and interface

All 12 host tests passed. Eleven cover parsing and accounting, including leading zeros, conflicting payment evidence, failed payments, OTPs, redactions, unknown sources, concurrent repeats, duplicate approvals and card refunds. The twelfth compares four Overview screenshots.

On a disposable Android 15 API 35 x86_64 emulator, the revised playDebug APK installed and passed **4 of 4 tests** without any permission grants. PersonalDebug passed **5 of 5 tests** with temporary access. Four shared Compose tests covered manual entry, validation, empty search results, five-tab navigation, theme selection, privacy across activity recreation, review, splits, credit classification, dismissal and sign-out. The extra personal test exercised Android's notification service. A separate emulator console check exercised incoming SMS.

One earlier run timed out during rapid replay. The test now waits for each background parse to appear in the UI and for the menu to close between selections. It passed four consecutive times, including once in the five-test suite, once in the four-test suite with capture access revoked, and twice in isolation. The local run logs are in `app/build/phase1/android-15-avd/`.

### Overview review

| Size | Light | Dark |
| --- | --- | --- |
| 360 × 800 dp | [Light, 360 dp](app/src/test/screenshots/overview-360-light.png) | [Dark, 360 dp](app/src/test/screenshots/overview-360-dark.png) |
| 412 × 892 dp | [Light, 412 dp](app/src/test/screenshots/overview-412-light.png) | [Dark, 412 dp](app/src/test/screenshots/overview-412-dark.png) |

Reviewed the navigation, mark, chart, type, color and row layout against the web design and [roadmap checklist](../docs/android-roadmap.md#web-design-checklist). The API 34 Robolectric renders matched all four Android baselines pixel for pixel on repeat. The comparison to the web design was visual. Also inspected the 360 dp emulator with enlarged text, animations off, a long merchant name, the personal share and full payment, and ₹1,23,456.78. TalkBack and a full touch-target audit remain open.

## Capture results

Every source below was **simulated**. A test sender posted generic notifications through Android with an identifier for a local fixture. The listener accepted only this app's test channel. The SMS path accepted one fixed test message from emulator sender 5550. No real bank or wallet app was installed or used.

| Source | Simulated payment | Observed result |
| --- | --- | --- |
| Samsung Pay | ₹600 UPI debit | Reached Inbox as Samsung Wallet |
| HDFC notification | Same ₹600 UPI debit | Grouped with the Samsung payment |
| HDFC emulator SMS | Same ₹600 UPI debit | Grouped in the same draft |
| Samsung Wallet | ₹729.50 contactless card | Matched the SBI card reference |
| SBI | ₹729.50 card debit | One draft with both sources and reference `00075918` |
| Google Pay | ₹100 UPI credit | Required classification before posting |
| PhonePe | ₹415 UPI debit | Preserved the leading zeros in the UTR |
| Paytm | ₹225 UPI debit | Reached Inbox using the RRN |
| BHIM | ₹75 UPI debit | Reached Inbox as a separate payment |

The console test started with one seeded draft. A Samsung Pay test notification, HDFC SMS and HDFC replay brought the count to two, with three sources on the dinner and spending unchanged. Host tests covered all six orders and confirmed that the ledger entries were unchanged. After approval of the equal split and Asha's repayment, the changes from the starting ledger were **+₹300 spending, −₹500 bank balance, +₹200 owed and ₹0 income**.

## Performance diagnostics

All ten Macrobenchmark journeys completed in dry-run mode on the API 35 AVD at 720 × 1600 px, 320 dpi, 60 Hz, with SwiftShader rendering. The non-debuggable personalBenchmark target rebuilt 10,000 transactions and 250 drafts in memory. There was no network traffic, persistent cache, biometric prompt or sync. One run per journey generated ten Perfetto traces. The local run log and traces are in `benchmark/build/phase1/android-15-avd/` and are excluded from version control.

The emulator reported **1,972.3 ms to first display** and **3,698.3 ms to fully drawn** for the single cold launch. The overrun percentiles below describe frames within a single run. A positive value means the deadline was missed.

| Journey | Frame count | p95 frame overrun |
| --- | ---: | ---: |
| Scroll Activity | 99 | 42.2 ms |
| Scroll Inbox | 124 | 63.1 ms |
| Scroll with 50 alerts | 156 | 54.8 ms |
| Open a split | 5 | 77.7 ms |
| Change period | 8 | 250.7 ms |

The burst added 25 distinct drafts from 50 events. The final counts were 275 drafts and 10,000 transactions. Tab switch, Add, Confirm and search also reached their expected UI states. Frame samples alone cannot establish input-to-feedback latency.

**Performance sign-off is pending.** These emulator runs show missed deadlines and do not establish physical phone performance. Repeat the [benchmark procedure](README.md#benchmarks) on a midrange 60 Hz phone and a 120 Hz Galaxy. Record 30 cold launches and ten runs per interaction on each, inspect traces for scroll anchoring and missed-frame clusters, and measure input-to-feedback latency. The roadmap targets are p95 ≤ 1.5 s fully drawn, p95 ≤ 100 ms for feedback and ≥ 99% of frames on time per journey. Repeat with sync when it exists.

Real provider formats, physical device delivery, cross-device deduplication, statement import and persistence across process death remain outside this offline prototype.
