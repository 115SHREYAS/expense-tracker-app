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
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

// Candidate identifiers for the emulator beta. Delivery by installed providers is unverified.
internal val packages = mapOf(
    "com.samsung.android.spay" to "Samsung Wallet",
    "com.google.android.apps.nbu.paisa.user" to "Google Pay",
    "com.phonepe.app" to "PhonePe", "net.one97.paytm" to "Paytm", "in.org.npci.upiapp" to "BHIM",
    "com.snapwork.hdfc" to "HDFC", "com.sbi.lotusintouch" to "SBI",
    "com.csam.icici.bank.imobile" to "ICICI", "com.axis.mobile" to "Axis",
    "com.ge.capital.konysbiapp" to "SBI Card", "com.americanexpress.android.acctsvcs.in" to "Amex",
)
private val senders = mapOf("HDFCBK" to "HDFC", "SBIINB" to "SBI", "SBIPSG" to "SBI",
    "ICICIB" to "ICICI", "AXISBK" to "Axis", "SBICRD" to "SBI Card", "AMEXIN" to "Amex")
internal fun bankSender(sender: String): String? {
    val code = Regex("""(?:[A-Z]{2}-)?([A-Z]{6})(?:-[ST])?""").matchEntire(sender)?.groupValues?.get(1)
    return senders[code]
}

fun Profile.testLedger() = Build.HARDWARE in setOf("ranchu", "goldfish") &&
    email.endsWith("@example.test") && id.startsWith("http://127.0.0.1:8787/")
fun Context.smsAllowed() = checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

internal suspend fun Context.ingest(mobile: MobileLedger, user: Profile, source: String, sms: Boolean,
                                    time: Long, body: () -> String?) {
    if (!user.testLedger()) return
    val saved = mobile.capture(user, source, sms) {
        if (if (sms) !smsAllowed() else !listenerEnabled(this)) return@capture null
        val draft = AlertParser.parse(UUID.randomUUID().toString(), source, body() ?: return@capture null, sms)
        // Demo account labels must never determine the user's funding account.
        draft?.copy(account = null, receivedAt = time,
            date = Instant.ofEpochMilli(time).atZone(ZoneId.of("Asia/Kolkata")).toLocalDate())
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
