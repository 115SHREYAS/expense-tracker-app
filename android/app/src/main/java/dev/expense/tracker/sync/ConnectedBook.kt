package dev.expense.tracker.sync

import com.google.gson.JsonObject
import dev.expense.tracker.Dashboard
import dev.expense.tracker.data.*
import dev.expense.tracker.data.Period
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

data class Option(val id: String, val name: String)
data class Bank(val choice: Option, val balance: Long?, val change: Long, val type: String,
                val opening: Long?, val start: String?, val verified: Verified?,
                val ranges: List<BankRange>, val statements: List<Statement>)
data class Budget(val name: String, val spent: Long, val limit: Long, val id: String = "", val categoryId: String = "",
                  val projected: Long? = null)
data class Due(val title: String, val amount: Long)
data class RemoteRow(
    val revision: Int, val account: String?, val method: String?, val kind: String, val credit: Boolean,
    val personal: Long, val claims: List<Pair<String, Long>>, val editable: Boolean,
    val accountId: String?, val categoryId: String?, val scheduleId: String?, val undo: Boolean,
    val externalBill: String?, val counter: String?, val linked: String?, val splits: List<Pair<String, Long>>,
    val hash: String? = null,
)

data class Receivable(val id: String, val person: String, val remaining: Long, val bill: String)

data class ExpenseGroup(val choice: Option, val members: List<String>)

data class ConnectedBook(
    val board: Dashboard, val accounts: List<Bank>, val categories: List<Option>,
    val people: Map<String, Long>, val friends: List<String>, val budgets: List<Budget>,
    val upcoming: List<Due>, val rows: List<Entry>, val total: Int, val next: Int?,
    val waiting: List<Change>, val filter: Filter,
    val savedFriends: List<Option>, val settlements: List<Settlement>, val forecasts: List<Forecast>,
    val goals: List<Goal>, val asOf: LocalDate,
    val claims: List<Receivable> = emptyList(), val inbox: InboxState = InboxState(),
    val history: List<Entry> = rows, val daily: Long? = null, val pageLoaded: Boolean = true,
    val syncedAt: String? = null, val planning: JsonObject? = null, val totals: JsonObject? = null,
    val groups: List<ExpenseGroup> = emptyList(),
) {
    fun balances(groupId: String?): List<Settlement> {
        if (groupId == null) return settlements
        return settlements.mapNotNull { person ->
            val shares = person.shares.filter { it.groupId == groupId }
            if (shares.isEmpty()) null else Settlement(shares.first().person, shares)
        }
    }

    fun settlementOptions(credit: Boolean, amount: Long): List<Settlement> {
        val names = groups.associate { it.choice.id to it.choice.name }
        return settlements.flatMap { person ->
            val open = person.shares.filter { it.remaining > 0 }
            buildList {
                if (open.size > 1) add(person)
                for ((id, bills) in open.groupBy { it.groupId }) {
                    val name = names[id] ?: continue
                    if (bills.size > 1 && bills.size < open.size) add(Settlement(person.person, bills, name))
                }
                open.forEach { add(Settlement(person.person, listOf(it), names[it.groupId])) }
            }
        }.filter { (it.net > 0) == credit && kotlin.math.abs(it.net) >= amount }
    }

    val startDay get() = planning?.getAsJsonObject("cycle")?.get("startDay")?.asInt ?: 1
    val cycle get() = cycleRange(asOf, startDay)
}

fun cycleStart(date: LocalDate, day: Int, offset: Long = 0): LocalDate {
    require(day in 1..31)
    fun anchor(m: YearMonth) = m.atDay(minOf(day, m.lengthOfMonth()))
    val month = YearMonth.from(date)
    return anchor(month.plusMonths(offset - if (date < anchor(month)) 1 else 0))
}
fun cycleRange(date: LocalDate, day: Int, offset: Long = 0) =
    cycleStart(date, day, offset)..cycleStart(date, day, offset + 1).minusDays(1)

fun Period.range(now: LocalDate, startDay: Int = 1): Pair<LocalDate, LocalDate> = when (this) {
    Period.Month -> cycleStart(now, startDay) to now
    Period.Previous -> cycleStart(now, startDay, -1) to cycleStart(now, startDay).minusDays(1)
    Period.Week -> now.minusDays(6) to now
    Period.Rolling -> now.minusDays(29) to now
    Period.Year -> now.withDayOfYear(1) to now
}

