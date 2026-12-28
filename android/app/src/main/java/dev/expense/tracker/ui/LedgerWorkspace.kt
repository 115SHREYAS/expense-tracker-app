package dev.expense.tracker.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.expense.tracker.data.Entry
import dev.expense.tracker.sync.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import retrofit2.HttpException

sealed class LedgerTask(val title: String)
class EditPayment(val entry: Entry) : LedgerTask("Edit or share")
class Movement(val mode: String, val group: Settlement? = null, val destination: Bank? = null,
               val expenseGroup: ExpenseGroup? = null) : LedgerTask(mode)
class EditGroup(val group: ExpenseGroup? = null) : LedgerTask(if (group == null) "New group" else "Edit group")
class Handoff(val balance: Settlement, val group: String?) : LedgerTask(if (balance.net > 0) "Review reminder" else "Pay via UPI")
class NewCategory : LedgerTask("New category")
class CheckBank(val account: Bank) : LedgerTask("Check balance")
class CardBill(val account: Bank) : LedgerTask("Card statement")
class Friend(val existing: Option? = null) : LedgerTask(if (existing == null) "Save friend" else "Remove friend")
class BudgetHistory : LedgerTask("Budget history")
class ReviewBill(val bill: ReservedBill) : LedgerTask(bill.name)
class RecordBill(val bill: ReservedBill) : LedgerTask("Record bill")
class SalaryDay : LedgerTask("Financial month start day")
class Limit(val existing: Budget? = null) : LedgerTask("Monthly budget")
class UndoTrial(val row: Entry) : LedgerTask("Undo rule payment")
class Trials : LedgerTask("Rule previews")
class Alerts : LedgerTask("Reminders")
class Recurring(val existing: Forecast? = null, val hint: RepeatBill? = null) : LedgerTask("Monthly forecast")
class Target(val existing: Goal? = null) : LedgerTask("Savings goal")
class Contribution(val goal: Goal) : LedgerTask("Record progress")
class Scan(val file: android.net.Uri? = null) : LedgerTask("Receipt or screenshot")
class ImportFile(val source: String = "HDFC", val account: String? = null, val file: android.net.Uri? = null) : LedgerTask("Import statement")
class ExportFile(val basis: String = "All movements", val file: android.net.Uri? = null) : LedgerTask("Export CSV")
class Receipt(val id: String) : LedgerTask("Undo repayment")

class Desk(val book: ConnectedBook, val mobile: MobileLedger, val user: Profile, val documents: DocumentPicker, val open: (LedgerTask) -> Unit) {
    suspend fun write(path: String, fields: Fields, update: Boolean = false) = mobile.connected(user, true) {
        if (update) put(path, fields.encode().jsonBody()).result() else send(path, fields.encode())
    }
    suspend fun delete(path: String, fields: Fields = emptyMap()) = mobile.connected(user, true) {
        remove(path, fields.encode().jsonBody()).result()
    }
}

@Composable
internal fun Submit(label: String, enabled: Boolean = true, done: () -> Unit = {}, work: suspend () -> Unit) {
    var busy by remember { mutableStateOf(false) }
    var issue by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    if (issue.isNotEmpty()) Text(issue, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = colors.error)
    Action(if (busy) "Working…" else label, Modifier.fillMaxWidth(), enabled = enabled && !busy) {
        if (busy) return@Action
        busy = true
        issue = ""
        scope.launch {
            try {
                work()
                done()
            } catch (e: CancellationException) { throw e }
            catch (e: HttpException) { issue = e.ledgerMessage() }
            catch (e: IllegalArgumentException) { issue = e.message ?: "Check the details." }
            catch (_: Exception) { issue = "Couldn’t finish. Refresh and check the ledger before retrying." }
            finally { busy = false }
        }
    }
}

@Composable
internal fun Select(label: String, options: List<Option>, value: String?, optional: Boolean = false, set: (String?) -> Unit) {
    val rows = if (optional) listOf(Option("", label)) + options else options
    val counts = rows.groupingBy { it.name }.eachCount()
    val names = rows.mapIndexed { index, item ->
        if (counts.getValue(item.name) > 1) "${index+1}. ${item.name}" else item.name
    }
    val selected = rows.indexOfFirst { it.id == value }
    Picker(names.getOrNull(selected) ?: label, names) { set(rows[names.indexOf(it)].id.ifBlank { null }) }
}

