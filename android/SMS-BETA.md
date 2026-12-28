# Personal payment capture · 1.0.2

The [personal APKs](RELEASE.md) keep `dev.expense.tracker.sms` and require signing with the original identity. Version codes 14 through 17 target API 36. See [Phase 5](PHASE5.md) for optional generic Plan notices, quick entry, image and statement sharing and local rule previews. Automatic posting remains disabled. Play publication is deferred. Keep Play Protect and all Android restrictions enabled. If installation or special access is blocked, use manual entry and statements. Never uninstall the earlier build as an upgrade workaround. Uninstalling deletes the local Inbox, keys and unsynced changes.

**Server dependency.** This APK does not update the hosted ledger. The HTTPS Worker needs the mobile sessions, revision checks, ledger features and D1 migrations through [0009](../backend/migrations/0009_capture_requests.sql) from this checkout. Verify those separately before using a real account. Testing here uses only synthetic records.

## Upgrading from an earlier personal build

Check the [Windows signing steps](RELEASE.md) and [Galaxy upgrade checklist](GALAXY.md) first. Keep the earlier installer and signing identity. Install the verified update over the existing app. This version retains Room schema 2, existing queue IDs and the encrypted Inbox. After an upgrade, check any waiting changes and confirm the account and capture settings before approving more payments. A blocked grant leaves manual entry available.

## Choose sources

1. Sign in, set up an account and open **Activity → Inbox → Manage capture**. Both lists start empty for a new account. Existing sessions can retain their choices. Notifications require a separate selection and Android grant.
2. For **App notifications**, choose an app and open **Allow notification access**. Android grants broad access to notifications, including personal content. The listener checks the posting profile and package, ignores grouped summaries, conversations and ongoing items, and processes only selected sources locally. It does not read old notifications or post lock-screen notices.
3. For **Incoming bank SMS**, choose a bank and tap **Allow incoming SMS**. Android can deliver incoming SMS from all senders. The app checks the sender header against your choices. It cannot read your SMS archive or send messages. It joins up to 12 same-sender parts within one system delivery, with an 800-character total limit.
4. Once a source is selected, use its channel switch to stop or restart that channel without losing selections. **Pause capture** stops both. Check grant status, listener connection, selection counts and last capture time here. Use **Manage notification access** or **Manage Android permissions** to revoke Android access. Pausing alone leaves the grants in place.
5. **Clear drafts** removes unapproved items for the current ledger. To erase a rule’s preview history remove that rule in Plan. Approved work, synced payments and the recent decision history stay intact.

## Keep capturing after login expiry

In **Activity → Inbox → Manage capture → Incoming bank SMS**, select HDFC, allow incoming SMS and turn on **Keep SMS capture on while locked or expired**. This optional switch starts off, including on upgrade. With it on, selected bank messages can create encrypted drafts for this account even while the app is biometrically locked or after login expires. App notifications still need an active, unlocked session. Unlock or sign back in to view drafts. Only confirmed payments can sync.

**Pause capture**, the SMS channel switch, bank selection and Android permission still apply. Turn the optional switch off to return to session-only capture. You can also choose **Stop local SMS capture** from the sign-in screen without opening the ledger. Signing out, signing into a different account or receiving a session rejection from the server ends enrollment. Remote revocation cannot reach a disconnected phone. If the session has already expired locally, capture can continue without contacting the server. Stop it on the device to end it immediately.

After expiry, signing back into the same account retains enrolled SMS selections and pause settings. Choose notification sources again. If the phone shuts down during sign-in, check your bank selections and turn local capture back on if needed.

With the updated Worker, new Android logins last up to 30 days from sign-in. Activity does not extend the deadline. The older Worker still issues one-day sessions. The local switch works with either version.

## Check background SMS capture

The tracker can be closed during payment. On a new SMS, Android can start the receiver without opening a screen. The receiver checks the local enrollment or saved session and the selected bank independently of sync recovery. It does not poll for messages. No notification access or network connection is needed for SMS capture.

For Google Pay or Samsung Wallet payments with no visible amount, select the funding bank under **Incoming bank SMS**. HDFC alerts can use [HDFCBK or HDFCBN](https://www.hdfc.bank.in/h-security), including headers such as `AD-HDFCBK-S`. Each new payment with a distinct reference should appear separately in Inbox. Verify the app and payment method yourself.

After a payment, check **Manage capture → Incoming bank SMS**. The encrypted Inbox keeps the time and result of the latest check for a selected bank. A skipped message had no clear, safe payment. A repeat may already be in Inbox or have been handled. If the time never advances, check the login or local enrollment, the SMS channel and Android background delivery. An unchanged time alone cannot identify where delivery stopped. No sender address or message text is retained by this check.

## Review every payment

The parser needs a completed debit or credit and one clear rupee amount before any balance. It rejects recognized OTPs, requests, promotions, failures, redactions and conflicting amounts. Source names and masked digits are hints. Bank headers can be spoofed. Android or the provider may omit details or suppress delivery.

| Candidate source | Notifications | Incoming SMS |
| --- | --- | --- |
| Samsung Pay / Samsung Wallet | Samsung Wallet, including separate UPI and card cases | Use the funding bank |
| Google Pay, PhonePe, Paytm, BHIM | Each selectable separately | Use the funding bank |
| HDFC, SBI, ICICI, Axis | Each selectable separately | Recognized transactional headers |
| SBI Card, Amex | Each selectable separately | Recognized transactional headers |

Open the draft to check the amount, payee and funding account. Check the method independently of the app. Use **Edit** to correct the reference, app or Indian receipt date. Choose a type explicitly for a credit. **Split equally** can assign a share to Asha. For a later receipt choose **Repayment** and the outstanding share. **Ignore** drops the draft. **Match existing** closes it against a loaded payment without modifying that row. For a statement that arrived first, share or classify the original in **Activity → Edit or share**.

Only **Confirm** queues an approved, structured transaction. The original text, system notification key and broadcast extras are never written to the ledger, Inbox, logs or network. The Inbox is encrypted per owner using Android Keystore and AES-GCM. Approved fields enter the ordinary app-private Room queue. Android can retry that queue after reconnection or restart. If a possible copy returns for review, check Activity before trying again. Distinct purchases can have identical amounts.

Reconcile missed alerts manually. No backfill runs on reconnect.

## Local build and device checklist

Load the [Android prerequisites](README.md) and supply a verified HTTPS origin with a trailing slash. The following command sets the personal host. It cannot deploy the required backend.

```powershell
.\gradlew.bat -PincludeSmsBeta=true "-PexpenseServer=https://expenses.shreyasbuilds.dev/" :app:testSmsReleaseUnitTest :app:assembleSmsRelease
```

Sign the unsigned APK with the existing dedicated personal key outside the repository. Keep its password protected. Verify both APKs with `apksigner verify --verbose --print-certs` and compare the signer SHA-256 digests before an upgrade. The Play upload key is separate. Neither standard Play variant has incoming SMS, notification permission or listener access. The synthetic sender and emulator receiver exist only in personalDebug.

On a compatible disposable test setup, check upgrade preservation, Android grants and revocation, denied or restricted access, provider delivery and multipart SMS, biometric lock, background restrictions, restart and offline recovery. Record OS, app version, payment method and result without alert text. Check the [Samsung dinner and physical performance targets](../docs/android-roadmap.md#capture-checks) and [local verification limits](VERIFICATION.md).
