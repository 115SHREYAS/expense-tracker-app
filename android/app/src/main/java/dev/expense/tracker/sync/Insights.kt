package dev.expense.tracker.sync

import dev.expense.tracker.data.Entry
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.YearMonth

data class Tips(val category: String?, val friends: List<String>, val repayment: Receivable?)

fun ConnectedBook.tips(name: String, amount: Long?): Tips {
    val key = personKey(name)
    val previous = history.filter { it.remote?.kind == "EXPENSE" && personKey(it.merchant) == key }
    val category = inbox.corrections[key] ?: previous.maxByOrNull { it.date }
        ?.remote?.categoryId
    val friends = previous.flatMap { it.remote!!.claims.map { claim -> claim.first } }
        .distinctBy(::personKey).filterNot { ',' in it }.take(3)
    val possible = claims.filter { amount != null && it.remaining >= amount }
    val repayment = possible.filter { personKey(it.person) == key }.singleOrNull()
        ?: possible.singleOrNull { it.remaining == amount }
    return Tips(categories.find { it.id == category }?.name, friends, repayment)
}

fun InboxState.correct(merchant: String, category: String?): InboxState {
    val key = personKey(merchant)
    val other = corrections - key
    val next = if (category == null) other else other + (key to category)
    return copy(corrections = next.toList().takeLast(256).toMap())
}

data class RepeatBill(val name: String, val amount: Long, val next: LocalDate, val fixed: Boolean)

fun repeats(rows: List<Entry>, known: List<Forecast>): List<RepeatBill> =
    rows.filter { it.remote?.kind == "EXPENSE" && it.remote.scheduleId == null }
        .groupBy { personKey(it.merchant) to it.remote?.accountId }.mapNotNull { (key, group) ->
            if (known.any { personKey(it.choice.name) == key.first }) return@mapNotNull null
            val sorted = group.sortedByDescending { it.date }
            val last = sorted.first()
            val prior = sorted.getOrNull(1) ?: return@mapNotNull null
            if (YearMonth.from(prior.date).plusMonths(1) != YearMonth.from(last.date) ||
                kotlin.math.abs(prior.date.dayOfMonth - last.date.dayOfMonth) > 4) return@mapNotNull null
            RepeatBill(last.merchant, last.amount, last.date.plusMonths(1), last.amount == prior.amount)
        }

data class Reminders(
    val budget: Int = 0, val unusual: Long = 0, val leadDays: Int = -1, val digest: Int = -1,
    val quietStart: Int = 22, val quietEnd: Int = 8, val notify: Boolean = false,
) {
    fun quiet(hour: Int) = if (quietStart <= quietEnd) hour in quietStart until quietEnd
        else hour >= quietStart || hour < quietEnd
}

data class Reminder(val key: String, val title: String, val amount: Long)

fun reminders(settings: Reminders, now: LocalDateTime, snapshot: LocalDate, budgets: List<Budget>,
              forecasts: List<Forecast>, rows: List<Entry>, daily: Long?, startDay: Int = 1): List<Reminder> = buildList {
    val day = now.toLocalDate()
    val month = YearMonth.from(cycleStart(day, startDay))
    if (settings.budget > 0 && snapshot in cycleRange(day, startDay)) budgets.forEach {
        if (it.limit > 0 && it.spent >= (it.limit * settings.budget + 99) / 100)
            add(Reminder("budget/$month/${it.id}", "${it.name} · ≥${settings.budget}% spent", it.spent))
    }
    if (settings.leadDays >= 0) forecasts.forEach {
        val due = it.next?.let(LocalDate::parse) ?: return@forEach
        if (due in day..day.plusDays(settings.leadDays.toLong()))
            add(Reminder("due/${it.choice.id}/$due", "${if (it.months == null) "Bill" else "EMI"} · ${it.choice.name} · $due", it.amount))
    }
    if (day == snapshot) {
        if (settings.unusual > 0) rows.filter {
            it.date == day && it.remote?.kind == "EXPENSE" && it.amount >= settings.unusual
        }.forEach { add(Reminder("large/${it.id}", "Large payment · ${it.merchant}", it.amount)) }
        if (settings.digest in 0..now.hour && daily != null)
            add(Reminder("digest/$day", "Your spending today · $day", daily))
    }
}

fun ConnectedBook.remindersAt(now: LocalDateTime) =
    reminders(inbox.reminders, now, asOf, budgets, forecasts, history, daily, startDay)
