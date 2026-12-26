package dev.expense.tracker

import android.app.Application
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Intent
import android.os.Build
import android.service.quicksettings.TileService
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowService

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [33, 34], shadows = [TileHost::class])
class QuickEntryTest {
    @Test fun tileWaitsForUnlockAndOpensOnlyQuickAdd() {
        val service = Robolectric.buildService(ExpenseTile::class.java).create()
        try {
            val tile = service.get()
            val host = Shadow.extract<TileHost>(tile)
            tile.onClick()
            assertNull(host.intent)
            assertNull(host.pending)
            requireNotNull(host.unlock).run()
            val launch = if (Build.VERSION.SDK_INT >= 34) {
                assertNull(host.intent)
                val pending = requireNotNull(host.pending)
                assertTrue(pending.isImmutable)
                assertTrue(pending.isActivity)
                shadowOf(pending).savedIntent
            } else {
                assertNull(host.pending)
                requireNotNull(host.intent)
            }
            assertEquals(ComponentName(tile, MainActivity::class.java), launch.component)
            assertEquals(QUICK_ADD, launch.action)
            assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP, launch.flags)
            assertNull(launch.extras)
            assertNull(launch.data)
        } finally { service.destroy() }
    }
}

// Stand in for SystemUI only. Exercise the app's real TileService callback and PendingIntent.
@Implements(TileService::class)
class TileHost : ShadowService() {
    var unlock: Runnable? = null
    var intent: Intent? = null
    var pending: PendingIntent? = null

    @Implementation fun unlockAndRun(action: Runnable) { unlock = action }
    @Implementation fun startActivityAndCollapse(value: Intent) { intent = value }
    @Implementation(minSdk = 34) fun startActivityAndCollapse(value: PendingIntent) { pending = value }
}
