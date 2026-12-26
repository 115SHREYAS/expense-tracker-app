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
import dev.expense.tracker.capture.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.RandomAccessFile
import java.io.FileOutputStream
import kotlinx.coroutines.ensureActive

// Keep the result listener alive while the system picker backgrounds a locked
// ledger. Deliver only to the same unlocked session and never persist the URI.
class DocumentPicker {
    var result by mutableStateOf<Pair<String, LedgerTask>?>(null)
    lateinit var image: (Profile) -> Unit
    lateinit var read: (Profile, String, String?) -> Unit
    lateinit var write: (Profile, String, String) -> Unit
}

@Composable
internal fun rememberDocuments(mobile: MobileLedger): DocumentPicker {
    val state = remember { DocumentPicker() }
    var receive by remember { mutableStateOf<((Uri) -> Unit)?>(null) }
    val finish: (Uri?) -> Unit = { uri ->
        if (uri != null && uri.isLocalDocument()) receive?.invoke(uri)
        else if (uri != null) mobile.message.value = "Choose a document from the system picker."
        receive = null
    }
    fun launchPicker(launch: () -> Unit) {
        try { launch() }
        catch (_: RuntimeException) {
            receive = null
            mobile.message.value = "Document picker unavailable. Check Android settings."
        }
    }
    val reader = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument(), finish)
    val writer = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv"), finish)
    state.image = { user ->
        receive = { state.result = user.generation to Scan(it) }
        launchPicker { reader.launch(arrayOf("image/png", "image/jpeg", "image/webp")) }
    }
    state.read = { user, source, account ->
        receive = { state.result = user.generation to ImportFile(source, account, it) }
        launchPicker { reader.launch(arrayOf("*/*")) }
    }
    state.write = { user, basis, filename ->
        receive = { state.result = user.generation to ExportFile(basis, it) }
        launchPicker { writer.launch(filename) }
    }
    return state
}

private val formats = mapOf("HDFC" to "HDFC · XLS or XLSX", "SBI" to "SBI · XLSX",
    "CARD" to "Credit card · CSV", "UPI" to "Manual UPI · CSV")

@Composable
internal fun ImportForm(desk: Desk, task: ImportFile, close: () -> Unit) {
    val context = LocalContext.current
    var source by remember { mutableStateOf(task.source) }
    var account by remember(source) { mutableStateOf(task.account.takeIf { source == task.source }) }
    val uri = task.file
    var password by remember(uri, source) { mutableStateOf("") }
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
            Link(if (uri == null) "Choose file" else "File selected · Change") { desk.documents.read(desk.user, source, account) }
            if (source == "SBI") OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(),
                label = { Text("Workbook password (if needed)") }, singleLine = true, shape = corner,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
            Note("Up to 10 MB or 5,000 payments. Preview sends parsed rows to your ledger. The original file and password stay here.")
            if (uri != null && desk.book.inbox.rules.any { it.account == account && !it.paused }) {
                CompareCycle(desk, source, requireNotNull(account)) {
                    try { parseStatement(context, source, password) { context.openGranted(uri) } }
                    finally { password = "" }
                }
            }
            Submit("Preview import", uri != null && account != null) {
                val file = requireNotNull(uri)
                require(file.scheme == "content") { "Choose a file using the document picker." }
                val rows = try {
                    parseStatement(context, source, password) { context.openGranted(file) }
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
internal fun ExportForm(desk: Desk, task: ExportFile, close: () -> Unit) {
    val context = LocalContext.current
    val destination = task.file
    val choices = listOf("All movements", "Personal spending")
    var basis by remember { mutableStateOf(task.basis) }
    val filter = remember { desk.book.filter }
    Picker(basis, choices) { basis = it }
    Note("Uses the current Activity filters across all pages. The exported file shows amounts. Choose a private location.")
    Link(if (destination == null) "Choose destination" else "Destination selected · Change") {
        desk.documents.write(desk.user, basis, if (basis == choices.first()) "transactions.csv" else "spending.csv")
    }
    Submit("Write CSV", destination != null, close) {
        val target = requireNotNull(destination)
        require(target.isLocalDocument()) { "Choose a destination in the system picker." }
        withContext(Dispatchers.IO) {
            // Finish all version-checked pages before writing to the selected document.
            val temp = File.createTempFile("export-", ".csv", context.cacheDir)
            try {
                RandomAccessFile(temp, "rw").use { spool ->
                    // Unlink before writing any rows. Process death closes the last descriptor.
                    check(temp.delete())
                    desk.mobile.connected(desk.user) {
                        FileOutputStream(spool.fd).use { csv(filter, basis == choices.last(), it) }
                    }
                    spool.seek(0)
                    check(desk.mobile.active(desk.user))
                    try {
                        checkNotNull(context.contentResolver.openOutputStream(target, "wt")).use { out ->
                            val buffer = ByteArray(32768)
                            while (true) {
                                ensureActive()
                                check(desk.mobile.active(desk.user))
                                val size = spool.read(buffer)
                                if (size < 0) break
                                out.write(buffer, 0, size)
                            }
                        }
                    } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                    catch (_: Exception) { error("Could not complete export.") }
                }
            } finally { if (temp.exists()) temp.delete() }
        }
    }
}

@Composable
internal fun ScanForm(desk: Desk, task: Scan, close: () -> Unit) {
    val context = LocalContext.current
    val file = task.file
    var suggestion by remember(file) { mutableStateOf<Draft?>(null) }
    Note("Read one upright PNG, JPEG or WebP on this device. Only reviewed fields go into your encrypted Inbox. The image stays out of the ledger.")
    Link(if (file == null) "Choose image" else "Change image") { desk.documents.image(desk.user) }
    val draft = suggestion
    if (draft == null) {
        Submit("Read image", file != null) {
            val uri = requireNotNull(file)
            val result = try { recognize { context.openGranted(uri) } }
                catch (e: kotlinx.coroutines.CancellationException) { throw e }
                catch (_: Exception) { null }
            require(result != null) { "Couldn’t read one clear total. Check access, try a smaller image or enter manually." }
            suggestion = result
        }
    } else {
        var credit by remember { mutableStateOf(draft.credit) }
        var merchant by remember { mutableStateOf(draft.merchant) }
        var amount by remember { mutableStateOf(draft.amount.rupees()) }
        var ref by remember { mutableStateOf(draft.reference.orEmpty()) }
        Picker(if (credit) "Credit" else "Debit", listOf("Debit", "Credit")) { credit = it == "Credit" }
        Field("merchant", "Merchant or person", merchant, 120) { merchant = it }
        Field("amount", "Amount (₹)", amount, 16) { amount = it }
        Field("reference", "Reference", ref, 32) { ref = it }
        val value = dev.expense.tracker.data.paise(amount)
        if (desk.book.history.any { it.remote?.credit == credit && (it.amount == value ||
                ref.isNotBlank() && it.reference.equals(ref, true)) })
            Note("Possible match in Activity. Use Match existing in Inbox if this is a copy.")
        Note("Check the payment date, method and funding account in Inbox before confirming.")
        Submit("Save to Inbox", value != null && merchant.isNotBlank(), close) {
            desk.mobile.saveImage(desk.user, draft.copy(credit = credit, merchant = merchant.trim(),
                amount = requireNotNull(value), reference = ref.trim().uppercase().ifBlank { null }))
        }
    }
}
