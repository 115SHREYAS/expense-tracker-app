package dev.expense.tracker.sync

import android.app.*
import android.content.Context
import android.content.Intent
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import dev.expense.tracker.*
import java.time.LocalDateTime
import java.time.ZoneId
import kotlinx.coroutines.CancellationException

fun indiaNow(): LocalDateTime = LocalDateTime.now(ZoneId.of("Asia/Kolkata"))

private const val channel = "plan"
internal fun cancelNotice(context: Context, key: String) =
    context.getSystemService(NotificationManager::class.java).cancel(key, 1)

internal fun postNotice(context: Context, key: String): Boolean {
    if (android.os.Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
        != android.content.pm.PackageManager.PERMISSION_GRANTED) return false
    val manager = context.getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled()) return false
    manager.createNotificationChannel(NotificationChannel(channel, "Plan reminders", NotificationManager.IMPORTANCE_DEFAULT))
    if (manager.getNotificationChannel(channel).importance == NotificationManager.IMPORTANCE_NONE) return false
    val open = PendingIntent.getActivity(context, 1, Intent(context, MainActivity::class.java)
        .setAction("dev.expense.PLAN").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
    try {
        manager.notify(key, 1, Notification.Builder(context, channel)
            .setSmallIcon(R.drawable.mark).setContentTitle("Expense Tracker").setContentText("Review Plan")
            .setVisibility(Notification.VISIBILITY_SECRET).setLocalOnly(true).setContentIntent(open)
            .setTimeoutAfter(3600000).setAutoCancel(true).build())
    } catch (_: SecurityException) {
        // A grant can be withdrawn between checking the channel and delivery.
        return false
    }
    return true
}

class ReminderWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val key = inputData.getString("key") ?: return Result.failure()
        return try {
            if (!(applicationContext as TrackerApp).mobile.remind(key))
                androidx.work.WorkManager.getInstance(applicationContext).cancelUniqueWork("reminders-$key")
            Result.success()
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { Result.retry() }
    }
}
