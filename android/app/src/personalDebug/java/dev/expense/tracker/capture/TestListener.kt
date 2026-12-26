package dev.expense.tracker.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.ComponentName
import android.os.Build
import android.os.Bundle
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationManagerCompat
import dagger.hilt.android.AndroidEntryPoint
import dev.expense.tracker.R
import dev.expense.tracker.data.SampleLedger
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

private const val KEY = "sample_alert"
private const val CHANNEL = "sample_payments"
internal val connected = MutableStateFlow(false)

fun listenerEnabled(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= 27) {
        context.getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(context, TestListener::class.java))
    } else {
        context.packageName in NotificationManagerCompat.getEnabledListenerPackages(context)
    }

suspend fun sendTestNotification(context: Context, fixture: Fixture): Boolean {
    require(!fixture.sms)
    // Permission survives a process restart, but Android may need several seconds to rebind.
    if (withTimeoutOrNull(20_000) { connected.first { it } } == null) return false
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Sample payments", NotificationManager.IMPORTANCE_LOW))
    val notification = Notification.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.mark)
        .setContentTitle("Expense Tracker")
        .setContentText("Sample payment ready for review")
        .setVisibility(Notification.VISIBILITY_SECRET)
        .setLocalOnly(true)
        .setTimeoutAfter(15_000)
        .setExtras(Bundle().apply { putString(KEY, fixture.name) })
        .build()
    return try {
        manager.notify(fixture.ordinal + 1, notification)
        true
    } catch (_: SecurityException) {
        // Access may be revoked while waiting for the system binding.
        false
    }
}

@AndroidEntryPoint
class TestListener : NotificationListenerService() {
    @Inject lateinit var ledger: SampleLedger
    @Inject lateinit var mobile: dev.expense.tracker.sync.MobileLedger
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override fun onListenerConnected() {
        connected.value = true
    }

    override fun onListenerDisconnected() {
        connected.value = false
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val notice = sbn.notification
        if (notice.flags and Notification.FLAG_GROUP_SUMMARY != 0 || sbn.user != android.os.Process.myUserHandle()) return
        if (!testEmulator || sbn.packageName != packageName || notice.channelId != CHANNEL) return
        val token = notice.extras.getString(KEY)
        val fixture = Fixture.entries.find { it.name == token && !it.sms } ?: return
        val source = if (fixture.source == "Samsung Pay") "Samsung Wallet" else fixture.source
        if (ledger.book.value != null) {
            scope.launch { fixture.parse()?.let(ledger::capture) }
            return
        }
        val recipient = mobile.captureRecipient()
        scope.launch {
            val user = recipient() ?: return@launch
            runCatching { ingest(mobile, user, source, false, sbn.postTime) { fixture.text } }
        }
    }

    override fun onDestroy() {
        connected.value = false
        scope.cancel()
        super.onDestroy()
    }
}
