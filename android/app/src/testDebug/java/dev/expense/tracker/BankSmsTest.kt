package dev.expense.tracker

import android.app.Application
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import dev.expense.tracker.capture.*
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

    @Test fun hdfcUpiSmsCreatesOneDraftWithoutAnAmountInTheWalletNotification() {
        val body = """
            Sent Rs.1.00
            From HDFC Bank A/C *1234
            To TEST  PAYEE
            On 05/10/26
            Ref 000123456789
            Not You?
            Call 18002586161/SMS BLOCK UPI to 7308080808
        """.trimIndent()
        for (wallet in listOf("Google Pay", "Samsung Wallet")) {
            assertNull(PaymentAlerts.notification(wallet, "Payment successful", "Sent to TEST PAYEE", null, time))
        }
        var state = InboxState()
        for (sender in listOf("AD-HDFCBK-S", "VM-HDFCBN-T", "HDFCBN")) {
            val parts = body.chunked(55).map { sender to it }
            val draft = requireNotNull(BankSms.multipart(sender, parts, time)) { sender }
            assertEquals(100L, draft.amount)
            assertEquals("TEST PAYEE", draft.merchant)
            assertEquals("1234", draft.hint)
            assertEquals("000123456789", draft.reference)
            assertEquals(Method.UPI, draft.method)
            assertEquals(setOf("HDFC SMS"), draft.sources)
            assertNull(draft.app)
            assertFalse(draft.credit)
            assertTrue(draft.review)
            state = state.receive(draft)
        }
        assertEquals(1, state.drafts.size)
        assertTrue(state.sending.isEmpty())
    }

    @Test fun onlyKnownTransactionalHeadersAreAccepted() {
        assertEquals("HDFC", BankSms.source("AD-HDFCBK-T"))
        assertEquals("SBI", BankSms.source("vm-sbiinb-s"))
        assertEquals("SBI Card", BankSms.source("SBICRD"))
        for (value in listOf("5550", "+910000000000", "HDFCBK-P", "AD-HDFCBK-T!", "HDFCBK Fake",
            "VM-HDFCBN-P", "HDFCBN-S-extra", "AD-HDFCBX-S"))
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

    @Test fun multipartIsBoundedAndCheckedBeforeExtraction() {
        val sender = "AD-HDFCBK-T"
        fun parts(vararg pieces: String?) = BankSms.multipart(sender, pieces.map { sender to it }, time)
        assertEquals("00075918", parts(*debit.chunked(17).toTypedArray())?.reference)
        assertNull(parts("O", "TP ", debit))
        assertNull(parts(null, debit))
        assertNull(parts(*List(13) { "a" }.toTypedArray()))
        assertNull(BankSms.multipart(sender, listOf(sender to debit, "SBICRD" to "more"), time))
    }

    @Test fun paymentAppsBanksAndCardIssuersUseTheSameReviewPath() {
        for (source in packages.values) {
            val d = requireNotNull(PaymentAlerts.notification(source, "Payment", debit, debit, time))
            assertEquals(125007L, d.amount)
            assertEquals("City Cafe", d.merchant)
            assertEquals(source.takeUnless { it in BankSms.banks }, d.app)
            assertNull(d.account)
            assertTrue(d.review)
            if (source in BankSms.banks) assertEquals("1234", BankSms.parse(source, debit, time)?.hint)
        }
        val tap = PaymentAlerts.notification("Samsung Pay", "Spent ₹729.50",
            "at City Books via contactless card ending in 9012 Ref 00075918", null, time)!!
        assertEquals("Samsung Wallet", tap.app)
        assertEquals(Method.Card, tap.method)
        assertEquals("9012", tap.hint)
        assertEquals(72950L, tap.amount)
        assertTrue(PaymentAlerts.notification("Google Pay", "Received ₹100", "from Asha", null, time)!!.credit)
        assertNull(PaymentAlerts.notification("Unknown", null, debit, null, time))
        for (unsafe in listOf("OTP", "Pending", "Declined", "Promo", "Cashback", "Content hidden",
            "Redacted", "Unlock to view", "Payment failed", "₹•••", "Received ₹21", "Paid ₹42")) {
            assertNull(unsafe, PaymentAlerts.notification("HDFC", unsafe, debit, null, time))
            assertNull(unsafe, PaymentAlerts.notification("HDFC", null, unsafe, debit, time))
        }
    }

    @Test fun allSixDeliveryOrdersPreserveOneDinnerAndSeparateOtherPurchases() {
        val alerts = listOf(Fixture.Dinner, Fixture.Bank, Fixture.Sms).map {
            if (it.sms) BankSms.parse(it.source, it.text, time)!!
            else PaymentAlerts.notification(it.source, null, it.text, null, time)!!
        }
        for (a in alerts) for (b in alerts - a) {
            val state = InboxState().receive(a).receive(b).receive((alerts - a - b).single())
            val dinner = state.drafts.single()
            assertEquals(a.id, dinner.id)
            assertEquals("Samsung Wallet", dinner.app)
            assertEquals("Kaveri Restaurant", dinner.merchant)
            assertEquals(60000L, dinner.amount)
            assertEquals(3, dinner.sources.size)
            assertEquals(2, state.receive(a.copy(id = "second", reference = "DEMO-003")).drafts.size)
            assertEquals(2, state.receive(a.copy(id = "other", hint = "0001")).drafts.size)
            assertTrue(state.finish(dinner, "ignored").receive(a).drafts.isEmpty())
        }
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
        ui.waitUntil(5000) { ui.onAllNodesWithText("No clear payment", substring = true).fetchSemanticsNodes().isNotEmpty() }
        assertEquals(before, ledger.book.value)
        ui.onNodeWithText("Use example").performClick()
        ui.onNodeWithText("Create draft").performClick()
        ui.waitUntil(5000) { ledger.book.value?.inbox?.size == before.inbox.size + 1 }
        val after = requireNotNull(ledger.book.value)
        assertEquals(before.entries, after.entries)
        assertEquals(4207L, after.inbox.first().amount)
        assertEquals(before.inbox.size + 1, after.inbox.size)
    }
}
