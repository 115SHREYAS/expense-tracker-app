package dev.expense.tracker

import android.app.Application
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import dev.expense.tracker.capture.BankSms
import dev.expense.tracker.data.Method
import dev.expense.tracker.data.SampleLedger
import dev.expense.tracker.sync.InboxState
import dev.expense.tracker.ui.CaptureControls
import dev.expense.tracker.ui.TrackerTheme
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

class BankSmsTest {
    private val time = Instant.parse("2026-10-04T20:05:00Z").toEpochMilli()
    private val debit = "Sent Rs.1,250.07\nFrom HDFC Bank A/C *1234\nTo City Cafe\nOn 05/10/26\nUPI Ref No. 00075918. Not you? Call the bank."
    private fun parse(text: String) = BankSms.parse("HDFC", text, time)

    @Test fun onlyKnownTransactionalHeadersAreAccepted() {
        assertEquals("HDFC", BankSms.source("AD-HDFCBK-T"))
        assertEquals("SBI", BankSms.source("vm-sbiinb-s"))
        assertEquals("SBI Card", BankSms.source("SBICRD"))
        for (value in listOf("5550", "+910000000000", "HDFCBK-P", "AD-HDFCBK-T!", "HDFCBK Fake"))
            assertNull(BankSms.source(value))
        assertNull(BankSms.parse("Unknown", debit, time))
    }

    @Test fun indianPaiseReferenceAndDateArePreservedWithoutAssigningAnAccount() {
        val d = requireNotNull(parse(debit))
        assertEquals(125007L, d.amount)
        assertEquals("00075918", d.reference)
        assertEquals("City Cafe", d.merchant)
        assertEquals("1234", d.hint)
        assertNull(d.account)
        assertEquals(Method.UPI, d.method)
        assertFalse(d.credit)
        assertTrue(d.review)
        assertEquals(LocalDate.parse("2026-10-05"), d.date)
        assertFalse(d.toString().contains("Call the bank"))
        val first = InboxState().receive(d)
        assertEquals(d.id, first.receive(requireNotNull(parse(debit))).drafts.single().id)
        assertTrue(first.sending.isEmpty())
    }

    @Test fun creditsIgnoreAvailableBalanceAndKeepTheirDirection() {
        val d = requireNotNull(parse("INR 0.01 credited to A/C XX4567 from Asha via IMPS UTR 00001234. Avl Bal Rs. 999.00"))
        assertEquals(1L, d.amount)
        assertTrue(d.credit)
        assertEquals("Asha", d.merchant)
        assertEquals(Method.Transfer, d.method)
        assertNull(parse("A/c XX4321 debited. Avl Bal Rs 421.60"))
    }

    @Test fun uncertainAndSensitiveMessagesNeverProduceDrafts() {
        for (prefix in listOf("OTP 123456", "Passcode", "One time password", "UPI PIN", "Offer",
            "transaction failed", "not debited", "scheduled", "pending", "collect request", "Payment declined",
            "also credited Rs.12", "INR 10", "Card XX9999", "Ref 00081234", "x".repeat(800))) {
            assertNull(prefix, parse("$prefix $debit"))
        }
        for (amount in listOf("0", "1.239", "1,2", "-12", "1.2.3"))
            assertNull(amount, parse("A/C XX1234 debited INR $amount at Cafe"))
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34])
class PasteDemoTest {
    @get:Rule val ui = createComposeRule()

    @Test fun pastingIsExplicitAndNeverPosts() {
        val ledger = SampleLedger().apply { open() }
        val before = requireNotNull(ledger.book.value)
        val model = TrackerViewModel(ledger)
        ui.setContent { TrackerTheme(false) { androidx.compose.foundation.layout.Column { CaptureControls(model) } } }
        ui.onNodeWithText("Paste sample SMS").performClick()
        ui.onNodeWithTag("sample-sms").performTextInput("OTP 123456")
        ui.onNodeWithText("Create draft").performClick()
        ui.onNodeWithText("No clear payment", substring = true).assertExists()
        assertEquals(before, ledger.book.value)
        ui.onNodeWithText("Use example").performClick()
        ui.onNodeWithText("Create draft").performClick()
        ui.waitForIdle()
        val after = requireNotNull(ledger.book.value)
        assertEquals(before.entries, after.entries)
        assertEquals(4207L, after.inbox.first().amount)
        assertEquals(before.inbox.size + 1, after.inbox.size)
    }
}
