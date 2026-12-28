package dev.expense.tracker.ui

import java.time.LocalDate
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.expense.tracker.Dashboard
import dev.expense.tracker.sync.*
import dev.expense.tracker.R
import dev.expense.tracker.TrackerViewModel
import dev.expense.tracker.capture.Draft
import dev.expense.tracker.data.*

@Composable
fun InboxLink(count: Int, open: () -> Unit) {
    Row(Modifier.heightIn(min = 48.dp).testTag("inbox-link").clickable(role = Role.Button, onClick = open),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        CompositionLocalProvider(LocalContentColor provides colors.primary) {
            Glyph(R.drawable.ic_inbox, size = 17)
            Text("Inbox ($count)", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
        }
    }
}

@Composable
fun EntryRow(entry: Entry, choices: List<Option>, desk: Desk? = null, choose: (Option) -> Unit) {
    val remote = entry.remote
    val stack = largeText || money(entry.amount).length > 13
    var expanded by rememberSaveable(entry.id) { mutableStateOf(false) }
    val icon = when (entry.category) {
        "Food & dining", "Food & Dining" -> R.drawable.ic_utensils
        "Groceries" -> R.drawable.ic_shopping_cart
        "Transport" -> R.drawable.ic_train_front
        "Shopping" -> R.drawable.ic_shopping_bag
        "Income" -> R.drawable.ic_briefcase_business
        else -> R.drawable.ic_receipt_text
    }
    Column(Modifier.fillMaxWidth().animateContentSize(tween(190))
        .semantics { stateDescription = if (expanded) "Expanded" else "Collapsed" }
        .clickable(onClickLabel = if (expanded) "Hide details" else "Show details") {
        expanded = !expanded
    }.padding(vertical = 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            TileIcon(icon)
            Column(Modifier.weight(1f)) {
                Text(entry.merchant, fontWeight = FontWeight.SemiBold)
                Note(if (remote != null) entry.category else entry.label)
            }
            if (!stack) EntryValue(entry)
        }
        if (stack) Box(Modifier.align(Alignment.End)) { EntryValue(entry) }
        if (expanded) {
            Spacer(Modifier.height(8.dp))
            if (remote != null) {
                Note(listOfNotNull(remote.account, remote.method, entry.app, entry.reference, entry.date.toString()).joinToString(" · "))
                remote.counter?.let { Note("Other account · $it") }
                remote.linked?.let { Note("Linked to $it") }
                remote.splits.forEach { (name, amount) -> SummaryRow(name, amount) }
                remote.claims.forEach { (name, amount) -> SummaryRow(name, amount) }
                if (remote.editable) Picker("Change category", choices.map { it.name }) { name ->
                    choose(choices.first { it.name == name })
                }
                if (desk != null && desk.book.inbox.reversible(entry) && !privateAmounts.current) {
                    Link("Undo rule payment") { desk.open(UndoTrial(entry)) }
                }
                if (desk != null && !privateAmounts.current && remote.scheduleId == null &&
                    remote.kind in listOf("EXPENSE", "TRANSFER")) {
                    desk.book.billsFor(entry.date).filter { it.amount == entry.amount }.forEach { bill ->
                        Link("Review possible match · ${bill.name}") { desk.open(ReviewBill(bill)) }
                    }
                }
                if (desk != null) Link("Edit or share") { desk.open(EditPayment(entry)) }
            } else Note(listOfNotNull(entry.account.label, entry.method.name, entry.app, entry.reference).joinToString(" · "))
            if (entry.split) {
                Text("Split with Asha", fontWeight = FontWeight.Medium)
                SummaryRow("Asha’s share", entry.owed)
            }
        }
    }
    DividerLine()
}

@Composable
private fun EntryValue(entry: Entry) {
    Column(horizontalAlignment = Alignment.End) {
        val remote = entry.remote
        val personal = remote?.kind in listOf("EXPENSE", "FRIEND", "REFUND")
        val amount = when {
            remote == null -> if (entry.split) -entry.spend else entry.flow
            personal -> if (remote.credit) kotlin.math.abs(remote.personal) else -kotlin.math.abs(remote.personal)
            else -> entry.flow
        }
        Amount(amount, signed = true)
        if (entry.split || (remote != null && remote.claims.isNotEmpty() && remote.kind != "FRIEND")) {
            val paid = if (privateAmounts.current) "••••" else money(entry.amount)
            Note(if (remote?.credit == true) "$paid received" else "$paid paid")
        }
        Note(entry.day)
    }
}

@Composable
fun ActivityPage(model: TrackerViewModel, entries: List<Entry>, count: Int, inbox: () -> Unit,
                 online: ConnectedBook?, row: @Composable (Entry) -> Unit, endPadding: Dp, desk: Desk? = null) {
    val mobile = model.mobile
    val filter = if (online != null) mobile?.filter?.collectAsStateWithLifecycle()?.value else null
    val query = filter?.search ?: model.search.collectAsStateWithLifecycle().value
    fun search(value: String) {
        if (filter == null) model.search(value) else mobile?.filter(filter.copy(search = value.take(500)))
    }
    val loadingFilter = online != null && filter != null && online.filter != filter
    val rows = when {
        loadingFilter -> emptyList()
        online != null || query.isBlank() -> entries
        else -> model.results.collectAsStateWithLifecycle().value
    }
    val list = rememberLazyListState()
    var priorFilter by remember { mutableStateOf(filter?.key ?: query) }
    val requested = filter?.key ?: query
    LaunchedEffect(requested) {
        if (requested != priorFilter) list.scrollToItem(0)
        priorFilter = requested
    }
    var limit by rememberSaveable(requested) { mutableIntStateOf(60) }
    val needMore by remember {
        derivedStateOf { (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1) >= list.layoutInfo.totalItemsCount - 10 }
    }
    LaunchedEffect(needMore, rows.size, limit) {
        if (needMore && limit < rows.size) limit += 60
    }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(query, ::search, Modifier.fillMaxWidth().testTag("search"), singleLine = true,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                imeAction = androidx.compose.ui.text.input.ImeAction.Search),
            keyboardActions = androidx.compose.foundation.text.KeyboardActions(onSearch = { defaultKeyboardAction(androidx.compose.ui.text.input.ImeAction.Done) }),
            placeholder = { Text("Search activity") }, shape = corner, leadingIcon = { Glyph(R.drawable.ic_search) },
            trailingIcon = if (query.isNotEmpty()) {
                { IconButton({ search("") }) { Glyph(R.drawable.ic_x, "Clear search") } }
            } else null)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Note(if (loadingFilter) "Searching…" else "${online?.total ?: rows.size} transactions", Modifier.weight(1f))
            if (filter != null && online != null && mobile != null) {
                var filters by remember { mutableStateOf(false) }
                val n = filter.copy(search = "").params.size
                Link(if (n == 0) "Filters" else "Filters ($n)") { filters = true }
                if (filters) FilterSheet(online, filter, { filters = false }) { mobile.filter(it) }
                Spacer(Modifier.width(12.dp))
            }
            InboxLink(count, inbox)
        }
        DividerLine()
        LazyColumn(Modifier.fillMaxSize().testTag("activity-list"), state = list,
            contentPadding = PaddingValues(bottom = endPadding)) {
            if (!loadingFilter && online?.totals != null) item {
                var details by rememberSaveable { mutableStateOf(false) }
                val dates = online.filter
                Note(if (dates.startDate.isEmpty()) "All dates" else
                    (LocalDate.parse(dates.startDate)..LocalDate.parse(dates.endDate)).displayDates())
                val income = dates.kind == "INCOME"
                if (income) SummaryRow("Income received · all matches", online.totals.get("grossPaise").asLong)
                else SummaryRow("My spending · all matches", online.totals.get("personalPaise").asLong)
                if (online.waiting.isNotEmpty()) Note("Synced totals only. Unsynced changes are excluded.")
                Link(if (details) "Hide details" else "All totals and calculation") { details = !details }
                if (details) {
                    if (income) SummaryRow("My spending", online.totals.get("personalPaise").asLong)
                    SummaryRow("Net account movement", online.totals.get("movementPaise").asLong)
                    SummaryRow("Gross face value · all rows", online.totals.get("grossPaise").asLong)
                    Note("Spending counts your share after refunds. Gross includes pending and matched copies. Account movement includes review entries.")
                }
                DividerLine()
            }
            if (desk != null) item {
                PairRow({ Link("Import statement", it) { desk.open(ImportFile()) } },
                    { Link("Export CSV", it) { desk.open(ExportFile()) } })
                Link("Receipt or screenshot") { desk.open(Scan()) }
                DividerLine()
            }
            if (online != null && mobile != null) {
                items(online.waiting, key = { "queue-" + it.id }) { change ->
                    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
                        Text(change.description, fontWeight = FontWeight.Medium)
                        Note(if (privateAmounts.current && change.problem != null) "Needs attention" else change.problem ?: "Waiting to sync")
                        if (change.problem != null) {
                            Link(if (change.target == null) "Discard failed payment" else "Keep web version") {
                                mobile.discard(change)
                            }
                        }
                    }
                    DividerLine()
                }
            }
            if (rows.isEmpty() && online?.waiting.isNullOrEmpty()) item {
                if (loadingFilter) Note("Looking up Activity…")
                else if (online != null && !online.pageLoaded) {
                    Empty("No cached results", "Refresh when connected or clear your filters.")
                } else Empty("No transactions", if (query.isNotEmpty() || filter?.params?.isNotEmpty() == true) "Try a different merchant or category." else "Add a transaction to get started.")
            }
            items(minOf(limit, rows.size), key = { rows[it].id }, contentType = { "entry" }) { row(rows[it]) }
            online?.next?.takeUnless { loadingFilter }?.let { page ->
                item { Link("Load more", Modifier.fillMaxWidth()) { mobile?.next(page) } }
            }
        }
    }
}

