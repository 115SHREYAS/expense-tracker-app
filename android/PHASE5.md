# Phase 5 · local Android guide

Use test accounts and the loopback Worker. No hosted changes are included. Personal capture still needs the compatible Worker and D1 through 0009.

## 0.5.0 · Suggestions and reminders (code 9)

In Add or Review, type a merchant. Tap a suggested category to use it. The phone remembers up to 256 successful category corrections per ledger in encrypted Inbox storage. Otherwise it looks for a recent expense with that name. Turn on equal splitting to see previous companions. A credit can offer a matching outstanding share. Verify the person, amount and account before confirming.

Plan suggests a monthly bill from consecutive months at the same merchant and account, within four calendar days of the prior day of month. A fixed price suggests a subscription. Open the forecast to change or discard it. Suggestions and large-payment alerts use unfiltered cached Activity, initially 50 rows. Load more to widen the sample. These are hints and can miss payments.

In Plan → Reminders and digest, choose a monthly budget percentage, a large-payment threshold, a lead time for bills and EMIs and a digest hour. All start off. The digest uses today's synced personal spending including splits and refunds. Switch away from Previous month to see it. Check the snapshot date, especially offline. Forecasts are estimates. No reminder moves money.

Play shows reminders in Plan. In personalDebug and smsRelease, separately allow phone notices and save. WorkManager checks cached data approximately every 30 minutes. The generic notice opens Plan. Quiet hours and dates use Asia/Kolkata, with equal hours meaning no quiet period. Notices are suppressed during quiet hours and while the biometric session is locked. Recent event keys suppress repeats. Android can defer work or block notifications. Signing out stops notices and a new session needs fresh opt-in. SMS and listener choices remain separate.

## 0.5.1 · Quick entry (code 10)

Place **+ Add expense** from the launcher’s widget picker or drag the tile into Android Quick Settings. Both open the ordinary Add flow after sign-in or unlock. A ledger with no accounts opens setup first. Neither shortcut shows ledger data or replaces an open editor.

In Add → Voice entry, read the speech-provider notice before choosing Start speaking. Try “600 rupees at City Cafe”. The Android speech activity gets no payment context and is asked to prefer offline recognition. A provider may still use the network. No microphone permission is requested by Expense Tracker. Use the keyboard for unavailable recognition, cancellation, unsupported phrasing or interruptions such as biometric relock. Tap the suggestion to apply it, check the funding account and save explicitly. The tracker keeps no recording or transcript. Spoken expenses use the same server duplicate checks as captures.

## 0.5.2 · Receipts, payment images and statements (code 11)

With the connected ledger unlocked, share a single image, CSV or Excel workbook to Expense Tracker, or start in Activity. If the session is locked, unlock first and share again. Use the picker when a sender omits the read grant or supplies an unsupported type. Temporary access may expire. No broad storage permission or permanent file access is requested.

Choose **Receipt or screenshot → Read image**. Use an upright PNG, JPEG or WebP up to 10 MB and 48 megapixels. The bundled Latin OCR model runs on device. The parser looks for one distinct labelled total or currency amount. Check direction, amount, merchant and optional reference, then save the suggestion to Inbox. In Inbox review the payment date (today in India initially), funding account and method, match a copy, ignore or confirm. Only confirmed payment fields enter the sync queue. No original image or OCR transcript is saved by the tracker. Check screenshots for misleading balances, omitted text and recognition errors. Use manual entry for unreadable or ambiguous totals.

For a shared statement choose the actual source and funding account. The existing packaged parser reads the file locally. Preview sends structured rows to staging. Review counts and samples before confirming. The original workbook and password stay out of the queue.

## 0.5.3 · Rule previews (code 12)

**Automatic posting is unavailable in every build.** No preview invokes a ledger write. Synthetic results cannot qualify an account. Continue approving or matching payments in Inbox.

1. On a personal build, choose capture sources in Inbox first. From Plan → Rule previews, pick a complete new debit and verify its account. An example binds one source and merchant to the method, exact paise, masked suffix and a one-way fingerprint of the alert format. It cannot authenticate the sender. Older alerts without a format, credits, images and special treatments are ineligible.
2. Check each Inbox payment. A unique compatible preview can suggest a funding account. A conflicting, changed, weak or unmatched alert needs manual review. Multiple sources are tracked independently. Pause or resume resets that trial. Remove and recreate to change its terms. Up to 24 trials and the latest 512 observations per trial stay in encrypted local storage.
3. For the same account choose Activity → Import statement, specify the format and file, then **Compare rule previews**. Enter the complete statement dates in IST and choose **Compare without importing**. The comparison parses the statement locally and fetches confirmed expenses across the period, up to 10,000 Activity rows. It does not stage the file. Normal Preview import is a separate action. Check the report again after new activity or other device edits.
4. Read each source’s counts in Plan. A preview needs a reliable reference, one corresponding confirmed expense and one statement debit, consistent account and amount, and matching ledger merchant. Repeated references, divergent amounts or accounts, possible false merges, missing previews and unverified proposals need investigation. Misses use exact normalized merchant names. Bank aliases, partial files, missing references and date shifts can distort counts. Date coverage is conservative and cannot prove completeness. A full cycle requires independent real-world validation.
5. For an unchanged, unshared expense created by a matching approval, expand the original in Activity → **Undo rule payment**. Moving the payment to Pending removes its effect after sync and keeps it available for review. This uses the original revision. Existing statement matches, another request’s payment, changed rows and linked shares do not qualify. Undo depends on the local preview history. Use ordinary Activity editing for other corrections.
