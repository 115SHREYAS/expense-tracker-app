package dev.expense.tracker

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import dev.expense.tracker.data.calculatedPaise
import dev.expense.tracker.sync.*
import dev.expense.tracker.ui.*
import java.io.File
import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private fun connectedFixture(): ConnectedBook {
    val home = Cache("me", "home", 0, """{"period":"Month","today":"2027-01-03","budgets":{},
        "ledger":{"groups":[{"id":"trip","name":"Weekend","members":["Ana","Raj"]}],
        "claims":[{"id":"one","person":"Ana","bill":"Dinner","remaining":50.15,"receivable":true,"groupId":"trip","billId":"t1"},
          {"id":"two","person":" ANA ","bill":"Cab","remaining":80,"receivable":false,"billId":"t2"}],
        "planning":{"cycle":{"startDay":25},"daysLeft":22,"availablePaise":1950000,"dailyPaise":88636,
        "incomePaise":9000000,"personalPaise":3250000,"commitmentsPaise":1800000,"savingsPaise":2000000,
        "contributedPaise":0,"neededPaise":2000000,"pending":0,"review":0,
        "bills":[{"id":"rent","name":"Rent","due":"2026-12-29","amountPaise":1800000}]},
        "accounts":[{"id":"bank","type":"BANK","name":"Everyday"}]},
        "categories":[{"id":"food","name":"Dining"},{"id":"travel","name":"Transport"}],
        "overview":{"summary":{"totalExpense":32500,"totalIncome":90000,"bankChange":57500},
        "recent":[{"id":"t1","kind":"EXPENSE","date":"2027-01-02","description":"City Cafe",
          "amount":500,"personalAmount":500,"type":"DEBIT","revision":1,"isSplit":false,"category":{"name":"Food & Dining"}},
          {"id":"t2","kind":"EXPENSE","date":"2026-12-25","description":"Tuition",
          "amount":32000,"personalAmount":32000,"type":"DEBIT","revision":1,"isSplit":false,"category":{"name":"Education"}}],
        "days":[{"date":"2026-12-25","amount":32000},{"date":"2027-01-02","amount":500}]}}""")
    return connectedBook(listOf(home), emptyList(), Filter())!!
}

class EntryPlanningTest {
    @Test fun groupedBillsNeverOffsetUnrelatedShares() {
        val book = connectedFixture()
        assertEquals(listOf("Ana", "Raj"), book.groups.single().members)
        assertEquals(-2985L, book.balances(null).single().net)
        val trip = book.balances("trip").single()
        assertEquals(5015L, trip.net)
        assertEquals("t1", trip.shares.single().billId)
        assertFalse(trip.action(5015).encode().contains("two"))
        val input = PaymentInput("p1", "Cafe", 12000L, book.asOf, "bank", null, false,
            "UPI", null, null, listOf("Ana"), groupId = "trip")
        assertEquals("trip", json(input.request()).text("groupId"))
    }

    @Test fun importedDebitCanSettleOneGroupDespiteAnOverallCredit() {
        val original = connectedFixture()
        val share = original.settlements.single().shares.first()
        val trip = share.copy(remaining = 10000)
        val cab = share.copy(id = "cab", remaining = 15000, collect = false)
        val other = share.copy(id = "other", remaining = 10000, groupId = "home")
        val book = original.copy(settlements = listOf(Settlement("Ana", listOf(trip, cab, other))))
        val choices = book.settlementOptions(credit = false, amount = 5000)
        val net = choices.single { it.shares.size > 1 }
        assertEquals("Weekend", net.groupName)
        assertEquals(-5000L, net.net)
        assertEquals(listOf(trip, cab), net.shares)
        assertFalse(net.action(5000).encode().contains("other"))
        assertTrue(choices.any { it.shares == listOf(cab) })
    }

    @Test fun calculatorRoundsOnlyAtTheEnd() {
        assertEquals(17000L, calculatedPaise("120+25×2"))
        assertEquals(3333L, calculatedPaise("100÷3"))
        assertEquals(100L, calculatedPaise("1÷3×3"))
        assertEquals(1L, calculatedPaise(".01/2"))
        assertEquals(500L, calculatedPaise("10−2*3+1"))
        for (invalid in listOf("1/0", "0.001", "0", "2-", "-5", "1.1.1", "1-2", "2++2", "1e2", "9999999999*2"))
            assertNull(invalid, calculatedPaise(invalid))
    }