@Composable
fun Inbox(rows: List<Draft>, model: TrackerViewModel, demo: Boolean, back: () -> Unit, user: Profile?, online: ConnectedBook?, review: (String) -> Unit) {
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(back) { Glyph(R.drawable.ic_arrow_left, "Back to Activity") }
            Text("Inbox (${rows.size})", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
        }
        if (demo) CaptureControls(model)
        else if (user != null && online != null) model.mobile?.let { CaptureSetup(it, user, online.inbox) }
        Spacer(Modifier.height(10.dp))
        DividerLine()
        LazyColumn(Modifier.fillMaxSize().testTag("inbox-list")) {
            if (rows.isEmpty()) item { Empty("Inbox is clear", "No payments waiting for confirmation.") }
            items(rows, key = { it.id }, contentType = { "draft" }) { draft ->
                val marker = if (dev.expense.tracker.BuildConfig.BUILD_TYPE == "benchmark")
                    Modifier.testTag(draft.id) else Modifier
                Column(Modifier.fillMaxWidth().then(marker).clickable(onClickLabel = "Review payment") { review(draft.id) }
                    .padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val stack = largeText || money(draft.amount).length > 13
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(draft.merchant.ifBlank { "Image payment" }, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                        if (!stack) Amount(if (draft.credit) draft.amount else -draft.amount, true)
                    }
                    if (stack) Amount(if (draft.credit) draft.amount else -draft.amount, true, Modifier.align(Alignment.End))
                    Note(listOfNotNull(draft.app ?: draft.sources.first(), draft.method?.name, draft.account?.label ?: draft.hint?.let { "••$it" }).joinToString(" · "))
                    if (draft.sources.size > 1) Note("${draft.sources.size} alerts grouped")
                    if (draft.review) Text("Check details and possible matches", color = colors.primary, fontSize = 13.sp)
                }
                DividerLine()
            }
        }
    }
}

