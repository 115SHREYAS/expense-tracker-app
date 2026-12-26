package dev.expense.tracker

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import dev.expense.tracker.sync.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

/** Run one stage per process with edge/tests/android-journey.ts on a disposable AVD. */
class MobileJourneyTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private val mobile get() = (ui.activity.application as TrackerApp).mobile

    private fun waitFor(label: String) {
        ui.waitUntil(30000) { ui.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun click(label: String) = ui.onNodeWithText(label).performScrollTo().performClick()
    private fun fill(tag: String, text: String) = ui.onNodeWithTag(tag).performScrollTo().performTextReplacement(text)
    private fun tab(name: String) = ui.onNodeWithTag("tab-$name").performClick()
    private fun book(ready: (ConnectedBook) -> Boolean): ConnectedBook {
        val repo = mobile
        return runBlocking {
            withTimeout(30000) { repo.books(repo.profile.filterNotNull().first()).filterNotNull().first(ready) }
        }
    }

    private fun login(name: String) {
        waitFor("Sign in to local server")
        click("Sign in to local server")
        fill("identifier", name)
        fill("password", "local-fixture-only")
        click("Sign in")
        waitFor("My spending")
    }

    @Test fun localWorker() {
        val stage = InstrumentationRegistry.getArguments().getString("journey")
        assumeTrue(stage != null)
        when (stage) {
            "setup" -> {
                login("diner")
                tab("Accounts")
                ui.onNodeWithText("New account").performClick()
                fill("accountName", "Dinner bank")
                fill("opening", "1000.01")
                click("Save account")
                waitFor("Dinner bank")
                assertEquals(100001L, book { it.accounts.isNotEmpty() }.accounts.single().balance)
            }
            "offline" -> {
                waitFor("My spending")
                ui.onNodeWithTag("add").performClick()
                fill("amount", "600.01")
                fill("merchant", "Kaveri Restaurant")
                click("Split equally")
                fill("names", "Asha")
                click("More details")
                click("Payment app")
                ui.onNodeWithText("Samsung Wallet").performClick()
                fill("reference", "00075918")
                click("Save transaction")
                waitFor("My spending")
                tab("Activity")
                waitFor("Waiting to sync")
                val change = book { it.waiting.isNotEmpty() }.waiting.single()
                assertEquals(change.id, json(change.body).text("requestId"))
                // Only expose the synthetic identifier to the local harness.
                ui.activity.filesDir.resolve("journey-id").writeText(change.id)
            }
            "mask" -> {
                waitFor("My spending")
                ui.onNodeWithContentDescription("Hide amounts").performClick()
                waitFor("Amounts hidden")
                ui.onAllNodesWithText("₹", substring = true).assertCountEquals(0)
            }
            "maskedRestart" -> {
                waitFor("Amounts hidden")
                tab("Activity")
                ui.onAllNodesWithText("₹", substring = true).assertCountEquals(0)
                ui.onNodeWithContentDescription("Show amounts").performClick()
                tab("Overview")
                waitFor("My spending")
            }
            "restart" -> {
                waitFor("My spending")
                tab("Activity")
                waitFor("Waiting to sync")
                val cached = book { it.waiting.isNotEmpty() }
                assertEquals(0L, cached.board.summary.spending)
                assertEquals(ui.activity.filesDir.resolve("journey-id").readText(), cached.waiting.single().id)
            }
            "sync" -> {
                val data = book { it.waiting.isEmpty() && it.rows.isNotEmpty() }
                val dinner = data.rows.single()
                assertEquals("00075918", dinner.reference)
                assertEquals("Samsung Wallet", dinner.app)
                assertEquals(30001L, data.board.summary.spending)
                assertEquals(-60001L, data.board.summary.bank)
                assertEquals(40000L, data.accounts.single().balance)
                assertEquals(30000L, data.people["Asha"])
                waitFor("Kaveri Restaurant")
                tab("Activity")
                waitFor("₹600.01 paid")
                ui.onNodeWithText("−₹300.01").assertIsDisplayed()
                ui.onNodeWithTag("inbox-link").performClick()
                ui.onNodeWithText("Test alerts").assertDoesNotExist()
            }
            "edit" -> {
                waitFor("Kaveri Restaurant")
                tab("Activity")
                ui.onNodeWithText("Kaveri Restaurant").performClick()
                ui.onNodeWithText("Change category").performClick()
                ui.onNodeWithText("Groceries").performScrollTo().performClick()
                waitFor("Waiting to sync")
            }
            "conflict" -> {
                val data = book { it.waiting.singleOrNull()?.problem != null && it.rows.firstOrNull()?.category == "Transport" }
                assertEquals("Transport", data.rows.single().category)
                waitFor("My spending")
                tab("Activity")
                waitFor("Keep web version")
                ui.onNodeWithText("Keep web version").performClick()
                book { it.waiting.isEmpty() }
            }
            "expired" -> {
                waitFor("Session expired. Sign in to resume sync.")
                login("other")
                val isolated = book { true }
                assertTrue(isolated.accounts.isEmpty())
                assertTrue(isolated.inbox.drafts.isEmpty())
                assertTrue(isolated.inbox.rules.isEmpty())
                assertTrue(isolated.inbox.notified.isEmpty())
                assertTrue(isolated.inbox.corrections.isEmpty())
                assertTrue(isolated.inbox.consent.notifications.isEmpty())
                assertTrue(isolated.inbox.consent.sms.isEmpty())
                tab("Activity")
                waitFor("No transactions")
                ui.onNodeWithText("Kaveri Restaurant").assertDoesNotExist()
                ui.onNodeWithContentDescription("Account").performClick()
                ui.onNodeWithText("Sign out").performClick()
                waitFor("Open demo")
            }
            "logout" -> {
                waitFor("Open demo")
                assertNull(mobile.profile.value)
            }
            else -> fail("Unknown stage")
        }
    }
}
