package dev.expense.tracker.capture

import dev.expense.tracker.data.Method
import dev.expense.tracker.data.paise
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import java.util.UUID

/** Only structured fields leave this parser. A sender header is a filter, never proof of payment. */
internal object BankSms {
    private val senders = mapOf(
        "HDFCBK" to "HDFC", "HDFCBN" to "HDFC", "HDFCCC" to "HDFC",
        "SBIBNK" to "SBI", "SBIINB" to "SBI", "SBIPSG" to "SBI",
        "ICICIB" to "ICICI", "ICICIT" to "ICICI", "AXISBK" to "Axis", "SBICRD" to "SBI Card", "AMEXIN" to "Amex",
    )
    val banks = senders.values.distinct()
    private val header = Regex("""(?:[A-Z]{2}-)?([A-Z]{6})(?:-[ST])?""")
    fun source(address: String): String? =
        header.matchEntire(address.uppercase(Locale.ROOT))?.groupValues?.get(1)?.let(senders::get)

    fun parse(bank: String, body: String, received: Long) =
        if (bank in banks) PaymentAlerts.parse(bank, body, received, sms = true) else null

    // Use only the ordered PDUs of a single system broadcast. Never cache fragments.
    fun multipart(address: String, parts: List<Pair<String?, String?>>, received: Long): Draft? {
        val bank = source(address) ?: return null
        if (parts.size !in 1..12) return null
        val body = StringBuilder()
        for ((sender, part) in parts) {
            if (sender != address || part.isNullOrEmpty() || body.length + part.length > 800) return null
            body.append(part)
        }
        return parse(bank, body.toString(), received)
    }
}

// Candidate package IDs. A package or header never proves that money moved.
internal val packages = mapOf(
    "com.samsung.android.spay" to "Samsung Wallet",
    "com.google.android.apps.nbu.paisa.user" to "Google Pay",
    "com.phonepe.app" to "PhonePe", "net.one97.paytm" to "Paytm", "in.org.npci.upiapp" to "BHIM",
    "com.snapwork.hdfc" to "HDFC", "com.sbi.lotusintouch" to "SBI",
    "com.csam.icici.bank.imobile" to "ICICI", "com.axis.mobile" to "Axis",
    "com.ge.capital.konysbiapp" to "SBI Card", "com.americanexpress.android.acctsvcs.in" to "Amex",
)

internal object PaymentAlerts {
    private val unsafe = Regex("""(?i)\b(?:\w*otp\w*|one[- ]?time|pass(?:word|code)|\w*pin|cvv|code|verify|verification|redacted|hidden|sensitive|private|unlock|masked|voucher\w*|discount\w*|promo\w*|win|won|earn\w*|claim|eligible|save|sale|coupon\w*|bonus|pre[- ]?approved|offer\w*|cashback|reward\w*|requests?|requested|collect\w*|declin\w*|denied|unsuccessful|fail\w*|cancel\w*|pending|processing|blocked|due|expired|rejected|will|scheduled|reminder|initiated|attempt\w*|mandate|never|unable|couldn.t|wasn.t|hasn.t|didn.t|unsent|awaiting|in progress|on hold|not(?!\s+(?:you|u|by you)\b))\b""")
    private val directions = Regex("""(?i)\b(debited|paid|sent|spent|withdrawn|credited|received|refunded|reversed)\b""")
    private val currency = Regex("""(?i)(?:₹|\bINR\.?|\bRs\.?)\s*(\d(?:[\d,]*\d)?(?:\.\d+)?)(?![\w]|[.,]\d)""")
    private val balance = Regex("""(?i)\b(?:(?:avl|avail|available|closing|current|total)\.?\s*)?bal(?:ance)?\b""")
    private val account = Regex("""(?i)\b(?:a/?c|account|card)\s*(?:no\.?|ending(?: in)?)?\s*[:.-]?\s*(?:[x*•]+\s*|ending(?: in)?\s+)(\d{4})\b""")
    private val ref = Regex("""(?i)\b(?:ref(?:erence)?(?:\s*(?:no\.?|number))?|UTR|RRN|UPI (?:txn|transaction) (?:id|no\.?))\s*[:#-]?\s*([A-Z0-9-]{6,32})(?![\w-])""")
    private val party = Regex("""(?i)\b(to|at|from)\s+([\p{L}][\p{L} &'’-]{0,47}?)(?=\s+(?:via|on|using|ref\w*|UTR|RRN|a/c|account|card|UPI|txn|not|with|bal|avl|available)\b|[.,;]|$)""")
    private val rail = Regex("""(?i)\b(?:IMPS|NEFT|RTGS)\b""")

