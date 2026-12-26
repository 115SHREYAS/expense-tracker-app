package dev.expense.tracker

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import dev.expense.tracker.capture.*
import dev.expense.tracker.sync.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** Individual stages use fresh processes and a temporary local ledger. */
class CaptureJourneyTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val mobile get() = (ui.activity.application as TrackerApp).mobile
    private fun book(ready: (ConnectedBook) -> Boolean): ConnectedBook {
        val repo = mobile
        return runBlocking {
            withTimeout(60000) { repo.books(repo.profile.filterNotNull().first()).filterNotNull().first(ready) }
        }
    }

    private fun waitFor(label: String) = ui.waitUntil(30000) { ui.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
    private fun click(label: String) = ui.onNodeWithText(label).performScrollTo().performClick()
    private fun send(f: Fixture) {
        val activity = ui.activity
        assertTrue(runBlocking { sendTestNotification(activity, f) })
    }
    private fun open() {
        waitFor("My spending")
        ui.onNodeWithTag("tab-Activity").performClick()
        ui.onNodeWithTag("inbox-link").performClick()
    }

    @Test fun localCapture() {
        val stage = InstrumentationRegistry.getArguments().getString("journey")
        assumeTrue(stage != null)
        val data = book { true }
        val user = mobile.profile.value!!
        assertTrue(user.testLedger())
        when (stage) {
            "alerts" -> {
                assertEquals(Consent(user.generation),data.inbox.consent)
                open()
                ui.onNodeWithText("Manage capture").performClick()
                click("Samsung Wallet")
                book { "Samsung Wallet" in it.inbox.consent.notifications }
                click("Capture notifications")
                book { it.inbox.consent.muteNotifications }
                assertFalse(runBlocking { mobile.capture(user, "Samsung Wallet", false) { error("Muted") } })
                click("Capture notifications")
                book { !it.inbox.consent.muteNotifications }
                click("Pause capture")
                book { it.inbox.consent.paused }
                assertFalse(runBlocking { mobile.capture(user, "Samsung Wallet", false) { error("Paused") } })
                click("Resume capture")
                book { !it.inbox.consent.paused }
                click("Done")
                mobile.configure(user) { it.copy(notifications = it.notifications + setOf("HDFC", "Google Pay"), sms = setOf("HDFC")) }
                book { "HDFC" in it.inbox.consent.sms }
                send(Fixture.Dinner)
                val id = book { it.inbox.drafts.isNotEmpty() }.inbox.drafts.single().id
                val example = book { it.inbox.drafts.isNotEmpty() }.inbox.drafts.single()
                val rule = example.template("Samsung Wallet", data.accounts.single().choice.id)
                runBlocking { mobile.changeRules(user) { it.startTrial(rule) } }
                assertFalse(book { it.inbox.rules.size == 1 }.inbox.rules.single().canSelect)
                send(Fixture.Bank)
                val draft = book { it.inbox.drafts.single().sources.size == 2 }.inbox.drafts.single()
                assertEquals(id, draft.id)
                assertEquals("4321", draft.hint)
                assertTrue(data.waiting.isEmpty())
                ui.activity.filesDir.resolve("journey-id").writeText(id)
            }
            "approve" -> {
                val d = book { it.inbox.drafts.singleOrNull()?.sources?.size == 3 }.inbox.drafts.single()
                assertEquals(ui.activity.filesDir.resolve("journey-id").readText(), d.id)
                assertEquals("Preview", data.inbox.rules.single().observations.single().reason)
                assertEquals(0L, data.board.summary.spending)
                assertTrue(data.waiting.isEmpty())
                open()
                waitFor("3 alerts grouped")
                ui.onNodeWithText("Kaveri Restaurant").performClick()
                click("Choose account")
                ui.onNodeWithText("Dinner bank").performClick()
                click("Split equally")
                ui.onNodeWithTag("names").performScrollTo().performTextReplacement("Asha")
                click("Confirm")
                val queued = book { it.waiting.isNotEmpty() && it.inbox.drafts.isEmpty() }.waiting.single()
                assertEquals(d.id, json(queued.body).text("requestId"))
                assertFalse(queued.body.contains("sources"))
                assertFalse(queued.body.contains(Fixture.Sms.text))
            }
            "repay" -> {
                val synced = book { it.waiting.isEmpty() && it.rows.size == 1 }
                assertEquals(30000L,synced.board.summary.spending)
                assertEquals(-60000L,synced.board.summary.bank)
                assertEquals(30000L,synced.people["Asha"])
                send(Fixture.Dinner)
                send(Fixture.Repayment)
                book { it.inbox.drafts.singleOrNull()?.credit == true }
                open()
                waitFor("Asha")
                ui.onNodeWithText("Asha").performClick()
                click("Choose credit type")
                ui.onNodeWithText("Repayment").performClick()
                click("Choose outstanding share")
                ui.onNodeWithText("1. Asha", substring = true).performClick()
                click("Choose account")
                ui.onNodeWithText("Dinner bank").performClick()
                click("Confirm")
                val after = book { it.rows.size == 2 && it.waiting.isEmpty() }
                assertEquals(20000L, after.people["Asha"])
                assertEquals(0L, after.board.summary.income)
                assertEquals(-50000L, after.board.summary.bank)
                assertTrue(after.inbox.drafts.isEmpty())
            }
            "review" -> {
                open()
                send(Fixture.Incomplete)
                val weak = book { it.inbox.drafts.size == 1 }.inbox.drafts.single()
                assertTrue(weak.review)
                assertNull(weak.method)
                assertNull(weak.hint)
                waitFor("Kaveri Restaurant")
                ui.onNodeWithText("Kaveri Restaurant").performClick()
                click("Confirm")
                waitFor("Choose a payment method.")
                click("Edit")
                ui.onNodeWithTag("date").assertExists()
                click("Match existing")
                ui.onNodeWithText("DEMO-001", substring = true).performScrollTo().performClick()
                book { it.inbox.drafts.isEmpty() }
                waitFor("Inbox is clear")
                send(Fixture.Tap)
                waitFor("City Books")
                ui.onNodeWithText("City Books").performClick()
                click("Ignore")
                waitFor("Inbox is clear")
                send(Fixture.Incomplete)
                waitFor("Kaveri Restaurant")
                ui.onNodeWithText("Manage capture").performClick()
                click("Clear drafts")
                ui.onNodeWithText("Clear").performClick()
                val cleared = book { it.inbox.drafts.isEmpty() }
                assertTrue(cleared.waiting.isEmpty())
                assertEquals(2, cleared.rows.size)
                assertNotNull(cleared.inbox.last)
            }
            "trial" -> {
                mobile.configure(user) { it.copy(notifications = it.notifications + "PhonePe") }
                book { "PhonePe" in it.inbox.consent.notifications }
                send(Fixture.Grocery)
                val draft = book { it.inbox.drafts.isNotEmpty() }.inbox.drafts.single()
                val rule = draft.template("PhonePe", data.accounts.single().choice.id)
                runBlocking { mobile.changeRules(user) { it.startTrial(rule) } }
                val state = book { it.inbox.rules.size == 2 }
                val preview = requireNotNull(state.inbox.proposal(draft))
                assertTrue(state.waiting.isEmpty())
                assertFalse(rule.canSelect)
                // Explicit synthetic approval. No production receiver calls save.
                runBlocking { mobile.save(user, preview) }
                val posted = book { it.waiting.isEmpty() && it.total == 3 }
                val row = posted.rows.single { it.reference == draft.reference }
                assertTrue(posted.inbox.reversible(row))
                val sample = listOf(json("""{"date":"${draft.date}","description":"Fresh Basket","type":"DEBIT","amount":415,"reference":"000000123456"}"""))
                runBlocking {
                    val report = mobile.connected(user) { audit(listOf(rule), draft.date, draft.date, sample) }.getValue(rule)
                    assertEquals(1, report.verified)
                    assertFalse(report.clean)
                    mobile.setReminders(user, Reminders(digest = 0, quietStart = 0, quietEnd = 0, notify = true))
                    mobile.remind(user.generation)
                    val notified = book { it.inbox.notified.isNotEmpty() }.inbox.notified
                    mobile.remind(user.generation)
                    assertEquals(notified, book { true }.inbox.notified)
                    mobile.setReminders(user, Reminders())
                    mobile.edit(user, row, posted.inbox.undoFields(row))
                }
                val undone = book { it.waiting.isEmpty() && it.rows.any { e -> e.id == row.id && e.remote?.kind == "PENDING" } }
                assertEquals(30000L, undone.board.summary.spending)
                assertFalse(undone.inbox.reversible(undone.rows.single { it.id == row.id }))
            }
            "revoked" -> {
                assertFalse(listenerEnabled(ui.activity))
                assertFalse(ui.activity.smsAllowed())
                waitFor("My spending")
                ui.onNodeWithTag("add").performClick()
                ui.onNodeWithTag("merchant").assertExists()
                assertEquals(3, data.rows.size)
            }
            else -> fail("Unknown capture stage")
        }
    }
}
