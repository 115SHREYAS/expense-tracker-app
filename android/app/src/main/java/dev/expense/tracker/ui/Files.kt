package dev.expense.tracker.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import dev.expense.tracker.sync.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

private val formats = mapOf("HDFC" to "HDFC · XLS or XLSX", "SBI" to "SBI · XLSX",
    "CARD" to "Credit card · CSV", "UPI" to "Manual UPI · CSV")

@Composable
internal fun ImportForm(desk: Desk, close: () -> Unit) {
    val context = LocalContext.current
    var source by remember { mutableStateOf("HDFC") }
    var account by remember(source) { mutableStateOf<String?>(null) }
    var uri by remember(source) { mutableStateOf<Uri?>(null) }
    var password by remember(uri, source) { mutableStateOf("") }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { if (it != null) uri = it }
    val eligible = desk.book.accounts.filter {
        when (source) {
            "UPI" -> it.type in listOf("CARD", "BANK", "WALLET")
            "CARD" -> it.type == "CARD"
            else -> it.type == "BANK"
        }
    }
    key(source, account, uri) {
        var preview by remember { mutableStateOf<Preview?>(null) }
        val data = preview
        if (data == null) {
            Picker(formats.getValue(source), formats.values.toList()) { label -> source = formats.entries.first { it.value == label }.key }
            if (eligible.isEmpty()) Note("Create a matching account in Accounts first.")
            else Select("Funding account", eligible.map { it.choice }, account) { account = it }
            Link(if (uri == null) "Choose file" else "File selected · Change") { picker.launch(arrayOf("*/*")) }
            if (source == "SBI") OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(),
                label = { Text("Workbook password (if needed)") }, singleLine = true, shape = corner,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            Note("Up to 10 MB or 5,000 payments. Preview sends parsed rows to your ledger. The original file and password stay here.")
            Submit("Preview import", uri != null && account != null) {
                val file = requireNotNull(uri)
                require(file.scheme == "content") { "Choose a file using the document picker." }
                val rows = try {
                    parseStatement(context, source, password) { requireNotNull(context.contentResolver.openInputStream(file)) }
                } finally { password = "" }
                preview = desk.mobile.connected(desk.user) { this.preview(source, requireNotNull(account), rows) }
            }
        } else {
            Text("$source · ${eligible.firstOrNull { it.choice.id == account }?.choice?.name}")
            Note("${data.total} rows · ${data.imported} new · ${data.duplicates} duplicates")
            Note("${data.possible} pending · ${data.review} need review")
            Note("Pending rows have no effect. Rows needing review change account balances only.")
            data.range?.let {
                SummaryRow("Opening · ${it.text("firstDay")}", it.pa("opening"))
                SummaryRow("Close · ${it.text("lastDay")}", it.pa("balance"))
                Note("Check the suggested opening in Accounts after import.")
            }
            if (data.sample.isNotEmpty()) Section("Sample")
            data.sample.forEach {
                SummaryRow(it.text("description").orEmpty(), if (it.text("type") == "DEBIT") -it.pa("amount") else it.pa("amount"))
                Note(listOfNotNull(it.text("date"), it.text("kind"), it.text("paymentMode"), it.text("app"), it.text("reference")).joinToString(" · "))
                DividerLine()
            }
            Submit("Confirm import", done = close) { desk.write("imports/${data.batch}/commit", emptyMap()) }
            Link("Start over") { preview = null }
        }
    }
}

@Composable
internal fun ExportForm(desk: Desk, close: () -> Unit) {
    val context = LocalContext.current
    var destination by remember { mutableStateOf<Uri?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { destination = it }
    val choices = listOf("All movements", "Personal spending")
    var basis by remember { mutableStateOf(choices.first()) }
    val filter = remember { desk.book.filter }
    Picker(basis, choices) { basis = it }
    Note("Uses the current Activity filters across all pages. The exported file shows amounts. Choose a private location.")
    Link(if (destination == null) "Choose destination" else "Destination selected · Change") {
        picker.launch(if (basis == choices.first()) "transactions.csv" else "spending.csv")
    }
    Submit("Write CSV", destination != null, close) {
        val target = requireNotNull(destination)
        require(target.scheme == "content")
        withContext(Dispatchers.IO) {
            // Finish all version-checked pages before writing to the selected document.
            val temp = File.createTempFile("export-", ".csv", context.cacheDir)
            try {
                desk.mobile.connected(desk.user) { temp.outputStream().use { csv(filter, basis == choices.last(), it) } }
                check(desk.mobile.profile.value == desk.user)
                requireNotNull(context.contentResolver.openOutputStream(target, "wt")).use { out ->
                    temp.inputStream().use { it.copyTo(out) }
                }
            } finally { temp.delete() }
        }
    }
}
