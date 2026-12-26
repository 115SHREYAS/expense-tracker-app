package dev.expense.tracker.data

private val decimal = Regex("""(?:\d{1,10}|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?""")

fun paise(input: String): Long? {
    val value = input.trim()
    if (!decimal.matches(value)) return null
    val whole = value.substringBefore('.').replace(",", "")
    if (whole.length > 10) return null
    val fraction = value.substringAfter('.', "").padEnd(2, '0')
    return (whole.toLong() * 100 + fraction.toLong()).takeIf { it > 0 }
}

fun money(paise: Long, signed: Boolean = false): String {
    val amount = kotlin.math.abs(paise)
    val whole = (amount / 100).toString()
    val groups = whole.dropLast(3).reversed().chunked(2).joinToString(",").reversed()
    return buildString {
        if (paise < 0) append('−') else if (signed && paise > 0) append('+')
        append('₹')
        if (groups.isNotEmpty()) append(groups).append(',')
        append(whole.takeLast(3))
        if (amount % 100 != 0L) append('.').append((amount % 100).toString().padStart(2, '0'))
    }
}
