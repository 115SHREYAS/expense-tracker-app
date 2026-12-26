package dev.expense.tracker.ui

import android.os.Build
import android.view.HapticFeedbackConstants
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import dev.expense.tracker.R
import dev.expense.tracker.capture.Draft
import dev.expense.tracker.data.*
import dev.expense.tracker.sync.*
import java.time.LocalDate
import java.util.UUID
import kotlinx.coroutines.launch

private val apps = listOf("No app", "Samsung Wallet", "Google Pay", "PhonePe", "Paytm", "BHIM")

@Composable
private fun onSaved(back: () -> Unit): () -> Unit {
    val view = LocalView.current
    return {
        view.performHapticFeedback(if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM
            else HapticFeedbackConstants.CONTEXT_CLICK)
        back()
    }
}

@Composable
internal fun Field(tag: String, label: String, value: String, max: Int, change: (String) -> Unit) {
    val numeric = tag in listOf("amount", "minimum", "months") || tag.startsWith("share-") || tag.startsWith("allocation-")
    OutlinedTextField(value, { change(it.take(max)) }, Modifier.fillMaxWidth().testTag(tag),
        label = { Text(label) }, singleLine = true, shape = corner,
        keyboardOptions = KeyboardOptions(
            imeAction = if (tag == "amount") androidx.compose.ui.text.input.ImeAction.Next
                else androidx.compose.ui.text.input.ImeAction.Done,
            keyboardType = if (numeric) KeyboardType.Decimal else KeyboardType.Text))
}

@Composable
internal fun Editor(title: String, back: () -> Unit, privacy: () -> Unit, fields: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            IconButton(back) { Glyph(R.drawable.ic_x, "Cancel") }
        }
        if (privateAmounts.current) {
            Text("Amounts hidden")
            Action("Show amounts to continue", Modifier.fillMaxWidth(), click = privacy)
        } else fields()
    }
}

