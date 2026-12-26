package dev.expense.tracker

import android.app.NotificationManager
import androidx.activity.viewModels
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import dev.expense.tracker.capture.Fixture
import dev.expense.tracker.capture.listenerEnabled
import dev.expense.tracker.capture.sendTestNotification
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NotificationTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    @Test fun syntheticProvidersThroughSystemListener() {
        val activity = ui.activity
        val manager = activity.getSystemService(NotificationManager::class.java)
        assumeTrue("Grant test listener and notification access on an isolated device",
            manager.areNotificationsEnabled() && listenerEnabled(activity))
        val model = ui.runOnIdle { activity.viewModels<TrackerViewModel>().value }
        ui.runOnIdle { model.signOut() }
        ui.onNodeWithText("Open demo").performClick()
        ui.waitUntil(10000) { model.dashboard.value != null }
        val original = model.book.value!!.entries
        val sequence = listOf(Fixture.Dinner, Fixture.Bank, Fixture.Tap, Fixture.Card, Fixture.Grocery,
            Fixture.Repayment, Fixture.Train, Fixture.Tea)
        for (fixture in sequence) {
            assertTrue("Notification listener did not connect", runBlocking { sendTestNotification(activity, fixture) })
            val parsed = requireNotNull(fixture.parse())
            ui.waitUntil(10000) {
                model.book.value!!.inbox.any { it.key == parsed.key && fixture.source in it.sources }
            }
        }
        assertEquals(7, model.book.value!!.inbox.size)
        assertEquals(original, model.book.value!!.entries)
    }
}
