package dev.expense.tracker.capture

import dev.expense.tracker.data.Account
import dev.expense.tracker.data.Method
import dev.expense.tracker.data.paise
import java.util.Locale

/** Deliberately small grammar for synthetic examples. No raw text goes into the book. */
object AlertParser {
    private val providers = setOf("HDFC", "SBI", "Google Pay", "Samsung Pay", "Samsung Wallet", "PhonePe", "Paytm", "BHIM")
    private val ignored = Regex("""(?i)\b(otp|password|offer|cashback|reward|request\w*|collect|fail\w*|declined|pending|processing|redacted|unsuccessful|blocked|due)\b""")
    private val debit = Regex("""(?i)\b(paid|debited|spent|sent)\b""")
    private val credit = Regex("""(?i)\b(received|credited|refunded|reversed)\b""")
    private val currency = Regex("""(?i)(?:₹|\bINR|\bRs\.?)\s*([\d,]+(?:\.\d+)?)(?![\w.,])""")
    private val funding = Regex("""(?i)(?:a/c|account|card)\s*(?:ending\s*)?[x*•]+(\d{4})\b""")
    private val ref = Regex("""(?i)\b(?:ref(?:erence)?|UTR|RRN)\s*[:#-]?\s*([A-Z0-9-]{6,32})\b""")
    private val merchant = Regex("""(?i)\b(?:to|at|from)\s+([\p{L}][\p{L} &'’-]{0,60}?)(?=\s+(?:via|on|using|ref|UTR|RRN|a/c|card)\b|[.,;]|$)""")

    fun parse(id: String, source: String, text: String, sms: Boolean = false): Draft? {
        if (source !in providers || text.length !in 1..320 || ignored.containsMatchIn(text)) return null
        val bank = source == "HDFC" || source == "SBI"
        if (sms && !bank) return null
        val incoming = credit.containsMatchIn(text)
        if (incoming == debit.containsMatchIn(text)) return null
        val amount = currency.findAll(text).singleOrNull()?.groupValues?.get(1)?.let(::paise) ?: return null
        val digits = funding.find(text)?.groupValues?.get(1)
        val account = Account.entries.find { it.digits == digits }
        val method = when {
            text.contains("UPI", true) -> Method.UPI
            text.contains("card", true) || text.contains("contactless", true) -> Method.Card
            else -> null
        }
        val name = merchant.find(text)?.groupValues?.get(1)?.trim() ?: return null
        val reference = ref.find(text)?.groupValues?.get(1)?.uppercase(Locale.ROOT)?.takeIf { it.any(Char::isDigit) }
        val wallet = when {
            bank -> null
            source == "Samsung Pay" -> "Samsung Wallet"
            else -> source
        }
        return Draft(id, name, amount, incoming, account, method, wallet, reference,
            setOf(if (sms) "$source SMS" else source))
    }
}