@Composable
fun TransactionForm(
    draft: Draft?, owed: Long,
    save: (Entry, String?, (Boolean) -> Unit) -> Unit,
    dismiss: (String) -> Unit, back: () -> Unit, privacy: () -> Unit,
    online: ConnectedBook?, user: Profile?, mobile: MobileLedger?,
) {
    val scope = rememberCoroutineScope()
    val saved = onSaved(back)
    val id = rememberSaveable { draft?.id ?: UUID.randomUUID().toString() }
    var name by rememberSaveable { mutableStateOf(draft?.merchant.orEmpty()) }
    var input by rememberSaveable { mutableStateOf(draft?.let { money(it.amount).drop(1).replace(",", "") }.orEmpty()) }
    var kind by rememberSaveable { mutableStateOf(if (draft?.credit == true) null else Kind.Expense) }
    var account by rememberSaveable { mutableStateOf(if (draft == null) Account.Bank else draft.account) }
    var method by rememberSaveable { mutableStateOf(if (draft == null) Method.UPI else draft.method) }
    var app by rememberSaveable { mutableStateOf(draft?.app ?: apps.first()) }
    var category by rememberSaveable { mutableStateOf(if (online == null) categories.first() else "Auto category") }
    var split by rememberSaveable { mutableStateOf(false) }
    var spoken by rememberSaveable { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by rememberSaveable { mutableStateOf("") }
    var details by rememberSaveable { mutableStateOf(false) }
    var reference by rememberSaveable { mutableStateOf(draft?.reference.orEmpty()) }
    var date by rememberSaveable { mutableStateOf((draft?.date ?: indianDay()).toString()) }
    var claim by remember { mutableStateOf<Receivable?>(null) }
    var refund by remember { mutableStateOf<Entry?>(null) }
    val captured = draft != null && online != null
    var names by rememberSaveable { mutableStateOf("") }
    val accounts = online?.accounts.orEmpty()
    var bank by rememberSaveable { mutableStateOf(if (captured) null else accounts.firstOrNull()?.choice?.id) }
    val selectedBank = accounts.find { it.choice.id == bank }
    var mode by rememberSaveable(bank) { mutableStateOf(if (captured) when (draft?.method) {
        Method.UPI -> "UPI"
        Method.Card -> "CARD"
        Method.Transfer -> "BANK"
        null -> "Choose method"
    } else when (selectedBank?.type) {
        "CASH" -> "CASH"
        "CARD" -> "CARD"
        else -> "UPI"
    }) }
    val participants = if (split && kind == Kind.Expense) names.split(",").map { it.trim() } else emptyList()
    val amount = paise(input)
    val kinds = when (draft?.credit) {
        true -> Kind.entries.filterNot { it == Kind.Expense }
        false -> listOf(Kind.Expense)
        null -> if (online == null) Kind.entries else listOf(Kind.Expense, Kind.Income)
    }
    Editor(if (draft == null) "Add transaction" else "Review payment", back, privacy) {
        if (draft != null) {
            Note(listOfNotNull(draft.sources.joinToString(" + "), draft.reference).joinToString(" · "))
            if (online != null && user != null && mobile != null) {
                Note(listOfNotNull(draft.hint?.let { "Account ••$it" }, draft.date.toString(),
                    java.time.Instant.ofEpochMilli(draft.receivedAt).atZone(java.time.ZoneId.of("Asia/Kolkata"))
                        .toLocalTime().withSecond(0).withNano(0).toString() + " IST").joinToString(" · "))
                draft.suggestion?.let { Note(it) }
                val proposal = remember(online.inbox, draft) { online.inbox.proposal(draft) }
                online.inbox.rules.filterNot { it.paused }.forEach { rule ->
                    rule.observations.lastOrNull { it.draft == draft.id }?.let { observation ->
                        Note("${rule.source} · ${observation.reason} · Manual confirmation required")
                        if (observation.reason == "Preview" && proposal?.accountId == rule.account) {
                            accounts.find { it.choice.id == rule.account }?.let { suggested ->
                                Link("Use ${suggested.choice.name}") { bank = rule.account }
                            }
                        }
                    }
                }
                var matching by remember { mutableStateOf(false) }
                Link("Match existing") { matching = !matching }
                if (matching) {
                    Note("Choose a loaded Activity payment to close this draft without changing the ledger. Load more in Activity if needed.")
                    val matches by produceState<List<Entry>?>(null, online.rows, draft) {
                        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                            online.rows.filter { it.remote?.credit == draft.credit && it.amount == draft.amount &&
                                it.remote.kind !in listOf("MATCHED", "PENDING", "FRIEND") }
                        }
                    }
                    if (matches == null) Note("Checking loaded payments…")
                    if (matches?.isEmpty() == true) Note("No matching amount and direction in loaded payments.")
                    matches.orEmpty().forEach { row ->
                        Link(listOfNotNull(row.merchant, row.remote?.account, row.date.toString(), row.reference).joinToString(" · ")) {
                            mobile.dismiss(user, draft.id, row.id)
                            back()
                        }
                    }
                }
                Link("Edit") { details = true }
            }
            if (draft.review) Text("Check Activity for a match before confirming.", color = colors.primary)
        }
        val tips by produceState<Tips?>(null, online, name, amount) {
            value = null
            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { online?.tips(name, amount) }
        }
        if (draft?.credit == true && kind == null) tips?.repayment?.let {
            Link("Possible repayment · ${it.person} · ${it.bill}") { claim = it; kind = Kind.Repayment }
        }
        if (kinds.size > 1) Picker(kind?.name ?: "Choose credit type", kinds.map { it.name }) { kind = Kind.valueOf(it) }
        if (online != null && kind == Kind.Repayment) {
            val choices = online.claims.mapIndexed { i, c -> "${i+1}. ${c.person} · ${c.bill} · ${money(c.remaining)}" }
            if (choices.isEmpty()) Note("Sync the original split first.")
            else Picker(claim?.person ?: "Choose outstanding share", choices) { claim = online.claims[choices.indexOf(it)] }
        }
        if (online != null && kind == Kind.Refund) {
            val expenses = online.rows.filter { it.remote?.kind == "EXPENSE" }
            val choices = expenses.mapIndexed { i, e -> "${i+1}. ${e.merchant} · ${e.date} · ${money(e.amount)}" }
            if (choices.isEmpty()) Note("Load the original payment in Activity first.")
            else Picker(refund?.merchant ?: "Choose original expense", choices) { refund = expenses[choices.indexOf(it)] }
        }
        if (draft == null && kind == Kind.Expense) VoiceEntry { value, merchant ->
            spoken = true
            input = value
            name = merchant
        }
        Field("amount", "Amount (₹)", input, 18) { input = it }
        Field("merchant", "Description", name, 500) { name = it }
        if (online == null) {
            PairRow({
                Picker(account?.label ?: "Choose account", Account.entries.map { a -> a.label }, it) { label ->
                    account = Account.entries.first { a -> a.label == label }
                }
            }, {
                Picker(method?.name ?: "Choose method", Method.entries.map { m -> m.name }, it) { label -> method = Method.valueOf(label) }
            })
            if (kind == Kind.Expense || kind == Kind.Refund) Picker(category, categories) { category = it }
        } else {
            PairRow({
                Picker(selectedBank?.choice?.name ?: "Choose account", accounts.map { b -> b.choice.name }, it) { label ->
                    bank = accounts.first { b -> b.choice.name == label }.choice.id
                }
            }, {
                Picker(mode, listOf("UPI", "CARD", "BANK", "CASH"), it) { label -> mode = label }
            })
            Picker(category, listOf("Auto category") + online.categories.map { it.name }) { category = it }
        }
        if (kind == Kind.Expense) {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(split, role = Role.Checkbox) { split = it },
                verticalAlignment = Alignment.CenterVertically) {
                Checkbox(split, onCheckedChange = null)
                Spacer(Modifier.width(12.dp))
                Text(if (online == null) "Split equally with Asha" else "Split equally")
            }
            if (category == "Auto category") tips?.category?.let { Link("Use $it") { category = it } }
            if (split && online != null) {
                tips?.friends?.filter { f -> participants.none { personKey(it) == personKey(f) } }?.forEach { f ->
                    Link("Split again with $f") { names = listOf(names, f).filter(String::isNotBlank).joinToString(", ") }
                }
                Field("names", "Names, separated by commas", names, 16100) { names = it }
                if (online.friends.isNotEmpty()) Picker("Add a friend", online.friends) {
                    names = listOf(names, it).filter(String::isNotBlank).joinToString(", ")
                }
            }
            if (split && amount != null) {
                val count = if (online == null) 2 else participants.size + 1
                SummaryRow("My share", (amount + count - 1) / count)
            }
        } else if (online == null && kind == Kind.Repayment) SummaryRow("Asha owes you", owed)
        Link(if (details) "Fewer details" else "More details") { details = !details }
        if (details) {
            Picker(if (app == apps.first()) "Payment app" else app, apps) { app = it }
            if (online != null) Field("date", "Date (YYYY-MM-DD)", date, 10) { date = it }
            if (draft == null || online != null) Field("reference", "Reference", reference, 128) { reference = it }
        }
        if (error.isNotEmpty()) Text(error, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = colors.error)
        Action(if (saving) "Saving…" else if (draft == null) "Save transaction" else "Confirm",
            Modifier.fillMaxWidth().testTag("confirm"), enabled = !saving) {
            if (saving) return@Action
            val type = kind
            val selected = account
            val via = method
            val provider = app.takeUnless { it == apps.first() }
            val ref = reference.trim().ifBlank { null }
            val day = runCatching { LocalDate.parse(date) }.getOrNull()
            error = when {
                type == null -> "Choose how to record this credit."
                name.isBlank() -> "Enter a description."
                amount == null -> "Enter a positive amount with up to two decimal places."
                online != null && mode == "Choose method" -> "Choose a payment method."
                online != null && type == Kind.Repayment && (claim?.remaining ?: 0L) < amount -> "Choose a share with enough remaining."
                online != null && type == Kind.Refund && refund == null -> "Choose the original expense."
                online == null && (selected == null || via == null) -> "Choose the funding account and payment method."
                online == null && type == Kind.Repayment && amount > owed -> "Repayment exceeds what Asha owes."
                online == null -> {
                    saving = true
                    val entry = Entry(id, name.trim(), amount, category, type, requireNotNull(selected), requireNotNull(via), provider,
                        split && type == Kind.Expense, date = draft?.date ?: today, reference = ref)
                    save(entry, draft?.id) { success ->
                        saving = false
                        if (success) saved() else error = "This entry changed. Reopen it and try again."
                    }
                    ""
                }
                user == null || mobile == null || selectedBank == null -> "Choose an account."
                day == null || day.year !in 1900..9999 -> "Use YYYY-MM-DD for the date."
                else -> {
                    val payment = PaymentInput(id, name.trim(), amount, day, selectedBank.choice.id,
                        online.categories.find { it.name == category }?.id, type != Kind.Expense, mode, provider, ref, participants,
                        captured, claim?.id.takeIf { type == Kind.Repayment }, refund?.id.takeIf { type == Kind.Refund })
                    saving = true
                    scope.launch {
                        try {
                            if (spoken && type == Kind.Expense) mobile.saveSpoken(user, payment)
                            else mobile.save(user, payment)
                            saved()
                        }
                        catch (_: IllegalArgumentException) { error = "Use distinct names and at least one paisa per person." }
                        catch (_: Exception) { error = "Couldn’t save on this device. Try again." }
                        finally { saving = false }
                    }
                    ""
                }
            }
        }
        if (draft != null && !saving) Link("Ignore", Modifier.fillMaxWidth()) {
            if (user != null && mobile != null) mobile.dismiss(user, draft.id) else dismiss(draft.id)
            back()
        }
    }
}

