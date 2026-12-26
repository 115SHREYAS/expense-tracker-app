package dev.expense.tracker.sync

import com.google.gson.JsonObject
import dev.expense.tracker.Dashboard
import dev.expense.tracker.data.*
import dev.expense.tracker.data.Period
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

data class Option(val id: String, val name: String)
data class Bank(val choice: Option, val balance: Long?, val change: Long, val type: String)
data class Budget(val name: String, val spent: Long, val limit: Long)
data class Due(val title: String, val amount: Long)
data class RemoteRow(
    val revision: Int, val account: String?, val method: String?, val kind: String, val credit: Boolean,
    val personal: Long, val claims: List<Pair<String, Long>>, val editable: Boolean,
)

data class Receivable(val id: String, val person: String, val remaining: Long, val bill: String)

data class ConnectedBook(
    val board: Dashboard, val accounts: List<Bank>, val categories: List<Option>,
    val people: Map<String, Long>, val friends: List<String>, val budgets: List<Budget>,
    val upcoming: List<Due>, val rows: List<Entry>, val total: Int, val next: Int?,
    val waiting: List<Change>, val filter: Filter,
    val claims: List<Receivable> = emptyList(), val inbox: InboxState = InboxState(),
)

fun Period.range(now: LocalDate): Pair<LocalDate, LocalDate> = when (this) {
    Period.Month -> now.withDayOfMonth(1) to now
    Period.Previous -> now.minusMonths(1).withDayOfMonth(1) to now.withDayOfMonth(1).minusDays(1)
    Period.Week -> now.minusDays(6) to now
    Period.Rolling -> now.minusDays(29) to now
    Period.Year -> now.withDayOfYear(1) to now
}

private fun JsonObject.choice() = Option(get("id").asString, get("name").asString)
private fun JsonObject.nameOf(key: String) = get(key)?.takeIf { it.isJsonObject }?.asJsonObject?.text("name")
private fun JsonObject.entry(): Entry {
    val treatment = get("kind").asString
    val credit = text("type") == "CREDIT"
    val remote = RemoteRow(
        get("revision").asInt, nameOf("account"), text("paymentMode"), treatment, credit, pa("personalAmount"),
        list("claims").map { it.get("person").asString to it.pa("amount") }, !get("isSplit").asBoolean,
    )
    val category = when (treatment) {
        "EXPENSE", "REFUND", "FRIEND" -> nameOf("category") ?: if (remote.editable) "Uncategorized" else "Multiple categories"
        "REVIEW" -> "Needs review"
        else -> treatment.lowercase().replaceFirstChar(Char::uppercase)
    }
    return Entry(get("id").asString, text("description")?.ifBlank { null } ?: category, pa("amount"), category,
        if (credit) Kind.Income else Kind.Expense, app = text("app"), reference = text("reference"),
        date = LocalDate.parse(get("date").asString.take(10)), remote = remote)
}

private val dayLabel = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH)
private val monthLabel = DateTimeFormatter.ofPattern("MMM", Locale.ENGLISH)

fun connectedBook(records: List<Cache>, changes: List<Change>, filter: Filter): ConnectedBook? {
    val home = records.find { it.key == "home" }?.let { json(it.json) } ?: return null
    val ledger = home.getAsJsonObject("ledger")
    val overview = home.getAsJsonObject("overview")
    val totals = overview.getAsJsonObject("summary")
    val period = Period.valueOf(home.get("period").asString)
    val (first, last) = period.range(LocalDate.parse(home.get("today").asString))
    val yearly = period == Period.Year
    fun slot(day: LocalDate) = if (yearly) day.monthValue - 1 else (day.toEpochDay() - first.toEpochDay()).toInt()
    val trend = LongArray(slot(last) + 1)
    for (day in overview.list("days")) trend[slot(LocalDate.parse(day.text("date")))] += day.pa("amount")
    val ticks = List(minOf(4, trend.size)) {
        val index = it * trend.lastIndex.toLong() / maxOf(1, minOf(3, trend.lastIndex))
        if (yearly) first.plusMonths(index).format(monthLabel) else first.plusDays(index).format(dayLabel)
    }
    val summary = Summary(totals.pa("totalExpense"), totals.pa("totalIncome"), totals.pa("bankChange"),
        ledger.pa("toCollect"), trend.toList(), ticks, emptyMap(), overview.list("recent").map { it.entry() })
    val accounts = ledger.list("accounts").map {
        Bank(it.choice(), it.text("balance")?.let { _ -> it.pa("balance") }, it.pa("change"), it.get("type").asString)
    }
    val people = ledger.list("claims").groupBy { it.get("person").asString }.mapValues { (_, claims) ->
        claims.sumOf { if (it.get("receivable").asBoolean) it.pa("remaining") else -it.pa("remaining") }
    }
    val budgets = home.getAsJsonObject("budgets").list("budgets").map {
        Budget(it.get("categoryName").asString, it.pa("spent"), it.pa("amount"))
    }
    val upcoming = ledger.list("schedules").filter { it.text("next") != null }.sortedBy { it.text("next") }.map {
        val due = LocalDate.parse(it.get("next").asString.take(10)).format(dayLabel)
        Due("${it.text("name") ?: it.text("description") ?: "Payment"} due $due", it.pa("amount"))
    }
    val pages = records.filter { it.key == filter.key }.map { json(it.json) }
    val rows = pages.flatMap { it.list("transactions") }.distinctBy { it.text("id") }.map { it.entry() }
    val total = pages.firstOrNull()?.get("total")?.asInt ?: 0
    return ConnectedBook(Dashboard(period, summary, emptyMap()), accounts, home.list("categories").map { it.choice() },
        people, ledger.list("friends").map { it.get("name").asString }, budgets, upcoming, rows, total,
        (pages.size + 1).takeIf { pages.size < (pages.lastOrNull()?.get("totalPages")?.asInt ?: 0) }, changes, filter,
        ledger.list("claims").filter { it.text("id") != null && it.get("receivable").asBoolean && it.pa("remaining") > 0 }
            .map { Receivable(it.get("id").asString, it.get("person").asString, it.pa("remaining"), it.text("description").orEmpty()) })
}
