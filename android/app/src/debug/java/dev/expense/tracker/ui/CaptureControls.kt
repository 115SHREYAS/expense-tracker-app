package dev.expense.tracker.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.unit.dp
import dev.expense.tracker.TrackerViewModel
import dev.expense.tracker.capture.Fixture
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun CaptureControls(model: TrackerViewModel) {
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