@Composable
fun AccountForm(mobile: MobileLedger, user: Profile, privacy: () -> Unit, back: () -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var type by rememberSaveable { mutableStateOf("BANK") }
    var balance by rememberSaveable { mutableStateOf("0") }
    var date by rememberSaveable { mutableStateOf(indianDay().toString()) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val saved = onSaved(back)
    Editor("New account", back, privacy) {
        Field("accountName", "Account name", name, 160) { name = it }
        Picker(type, listOf("BANK", "CARD", "CASH", "WALLET", "INVESTMENT", "LOAN")) { type = it }
        Note("Use positive debt for a card or loan. Leave both fields blank to set up later.")
        Field("opening", "Opening balance (₹)", balance, 16) { balance = it }
        Field("date", "Date (YYYY-MM-DD)", date, 10) { date = it }
        if (error.isNotEmpty()) Text(error, color = colors.error)
        Action("Save account", Modifier.fillMaxWidth(), enabled = !busy && name.isNotBlank()) {
            if (busy) return@Action
            val amount = runCatching {
                require(Regex("-?[0-9]{1,12}([.][0-9]{1,2})?").matches(balance))
                balance.toBigDecimal().movePointRight(2).longValueExact()
            }.getOrNull()
            if (!(balance.isBlank() && date.isBlank()) && (amount == null || !runCatching { LocalDate.parse(date) <= indianDay() }.getOrDefault(false))) {
                error = "Check the balance and enter a date no later than today."
            } else {
                busy = true
                scope.launch {
                    if (mobile.account(user, name.trim(), type, amount, date.ifBlank { null })) saved()
                    else error = "Check the connection and choose a unique account name."
                    busy = false
                }
            }
        }
    }
}
