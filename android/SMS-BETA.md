# Bank SMS beta · 0.4.1

Phase 3 covers capture. Phase 4 supplies the connected ledger. SMS access, distribution and physical testing are separate from the emulator results. The SMS release is a candidate for review. No Play approval, install link or production backend rollout is implied by a successful build.

## Install through a Play internal test

1. Keep Play Protect enabled. [Google explains the installation block](https://developers.google.com/android/play-protect/warning-dev-guidance) for some downloads that declare incoming SMS or notification access. If the warning is different, check its exact text before proceeding.
2. [Register for Play Console](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) and complete the requested identity and device checks. Google lists a US$25 one-time registration fee. The account owner must do this.
3. Verify the HTTPS server has the mobile login, ledger, deduplication and revision endpoints from this checkout, with the corresponding D1 migrations. Test with a dedicated synthetic review account. The bundle cannot update a server. Do not authorize financial data entry until these checks pass.
4. Create an app for `dev.expense.tracker.sms`. Prepare a privacy policy and the applicable app content, financial features, data safety, reviewer access and deletion details. Explain exactly how incoming transaction SMS helps users track their budget. Include a short review video showing the disclosure, bank selection, permission prompt, draft confirmation and pause controls using synthetic data.
5. Use Play App Signing and upload the signed **AAB** to **Testing → Internal testing**. A bundle is an upload artifact. Opening it on a phone will not install it. Complete the [permissions declaration](https://support.google.com/googleplay/android-developer/answer/9214102?hl=en) when prompted. Internal testing can also require review. Google lists [SMS-based money management](https://support.google.com/googleplay/android-developer/answer/10208820?hl=en) as a possible exception. Eligibility and approval are Google's decision. If declined, retain manual entry and imports in the permission-free build.
6. Add your Google account to the tester list, publish the test when allowed, then open the [tester opt-in link](https://support.google.com/googleplay/android-developer/answer/9845334?hl=en) on the phone signed into that account. Join the test and install from Google Play.

## How capture works

Sign in, open **Activity → Inbox → Manage SMS**, select one or more banks and tap **Allow incoming SMS**. Without permission and a selected source, no draft is captured. Pause or clear drafts there. Revoke SMS permission in Android app settings at any time.

- Android delivers new SMS from all senders. The protected receiver checks the sender against selected bank headers. It does not query history, send SMS or listen to app notifications. Headers can be spoofed. Check against your bank before confirming.
- Candidate senders are HDFC, SBI, ICICI, Axis, SBI Card and Amex. Actual carrier headers and bank wording still need verification. This version needs a recognized transaction verb and one clearly labelled rupee amount before any balance. It can miss unfamiliar wording or messages without a currency symbol. It uses receipt date in India. Confirm the date, payee, account, payment method and reference.
- Parsing runs on the phone. The app discards the body and keeps structured drafts in an encrypted Inbox. Only explicit confirmation queues a ledger entry. Ignoring a draft leaves the ledger unchanged. Check for a match before confirming a payment already entered or imported.
- Signing out, session expiry, pausing, revocation and a locked biometric session prevent capture. Missed messages are not backfilled. A new sign-in requires fresh source selection. Use manual entry or a statement to reconcile gaps.

## Build locally

Use the [Android prerequisites](README.md) and a verified HTTPS origin with a trailing slash. From the Android directory in PowerShell, after loading the project's Android tools, run

```powershell
gradle -PincludeSmsBeta=true "-PexpenseServer=https://ledger.example.test/" :app:assembleSmsRelease :app:bundleSmsRelease
```

Replace the test origin before distribution. Ordinary builds exclude this flavor. Its target is [API 36](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en). The standard play and personal releases stay free of SMS and notification access. After assembling those variants and the benchmark too, run `python -B tools/check_manifests.py --apks --sms`.

Use the existing Play upload key for an established listing. For a new Windows setup only, [Sign-SmsBundle.ps1](tools/Sign-SmsBundle.ps1) accepts `-KeyDirectory` and an unused `-OutputBundle` path. Add `-InitializeUploadKey` once for a new, private key directory outside the checkout. Subsequent uploads must reuse the key. The helper stores a PKCS12 upload key and a DPAPI-protected password tied to the current Windows user and machine. Keep a secure independent backup before relying on the key. Never distribute the key folder or commit credentials.
