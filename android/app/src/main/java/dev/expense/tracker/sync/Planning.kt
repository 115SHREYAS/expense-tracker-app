package dev.expense.tracker.sync

import com.google.gson.JsonObject
import java.time.LocalDate
import java.time.YearMonth

data class ReservedBill(val id: String, val name: String, val due: LocalDate, val amount: Long)

fun JsonObject.reservations() = list("bills").map {
    ReservedBill(it.get("id").asString, it.get("name").asString, LocalDate.parse(it.text("due")),
        it.get("amountPaise").asLong)
}

fun ConnectedBook.billsFor(date: LocalDate) = planning?.reservations().orEmpty().filter {
    date <= asOf && YearMonth.from(it.due) == YearMonth.from(date)
}

suspend fun WorkerApi.matchingPayments(bill: ReservedBill, asOf: LocalDate): List<dev.expense.tracker.data.Entry> {
    val month = YearMonth.from(bill.due)
    if (month.atDay(1) > asOf) return emptyList()
    val query = mapOf("matchAmount" to bill.amount.rupees(), "limit" to "100",
        "startDate" to month.atDay(1).toString(), "endDate" to minOf(asOf, month.atEndOfMonth()).toString())
    return read("transactions", query).asJsonObject.list("transactions").map { it.entry() }
        .filter { it.amount == bill.amount && it.remote?.scheduleId == null &&
            it.remote?.kind in listOf("EXPENSE", "TRANSFER") && YearMonth.from(it.date) == month }
}

suspend fun WorkerApi.previousBudgets(start: LocalDate, day: Int) = read("budgets", mapOf(
    "startDay" to day.toString(), "month" to start.monthValue.toString(), "year" to start.year.toString()
)).asJsonObject.list("budgets").map {
    Budget(it.get("categoryName").asString, it.pa("spent"), it.pa("amount"))
}