    @Test fun onlyPostedDatesInMatchingCalendarMonthCanClearTheReservation() {
        val book = connectedFixture()
        assertTrue(book.billsFor(book.asOf).isEmpty())
        val day = LocalDate.parse("2026-12-30")
        val bill = book.billsFor(day).single()
        assertEquals("rent", bill.id)
        assertTrue(book.copy(asOf = day.minusDays(1)).billsFor(day).isEmpty())
        val entry = PaymentInput("p1", "Rent", bill.amount, day, "bank", null, false, "BANK",
            null, null, emptyList(), scheduleId = bill.id)
        assertEquals("rent", json(entry.request()).text("scheduleId"))
        assertThrows(IllegalArgumentException::class.java) { entry.copy(income = true).request() }
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34], qualifiers = "w360dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EntryUiTest {
    @get:Rule val ui = createComposeRule()

    @Test fun upiAddressAndAmountAreExplicitAndEncoded() {
        val uri = requireNotNull(upiUri("demo@bank", "A & B", 5015L))
        assertEquals("upi", uri.scheme)
        assertEquals("50.15", uri.getQueryParameter("am"))
        assertEquals("A & B", uri.getQueryParameter("pn"))
        assertNull(upiUri("demo@bank&am=9", "Ana", 123L))
        assertNull(upiUri("demo@bank", "Ana", 0))
    }

    @Test fun preferencesUseOwnerAndClearWhenDisabled() {
        val app = RuntimeEnvironment.getApplication()
        val user = Profile("test-a", "", false, "one")
        val first = QuickDefaults(app, user)
        first.save(true, "bank", "UPI", "dining")
        first.save(true, "wallet", "CASH", "ride")
        assertEquals(listOf("ride", "dining"), first.recent)
        assertEquals("wallet", first.bank)
        assertNull(QuickDefaults(app, user.copy(id = "test-b")).bank)
        first.save(false, "bank", "UPI", "medical")
        assertTrue(first.recent.isEmpty())
        assertNull(first.bank)
        assertNull(first.method)
        assertFalse(first.enabled)
    }

    @Test fun calculatorAppliesOnlyWhenAccepted() {
        var input by mutableStateOf("120")
        ui.setContent { TrackerTheme(true) { Calculator(input) { input = it } } }
        ui.onNodeWithText("Calculator").performClick()
        for (k in listOf("Add", "2", "5", "Multiply", "2")) ui.onNodeWithContentDescription(k).performClick()
        assertEquals("120", input)
        ui.onNodeWithText("Use ₹170").performScrollTo().performClick()
        ui.runOnIdle { assertEquals("170.00", input) }
    }

    @Test fun connectedEntryUsesShortcutsButNeverAutoLinksABill() {
        val book = connectedFixture()
        ui.setContent {
            TrackerTheme(false) {
                TransactionForm(null, 0, { _, _, _ -> }, {}, {}, {}, book, null, null)
            }
        }
        ui.onNodeWithText("Income").performClick()
        ui.onNodeWithText("Dining").assertDoesNotExist()
        ui.onNodeWithText("Expense").performClick()
        ui.onNodeWithTag("amount").performTextInput("18000")
        ui.onNodeWithText("Dining").performScrollTo().performClick()
        ui.onNodeWithText("Description (defaults to Dining)").assertExists()
        ui.onNodeWithText("More details").performScrollTo().performClick()
        ui.onNodeWithTag("date").performScrollTo().performTextReplacement("2026-12-29")
        ui.onNodeWithText("Link bill · Rent", substring = true).performScrollTo().performClick()
        ui.onNodeWithText("Linked to Rent · Remove").assertExists()
        ui.onNodeWithTag("date").performScrollTo().performTextReplacement("2027-01-01")
        ui.onNodeWithText("Linked to Rent · Remove").assertDoesNotExist()
    }

    @Test fun connectedOverviewHonoursPrivacyAndExpandsTheBreakdown() {
        val book = connectedFixture()
        var hidden by mutableStateOf(false)
        lateinit var root: View
        ui.setContent {
            root = LocalView.current
            TrackerTheme(true, hidden) {
                Surface(Modifier.requiredSize(360.dp, 800.dp).testTag("connected"), color = colors.background) {
                    Overview(book.board, 0, false, 0.dp, {}, {}, book, { EntryRow(it, book.categories) {} }) {}
                }
            }
        }
        ui.onNodeWithText("₹19,500").assertIsDisplayed()
        ui.onNodeWithText("Review unpaid bills").assertIsDisplayed()
        val bounds = ui.onNodeWithTag("connected").fetchSemanticsNode().boundsInRoot
        ui.runOnIdle {
            val bitmap = Bitmap.createBitmap(360, 800, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            canvas.translate(-bounds.left, -bounds.top)
            root.draw(canvas)
            val file = File("build/screenshots/connected-360-dark.png")
            file.parentFile?.mkdirs()
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        ui.onNodeWithText("Breakdown").performClick()
        ui.onNodeWithText("Rent · 29 Dec 2026").assertExists()
        ui.runOnIdle { hidden = true }
        ui.onNodeWithText("₹", substring = true).assertDoesNotExist()
    }
}
