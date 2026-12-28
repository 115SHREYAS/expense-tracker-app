package dev.expense.tracker.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.expense.tracker.data.Entry
import dev.expense.tracker.data.money
import dev.expense.tracker.sync.*
import kotlinx.coroutines.CancellationException
import java.time.temporal.ChronoUnit

@Composable
internal fun AllowanceCard(book: ConnectedBook, go: (Tab) -> Unit) {
    val plan = book.planning ?: return
    val available = plan.get("availablePaise").asLong
    val daily = plan.text("dailyPaise")?.toLong()
    val days = plan.get("daysLeft").asInt
    val length = ChronoUnit.DAYS.between(book.cycle.start, book.cycle.endInclusive).toInt() + 1
    val today = length - days
    var details by rememberSaveable { mutableStateOf(false) }
    Surface(shape = panel, color = colors.surface, contentColor = colors.onSurface,
        border = androidx.compose.foundation.BorderStroke(1.dp, colors.outlineVariant)) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            Note(book.cycle.displayDates())
            Section(if (available < 0) "Cycle shortfall" else "Safe to spend") {
                Link(if (details) "Hide" else "Breakdown") { details = !details }
            }
            if (daily != null || available < 0) {
                val label = if (privateAmounts.current) "••••" else money(kotlin.math.abs(available))
                val size = when {
                    label.length > 12 -> 22
                    largeText || label.length > 9 -> 30
                    else -> 40
                }
                Text(label, style = MaterialTheme.typography.titleLarge, fontSize = size.sp,
                    lineHeight = (size + 6).sp, color = if (available < 0) colors.error else colors.onSurface)
            }
            if (daily != null) SummaryRow(if (days == 1) "Today · last day" else "Per day · $days days left", daily)
            else Note("Record income to see a daily estimate.")
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(3.dp),
                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                repeat(length) { index ->
                    Box(Modifier.weight(1f).height(if (index == today) 15.dp else 11.dp).background(when {
                        index == today -> colors.primary
                        index < today -> chartColor
                        else -> colors.outlineVariant
                    }, corner))
                }
            }
            Note("Day ${today+1} of $length · After bills and savings")
            if (book.waiting.isNotEmpty()) Note("Unsynced changes are excluded.")
            if (details) {
                SummaryRow("Income received", plan.get("incomePaise").asLong)
                SummaryRow("Less personal spending", plan.get("personalPaise").asLong)
                SummaryRow("Less unpaid plans", plan.get("commitmentsPaise").asLong)
                plan.reservations().forEach { SummaryRow("${it.name} · ${it.due.displayDate()}", it.amount) }
                SummaryRow("Less savings", plan.get("savingsPaise").asLong)
                SummaryRow("Already saved", plan.get("contributedPaise").asLong)
                SummaryRow("Still needed", plan.get("neededPaise").asLong)
                Note("Your share after refunds through ${book.asOf.displayDate()}. Transfers, payoffs, repayments, ${plan.text("pending")} pending and ${plan.text("review")} review entries excluded. Daily allowance rounds down and includes today.")
            }
            if (book.accounts.isEmpty() || daily == null) Link("Guided setup") { go(Tab.Plan) }
            else if (plan.reservations().isNotEmpty()) Link("Review unpaid bills") { go(Tab.Plan) }
        }
    }
    Spacer(Modifier.height(16.dp))
}

@Composable
internal fun SetupGuide(desk: Desk, account: () -> Unit, income: () -> Unit) {
    val book = desk.book
    val plan = book.planning ?: return
    val received = plan.get("incomePaise").asLong
    var show by rememberSaveable { mutableStateOf(book.accounts.isEmpty() || received == 0L) }
    Section("Guided setup") { Link(if (show) "Hide" else "Show") { show = !show } }
    if (show) {
        Note("Each step saves separately. Skip any step you don’t need.")
        Link("1 · Confirm your salary day · Day ${book.startDay}") { desk.open(SalaryDay()) }
        if (book.accounts.isEmpty()) Link("2 · Add an account", click = account)
        else Note("2 · " + if (book.accounts.size == 1) "Account ready" else "${book.accounts.size} accounts ready")
        when {
            received > 0L -> SummaryRow("3 · Income received", received)
            book.accounts.isEmpty() -> Note("3 · Add an account before recording income.")
            book.waiting.isNotEmpty() -> Note("3 · Check unsynced payments in Activity before recording income.")
            else -> Link("3 · Record income", click = income)
        }
        Link(if (book.forecasts.isEmpty()) "4 · Reserve a recurring bill" else "4 · Add another bill") { desk.open(Recurring()) }
        Link(if (book.goals.isEmpty()) "5 · Set a savings goal" else "5 · Add another goal") { desk.open(Target()) }
        DividerLine()
    }
}

