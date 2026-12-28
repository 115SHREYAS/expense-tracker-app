package dev.expense.tracker.ui

import android.content.Context
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import dev.expense.tracker.data.calculatedPaise
import dev.expense.tracker.data.money
import dev.expense.tracker.sync.*

internal class QuickDefaults(context: Context, user: Profile) {
    private val store = context.getSharedPreferences("quick-entry", Context.MODE_PRIVATE)
    private val key = user.id + ":"
    val enabled get() = store.getBoolean(key + "enabled", true)
    val bank get() = store.getString(key + "bank", null)
    val method get() = store.getString(key + "method", null)
    val recent get() = (0..3).mapNotNull { store.getString(key + it, null) }
    fun save(remember: Boolean, account: String, mode: String, category: String?) {
        val ids = if (remember) (listOfNotNull(category) + recent).distinct() else emptyList()
        val edit = store.edit().putBoolean(key + "enabled", remember)
            .putString(key + "bank", account.takeIf { remember })
            .putString(key + "method", mode.takeIf { remember })
        for (i in 0..3) edit.putString(key + i, ids.getOrNull(i))
        edit.apply()
    }
}

@Composable
internal fun QuickCategories(options: List<Option>, recent: List<String>, current: String, set: (String) -> Unit) {
    val choices = (recent.mapNotNull { id -> options.find { it.id == id } } +
        options.filter { it.name in listOf("Food & Dining", "Groceries", "Rent", "Transport") } + options)
        .distinctBy { it.id }.take(4)
    if (choices.isEmpty()) return
    Column {
        choices.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { option ->
                    val selected = current == option.name
                    FilterChip(selected, { set(if (selected) "Auto category" else option.name) },
                        { Text(option.name) }, Modifier.weight(1f).heightIn(min = 48.dp))
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun Calculator(input: String, set: (String) -> Unit) {
    val focus = LocalFocusManager.current
    var expression by rememberSaveable { mutableStateOf<String?>(null) }
    Link("Calculator") {
        focus.clearFocus()
        expression = input.replace(",", "")
    }
    val text = expression ?: return
    val total = calculatedPaise(text)
    ModalBottomSheet(onDismissRequest = { expression = null }, containerColor = colors.surface,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Section("Calculator") { Link("Clear") { expression = "" } }
            Text(text.ifEmpty { "0" }, Modifier.testTag("expression"), style = MaterialTheme.typography.titleLarge)
            Note(when {
                total != null -> "= ${money(total)}"
                text.isBlank() -> "Enter an amount or calculation."
                else -> "Finish the calculation. Use positive amounts and up to two decimals."
            }, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            val names = mapOf('÷' to "Divide", '×' to "Multiply", '−' to "Subtract", '+' to "Add",
                '⌫' to "Backspace", '.' to "Decimal point")
            for (row in listOf("789÷", "456×", "123−", ".0⌫+")) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    row.forEach { k ->
                        val control = Modifier.weight(1f).heightIn(min = 52.dp)
                            .semantics { contentDescription = names[k] ?: k.toString() }
                        Surface(onClick = {
                            expression = if (k == '⌫') text.dropLast(1) else (text + k).take(64)
                        }, modifier = control, shape = corner,
                            color = if (k in "÷×−+") colors.primaryContainer else colors.surfaceVariant,
                            contentColor = if (k in "÷×−+") colors.primary else colors.onSurface) {
                            Box(contentAlignment = androidx.compose.ui.Alignment.Center) {
                                Text(k.toString(), style = MaterialTheme.typography.titleMedium)
                            }
                        }
                    }
                }
            }
            Action(total?.let { "Use ${money(it)}" } ?: "Use amount", Modifier.fillMaxWidth(), enabled = total != null) {
                if (total != null) { set(total.rupees()); expression = null }
            }
        }
    }
}
