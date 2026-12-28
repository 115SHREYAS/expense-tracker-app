package dev.expense.tracker

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import dev.expense.tracker.data.Entry
import dev.expense.tracker.sync.*
import java.io.ByteArrayOutputStream
import java.util.UUID
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class LedgerJourneyTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    @Test fun ledger() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("journey") == "ledger")
        val repo = (ui.activity.application as TrackerApp).mobile
        val user = runBlocking { withTimeout(45000) { repo.profile.filterNotNull().first() } }
        assertEquals("diner@example.test", user.email)
        fun wait(label: String) = ui.waitUntil(45000) { ui.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
        fun click(label: String) = ui.onNode(hasText(label) and hasClickAction()).performScrollTo().performClick()
        fun fill(tag: String, text: String) = ui.onNodeWithTag(tag).performScrollTo().performTextReplacement(text)
        wait("My spending")
        ui.onNodeWithTag("tab-People").performClick()
        click("Save friend")
        fill("friend", "Asha")
        click("Save friend")
        wait("New split bill")
        wait("Asha")
        click("New split bill")
        fill("amount", "600.01")
        fill("merchant", "Dinner")
        fill("reference", "00075918")
        fill("person-0", "Asha")
        click("Equal")
        ui.onNodeWithText("Percentage").performClick()
        fill("share-0", "50")
        click("Save transaction")
        wait("Record receipt")
        click("Record receipt")
        fill("amount", "100.01")
        fill("reference", "00075919")
        click("Save transaction")
        wait("Record receipt")
        wait("₹200")
        ui.onNodeWithTag("tab-Plan").performClick()
        click("Reminders and digest")
        fill("amount", "500")
        click("Save reminders")
        wait("Large payment · Dinner")
        ui.onNodeWithTag("workspace-list").performScrollToNode(hasText("Add bill or EMI"))
        click("Add bill or EMI")
        fill("name", "Instalment")
        fill("amount", "6000")
        fill("months", "1")
        click("Save forecast")
        ui.onNodeWithTag("workspace-list").performScrollToNode(hasText("Manage forecast"))
        wait("Manage forecast")
        wait("Instalment")
        ui.onNodeWithTag("tab-Activity").performClick()
        wait("Import statement")
        runBlocking {
            val today = indianDay()
            suspend fun book(ready: (ConnectedBook) -> Boolean) = withTimeout(45000) {
                repo.books(user).filterNotNull().first { data ->
                    check(data.waiting.none { it.problem != null }) { "Unexpected sync conflict during ledger journey" }
                    data.waiting.isEmpty() && ready(data)
                }
            }
            val start = book { it.total == 2 }
            assertEquals(listOf("Asha"), start.tips("Dinner", null).friends)
            assertEquals(50000L, start.inbox.reminders.unusual)
            val bank = start.accounts.single().choice.id
            assertEquals(30000L, start.board.summary.spending)
            assertEquals(20000L, start.board.summary.owed)
            assertEquals(-50000L, start.board.summary.bank)
            assertEquals(0L, start.board.summary.income)
            val bankRows = listOf(
                json("""{"date":"$today","description":"Dinner","amount":600.01,"reference":"00075918","type":"DEBIT","balance":400}"""),
                json("""{"date":"$today","description":"Asha","amount":100.01,"reference":"00075919","type":"CREDIT","balance":500.01}"""))
            suspend fun stage(source: String, account: String, rows: List<com.google.gson.JsonObject>, duplicates: Int) {
                val staged = repo.connected(user) { preview(source, account, rows) }
                assertEquals(duplicates, staged.duplicates)
                repo.connected(user, true) { send("imports/${staged.batch}/commit", "{}") }
            }
            stage("HDFC", bank, bankRows, 2)
            assertEquals(100001L, book { it.accounts.first().ranges.isNotEmpty() }.accounts.first().ranges.single().opening)
            val scan = requireNotNull(dev.expense.tracker.capture.imagePayment(
                "Paid to Dinner\nINR 600.01\nUTR 00075918", today, System.currentTimeMillis()))
            repo.saveImage(user, scan)
            book { it.inbox.drafts.any { d -> d.id == scan.id } }
            repo.save(user, PaymentInput(scan.id, "Dinner", scan.amount, today, bank, null, false,
                "UPI", null, scan.reference, emptyList(), captured = true))
            val afterScan = book { it.inbox.drafts.isEmpty() && it.inbox.sending.isEmpty() }
            assertEquals(2, afterScan.total)
            assertEquals(20000L, afterScan.board.summary.owed)
            assertTrue(repo.account(user, "Card", "CARD", 0, "$today"))
            val card = book { it.accounts.size == 2 }.accounts.first { it.type == "CARD" }.choice.id
            val input = "Date,Description,Amount,Type,Reference\n$today,Shared meal,6000,DEBIT,00123456\n"
            val rows = parseStatement(ui.activity, "CARD", "") { input.byteInputStream() }
            stage("CARD", card, rows, 0)
            val imported = book { it.total == 3 }.rows.first { it.reference == "00123456" }
            val request = PaymentInput(UUID.randomUUID().toString(), "Shared meal", 600000, today, card,
                null, false, "CARD", null, "00123456", emptyList())
            // A late phone approval returns the statement entry. Sharing is an explicit revisioned edit.
            val replay = repo.connected(user) { send("transactions", request.request()) }
            assertEquals(imported.id, replay.text("id"))
            val shares = divide(600000, Division.Equal, listOf("Bea","Chen","Dev","Eli","Fay").map { Portion(it) })
            repo.edit(user, imported, mapOf("categoryId" to "system-0", "action" to sharing("EXPENSE", shares)))
            book { it.board.summary.owed == 520000L }
            repo.save(user, request.copy(id = UUID.randomUUID().toString(), name = "Payoff", accountId = bank,
                reference = "00123457", treatment = mapOf("kind" to "TRANSFER", "counterId" to card)))
            val paid = book { it.total == 4 }
            val payoff = paid.rows.first { it.merchant == "Payoff" }
            assertEquals(130000L, paid.board.summary.spending)
            assertEquals(0L, paid.accounts.first { it.type == "CARD" }.balance)
            repo.edit(user, payoff, mapOf("scheduleId" to paid.forecasts.single().choice.id))
            book { it.forecasts.single().next == null }
            stage("CARD", card, listOf(json("""{"date":"$today","description":"Card payment","amount":6000,"reference":"00123458","type":"CREDIT"}""")), 0)
            val copy = book { it.total == 5 }.rows.first { it.reference == "00123458" }
            // An opposite statement leg goes to Pending. Both Pending and Matched
            // exclude the copy, so balance alone cannot establish that a write landed.
            assertEquals("PENDING", copy.remote?.kind)
            val action = mapOf("action" to mapOf("kind" to "MATCHED", "linkedId" to payoff.id))
            suspend fun transition(before: Entry, fields: Fields, expected: String): Entry {
                repo.edit(user, before, fields)
                val current = book { data ->
                    val row = data.rows.first { it.id == copy.id }
                    requireNotNull(row.remote).revision > requireNotNull(before.remote).revision
                }
                assertEquals(0L, current.accounts.first { it.type == "CARD" }.balance)
                assertEquals(130000L, current.board.summary.spending)
                return current.rows.first { it.id == copy.id }.also { assertEquals(expected, it.remote?.kind) }
            }
            val matched = transition(copy, action, "MATCHED")
            val released = transition(matched, mapOf("undo" to true), "PENDING")
            transition(released, action, "MATCHED")
            val end = book { it.total == 5 }
            assertEquals(-650000L, end.board.summary.bank)
            assertEquals(130000L, end.board.summary.spending)
            assertEquals(520000L, end.board.summary.owed)
            assertEquals(0L, end.board.summary.income)
            assertEquals(100000L, end.board.summary.byCategory["Food & Dining"])
            val export = ByteArrayOutputStream()
            repo.connected(user) { csv(Filter(), false, export) }
            assertTrue(export.toString("UTF-8").contains("00075918"))
            assertEquals(6, export.toString("UTF-8").lines().size)
            val personal = ByteArrayOutputStream()
            repo.connected(user) { csv(Filter(), true, personal) }
            assertEquals(3, personal.toString("UTF-8").lines().size)
            assertTrue(personal.toString("UTF-8").contains("1000.00"))
            val check = "ledger/accounts/$bank/reconcile"
            val result = repo.connected(user) { read(check, mapOf("date" to "$today")).asJsonObject }
            assertEquals(-549999L, result.pa("balance"))
            repo.connected(user, true) {
                send(check, mapOf("date" to "$today", "balance" to "-5499.99", "token" to result.text("token")).encode())
                send("budgets", mapOf("month" to today.monthValue, "year" to today.year,
                    "amount" to "1250.01", "categoryId" to "system-0").encode())
                val goal = send("goals", mapOf("name" to "Emergency fund", "targetAmount" to "1200.01").encode())
                send("goals/${goal.text("id")}/contributions", mapOf("amount" to "10.01", "date" to "$today").encode())
            }
            val checked = book { it.goals.isNotEmpty() }
            val verified = requireNotNull(checked.accounts.first { it.type == "BANK" }.verified)
            assertFalse(verified.stale)
            assertEquals(-549999L, verified.balance)
            assertEquals(100000L, checked.budgets.single().spent)
            assertEquals(125001L, checked.budgets.single().limit)
            assertEquals(1001L, checked.goals.single().saved)
        }
    }
}