@Composable
fun LedgerEditor(desk: Desk, task: LedgerTask, close: () -> Unit, privacy: () -> Unit) {
    Editor(task.title, close, privacy) {
        if (task is Scan || task is ExportFile || task is ImportFile) {
            val message by desk.mobile.message.collectAsState()
            if (message.startsWith("Document picker") || message.startsWith("Choose a document")) {
                Note(message, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
            }
        }
        when (task) {
            is UndoTrial -> {
                SummaryRow(task.row.merchant, task.row.amount)
                Note("Move this confirmed payment to Pending. It will leave all totals after sync. Review it again in Activity.")
                Submit("Move to Pending", done = close) {
                    desk.mobile.edit(desk.user, task.row, desk.book.inbox.undoFields(task.row))
                }
            }
            is EditGroup -> GroupForm(desk, task.group, close)
            is Handoff -> PaymentHandoff(task)
            is BudgetHistory -> BudgetHistoryView(desk)
            is ReviewBill -> BillMatch(desk, task.bill, close)
            is Trials -> RuleForm(desk)
            is Alerts -> ReminderForm(desk, close)
            is CheckBank -> Reconcile(desk, task.account, close)
            is CardBill -> StatementForm(desk, task.account, close)
            is EditPayment -> PaymentEditor(desk, task.entry, null, close)
            is Movement -> PaymentEditor(desk, null, task, close)
            is Scan -> ScanForm(desk, task, close)
            is ImportFile -> ImportForm(desk, task, close)
            is ExportFile -> ExportForm(desk, task, close)
            is Receipt -> UndoReceipt(desk, task.id, close)
            else -> SetupForm(desk, task, close)
        }
    }
}

@Composable
fun LedgerTab(tab: Tab, desk: Desk, padding: Dp, setup: () -> Unit, income: () -> Unit) {
    val book = desk.book
    val open = desk.open
    var groupId by androidx.compose.runtime.saveable.rememberSaveable(desk.user.id) { mutableStateOf<String?>(null) }
    val selected = book.groups.find { it.choice.id == groupId }
    val balances = remember(book.settlements, selected) { book.balances(selected?.choice?.id) }
    LazyColumn(Modifier.fillMaxSize().testTag("workspace-list"), contentPadding = PaddingValues(16.dp, 8.dp, 16.dp, padding + 16.dp)) {
        when (tab) {
            Tab.Accounts -> {
                item {
                    Section("Balances") { if (book.accounts.isNotEmpty()) Link("New account", click = setup) }
                    if (book.accounts.isEmpty()) Empty("No accounts", "Add your first account to record a payment.")
                    else PairRow({ Link("Transfer", it) { open(Movement("Transfer")) } },
                        { Link("Withdraw cash", it) { open(Movement("Withdraw cash")) } })
                }
                items(book.accounts, key = { it.choice.id }) { bank ->
                    Column {
                        DividerLine()
                        SummaryRow(bank.choice.name, bank.balance ?: bank.change)
                        Note(bank.type + when {
                            bank.balance == null -> " · Net change only"
                            bank.type in listOf("CARD", "LOAN") -> " · Debt"
                            else -> " · Since ${bank.start}"
                        })
                        bank.verified?.let { Note(if (it.stale) "Recheck ${it.date}" else "Verified through ${it.date}") }
                        if (bank.type == "CARD") {
                            bank.statements.firstOrNull()?.let {
                                SummaryRow("Due ${it.due}", it.remaining)
                                SummaryRow("Estimated outstanding", it.outstanding)
                            }
                            PairRow({ Link("Add statement", it) { open(CardBill(bank)) } },
                                { Link("Pay off card", it) { open(Movement("Pay off card", destination = bank)) } })
                        }
                        Link("Check balance") { open(CheckBank(bank)) }
                    }
                }
                item { Link("Refund or reversal") { open(Movement("Refund or reversal")) } }
            }
            Tab.People -> {
                item {
                    Section("Groups") { Link("New group") { open(EditGroup()) } }
                    if (book.groups.isNotEmpty()) Select("All bills", book.groups.map { it.choice }, selected?.choice?.id, true) { groupId = it }
                    if (selected != null) {
                        Note("You · " + selected.members.joinToString(" · "))
                        Link("Edit group") { open(EditGroup(selected)) }
                    }
                    val shares = balances.flatMap { it.shares }
                    SummaryRow("Owed to you", shares.filter { it.collect }.sumOf { it.remaining })
                    SummaryRow("You owe", shares.filterNot { it.collect }.sumOf { it.remaining })
                    PairRow({ Link("Save friend", it) { open(Friend()) } },
                        { Link("New split bill", it) { open(Movement("New split bill", expenseGroup = selected)) } })
                    Link("Someone paid for me") { open(Movement("Someone paid for me", expenseGroup = selected)) }
                    if (balances.isEmpty()) Note("Split an expense to track outstanding shares.")
                }
                items(balances, key = { "group-$groupId-" + personKey(it.person) }) { group ->
                    var show by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
                    Column {
                        DividerLine()
                        SummaryRow(if (group.net < 0) "You owe ${group.person}" else group.person, kotlin.math.abs(group.net))
                        if (group.net != 0L) Link(if (group.net > 0) "Record receipt" else "Record repayment") {
                            open(Movement("Settle up", group))
                        }
                        if (!privateAmounts.current && group.net != 0L)
                            Link(if (group.net > 0) "Reminder" else "Pay via UPI") {
                                open(Handoff(group, selected?.choice?.name))
                            }
                        Link(if (show) "Hide bills" else "Bills and receipts") { show = !show }
                        if (show) group.shares.forEach { share ->
                            SummaryRow("${share.date} · ${share.bill}", if (share.collect) share.remaining else -share.remaining)
                            if (share.remaining > 0) Link("Settle this share") {
                                open(Movement("Settle up", Settlement(share.person, listOf(share))))
                            }
                            share.receipts.forEach { receipt ->
                                Link(if (privateAmounts.current) "Undo repayment" else "Undo repayment · ${receipt.name}") {
                                    open(Receipt(receipt.id))
                                }
                            }
                        }
                    }
                }
                item { Section("Saved friends") }
                items(book.savedFriends, key = { it.id }) { friend ->
                    Section(friend.name) { Link("Remove", Modifier.semantics { contentDescription = "Remove ${friend.name}" }) { open(Friend(friend)) } }
                }
            }
            Tab.Plan -> {
                item { SetupGuide(desk, setup, income) }
                item {
                    Insights(desk)
                    if (desk.mobile.personalCapture) Link("Rule previews") { open(Trials()) }
                }
                item {
                    if (book.planning != null) {
                        Section("Financial month") { Link("Change day") { open(SalaryDay()) } }
                        Note("Day ${book.startDay} · ${book.cycle.displayDates()}")
                        val plan = book.planning
                        var breakdown by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
                        Link(if (breakdown) "Hide breakdown" else "View breakdown") { breakdown = !breakdown }
                        if (breakdown) {
                            SummaryRow("Income received", plan.get("incomePaise").asLong)
                            SummaryRow("Personal spending", plan.get("personalPaise").asLong)
                            SummaryRow("Unpaid bills", plan.get("commitmentsPaise").asLong)
                            SummaryRow("Savings reserved", plan.get("savingsPaise").asLong)
                        }
                        val available = plan.get("availablePaise").asLong
                        if (available < 0 || plan.text("dailyPaise") != null)
                            SummaryRow(if (available < 0) "Shortfall" else "Safe to spend", kotlin.math.abs(available))
                        Note("Through ${book.asOf.displayDate()} · Synced payments only")
                        plan.reservations().forEach { bill ->
                            Link("Review ${bill.name} · ${bill.due.displayDate()}") { open(ReviewBill(bill)) }
                        }
                        DividerLine()
                    }
                    Section("This cycle’s budgets") { Link("Add budget") { open(Limit()) } }
                    Link("New category") { open(NewCategory()) }
                    if (book.planning != null) Link("Budget history") { open(BudgetHistory()) }
                    if (book.budgets.isEmpty()) Note("Set a spending limit for a category.")
                }
                items(book.budgets, key = { it.id }) { budget ->
                    BudgetLine(budget)
                    budget.projected?.let { SummaryRow("Projected at today’s pace", it) }
                    Link("Edit budget") { open(Limit(budget)) }
                }
                item {
                    DividerLine()
                    Section("Recurring") { Link("Add bill or EMI") { open(Recurring()) } }
                    Note("Link a posted payment in Activity to advance its forecast.")
                }
                items(book.forecasts, key = { it.choice.id }) { forecast ->
                    SummaryRow(forecast.choice.name, forecast.amount)
                    Note((forecast.months?.let { "$it instalments" } ?: "Monthly") +
                        (forecast.next?.let { " · Next $it" } ?: " · Complete"))
                    Link("Manage forecast") { open(Recurring(forecast)) }
                }
                item { DividerLine(); Section("Savings goals") { Link("Add goal") { open(Target()) } } }
                items(book.goals, key = { it.choice.id }) { goal ->
                    val pace = book.planning?.list("goals")?.find { it.text("id") == goal.choice.id }
                    BudgetLine(Budget(goal.choice.name, pace?.get("savedPaise")?.asLong ?: goal.saved, goal.target), goal = true)
                    when (pace?.text("status")) {
                        "active" -> {
                            SummaryRow("Per cycle · ${pace.text("cycles")} left", pace.get("quotaPaise").asLong)
                            SummaryRow("Still needed this cycle", pace.get("neededPaise").asLong)
                            Note("Deposits count toward this cycle’s reservation. Safe to spend deducts deposits and the remaining quota once.")
                        }
                        "complete" -> Note("Goal reached")
                        "undated" -> Note("Set a date to plan contributions.")
                        "overdue" -> SummaryRow("Overdue · update target date", pace.get("remainingPaise").asLong)
                    }
                    goal.date?.let { Note("Target · $it") }
                    PairRow({ Link("Record progress", it) { open(Contribution(goal)) } },
                        { Link("Edit goal", it) { open(Target(goal)) } })
                }
            }
            else -> Unit
        }
    }
}
