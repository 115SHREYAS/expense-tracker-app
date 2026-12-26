package dev.expense.tracker.ui

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import dev.expense.tracker.capture.Fixture
import dev.expense.tracker.capture.listenerEnabled
import dev.expense.tracker.capture.sendTestNotification
import kotlinx.coroutines.launch

@Composable
internal fun NotificationTestButton(onStatus: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var explain by remember { mutableStateOf(false) }
    fun send() {
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!listenerEnabled(context)) {
            explain = true
        } else if (!manager.areNotificationsEnabled()) {
            onStatus("Notifications are off. You can still replay an alert.")
        } else {
            scope.launch {
                onStatus("Waiting for the test listener…")
                onStatus(if (sendTestNotification(context, Fixture.Dinner)) {
                    "Test notification sent. Check for Kaveri Restaurant."
                } else "Listener unavailable. Check access or use Replay alert.")
            }
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) send() else onStatus("Permission denied. You can still replay an alert.")
    }
    Link("Test notification") {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        else send()
    }
    if (explain) AlertDialog(onDismissRequest = { explain = false }, title = { Text("Test notification access") },
        text = { Text("Android grants access to notifications from all apps. This test accepts only this app’s synthetic alerts. Use a test device. You can replay alerts without access.") },
        confirmButton = {
            Link("Open settings") {
                explain = false
                runCatching { context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
                    .onFailure { onStatus("Notification settings unavailable. Use Replay alert.") }
            }
        }, dismissButton = { Link("Cancel") { explain = false } })
}
