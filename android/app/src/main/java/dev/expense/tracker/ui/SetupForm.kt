package dev.expense.tracker.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.*
import com.google.gson.JsonObject
import dev.expense.tracker.data.paise
import dev.expense.tracker.sync.*

@Composable
internal fun SetupForm(desk: Desk, task: LedgerTask, close: () -> Unit) {
    val hint = (task as? Recurring)?.hint
    val goal = (task as? Target)?.existing
    val budget = (task as? Limit)?.existing
    var name by remember { mutableStateOf((goal?.choice?.name ?: hint?.name).orEmpty()) }
    var amount by remember { mutableStateOf((goal?.target ?: budget?.limit ?: hint?.amount)?.rupees().orEmpty()) }
    var date by remember { mutableStateOf(if (task is Target) goal?.date.orEmpty() else (hint?.next ?: indianDay()).toString()) }
    var months by remember { mutableStateOf("") }
    var category by remember { mutableStateOf(budget?.categoryId) }
    fun value() = requireNotNull(paise(amount)) { "Enter a positive amount with up to two decimal places." }.rupees()
    when (task) {
        is NewCategory -> {
            Field("category", "Category name", name, 80) { name = it }
            var icon by remember { mutableStateOf("tag") }
            Picker(icon, listOf("tag", "heart", "car", "home", "book", "utensils", "film", "briefcase", "zap")) { icon = it }
            val duplicate = desk.book.categories.any { personKey(it.name) == personKey(name) }
            if (duplicate) Note("This category already exists.")
            Submit("Create category", name.isNotBlank() && !duplicate, close) {
                desk.write("categories", mapOf("name" to name.trim(), "icon" to icon))
            }
        }
        is Friend -> {
            val friend = task.existing
            if (friend == null) {
                Field("friend", "Friend’s name", name, 160) { name = it }
                Submit("Save friend", name.isNotBlank(), close) { desk.write("ledger/friends", mapOf("name" to name)) }
            } else {
                Note("Removing ${friend.name} keeps every bill and receipt.")
                Submit("Remove friend", done = close) { desk.delete("ledger/friends/${friend.id}") }
            }
        }
        is SalaryDay -> {
            var day by remember { mutableIntStateOf(desk.book.startDay) }
            Picker(day.toString(), (1..31).map { it.toString() }) { day = it.toInt() }
            Note("Current · ${cycleRange(desk.book.asOf, day).displayDates()}")
            Note("Next · ${cycleRange(desk.book.asOf, day, 1).displayDates()}")
            Note("Short months use the last day. Changing day switches budgets immediately. Earlier sets stay available in Budget history. Payments and due dates stay unchanged.")
            Submit("Save start day", day != desk.book.startDay, close) {
                desk.write("analytics/planning", mapOf("startDay" to day), true)
            }
        }
        is Limit -> {
            val month = desk.book.cycle.start
            Note(desk.book.cycle.displayDates())
            if (budget == null) Select("Choose category", desk.book.categories.filter { c ->
                desk.book.budgets.none { it.categoryId == c.id }
            }, category) { category = it } else Text(budget.name)
            Field("amount", "Limit (₹)", amount, 16) { amount = it }
            Submit("Save budget", category != null, close) {
                if (budget == null) desk.write("budgets", mapOf("amount" to value(), "categoryId" to category,
                    "month" to month.monthValue, "year" to month.year, "startDay" to desk.book.startDay))
                else desk.write("budgets/${budget.id}", mapOf("amount" to value()), true)
            }
            if (budget != null) Remove("budget", "budgets/${budget.id}", desk, close)
        }
        is Recurring -> {
            val existing = task.existing
            if (existing != null) {
                SummaryRow(existing.choice.name, existing.amount)
                Note("Started ${existing.start}. Removing the forecast keeps posted payments.")
                Remove("forecast", "ledger/schedules/${existing.choice.id}", desk, close)
            } else {
                Note("Forecasts never move money. Leave the term blank for a recurring bill.")
                Field("name", "Bill or EMI", name, 160) { name = it }
                Field("amount", "Monthly amount (₹)", amount, 16) { amount = it }
                Field("date", "First due date (YYYY-MM-DD)", date, 10) { date = it }
                Field("months", "Number of instalments", months, 3) { months = it }
                Submit("Save forecast", name.isNotBlank(), close) {
                    require(months.isBlank() || months.toIntOrNull() in 1..600) { "Enter 1 to 600 instalments." }
                    desk.write("ledger/schedules", mapOf("name" to name, "amount" to value(), "start" to date,
                        "months" to months.toIntOrNull()))
                }
            }
        }
        is Target -> {
            Field("name", "Goal name", name, 80) { name = it }
            Field("amount", "Target (₹)", amount, 16) { amount = it }
            Field("date", "Optional date (YYYY-MM-DD)", date, 10) { date = it }
            val path = goal?.let { "goals/${it.choice.id}" } ?: "goals"
            Submit("Save goal", name.isNotBlank(), close) {
                desk.write(path, mapOf("name" to name, "targetAmount" to value(), "color" to (goal?.color ?: "#c65c1b"),
                    "targetDate" to date.ifBlank { null }), goal != null)
            }
            if (goal != null) Remove("goal and its progress", path, desk, close)
        }
        is Contribution -> {
            SummaryRow(task.goal.choice.name, task.goal.saved)
            Note("Use this only for savings you haven’t already linked to a transfer.")
            Field("amount", "Contribution (₹)", amount, 16) { amount = it }
            Field("date", "Date (YYYY-MM-DD)", date, 10) { date = it }
            Submit("Record progress", done = close) {
                desk.write("goals/${task.goal.choice.id}/contributions", mapOf("amount" to value(), "date" to date))
            }
        }
        else -> error("Unexpected setup form")
    }
}

