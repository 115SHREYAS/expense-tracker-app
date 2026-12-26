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
        "HDFCBK" to "HDFC", "SBIINB" to "SBI", "SBIPSG" to "SBI",
        "ICICIB" to "ICICI", "AXISBK" to "Axis", "SBICRD" to "SBI Card", "AMEXIN" to "Amex",
    )
    val banks = senders.values.distinct()
    private val header = Regex("""(?:[A-Z]{2}-)?([A-Z]{6})(?:-[ST])?""")
    fun source(address: String): String? =
        header.matchEntire(address.uppercase(Locale.ROOT))?.groupValues?.get(1)?.let(senders::get)

    private val unsafe = Regex("""(?i)\b(?:\w*otp\w*|one[- ]?time|pass(?:word|code)|\w*pin|cvv|code|verify|verification|offer\w*|cashback|reward\w*|requests?|requested|collect\w*|declin\w*|denied|unsuccessful|fail\w*|cancel\w*|pending|processing|blocked|due|expired|rejected|will|scheduled|reminder|initiated|attempt\w*|mandate|never|not(?!\s+(?:you|u|by you)\b))\b""")
    private val directions = Regex("""(?i)\b(debited|paid|sent|spent|withdrawn|credited|received|refunded|reversed)\b""")
    private val currency = Regex("""(?i)(?:₹|\bINR\.?|\bRs\.?)\s*([\d,]+(?:\.\d+)?)(?![\w,]|\.\d)""")
    private val balance = Regex("""(?i)\b(?:(?:avl|avail|available|closing|current|total)\.?\s*)?bal(?:ance)?\b""")
    private val account = Regex("""(?i)\b(?:a/?c|account|card)\s*(?:no\.?|ending(?: in)?)?\s*[:.-]?\s*[x*•]+\s*(\d{4})\b""")
    private val ref = Regex("""(?i)\b(?:ref(?:erence)?(?:\s*(?:no\.?|number))?|UTR|RRN)\s*[:#-]?\s*([A-Z0-9-]{6,32})\b""")
    private val party = Regex("""(?i)\b(to|at|from)\s+([\p{L}][\p{L} &'’-]{0,47}?)(?=\s+(?:via|on|using|ref\w*|UTR|RRN|a/c|card|UPI|txn|not)\b|[.,;]|$)""")
    private val rail = Regex("""(?i)\b(?:IMPS|NEFT|RTGS)\b""")

    fun parse(bank: String, body: String, received: Long): Draft? {
        if (bank !in banks || body.length !in 1..800) return null
        val text = body.replace(Regex("""\s+"""), " ").trim()
        if (unsafe.containsMatchIn(text)) return null
        val verb = directions.findAll(text).singleOrNull()?.value?.lowercase(Locale.ROOT) ?: return null
        val credit = verb in setOf("credited", "received", "refunded", "reversed")
        val payment = text.substring(0, balance.find(text)?.range?.first ?: text.length)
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
            text.contains("card", true) -> Method.Card
            rail.containsMatchIn(text) -> Method.Transfer
            else -> null
        }
        val date = Instant.ofEpochMilli(received).atZone(ZoneId.of("Asia/Kolkata")).toLocalDate()
        return Draft(UUID.randomUUID().toString(), merchant ?: "$bank $verb", amount, credit,
            null, method, null, reference, setOf("$bank SMS"), review = true, hint = hint,
            date = date, receivedAt = received,
            suggestion = "Check the payee, amount and account. The date is when the SMS arrived.")
    }
}