@Composable
fun Secondary(tab: Tab, board: Dashboard, entries: List<Entry>,
              row: @Composable (Entry) -> Unit, endPadding: Dp) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = endPadding).padding(16.dp)) {
        when (tab) {
            Tab.Accounts -> {
                Section("Balances")
                board.balances.forEach { (account, balance) ->
                    SummaryRow(account.label, balance)
                    DividerLine()
                }

            }
            Tab.People -> {
                Section("Owed to you") { Amount(board.summary.owed) }
                SummaryRow("Asha", board.summary.owed)
                DividerLine()
                Section("Recent splits and repayments")
                val shared = remember(entries) { entries.asSequence().filter { it.owed != 0L }.take(8).toList() }
                shared.forEach { row(it) }

            }
            Tab.Plan -> {
                val upcoming = listOf(Due("Internet · 2 Dec", 89900))
                if (upcoming.isNotEmpty()) {
                    Section("Upcoming")
                    upcoming.forEach { SummaryRow(it.title, it.amount) }
                    DividerLine()
                }
                Section("Budgets · ${board.period.label}")
                BudgetRows(board.summary)
            }
            else -> Unit
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(book: ConnectedBook, filter: Filter, close: () -> Unit, apply: (Filter) -> Unit) {
    var draft by remember { mutableStateOf(filter) }
    ModalBottomSheet(onDismissRequest = close, containerColor = colors.surface) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Section("Filters") { Link("Reset") { draft = Filter(filter.search) } }
            listOf(book.cycle, cycleRange(book.asOf, book.startDay, -1)).forEachIndexed { index, range ->
                Link((if (index == 0) "This cycle" else "Previous cycle") + " · ${range.displayDates()}") {
                    draft = draft.copy(startDate = range.start.toString(), endDate = range.endInclusive.toString())
                }
            }
            if (draft.startDate.isNotEmpty()) Link("Clear dates · ${draft.startDate} – ${draft.endDate}") {
                draft = draft.copy(startDate = "", endDate = "")
            }
            val accounts = book.accounts.map { it.choice }
            FilterPicker("All accounts", accounts, draft.account) { draft = draft.copy(account = it) }
            FilterPicker("All categories", book.categories, draft.category) { draft = draft.copy(category = it) }
            FilterPicker("All types", listOf("Expense", "Income", "Refund", "Transfer", "Pending", "Review", "Matched", "Settlement", "Friend").map {
                Option(it.uppercase(), it)
            }, draft.kind) { draft = draft.copy(kind = it) }
            Action("Apply filters", Modifier.fillMaxWidth()) { apply(draft); close() }
        }
    }
}

@Composable
private fun FilterPicker(label: String, options: List<Option>, selected: String, choose: (String) -> Unit) {
    val items = listOf(Option("", label)) + options
    Picker(items.firstOrNull { it.id == selected }?.name ?: label, items.map { it.name }) { name ->
        choose(items.first { it.name == name }.id)
    }
}
