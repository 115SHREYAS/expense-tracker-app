package dev.expense.tracker.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.expense.tracker.TrackerViewModel
import dev.expense.tracker.capture.Fixture
import dev.expense.tracker.capture.BankSms
import dev.expense.tracker.data.today
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun CaptureControls(model: TrackerViewModel) {
    PasteBankAlert(model)
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    var status by remember { mutableStateOf("") }
    var show by remember { mutableStateOf(false) }
    Link(if (show) "Hide test controls" else "Test alerts") { show = !show }
    if (!show) return
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box {
            Link("Replay alert") { menu = true }
            DropdownMenu(menu, { menu = false }, containerColor = colors.surface) {
                Fixture.entries.forEach { fixture ->
                    DropdownMenuItem(text = { Text("${fixture.source} · ${fixture.name}") }, onClick = {
                        menu = false
                        scope.launch {
                            val parsed = withContext(Dispatchers.Default) {
                                fixture.parse()?.also { model.ledger.capture(it) }
                            }
                            status = if (parsed != null) "" else "Ignored failed payment."
                        }
                    })
                }
            }
        }
        NotificationTestButton { status = it }
    }
    if (status.isNotEmpty()) Note(status)
}

@Composable
private fun PasteBankAlert(model: TrackerViewModel) {
    var show by remember { mutableStateOf(false) }
    Link("Paste sample SMS") { show = true }
    if (!show) return
    var bank by remember { mutableStateOf(BankSms.banks.first()) }
    var body by remember { mutableStateOf("") }
    var failed by remember { mutableStateOf(false) }
    var reading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    AlertDialog(onDismissRequest = { show = false }, title = { Text("Try a bank alert") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Note("Use a fictional message only. This creates an offline demo draft. No SMS access is needed.")
                Picker(bank, BankSms.banks) { bank = it }
                OutlinedTextField(body, { body = it; failed = false }, Modifier.fillMaxWidth().testTag("sample-sms"),
                    maxLines = 4, label = { Text("Sample SMS") }, shape = corner)
                Link("Use example") { body = "A/c XX4321 debited INR 42.07 at City Cafe via UPI Ref 00075918"; failed = false }
                if (failed) Note("No clear payment found. Try the example or enter a payment manually.")
            }
        },
        confirmButton = {
            Link("Create draft") {
                if (reading) return@Link
                reading = true
                val source = bank
                val sample = body
                scope.launch {
                    val draft = withContext(Dispatchers.Default) { BankSms.parse(source, sample, System.currentTimeMillis()) }
                    reading = false
                    if (draft == null) failed = true else {
                        model.ledger.capture(draft.copy(date = today))
                        show = false
                    }
                }
            }
        },
        dismissButton = { Link("Cancel") { show = false } })
}
