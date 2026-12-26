package dev.expense.tracker.data

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

val today: LocalDate = LocalDate.of(2026, 11, 30)
private val dateFormat = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)

enum class Account(val label: String, val digits: String, val opening: Long) {
    Bank("HDFC ••4321", "4321", 5234000),
    Savings("SBI ••7890", "7890", 12345678),
    Card("Visa ••9012", "9012", 0)
}

enum class Method { UPI, Card, Transfer }
enum class Kind { Expense, Income, Repayment, Refund }
val categories = listOf("Food & dining", "Groceries", "Transport", "Shopping", "Home", "Other")
val budgets = mapOf("Food & dining" to 500000L, "Groceries" to 450000L, "Transport" to 250000L)

data class Entry(
    val id: String,
    val merchant: String,
    val amount: Long,
    val category: String,
    val kind: Kind = Kind.Expense,
    val account: Account = Account.Bank,
    val method: Method = Method.UPI,
    val app: String? = null,
    val split: Boolean = false,
    val date: LocalDate = today,
    val reference: String? = null,
    val remote: dev.expense.tracker.sync.RemoteRow? = null,
) {
    init {
        require(amount > 0 && merchant.isNotBlank())
        require(!split || kind == Kind.Expense)
    }
    val spend = when (kind) {
        Kind.Expense -> if (split) amount - amount / 2 else amount
        Kind.Refund -> -amount
        else -> 0L
    }
    val flow = if (kind == Kind.Expense) -amount else amount
    val owed = if (split) amount / 2 else if (kind == Kind.Repayment) -amount else 0L
    val day: String get() = date.format(dateFormat)
    val label: String get() = if (kind == Kind.Expense) category else kind.name
}

enum class Period(val label: String, val start: LocalDate, val end: LocalDate = today) {
    Month("This month", today.withDayOfMonth(1)),
    Previous("Previous month", today.minusMonths(1).withDayOfMonth(1), today.withDayOfMonth(1).minusDays(1)),
    Week("Last 7 days", today.minusDays(6)),
    Rolling("Last 30 days", today.minusDays(29)),
    Year("Year to date", today.withDayOfYear(1))
}

data class Summary(
    val spending: Long,
    val income: Long,
    val bank: Long,
    val owed: Long,
    val trend: List<Long>,
    val ticks: List<String>,
    val byCategory: Map<String, Long>,
    val recent: List<Entry>,
)

fun List<Entry>.summary(period: Period): Summary {
    val monthly = period == Period.Year
    val n = if (monthly) today.monthValue else (period.end.toEpochDay() - period.start.toEpochDay()).toInt() + 1
    val trend = LongArray(n)
    var owed = 0L
    var bank = 0L
    var income = 0L
    val totals = mutableMapOf<String, Long>()
    val recent = mutableListOf<Entry>()
    for (entry in this) {
        owed += entry.owed
        if (entry.date !in period.start..period.end) continue
        if (recent.size < 4) recent.add(entry)
        if (entry.account != Account.Card) bank += entry.flow
        if (entry.kind == Kind.Income) income += entry.amount
        val slot = if (monthly) entry.date.monthValue - 1 else (entry.date.toEpochDay() - period.start.toEpochDay()).toInt()
        trend[slot] += entry.spend
        totals[entry.category] = totals.getOrDefault(entry.category, 0L) + entry.spend
    }
    val ticks = List(4) {
        val offset = it * (n - 1L) / 3
        if (monthly) period.start.plusMonths(offset).month.name.take(3).lowercase().replaceFirstChar(Char::uppercase)
        else period.start.plusDays(offset).format(dateFormat)
    }
    return Summary(trend.sum(), income, bank, owed, trend.toList(), ticks, totals, recent)
}
