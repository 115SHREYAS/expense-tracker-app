# Android prototype verification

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
