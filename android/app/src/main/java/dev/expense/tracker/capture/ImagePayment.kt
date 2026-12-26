package dev.expense.tracker.capture

import dev.expense.tracker.data.Method
import dev.expense.tracker.data.paise
import java.time.LocalDate
import java.util.UUID

private val rejected = Regex("""(?i)\b(?:otp|pin|cvv|password|failed|unsuccessful|declined|pending|processing|cancelled|request|collect|verification|reversed|not paid|refund|rejected|scheduled)\b""")
private val price = Regex("""(?i)^(?:(?:grand total|total(?: amount)?|amount paid|paid|received|sent|amount)\s*[:=-]?\s*(?:₹|INR|Rs\.?)?|(?:₹|INR|Rs\.?))\s*([0-9,]+(?:\.\d{1,2})?)$""")
private val party = Regex("""(?i)^(?:paid to|sent to|to|received from|from|merchant)[: ]+([\p{L}][\p{L} .&'-]{1,59})$""")
private val reference = Regex("""(?i)^(?:UPI (?:transaction|txn) ID|UTR|RRN|Ref(?:erence)?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{5,31})$""")

fun imagePayment(text: String, day: LocalDate, time: Long): Draft? {
    if (text.length !in 1..16000 || rejected.containsMatchIn(text)) return null
    val lines = text.lines().map(String::trim).filter(String::isNotEmpty)
    val values = lines.mapNotNull { price.matchEntire(it)?.groupValues?.get(1)?.let(::paise) }.distinct()
    val amount = values.singleOrNull() ?: return null
    val credit = Regex("""(?i)\b(received|credited)\b""").containsMatchIn(text)
    if (credit && Regex("""(?i)\b(paid|sent|debited)\b""").containsMatchIn(text)) return null
    val merchant = lines.mapNotNull { party.matchEntire(it)?.groupValues?.get(1) }.distinct().singleOrNull()
        ?: lines.firstOrNull()?.takeIf { it.matches(Regex("""[\p{L}][\p{L} .&'-]{1,49}""")) &&
            !Regex("""(?i)payment|paid|sent|received|successful|receipt|invoice|upi|bank|balance""").containsMatchIn(it) }
    val ref = lines.mapNotNull { reference.matchEntire(it)?.groupValues?.get(1)?.uppercase() }
        .distinct().singleOrNull()?.takeIf { it.any { c -> c in '1'..'9' } }
    return Draft(UUID.randomUUID().toString(), merchant.orEmpty(), amount, credit, null,
        if (text.contains("UPI", true)) Method.UPI else null, null, ref, setOf("Image"),
        review = true, date = day, receivedAt = time,
        suggestion = "Image suggestion · Check direction, merchant and amount. Replace today’s date if needed.")
}
