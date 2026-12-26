package dev.expense.tracker.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.expense.tracker.capture.*
import dev.expense.tracker.sync.*
import java.text.DateFormat
import java.util.Date

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CaptureSetup(mobile: MobileLedger, user: Profile, state: InboxState) {
    if (!user.testLedger()) return
    val context = LocalContext.current
    var sheet by remember { mutableStateOf(false) }
    var clear by remember { mutableStateOf(false) }
    var listener by remember { mutableStateOf(false) }
    var sms by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    val consent = state.consent
    LifecycleResumeEffect(user.generation) {
        listener = listenerEnabled(context)
        sms = context.smsAllowed()
        onPauseOrDispose {}
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        sms = context.smsAllowed()
        note = if (it) "" else "Access denied. You can still add payments manually."
    }
    val status = when {
        consent.paused -> "Paused"
        listener && consent.notifications.isNotEmpty() || sms && consent.sms.isNotEmpty() -> "On"
        else -> "Off"
    }
    Section("Capture · $status") { Link("Manage capture") { sheet = true } }
    if (!sheet) return
    fun settings(intent: Intent) {
        runCatching { context.startActivity(intent) }.onFailure { note = "Open Android settings to change access." }
    }
    ModalBottomSheet(onDismissRequest = { sheet = false }, containerColor = colors.surface) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Section("Capture · $status") { Link("Done") { sheet = false } }
            Note("Choose sources on this test emulator. Only structured drafts stay on this device. Nothing posts until you confirm. Sign-out stops capture.")
            Note(state.last?.let { "Last capture · " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(it)) }
                ?: "No alerts captured yet")
            Link(if (consent.paused) "Resume capture" else "Pause capture") {
                mobile.configure(user) { it.copy(paused = !it.paused) }
            }
            DividerLine()
            Section("App notifications")
            Note("Android grants access to all notifications. Only selected apps are parsed. Turn access off in Android settings at any time.")
            Sources(packages.values.toList(), consent.notifications) { name, checked ->
                mobile.configure(user) { it.copy(notifications = if (checked) it.notifications + name else it.notifications - name) }
            }
            Link(if (listener) "Manage notification access" else "Allow notification access") {
                settings(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
            DividerLine()
            Section("Incoming bank SMS")
            Note("Android delivers new SMS from all senders. Only selected bank alerts are parsed. The app never reads message history.")
            Sources(AlertParser.banks.toList(), consent.sms) { name, checked ->
                mobile.configure(user) { it.copy(sms = if (checked) it.sms + name else it.sms - name) }
            }
            Link(if (sms) "Manage SMS access" else "Allow incoming SMS") {
                if (sms) settings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName)))
                else permission.launch(Manifest.permission.RECEIVE_SMS)
            }
            if (Build.VERSION.SDK_INT >= 33) Link("Allow generic Inbox notices") {
                permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (note.isNotBlank()) Note(note)
            DividerLine()
            Link("Clear drafts") { clear = true }
        }
    }
    if (clear) AlertDialog(onDismissRequest = { clear = false }, title = { Text("Clear all drafts?") },
        text = { Text("This removes unconfirmed alerts. Approved payments and queued changes stay intact.") },
        confirmButton = { Link("Clear") { mobile.clearDrafts(user); clear = false } },
        dismissButton = { Link("Cancel") { clear = false } })
}

@Composable
private fun Sources(names: List<String>, selected: Set<String>, change: (String, Boolean) -> Unit) {
    names.forEach { name ->
        val checked = name in selected
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Checkbox) { change(name, it) },
            verticalAlignment = Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f))
            Checkbox(checked, onCheckedChange = null)
        }
    }
}