@Composable
internal fun BillMatch(desk: Desk, bill: ReservedBill, close: () -> Unit) {
    val book = desk.book
    SummaryRow("Due ${bill.due.displayDate()}", bill.amount)
    if (bill !in book.planning?.reservations().orEmpty()) {
        Note("This bill is no longer outstanding. Check Plan.")
        return
    }
    if (bill.due.withDayOfMonth(1) > book.asOf) {
        Note("You can link a payment from ${bill.due.withDayOfMonth(1).displayDate()}.")
        return
    }
    if (book.waiting.any { runCatching { json(it.body).text("scheduleId") == bill.id }.getOrDefault(false) }) {
        Note("A link to this bill is waiting to sync. Check Activity before recording another payment.")
        return
    }
    if (book.waiting.isNotEmpty()) Note("Check unsynced entries in Activity before adding a payment.")
    var attempt by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf<Entry?>(null) }
    val result by produceState<Result<List<Entry>>?>(null, bill, attempt) {
        value = null
        value = try { Result.success(desk.mobile.connected(desk.user) { matchingPayments(bill, book.asOf) }) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { Result.failure(e) }
    }
    val entries = result?.getOrNull()
    when {
        result == null -> Note("Checking payments…")
        entries == null -> Link("Couldn’t load payments · Retry") { attempt++ }
        else -> {
            Note("Checking up to 100 same-amount entries in the bill’s calendar month. For other amounts, edit the original in Activity.")
            if (entries.isEmpty()) Note("No matching payment found.")
            entries.forEach { row ->
                Link("${row.merchant} · ${row.date.displayDate()} · ${row.remote?.account ?: "Unassigned"}") { selected = row }
            }
            val row = selected
            if (row != null) {
                SummaryRow(row.merchant, row.amount)
                Note("Linking clears this reservation after sync without recording another payment.")
                Submit("Link payment", done = close) { desk.mobile.edit(desk.user, row, mapOf("scheduleId" to bill.id)) }
            } else if (book.accounts.isNotEmpty()) {
                Link("Record a new expense") { desk.open(RecordBill(bill)) }
            } else Note("Set up an account before recording a new expense.")
        }
    }
}

@Composable
internal fun BudgetHistoryView(desk: Desk) {
    val book = desk.book
    var day by remember { mutableIntStateOf(book.startDay) }
    var offset by remember { mutableLongStateOf(0L) }
    var retry by remember { mutableIntStateOf(0) }
    val cycle = cycleRange(book.asOf, day, offset)
    val history by produceState<Result<List<Int>>?>(null, retry) {
        value = null
        value = try {
            Result.success(desk.mobile.connected(desk.user) {
                read("analytics/planning").asJsonObject.getAsJsonArray("budgetDays").map { it.asInt }
            })
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { Result.failure(e) }
    }
    val budgets by key(cycle, retry) {
        produceState<Result<List<Budget>>?>(null) {
            value = try { Result.success(desk.mobile.connected(desk.user) { previousBudgets(cycle.start, day) }) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { Result.failure(e) }
        }
    }
    Note("Read only · Choose a start day to see the budgets saved under it.")
    val choices = (listOf(book.startDay) + history?.getOrNull().orEmpty()).distinct()
    Picker("Day $day", choices.map { "Day $it" }) { day = it.removePrefix("Day ").toInt(); offset = 0 }
    Section(cycle.displayDates())
    PairRow({ Link("Previous cycle", it) { offset-- } }, { if (offset < 0) Link("Next cycle", it) { offset++ } })
    val items = budgets?.getOrNull()
    when {
        budgets == null || history == null -> Note("Loading history…")
        items == null || history?.isFailure == true -> Link("Couldn’t fetch budgets · Retry") { retry++ }
        items.isEmpty() -> Note("No budgets for these dates.")
        else -> items.forEach { BudgetLine(it) }
    }
}
