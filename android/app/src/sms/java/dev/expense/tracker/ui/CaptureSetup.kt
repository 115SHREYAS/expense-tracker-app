package dev.expense.tracker.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import dev.expense.tracker.capture.BankSms
import dev.expense.tracker.capture.canReceiveSms
import dev.expense.tracker.sync.*
import java.text.DateFormat
import java.util.Date

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CaptureSetup(mobile: MobileLedger, user: Profile, state: InboxState) {
    val context = LocalContext.current
    var sheet by remember { mutableStateOf(false) }
    var clear by remember { mutableStateOf(false) }
    var allowed by remember { mutableStateOf(context.canReceiveSms()) }
    var denied by remember { mutableStateOf(false) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        allowed = context.canReceiveSms()
        denied = !allowed
    }
    LifecycleResumeEffect(user.generation) {
        allowed = context.canReceiveSms()
        if (allowed) denied = false
        onPauseOrDispose {}
    }
    val consent = state.consent
    val status = when {
        !allowed || consent.sms.isEmpty() -> "Off"
        consent.paused -> "Paused"
        else -> "On"
    }
    Section("Bank SMS · $status") { Link("Manage SMS") { sheet = true } }
    if (!sheet) return
    ModalBottomSheet(onDismissRequest = { sheet = false }, containerColor = colors.surface) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp)) {
            Section("Bank SMS · $status") { Link("Done") { sheet = false } }
            Note("Android delivers new SMS from all senders, even in the background. Expense Tracker checks the sender and parses only selected bank alerts on this phone. It never reads your message history.")
            Note("Encrypted drafts keep the amount, date, payee, reference and masked account hint. The message itself is discarded. Only payments you confirm sync to your ledger.")
            Note("Capture stops when you sign out or the ledger locks. Missed messages are not imported later. Check against your statement.")
            Note(state.last?.let { "Last draft · " + DateFormat.getDateTimeInstance().format(Date(it)) }
                ?: "No bank alerts captured yet")
            BankSms.banks.forEach { name ->
                val checked = name in consent.sms
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Checkbox) { add ->
                    mobile.configure(user) { it.copy(sms = if (add) it.sms + name else it.sms - name) }
                }, verticalAlignment = Alignment.CenterVertically) {
                    Text(name, Modifier.weight(1f))
                    Checkbox(checked, onCheckedChange = null)
                }
            }
            if (!allowed) {
                Action("Allow incoming SMS", Modifier.fillMaxWidth(), enabled = consent.sms.isNotEmpty()) {
                    permission.launch(Manifest.permission.RECEIVE_SMS)
                }
                if (denied) Note("SMS access unavailable. You can still add payments manually or import statements.")
            } else if (consent.sms.isNotEmpty()) {
                Link(if (consent.paused) "Resume capture" else "Pause capture") {
                    mobile.configure(user) { it.copy(paused = !it.paused) }
                }
            }
            if (allowed || denied) Link("Manage Android permissions") {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName))
                if (intent.resolveActivity(context.packageManager) != null) context.startActivity(intent)
            }
            Link("Clear drafts") { clear = true }
        }
    }
    if (clear) AlertDialog(onDismissRequest = { clear = false }, title = { Text("Clear all drafts?") },
        text = { Text("This removes unconfirmed alerts. Approved payments and queued changes stay intact.") },
        confirmButton = { Link("Clear") { mobile.clearDrafts(user); clear = false } },
        dismissButton = { Link("Cancel") { clear = false } })
}