private fun JsonObject.choice() = Option(get("id").asString, get("name").asString)
private fun JsonObject.nameOf(key: String) = get(key)?.takeIf { it.isJsonObject }?.asJsonObject?.text("name")
fun JsonObject.entry(): Entry {
    val treatment = get("kind").asString
    val credit = text("type") == "CREDIT"
    val remote = RemoteRow(
        get("revision").asInt, nameOf("account"), text("paymentMode"), treatment, credit, pa("personalAmount"),
        list("claims").map { it.get("person").asString to it.pa("amount") }, !get("isSplit").asBoolean,
        text("accountId"), text("categoryId"), text("scheduleId"), text("previousKind") != null,
        text("externalBill"), nameOf("counter"), get("linked")?.takeIf { it.isJsonObject }?.asJsonObject?.text("description"),
        list("splits").map { it.nameOf("category").orEmpty() to it.pa("amount") }, text("hash"),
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
    val planning = ledger.getAsJsonObject("planning")
    val startDay = planning?.getAsJsonObject("cycle")?.get("startDay")?.asInt ?: 1
    val (first, last) = period.range(LocalDate.parse(home.get("today").asString), startDay)
    val firstMonth = YearMonth.from(cycleStart(first, startDay))
    val yearly = period == Period.Year
    fun slot(day: LocalDate) = if (yearly) java.time.temporal.ChronoUnit.MONTHS.between(firstMonth, YearMonth.from(cycleStart(day, startDay))).toInt() else (day.toEpochDay() - first.toEpochDay()).toInt()
    val trend = LongArray(slot(last) + 1)
    for (day in overview.list("days")) trend[slot(LocalDate.parse(day.text("date")))] += day.pa("amount")
    val ticks = List(minOf(4, trend.size)) {
        val index = it * trend.lastIndex.toLong() / maxOf(1, minOf(3, trend.lastIndex))
        if (yearly) firstMonth.plusMonths(index).format(monthLabel) else first.plusDays(index).format(dayLabel)
    }
    val summary = Summary(totals.pa("totalExpense"), totals.pa("totalIncome"), totals.pa("bankChange"),
        ledger.pa("toCollect"), trend.toList(), ticks,
        overview.list("categories").groupBy { it.text("categoryName").orEmpty() }.mapValues { (_, items) -> items.sumOf { it.pa("total") } },
        overview.list("recent").map { it.entry() })
    val accounts = ledger.list("accounts").map {
        Bank(it.choice(), it.text("balance")?.let { _ -> it.pa("balance") }, it.pa("change"), it.get("type").asString,
            it.text("opening")?.let { _ -> it.pa("opening") }, it.text("openedOn")?.take(10),
            it.get("verified")?.takeIf { v -> v.isJsonObject }?.asJsonObject?.let { v ->
                Verified(v.text("date")!!, v.pa("balance"), v.get("stale").asBoolean)
            }, it.list("ranges").map { r -> BankRange(r.text("source")!!, r.text("firstDay")!!,
                r.text("lastDay")!!, r.pa("opening"), r.pa("balance")) },
            it.list("statements").map { s -> Statement(s.text("closing")!!, s.text("due")!!, s.pa("total"),
                s.pa("minimum"), s.pa("paid"), s.pa("remaining"), s.pa("outstanding")) })
    }
    val people = ledger.list("claims").groupBy { it.get("person").asString }.mapValues { (_, claims) ->
        claims.sumOf { if (it.get("receivable").asBoolean) it.pa("remaining") else -it.pa("remaining") }
    }
    val budgets = home.getAsJsonObject("budgets").list("budgets").map {
        Budget(it.get("categoryName").asString, it.pa("spent"), it.pa("amount"), it.text("id").orEmpty(), it.text("categoryId").orEmpty(),
            it.text("projectedPaise")?.toLong())
    }
    val upcoming = ledger.list("schedules").filter { it.text("next") != null }.sortedBy { it.text("next") }.map {
        val due = LocalDate.parse(it.get("next").asString.take(10)).format(dayLabel)
        Due("${it.text("name") ?: it.text("description") ?: "Payment"} due $due", it.pa("amount"))
    }
    val obligations = ledger.list("claims").filter { it.text("id") != null }.map {
        Obligation(it.text("id")!!, it.text("person")!!, it.text("bill").orEmpty(), it.pa("remaining"),
            it.get("receivable").asBoolean, it.text("date").orEmpty().take(10),
            it.list("receipts").map { r -> Option(r.text("id")!!, money(r.pa("amount"))) },
            it.text("groupId"), it.text("billId"))
    }
    val settlements = obligations.groupBy { personKey(it.person) }.values.map { Settlement(it.first().person, it) }
    val forecasts = ledger.list("schedules").map {
        Forecast(it.choice(), it.text("start")!!.take(10), it.text("months")?.toInt(), it.pa("amount"), it.text("next")?.take(10))
    }
    val goals = home.list("goals").map {
        Goal(it.choice(), it.pa("savedAmount"), it.pa("targetAmount"), it.text("targetDate"), it.text("color")!!)
    }
    val pages = records.filter { it.key == filter.key }.map { json(it.json) }
    val rows = pages.flatMap { it.list("transactions") }.distinctBy { it.text("id") }.map { it.entry() }
    val total = pages.firstOrNull()?.get("total")?.asInt ?: 0
    return ConnectedBook(Dashboard(period, summary, emptyMap()), accounts, home.list("categories").map { it.choice() },
        people, ledger.list("friends").map { it.get("name").asString }, budgets, upcoming, rows, total,
        (pages.size + 1).takeIf { pages.size < (pages.lastOrNull()?.get("totalPages")?.asInt ?: 0) }, changes, filter,
        ledger.list("friends").map { it.choice() }, settlements, forecasts, goals, LocalDate.parse(home.text("today")),
        ledger.list("claims").filter { it.text("id") != null && it.get("receivable").asBoolean && it.pa("remaining") > 0 }
            .map { Receivable(it.get("id").asString, it.get("person").asString, it.pa("remaining"), it.text("bill").orEmpty()) },
        history = if (filter.params.isEmpty()) rows else records.filter { it.key == Filter().key }
            .flatMap { json(it.json).list("transactions") }.map { it.entry() },
        groups = ledger.list("groups").map { group ->
            ExpenseGroup(group.choice(), group.getAsJsonArray("members").map { it.asString })
        },
        planning = planning, totals = pages.firstOrNull()?.getAsJsonObject("totals"),
        pageLoaded = pages.isNotEmpty(), syncedAt = home.text("syncedAt")?.replace('T', ' '),
        daily = if (period == Period.Previous) null else overview.list("days")
            .filter { it.text("date") == last.toString() }.sumOf { it.pa("amount") })
}
