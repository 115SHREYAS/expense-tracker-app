package dev.expense.tracker.capture

import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Process
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationManagerCompat
import dagger.hilt.android.AndroidEntryPoint
import dev.expense.tracker.sync.MobileLedger
import java.util.UUID
import javax.inject.Inject
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow

internal val connected = MutableStateFlow(false)

internal fun listenerEnabled(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= 27) {
        context.getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(context, PaymentListener::class.java))
    } else context.packageName in NotificationManagerCompat.getEnabledListenerPackages(context)

@AndroidEntryPoint
class PaymentListener : NotificationListenerService() {
    @Inject lateinit var mobile: MobileLedger
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() { connected.value = true }

    override fun onListenerDisconnected() {
        connected.value = false
        runCatching {
            if (listenerEnabled(this)) requestRebind(ComponentName(this, PaymentListener::class.java))
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val source = packages[sbn.packageName] ?: return
        if (!connected.value || sbn.user != Process.myUserHandle()) return
        val notice = sbn.notification
        if (notice.flags and (Notification.FLAG_GROUP_SUMMARY or Notification.FLAG_ONGOING_EVENT) != 0) return
        val recipient = mobile.captureRecipient()
        scope.launch {
            try {
                withTimeout(8000) {
                    val user = recipient() ?: return@withTimeout
                    mobile.capture(user, source, false) {
                        if (!connected.value || !listenerEnabled(this@PaymentListener)) return@capture null
                        val extras = notice.extras
                        if (extras.containsKey(Notification.EXTRA_TEXT_LINES) ||
                            extras.containsKey(Notification.EXTRA_MESSAGES)) return@capture null
                        fun field(key: String) = extras.getCharSequence(key)?.toString()
                        val draft = PaymentAlerts.notification(source, field(Notification.EXTRA_TITLE),
                            field(Notification.EXTRA_TEXT), field(Notification.EXTRA_BIG_TEXT), sbn.postTime)
                            ?: return@capture null
                        // Apps reuse notification IDs. Only identify updates to the same
                        // instance when a creation time is available.
                        val time = notice.`when`
                        val delivery = if (time <= 0) null else
                            UUID.nameUUIDFromBytes("${sbn.key}/$time".toByteArray()).toString()
                        draft.copy(delivery = delivery)
                    }
                }
            } catch (_: Exception) {
                // Malformed extras, revoked access and timeouts must never log alert contents.
            }
        }
    }

    override fun onDestroy() {
        connected.value = false
        scope.cancel()
        super.onDestroy()
    }
}
