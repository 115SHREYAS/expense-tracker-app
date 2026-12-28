package dev.expense.tracker.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.content.pm.PackageManager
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.expense.tracker.BuildConfig
import dev.expense.tracker.capture.*
import dev.expense.tracker.sync.*
import java.text.DateFormat
import java.util.Date

internal fun smsCheckTime(time: Long): String =
    DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.MEDIUM).format(Date(time))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CaptureSettings(mobile: MobileLedger, user: Profile, state: InboxState,
                             extra: @Composable () -> Unit = {}) {
    val context = LocalContext.current
    var sheet by remember { mutableStateOf(false) }
    var clear by remember { mutableStateOf(false) }
    var listener by remember { mutableStateOf(false) }
    var sms by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf("") }
    val bound by connected.collectAsStateWithLifecycle()
    val localSms by mobile.localSmsEnabled.collectAsStateWithLifecycle(false)
    val consent = state.consent
    LifecycleResumeEffect(user.generation) {
        listener = runCatching { listenerEnabled(context) }.getOrDefault(false)
        sms = context.checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
        onPauseOrDispose {}
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        sms = it
        note = if (it) "" else "SMS access unavailable. Manual entry and import still work."
    }
    val notificationsOn = listener && bound && !consent.muteNotifications && consent.notifications.isNotEmpty()
    val smsOn = sms && !consent.muteSms && consent.sms.isNotEmpty()
    val status = when {
        consent.paused -> "Paused"
        notificationsOn && smsOn -> "On"
        notificationsOn -> "Notifications only"
        smsOn -> "SMS only"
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
            Note(if (localSms) "Selected bank SMS can create local drafts while locked or after your session expires."
                else if (user.biometric) "Biometric lock stops capture when you leave Expense Tracker."
                else "Selected sources can create drafts in the background while you’re signed in. You can close the app.")
            Note("Encrypted drafts keep payment details and a masked account hint. Alert text is discarded. Only confirmed payments sync.")
            Note("Signing out stops all capture. App notifications need an active, unlocked session. Missed alerts are not backfilled.")
            Note(state.last?.let { "Last capture · " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(it)) }
                ?: "No alerts captured yet")
            Link(if (consent.paused) "Resume capture" else "Pause capture") {
                mobile.configure(user) { it.copy(paused = !it.paused) }
            }
            Link("Clear drafts") { clear = true }
            DividerLine()
            Section("App notifications")
            Note("Android grants broad access to notifications, including personal content. You can revoke access in Settings.")
            Note(when {
                !listener -> "Access off"
                !bound -> "Access granted · waiting for Android to connect"
                else -> "Listener connected · ${consent.notifications.size} selected"
            })
            if (consent.notifications.isNotEmpty()) Channel("Capture notifications", !consent.muteNotifications) { checked ->
                mobile.configure(user) { it.copy(muteNotifications = !checked) }
            }
            Sources(packages.values.distinct(), consent.notifications) { name, checked ->
                mobile.configure(user) { it.copy(notifications = if (checked) it.notifications + name else it.notifications - name) }
            }
            if (listener || consent.notifications.isNotEmpty()) {
                Link(if (listener) "Manage notification access" else "Allow notification access") {
                    settings(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                }
            }
            DividerLine()
            Section("Incoming bank SMS")
            Note("If a payment app hides the amount, select your bank here. New payments appear in Inbox for review.")
            Note("Android delivers new SMS from all senders. No history is read. Bank headers can be spoofed.")
            Note(if (sms) "Access granted · ${consent.sms.size} selected" else "SMS access off")
            val check = state.lastSms
            if (check != null) {
                val time = smsCheckTime(check.time)
                val result = when (check.result) {
                    SmsResult.Captured -> "Draft created or updated"
                    SmsResult.Duplicate -> "Payment already seen"
                    SmsResult.Skipped -> "No clear payment found"
                }
                Note("Last bank SMS checked · $time · $result")
            } else if (smsOn && !consent.paused) Note("No selected bank SMS checked this session.")
            if (consent.sms.isNotEmpty()) Channel("Capture SMS", !consent.muteSms) { checked ->
                mobile.configure(user) { it.copy(muteSms = !checked) }
            }
            if (BuildConfig.FLAVOR == "sms" && (localSms || consent.sms.isNotEmpty())) {
                Note("Keep SMS capture on for this account after login expiry and while locked. Drafts stay encrypted on this phone until you sign in and review them. You can stop this from the sign-in screen.")
                Channel("Keep SMS capture on while locked or expired", localSms) { checked ->
                    if (checked) mobile.enableLocalSms(user) else mobile.stopLocalSms()
                }
            }
            Sources(BankSms.banks, consent.sms) { name, checked ->
                mobile.configure(user) { it.copy(sms = if (checked) it.sms + name else it.sms - name) }
            }
            if (!sms && consent.sms.isNotEmpty()) Link("Allow incoming SMS") {
                permission.launch(Manifest.permission.RECEIVE_SMS)
            }
            Link("Manage Android permissions") {
                settings(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName)))
            }
            if (note.isNotBlank()) Note(note)
            extra()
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

@Composable
private fun Channel(name: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Switch, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically) {
        Text(name, Modifier.weight(1f))
        Switch(checked, onCheckedChange = null)
    }
}