@Composable
private fun Remove(label: String, path: String, desk: Desk, close: () -> Unit) {
    var confirm by remember { mutableStateOf(false) }
    if (confirm) Submit("Confirm removal", done = close) { desk.delete(path) }
    else Link("Remove $label") { confirm = true }
}

@Composable
internal fun StatementForm(desk: Desk, bank: Bank, close: () -> Unit) {
    var day by remember { mutableStateOf(indianDay().toString()) }
    var due by remember { mutableStateOf("") }
    var total by remember { mutableStateOf("") }
    var minimum by remember { mutableStateOf("0") }
    Text(bank.choice.name)
    Note("Use the issuer’s figures. Saving the same closing date updates that statement.")
    Field("closing", "Closing date (YYYY-MM-DD)", day, 10) { day = it }
    Field("due", "Due date (YYYY-MM-DD)", due, 10) { due = it }
    Field("amount", "Total due (₹)", total, 16) { total = it }
    Field("minimum", "Minimum due (₹)", minimum, 16) { minimum = it }
    Submit("Save statement", done = close) {
        desk.write("ledger/statements", mapOf("accountId" to bank.choice.id, "closing" to day, "due" to due,
            "total" to total, "minimum" to minimum))
    }
    bank.statements.forEach {
        DividerLine()
        SummaryRow("Closed ${it.closing}", it.total)
        SummaryRow("Minimum due ${it.due}", it.minimum)
        SummaryRow("Payments", it.paid)
        SummaryRow("Remaining", it.remaining)
    }
}

@Composable
internal fun Reconcile(desk: Desk, bank: Bank, close: () -> Unit) {
    val path = "ledger/accounts/${bank.choice.id}"
    var name by remember { mutableStateOf(bank.choice.name) }
    var opening by remember { mutableStateOf(bank.opening?.rupees().orEmpty()) }
    var start by remember { mutableStateOf(bank.start.orEmpty()) }
    var date by remember { mutableStateOf(indianDay().toString()) }
    var balance by remember { mutableStateOf("") }
    var check by remember(date) { mutableStateOf<JsonObject?>(null) }
    var edit by remember { mutableStateOf(bank.opening == null) }
    SummaryRow(bank.choice.name, bank.balance ?: bank.change)
    if (bank.ranges.isNotEmpty()) {
        Note("Use statement figures, then review them before saving.")
        val options = bank.ranges.mapIndexed { i, r -> "${i+1}. ${r.source} · ${r.first} – ${r.last}" }
        Picker("Choose a statement", options) {
            val range = bank.ranges[options.indexOf(it)]
            date = range.last
            balance = range.close.rupees()
            if (bank.opening == null) {
                opening = range.opening.rupees()
                start = range.first
            }
        }
    }
    if (edit) {
        Note("Enter the balance before the first day’s payments. Enter debt as positive.")
        Field("accountName", "Account", name, 160) { name = it }
        Field("opening", "Opening balance (₹)", opening, 16) { opening = it }
        Field("start", "First day (YYYY-MM-DD)", start, 10) { start = it }
        Submit("Save opening", done = close) {
            desk.write(path, mapOf("name" to name, "opening" to opening, "openedOn" to start), true)
        }
    } else {
        SummaryRow("Opening · ${bank.start}", requireNotNull(bank.opening))
        Link("Edit opening") { edit = true }
        Field("date", "Closing date (YYYY-MM-DD)", date, 10) { date = it }
        Field("close", "Statement balance (₹)", balance, 16) { balance = it }
        Submit("Compare balances") {
            check = desk.mobile.connected(desk.user) {
                read("$path/reconcile", mapOf("date" to date)).asJsonObject
            }
        }
        check?.takeIf { it.text("date") == date }?.let { data ->
            val expected = data.pa("balance")
            val actual = runCatching { balance.toBigDecimal().movePointRight(2).longValueExact() }.getOrNull()
            if (data.text("balance") == null) Note("Choose a date on or after the opening.")
            else {
                SummaryRow("Ledger close", expected)
                if (actual != null) SummaryRow("Difference", actual - expected)
                val pending = data.get("pending").asInt
                if (pending > 0) Note("Resolve $pending pending payments in Activity first.")
                Submit("Verify balance", actual == expected && pending == 0, close) {
                    desk.write("$path/reconcile", mapOf("date" to date, "balance" to expected.rupees(), "token" to data.text("token")))
                }
            }
            Note("Latest movements through $date")
            data.getAsJsonArray("entries").take(20).forEach {
                val row = it.asJsonObject
                SummaryRow(row.text("description").orEmpty() + if (row.get("counted").asBoolean) "" else " · Excluded", row.pa("value"))
            }
        }
    }
}
