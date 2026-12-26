package dev.expense.tracker

import dev.expense.tracker.sync.*
import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Test

class InsightsTest {
    private val day = LocalDate.parse("2026-12-26")
    private val book = connectedBook(listOf(
        Cache("u", "home", 0, """{"period":"Month","today":"$day","ledger":{"claims":[
          {"id":"a","person":"Asha","remaining":100,"receivable":true}]},
          "categories":[{"id":"food","name":"Food"}],"overview":{"summary":{},"days":[{"date":"$day","amount":30.01}]},"budgets":{}}"""),
        Cache("u", "{}", 1, """{"transactions":[{"id":"b","revision":1,"description":"Cafe","kind":"EXPENSE",
          "type":"DEBIT","date":"$day","isSplit":false,"amount":60.01},
          {"id":"a","revision":2,"description":"Cafe","kind":"EXPENSE","categoryId":"food",
          "claims":[{"person":"Asha","amount":30}],"type":"DEBIT","date":"2026-11-27","isSplit":false,"amount":60.01}]}""")
    ), emptyList(), Filter())!!

    @Test fun correctionsSharesAndMonthlyPatterns() {
        val learned = book.inbox.correct("Cafe", "food")
        assertTrue(learned.correct(" CAFE ", null).corrections.isEmpty())
        val tips = book.copy(inbox = learned).tips(" CAFE ", 10000)
        assertEquals("Food", tips.category)
        assertEquals(listOf("Asha"), tips.friends)
        assertEquals("a", tips.repayment?.id)
        assertNull(book.tips("Other", 9999).repayment)
        assertEquals("a", book.tips("asha", 9999).repayment?.id)
        val bill = repeats(book.history, emptyList()).single()
        assertTrue(bill.fixed)
        assertEquals(day.plusMonths(1), bill.next)
        assertFalse(repeats(listOf(book.rows.first(), book.rows.last().copy(amount = 30)), emptyList()).single().fixed)
    }

    @Test fun boundaryPaiseDigestQuietHoursAndConsent() {
        val prefs = Reminders(80, 6001, 2, 18, notify = true)
        val plan = book.copy(budgets = listOf(Budget("Food", 80, 100), Budget("Fuel", 80, 101)),
            forecasts = listOf(Forecast(Option("x", "Car"), "$day", 12, 900, "2026-12-28")),
            inbox = InboxState(reminders = prefs))
        assertTrue(book.remindersAt(day.atTime(20, 0)).isEmpty())
        val found = plan.remindersAt(day.atTime(18, 0))
        assertEquals(listOf(80L, 900L, 6001L, 3001L), found.map { it.amount })
        assertEquals(found.map { it.key }, plan.remindersAt(day.atTime(20, 0)).map { it.key })
        assertTrue(plan.remindersAt(day.plusMonths(1).atStartOfDay()).isEmpty())
        assertTrue(prefs.quiet(22) && prefs.quiet(7) && !prefs.quiet(8))
        assertFalse(plan.inbox.forUser(Profile("u", "", false, "new")).reminders.notify)
    }
}
