package dev.expense.tracker

import android.app.Application
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import dev.expense.tracker.capture.Fixture
import dev.expense.tracker.data.SampleLedger
import dev.expense.tracker.data.money
import dev.expense.tracker.ui.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34], qualifiers = "w360dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class JourneyTest {
    @get:Rule val ui = createComposeRule()

    @Test fun inboxKeepsTheSameVisibleDraftDuringBurst() {
        val ledger = SampleLedger().apply { open(large = true) }
        val model = TrackerViewModel(ledger)
        val anchor = ledger.book.value!!.inbox[82]
        ui.setContent { TrackerTheme(false) { Tracker(model, Appearance.Light, {}, {}) } }
        ui.waitUntil(15000) { model.dashboard.value != null }
        ui.onNodeWithTag("inbox-link").performClick()
        ui.onNodeWithTag("inbox-list").performScrollToIndex(80)
        fun position() = ui.onNodeWithText(money(-anchor.amount)).assertIsDisplayed()
            .fetchSemanticsNode().boundsInRoot.top
        val top = position()
        val sources = listOf(Fixture.Dinner.parse()!!, Fixture.Bank.parse()!!)
        repeat(25) { pair ->
            sources.forEachIndexed { index, draft ->
                ledger.capture(draft.copy(id = "burst-$pair-$index", reference = "BURST-${1000 + pair}"))
            }
            ui.onNodeWithText("Inbox (${251 + pair})").assertExists()
            assertEquals(top, position())
        }
        assertEquals(10000, ledger.book.value!!.entries.size)
    }

    @Test fun largeTypePreservesTabLabelsAndQuickEntryFocus() {
        val model = TrackerViewModel(SampleLedger().apply { open() })
        var hidden by mutableStateOf(true)
        ui.setContent {
            CompositionLocalProvider(LocalDensity provides Density(1f, 1.4f)) {
                TrackerTheme(true, hidden) {
                    Tracker(model, Appearance.Dark, {}, { hidden = !hidden }, Modifier.requiredSize(360.dp, 500.dp))
                }
            }
        }
        ui.waitUntil(15000) { model.dashboard.value != null }
        Tab.entries.forEach { tab ->
            ui.onNodeWithTag("tab-${tab.name}").assertContentDescriptionEquals(tab.name)
                .assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp).assertHasClickAction()
        }
        ui.onNodeWithText("₹", substring = true).assertDoesNotExist()
        ui.runOnIdle { model.shortcut = "add" }
        ui.onNodeWithTag("amount").assertDoesNotExist()
        ui.onNodeWithText("Show amounts to continue").performClick()
        ui.onNodeWithTag("amount").performTextInput("123456.78")
        ui.onNodeWithTag("amount").performImeAction()
        ui.onNodeWithTag("merchant").assertIsFocused().performTextInput("City Cafe")
        ui.runOnIdle { model.shortcut = "add" }
        ui.onNodeWithTag("merchant").assertTextContains("City Cafe")
        ui.onNodeWithTag("amount").assertTextContains("123456.78")
        ui.onNodeWithContentDescription("Cancel").performScrollTo().performClick()
        ui.onNodeWithTag("tab-Overview").assertIsSelected()
    }
}