    private val space = Regex("""[\s\u00a0]+""")
    private val hidden = Regex("""(?i)(?:₹|\bINR|\bRs\.?)\s*[x*•]|…|\.\.\.|\uFFFC|[\u200B-\u200F\u202A-\u202E]""")
    private val walletNames = packages.values.toSet() - BankSms.banks
    private fun rejected(text: String) = unsafe.containsMatchIn(text) || hidden.containsMatchIn(text)

    fun notification(provider: String, title: String?, short: String?, big: String?, received: Long): Draft? {
        val source = if (provider == "Samsung Pay") "Samsung Wallet" else provider
        if (source !in packages.values) return null
        val fields = listOfNotNull(title, short, big)
        if (fields.any { it.length > 800 || rejected(it) }) return null
        // Expanded text often repeats the collapsed text. Reject conflicting amounts
        // or directions instead of accepting a convenient field in isolation.
        val body = big?.takeIf { it.isNotBlank() } ?: short.orEmpty()
        val heading = title.orEmpty().trim()
        val text = when {
            heading.isEmpty() || body.contains(heading, true) -> body
            body.isBlank() || heading.contains(body, true) -> heading
            else -> "$heading $body"
        }
        val draft = parse(source, text, received, sms = false) ?: return null
        if (fields.any { field ->
            val payment = field.substringBeforeBalance()
            currency.findAll(payment).any { paise(it.groupValues[1]) != draft.amount } ||
                directions.findAll(payment).any { credit(it.value) != draft.credit }
        }) return null
        return draft
    }

    private fun String.substringBeforeBalance() = substring(0, balance.find(this)?.range?.first ?: length)
    private fun credit(verb: String) = verb.lowercase(Locale.ROOT) in setOf("credited", "received", "refunded", "reversed")

    fun parse(source: String, body: String, received: Long, sms: Boolean): Draft? {
        if (body.length !in 1..800) return null
        val text = body.replace(space, " ").trim()
        if (rejected(text)) return null
        val payment = text.substringBeforeBalance()
        val verb = directions.findAll(text).singleOrNull()?.value?.lowercase(Locale.ROOT) ?: return null
        val credit = credit(verb)
        if (!directions.containsMatchIn(payment)) return null
        val amount = currency.findAll(payment).singleOrNull()?.groupValues?.get(1)?.let(::paise) ?: return null
        if (account.findAll(text).count() > 1 || ref.findAll(text).count() > 1) return null
        val hint = account.find(text)?.groupValues?.get(1)
        val reference = ref.find(text)?.groupValues?.get(1)?.uppercase(Locale.ROOT)
            ?.takeIf { it.first().isLetterOrDigit() && it.any { digit -> digit in '1'..'9' } }
        val merchant = party.findAll(payment).firstOrNull {
            it.groupValues[1].equals("from", true) == credit
        }?.groupValues?.get(2)?.trim()?.takeUnless { it.endsWith(" bank", true) }
        val method = when {
            text.contains("UPI", true) -> Method.UPI
            text.contains("card", true) || text.contains("contactless", true) -> Method.Card
            rail.containsMatchIn(text) -> Method.Transfer
            else -> null
        }
        val suggestion = when {
            text.contains("refund", true) || text.contains("revers", true) -> "Check the original expense before linking this credit."
            text.contains("ATM", true) -> "Check for a transfer to your cash account."
            text.contains("EMI", true) -> "Check principal and interest separately."
            text.contains("card payment", true) || text.contains("card bill", true) -> "Check for a transfer to your card."
            text.contains("salary", true) -> "Verify this possible salary credit."
            method == Method.Transfer -> "Check both accounts for a transfer."
            else -> "Check the payee and funding account. This is the alert date."
        }
        val date = Instant.ofEpochMilli(received).atZone(ZoneId.of("Asia/Kolkata")).toLocalDate()
        val origin = if (sms) "$source SMS" else source
        // Bind a preview to the wording and field order, without retaining the text.
        val formats = if (merchant != null && suggestion.startsWith("Check the payee") && !credit &&
            method != null && hint != null && reference != null) {
            val shape = text.replace(reference, "#", ignoreCase = true).replace(Regex("[0-9]+"), "0")
            val digest = java.security.MessageDigest.getInstance("SHA-256").digest(shape.toByteArray())
            mapOf(origin to java.util.Base64.getEncoder().encodeToString(digest))
        } else null
        return Draft(UUID.randomUUID().toString(), merchant ?: "$source $verb", amount, credit,
            null, method, source.takeIf { it in walletNames }, reference, setOf(origin), formats = formats,
            review = true, hint = hint, date = date, receivedAt = received, suggestion = suggestion)
    }
}
