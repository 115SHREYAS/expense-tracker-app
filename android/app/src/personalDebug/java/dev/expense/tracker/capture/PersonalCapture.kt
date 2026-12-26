package dev.expense.tracker.capture

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import dev.expense.tracker.R
import dev.expense.tracker.sync.MobileLedger
import dev.expense.tracker.sync.Profile

internal val testEmulator = Build.HARDWARE in setOf("ranchu", "goldfish")
fun Profile.testLedger() = testEmulator &&
    email.endsWith("@example.test") && id.startsWith("http://127.0.0.1:8787/")
fun Context.smsAllowed() = checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

internal suspend fun Context.ingest(mobile: MobileLedger, user: Profile, source: String, sms: Boolean,
                                    time: Long, body: () -> String?) {
    if (!user.testLedger()) return
    val saved = mobile.capture(user, source, sms) {
        if (if (sms) !smsAllowed() else !listenerEnabled(this)) return@capture null
        val text = body() ?: return@capture null
        if (sms) BankSms.parse(source, text, time)
        else PaymentAlerts.notification(source, null, text, null, time)
    }
    if (!saved || mobile.profile.value != user) return
    val manager = getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled()) return
    val channel = "inbox"
    manager.createNotificationChannel(NotificationChannel(channel, "Inbox", NotificationManager.IMPORTANCE_LOW))
    try {
        manager.notify(1000, Notification.Builder(this,channel).setSmallIcon(R.drawable.mark)
            .setContentTitle("Expense Tracker").setContentText("Open Inbox to review a new alert.")
            .setVisibility(Notification.VISIBILITY_PUBLIC).setLocalOnly(true).setAutoCancel(true)
            .setTimeoutAfter(60_000).build())
    } catch (_: SecurityException) { /* Permission was withdrawn. */ }
}
