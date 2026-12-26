package dev.expense.tracker

import dev.expense.tracker.capture.*
import dev.expense.tracker.data.*
import org.junit.Assert.*
import org.junit.Test

class LedgerTest {
    private val ledger = SampleLedger().apply { open() }
    private val book get() = ledger.book.value!!
    private fun summary() = book.entries.summary(Period.Month)
    private fun replay(vararg fixtures: Fixture) = fixtures.forEach { it.parse()?.let(ledger::capture) }
    private fun draft(f: Fixture) = requireNotNull(f.parse())

    @Test fun largeLedgerBurstPreservesEveryDraftAndPostsOnlyOnce() {
        ledger.signOut()
        ledger.open(large = true)
        val start = book
        val before = summary()
        assertEquals(10000, start.entries.size)
        assertEquals(250, start.inbox.size)
        repeat(50) { i ->
            ledger.capture(draft(if (i % 2 == 0) Fixture.Dinner else Fixture.Bank)
                .copy(id = "burst-$i", reference = "BURST-" + (1000 + i / 2)))
        }
        assertSame(start.entries, book.entries)
        assertEquals(before, summary())
        assertEquals(start.inbox, book.inbox.drop(25))
        assertTrue(book.inbox.take(25).all { it.sources.size == 2 })
        val d = book.inbox.first()
        val row = Entry(d.id, d.merchant, d.amount, categories.first(), split = true)
        assertTrue(ledger.post(row, d.id))
        assertFalse(ledger.post(row, d.id))
        ledger.capture(d.copy(id = "delayed"))
        assertEquals(274, book.inbox.size)
        assertEquals(10001, book.entries.size)
        assertEquals(before.spending + 30000, summary().spending)
    }

    @Test fun indianMoneyIsExact() {
        assertEquals(12345678L, paise("1,23,456.78"))
        assertEquals("₹1,23,456.78", money(12345678))
        assertEquals("−₹1.05", money(-105))
        listOf("0", "1.005", "-1", "12,34", "NaN", "", "1e5", "1234567890123").forEach { assertNull(paise(it)) }
    }

    @Test fun bankWalletSmsInEveryOrder() {
        val trio = listOf(Fixture.Dinner, Fixture.Bank, Fixture.Sms)
        for (a in trio) for (b in trio - a) {
            ledger.signOut()
            ledger.open()
            val old = book
            val c = (trio - a - b).single()
            replay(a, b, c, b)
            assertSame(old.entries, book.entries)
            assertEquals(old.inbox.size + 1, book.inbox.size)
            val one = book.inbox.first()
            assertEquals(a.name, one.id)
            assertEquals("Samsung Wallet", one.app)
            assertEquals("Kaveri Restaurant", one.merchant)
            assertEquals(3, one.sources.size)
            assertEquals(Method.UPI, one.method)
            assertEquals(Account.Bank, one.account)
        }
    }

    @Test fun splitAndRepaymentCountOnlyAfterApproval() {
        val old = summary()
        replay(Fixture.Dinner, Fixture.Repayment)
        assertEquals(old, summary())
        val expense = Entry("Dinner", "Kaveri Restaurant", 60000, categories.first(), split = true)
        assertTrue(ledger.post(expense, "Dinner"))
        assertFalse(ledger.post(expense, "Dinner"))
        replay(Fixture.Sms, Fixture.Bank)
        assertEquals(old.spending + 30000, summary().spending)
        assertEquals(old.owed + 30000, summary().owed)
        assertEquals(old.bank - 60000, summary().bank)
        assertEquals(2, book.inbox.size)
        assertTrue(ledger.post(Entry("Repayment", "Asha", 10000, "", Kind.Repayment), "Repayment"))
        assertEquals(old.owed + 20000, summary().owed)
        assertEquals(old.bank - 50000, summary().bank)
        assertEquals(old.income, summary().income)
        assertEquals(old.spending + 30000, summary().spending)
    }

    @Test fun leadingZeroCardAndUpiSources() {
        replay(Fixture.Card, Fixture.Tap)
        val card = book.inbox.first()
        assertEquals("00075918", card.reference)
        assertEquals(72950L, card.amount)
        assertEquals("Samsung Wallet", card.app)
        assertEquals(Account.Card, card.account)
        assertEquals(Method.Card, card.method)
        assertEquals(2, card.sources.size)
        for (f in listOf(Fixture.Repayment, Fixture.Grocery, Fixture.Train, Fixture.Tea)) {
            val parsed = draft(f)
            assertEquals(f.source, parsed.app)
            assertEquals(Method.UPI, parsed.method)
            assertEquals(f == Fixture.Repayment, parsed.credit)
        }
        assertEquals("000000123456", draft(Fixture.Grocery).reference)
    }

