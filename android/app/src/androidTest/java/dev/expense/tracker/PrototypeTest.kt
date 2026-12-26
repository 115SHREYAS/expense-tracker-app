package dev.expense.tracker

import android.view.WindowManager
import androidx.activity.viewModels
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PrototypeTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    private fun waitFor(label: String) {
        ui.waitUntil(10000) { ui.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
    }

    private fun open() {
        val activity = ui.activity
        ui.runOnIdle { activity.viewModels<TrackerViewModel>().value.signOut() }
        ui.onNodeWithText("Open demo").performClick()
        waitFor("My spending")
    }

    private fun spending() = ui.onNodeWithTag("spending").fetchSemanticsNode()
        .config[androidx.compose.ui.semantics.SemanticsProperties.Text].single().text

    @Test fun quickEntryPreservesInputAndRequiresConfirmation() {
        open()
        val before = spending()
        val activity = ui.activity
        ui.runOnIdle { activity.startActivity(quickIntent(activity)) }
        waitFor("Voice entry")
        ui.onNodeWithTag("amount").performTextReplacement("42.07")
        ui.onNodeWithText("Voice entry").performScrollTo().performClick()
        ui.onNodeWithText("Start speaking").assertExists()
        ui.onNodeWithText("Close voice entry").performClick()
        ui.onNodeWithTag("amount").assertTextContains("42.07")
        ui.onNodeWithContentDescription("Cancel").performScrollTo().performClick()
        assertEquals(before, spending())
    }

    @Test fun floatingControlsFollowTheActivePage() {
        open()
        val add = ui.onNodeWithTag("add")
        val dock = ui.onNodeWithTag("navigation")
        val plus = add.assertHasClickAction().assertTextEquals("Add transaction")
            .assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp).fetchSemanticsNode().boundsInRoot
        val bar = dock.fetchSemanticsNode().boundsInRoot
        assertTrue(plus.width > plus.height)
        assertEquals(bar.center.x, plus.center.x, 1f)
        assertTrue(plus.bottom < bar.top)
        ui.onNodeWithTag("tab-Overview").assertIsSelected()
        for (name in listOf("Plan", "Accounts", "People", "Activity")) {
            ui.onNodeWithTag("tab-$name").assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
                .performClick().assertIsSelected()
            add.assertIsDisplayed()
        }
        val list = ui.onNodeWithTag("activity-list")
        assertTrue(list.fetchSemanticsNode().boundsInRoot.bottom > plus.bottom)
        val activity = ui.activity
        val entries = ui.runOnIdle { activity.viewModels<TrackerViewModel>().value.book.value!!.entries }
        list.performScrollToIndex(entries.lastIndex)
        val last = ui.onNodeWithText(entries.last().day).assertIsDisplayed().fetchSemanticsNode().boundsInRoot
        assertTrue(last.bottom < plus.top)
        assertEquals(plus, add.fetchSemanticsNode().boundsInRoot)
        add.performClick()
        dock.assertDoesNotExist()
        add.assertDoesNotExist()
        ui.onNodeWithContentDescription("Cancel").performClick()
        ui.onNodeWithTag("tab-Activity").assertIsSelected()
        ui.onNodeWithTag("inbox-link").performClick()
        add.assertDoesNotExist()
        ui.onNodeWithTag("tab-Activity").assertIsSelected().performClick()
        add.assertIsDisplayed()
        ui.onNodeWithTag("search").assertIsDisplayed()
    }

    @Test fun replayReviewSplitAndIgnore() {
        open()
        val before = spending()
        ui.onNodeWithTag("inbox-link").performClick()
        ui.onNodeWithText("Test alerts").performClick()
        val steps = listOf(
            "Samsung Pay · Dinner" to "Kaveri Restaurant",
            "HDFC · Bank" to "2 alerts grouped",
            "HDFC · Sms" to "3 alerts grouped",
        )
        for ((source, result) in steps) {
            ui.onNodeWithText("Replay alert").performClick()
            ui.onNodeWithText(source).performClick()
            // Parsing runs off the Compose clock. Wait for the result and the popup to close
            // before opening another menu over the same list.
            waitFor(result)
            ui.waitUntil(5000) { ui.onAllNodesWithText(source).fetchSemanticsNodes().isEmpty() }
            ui.onNodeWithText("Inbox (2)").assertExists()
        }
        ui.onNodeWithTag("tab-Overview").performClick()
        assertTrue(before == spending())
        ui.onNodeWithTag("inbox-link").performClick()
        ui.onNodeWithText("Kaveri Restaurant").performClick()
        ui.onNodeWithText("Split equally with Asha").performScrollTo().performClick()
        ui.onNodeWithText("₹300").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("Confirm").performScrollTo().performClick()
        waitFor("Inbox (1)")
        ui.onNodeWithText("Paper & Ink").performClick()
        ui.onNodeWithText("Ignore").performScrollTo().performClick()
        waitFor("Inbox is clear")
        ui.onNodeWithTag("tab-Overview").performClick()
        ui.waitUntil(5000) { before != spending() }
        ui.onNodeWithTag("tab-Activity").performClick()
        waitFor("₹600 paid")
        ui.onNodeWithText("−₹300").assertIsDisplayed()
    }

    @Test fun manualEntrySearchAndPrivacy() {
        open()
        ui.onNodeWithTag("add").performClick()
        ui.onNodeWithTag("confirm").performScrollTo().performClick()
        ui.onNodeWithText("Enter a description.").assertExists()
        ui.onNodeWithTag("merchant").performScrollTo().performTextInput("Sample bakery")
        ui.onNodeWithTag("amount").performScrollTo().performTextInput("34.50")
        ui.onNodeWithTag("confirm").performScrollTo().performClick()
        waitFor("My spending")
        ui.onNodeWithTag("tab-Activity").performClick()
        waitFor("Sample bakery")
        ui.onNodeWithText("−₹34.50").assertIsDisplayed()
        ui.onNodeWithTag("search").performTextInput("unmatched")
        waitFor("No transactions")
        ui.onNodeWithContentDescription("Clear search").performClick()
        ui.onNodeWithContentDescription("Hide amounts").performClick()
        for (tab in listOf("Accounts", "People", "Plan", "Activity", "Overview")) {
            ui.onNodeWithTag("tab-$tab").performClick()
            ui.onAllNodesWithText("₹", substring = true).assertCountEquals(0)
        }
        assertTrue(ui.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
        ui.onNodeWithContentDescription("Account").performClick()
        ui.onNodeWithText("Sign out").performClick()
        ui.onNodeWithText("Welcome back").assertIsDisplayed()
    }

    @Test fun repaymentRequiresClassificationAndNeverAddsIncome() {
        open()
        val activity = ui.activity
        val model = ui.runOnIdle { activity.viewModels<TrackerViewModel>().value }
        val before = model.dashboard.value!!.summary
        ui.onNodeWithTag("inbox-link").performClick()
        ui.onNodeWithText("Test alerts").performClick()
        ui.onNodeWithText("Replay alert").performClick()
        ui.onNodeWithText("Google Pay · Repayment").performClick()
        waitFor("Asha")
        ui.onNodeWithText("Asha").performClick()
        ui.onNodeWithTag("confirm").performScrollTo().performClick()
        ui.onNodeWithText("Choose how to record this credit.").assertExists()
        assertEquals(before, model.dashboard.value!!.summary)
        ui.onNodeWithText("Choose credit type").performScrollTo().performClick()
        ui.onNodeWithText("Repayment").performClick()
        ui.onNodeWithTag("confirm").performScrollTo().performClick()
        waitFor("Inbox (1)")
        ui.waitUntil(5000) { model.dashboard.value?.summary?.owed == before.owed - 10000 }
        val after = model.dashboard.value!!.summary
        assertEquals(before.bank + 10000, after.bank)
        assertEquals(before.income, after.income)
        assertEquals(before.spending, after.spending)
    }

    @Test fun themeAndPrivacySurviveRecreationAndReview() {
        open()
        ui.onNodeWithContentDescription("Account").performClick()
        ui.onNodeWithContentDescription("Dark theme").performClick()
        ui.onNodeWithContentDescription("Dark theme").assertIsSelected()
        ui.activityRule.scenario.recreate()
        waitFor("My spending")
        ui.onNodeWithContentDescription("Hide amounts").performClick()
        ui.activityRule.scenario.recreate()
        waitFor("Amounts hidden")
        ui.onNodeWithTag("inbox-link").performClick()
        ui.onNodeWithText("Paper & Ink").performClick()
        ui.onAllNodesWithText("₹", substring = true).assertCountEquals(0)
        ui.onNodeWithTag("amount").assertDoesNotExist()
        ui.onNodeWithText("Show amounts to continue").performClick()
        ui.onNodeWithTag("amount").assertTextContains("329")
    }
}