    @Test fun weakAndContradictoryEvidenceNeverMerge() {
        val base = draft(Fixture.Dinner)
        ledger.capture(base)
        ledger.capture(base.copy(id = "ref2", reference = "DEMO-003"))
        ledger.capture(base.copy(id = "account2", account = Account.Savings))
        ledger.capture(base.copy(id = "credit", credit = true))
        ledger.capture(base.copy(id = "amount2", amount = 60100))
        replay(Fixture.Incomplete)
        assertEquals(7, book.inbox.size)
        val weak = book.inbox.first()
        assertTrue(weak.review)
        assertNull(weak.method)
        assertNull(weak.account)
        assertNull(weak.reference)
    }

    @Test fun rejectUnusableOrUntrustedText() {
        val text = Fixture.Dinner.text
        listOf("OTP", "Request", "offer", "pending", "declined", "failed", "unsuccessful", "collect", "redacted")
            .forEach { assertNull(AlertParser.parse("id", "HDFC", "$it $text")) }
        assertNull(AlertParser.parse("id", "Other", text))
        assertNull(AlertParser.parse("id", "BHIM", text, sms = true))
        assertNull(AlertParser.parse("id", "HDFC", text + " and " + text))
        assertNull(AlertParser.parse("id", "HDFC", text.replace("600", "6.001")))
        assertNull(AlertParser.parse("id", "HDFC", "Content hidden"))
        assertNull(Fixture.Failed.parse())
    }

    @Test fun ignoreAndSignOutPreventPosting() {
        val before = summary()
        replay(Fixture.Dinner)
        ledger.dismiss("Dinner")
        replay(Fixture.Bank)
        assertEquals(1, book.inbox.size)
        assertEquals(before, summary())
        ledger.signOut()
        replay(Fixture.Tap)
        assertNull(ledger.book.value)
        ledger.open()
        assertEquals(1, book.inbox.size)
    }

    @Test fun parallelReplaysAndApprovalsAreIdempotent() {
        val initial = book.entries.size
        val alert = draft(Fixture.Dinner)
        val pool = java.util.concurrent.Executors.newFixedThreadPool(4)
        try {
            val futures = List(50) { i -> pool.submit { ledger.capture(alert.copy(id = "event-$i")) } }
            futures.forEach { it.get() }
            assertEquals(2, book.inbox.size)
            val id = book.inbox.first().id
            val approvals = List(8) { pool.submit<Boolean> { ledger.post(Entry(id, alert.merchant, alert.amount, "Food"), id) } }
            assertEquals(1, approvals.count { it.get() })
            assertEquals(initial + 1, book.entries.size)
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun benchmarkFixtureCounts() {
        assertEquals(10000, Samples.entries(true).size)
        assertEquals(250, Samples.inbox(true).size)
    }

    @Test fun datedDinnerMatchesWebFixtureAndStaysInOrder() {
        val dinner = draft(Fixture.Dinner)
        assertEquals("2026-11-29", dinner.date.toString())
        assertEquals("2026-11-30", draft(Fixture.Repayment).date.toString())
        ledger.capture(dinner)
        val prior = summary()
        val entry = Entry(dinner.id, dinner.merchant, dinner.amount, categories.first(), split = true,
            app = dinner.app, date = dinner.date, reference = dinner.reference)
        assertTrue(ledger.post(entry, dinner.id))
        assertEquals("DEMO-001", book.entries[1].reference)
        assertTrue(book.entries.zipWithNext().all { (a, b) -> a.date >= b.date })
        assertEquals(prior.trend[28] + 30000, summary().trend[28])
        assertEquals(prior.trend[29], summary().trend[29])
    }

    @Test fun cardSpendingAndRefundDoNotMoveBankBalance() {
        val prior = summary()
        val purchase = Entry("buy", "City Books", 72950, "Shopping", account = Account.Card, method = Method.Card)
        assertTrue(ledger.post(purchase))
        assertEquals(prior.spending + 72950, summary().spending)
        assertEquals(prior.bank, summary().bank)
        assertTrue(ledger.post(purchase.copy(id = "refund", kind = Kind.Refund)))
        assertEquals(prior.spending, summary().spending)
        assertEquals(prior.income, summary().income)
        assertEquals(prior.bank, summary().bank)
    }
}
