package dev.expense.tracker.ui

import androidx.compose.runtime.*
import dev.expense.tracker.data.Entry
import dev.expense.tracker.data.money
import dev.expense.tracker.data.paise
import dev.expense.tracker.sync.*
import java.time.LocalDate
import java.util.UUID

private const val keep = "Keep treatment"
private const val split = "Share expense"
private const val refund = "Refund or reversal"
private const val settle = "Repayment"
private const val match = "Match existing payment"
private const val transfer = "Transfer"
private const val otherPayer = "Someone paid for me"
private const val categories = "Divide by category"

@Composable
internal fun PaymentEditor(desk: Desk, entry: Entry?, task: Movement?, close: () -> Unit) {
    val book = desk.book
    val remote = entry?.remote
    val withdrawal = task?.mode == "Withdraw cash"
    val payoff = task?.destination
    val id = androidx.compose.runtime.saveable.rememberSaveable { UUID.randomUUID().toString() }
    val initial = when (task?.mode) {
        "New split bill" -> split
        "Settle up" -> settle
        "Pay off card", "Withdraw cash" -> transfer
        null -> keep
        else -> task.mode
    }
    var mode by remember { mutableStateOf(initial) }
    var amount by remember { mutableStateOf((entry?.amount ?: task?.group?.let { kotlin.math.abs(it.net) }
        ?: payoff?.statements?.firstOrNull()?.remaining ?: payoff?.balance)?.rupees().orEmpty()) }
    var description by remember { mutableStateOf(entry?.merchant ?: task?.group?.let { "Repayment · ${it.person}" }
        ?: if (initial == transfer) task?.mode.orEmpty() else "") }
    var date by remember { mutableStateOf((entry?.date ?: indianDay()).toString()) }
    var method by remember { mutableStateOf(remote?.method ?: if (initial == transfer) "BANK" else "UPI") }
    var app by remember { mutableStateOf(entry?.app.orEmpty()) }
    var reference by remember { mutableStateOf("") }
    var account by remember { mutableStateOf(remote?.accountId ?: if (entry == null)
        book.accounts.firstOrNull { it.type == "BANK" }?.choice?.id else null) }
    var category by remember { mutableStateOf(remote?.categoryId) }
    var schedule by remember { mutableStateOf(remote?.scheduleId) }
    var counter by remember { mutableStateOf(payoff?.choice?.id) }
    var goal by remember { mutableStateOf<String?>(null) }
    var group by remember { mutableStateOf(task?.group) }
    var person by remember { mutableStateOf("") }
    var external by remember { mutableStateOf(remote?.externalBill.orEmpty()) }
    val total = paise(amount)
    val credit = remote?.credit ?: (mode == refund || (group?.net ?: 0) > 0)
    val accounts = book.accounts.map { it.choice }
    if (entry != null && remote != null) {
        SummaryRow(entry.merchant, entry.amount)
        Note("$date · ${remote.kind} · ${remote.account.orEmpty()}")
        val choices = buildList {
            add(keep)
            if (remote.undo) add("Undo match")
            if (remote.kind != "FRIEND" && remote.editable) {
                if (!credit) add(split) else { add("Income"); add(refund) }
                add(transfer)
                add(settle)
                add(match)
                add("Needs review")
                add("Pending")
            }
            if (remote.kind in listOf("EXPENSE", "REFUND", "FRIEND")) {
                add(if (remote.editable) categories else "Remove category split")
            }
        }
        Note("Choose a treatment to share, match or reclassify this payment.")
        Picker(mode, choices) { mode = it }
        if (mode == "Undo match") {
            Note("Restore the previous treatment and release this link. Undo paired copies first.")
            Submit("Confirm undo", done = close) { desk.mobile.edit(desk.user, entry, mapOf("undo" to true)) }
            return
        }
        if (mode == categories || mode == "Remove category split") {
            CategorySplit(desk, entry, mode == categories, close)
            return
        }
    } else {
        Field("amount", "Amount (₹)", amount, 16) { amount = it }
        Field("merchant", "Description", description, 500) { description = it }
        Calculator(amount) { amount = it }
        Field("date", "Date (YYYY-MM-DD)", date, 10) { date = it }
    }
    if (mode != otherPayer && remote?.kind != "FRIEND") {
        Select(if (credit) "Receiving account" else "Paid from", accounts, account) { account = it }
        Picker(method, listOf("UPI", "CARD", "CASH", "BANK")) { method = it }
        Field("app", "Payment app (optional)", app, 128) { app = it }
        if (entry == null) Field("reference", "Reference (optional)", reference, 128) { reference = it }
    }
    if (mode in listOf(keep, split, refund, otherPayer) && remote?.editable != false) {
        Select("Choose category", book.categories, category, optional = true) { category = it }
    }
    val linkable = mode == transfer || mode == split || (mode == keep && remote?.kind in listOf("EXPENSE", "TRANSFER"))
    if (entry != null && linkable && (book.forecasts.isNotEmpty() || remote?.scheduleId != null)) {
        Select("No forecast", book.forecasts.map { Option(it.choice.id, "${it.choice.name} · ${money(it.amount)}") },
            schedule, optional = true) { schedule = it }
        Note("A linked payment counts toward the forecast for its payment month.")
    }
    val bills = if (entry == null && (mode == transfer || mode == split))
        runCatching { book.billsFor(LocalDate.parse(date)) }.getOrDefault(emptyList()) else emptyList()
    if (bills.isNotEmpty() || (entry == null && schedule != null)) {
        Select("No recurring bill", bills.map { Option(it.id, "${it.name} · ${money(it.amount)}") },
            schedule, optional = true) { schedule = it }
    }
    val previousGroup = entry?.let { row -> book.settlements.asSequence().flatMap { it.shares }.find { it.billId == row.id }?.groupId }
    var groupId by remember { mutableStateOf(previousGroup ?: task?.expenseGroup?.choice?.id) }
    val groupable = mode == split || mode == refund || mode == otherPayer || (mode == keep && !remote?.claims.isNullOrEmpty())
    if (groupable && book.groups.isNotEmpty()) {
        Select("No group", book.groups.map { it.choice }, groupId, true) { groupId = it }
        Note("Changing the group keeps the bill’s participants.")
    }
    var action: Fields? = null
    var ready = total != null && description.isNotBlank() && (account != null || mode == otherPayer ||
        remote?.kind == "FRIEND" || mode == keep)
    when (mode) {
        split, refund -> {
            val original = if (mode == refund) FindPayment(desk, entry, total, refund, account) else null
            val shares = ShareFields(book, total, remote?.claims.orEmpty(), mode == split && entry == null,
                task?.expenseGroup?.members.orEmpty())
            if (mode == split) Field("external", "External bill reference (optional)", external, 128) { external = it }
            if (groupId != null && shares.isNullOrEmpty()) Note("Add a share or choose No group.")
            ready = ready && (groupId == null || !shares.isNullOrEmpty()) && shares != null && (mode != refund || original != null)
            action = sharing(if (mode == split) "EXPENSE" else "REFUND", shares.orEmpty(), external.ifBlank { null }) +
                ("linkedId" to original?.id)
        }
        transfer -> {
            val targets = book.accounts.filter { it.choice.id != account && (!withdrawal || it.type == "CASH") &&
                (payoff == null || it.choice.id == payoff.choice.id) }
            Note(if (credit) "Choose the source of this credit." else "Choose the destination. Transfers add no spending.")
            if (targets.isEmpty()) Note(if (withdrawal) "Add a cash account first." else "Add another account first.")
            Select(if (credit) "From account" else "To account", targets.map { it.choice }, counter) { counter = it }
            if (book.goals.isNotEmpty()) Select("No savings goal", book.goals.map { it.choice }, goal, true) { goal = it }
            val pair = if (counter != null && total != null) FindPayment(desk, entry, total, transfer, counter, credit) else null
            ready = ready && targets.any { it.choice.id == counter }
            action = mapOf("kind" to "TRANSFER", "counterId" to counter, "goalId" to goal, "pairId" to pair?.id)
        }
        match -> {
            val original = FindPayment(desk, entry, total, match, account)
            ready = ready && original != null
            action = mapOf("kind" to "MATCHED", "linkedId" to original?.id)
        }
        otherPayer -> {
            Note("Enter only your share. This creates a debt without moving money.")
            Field("person", "Paid by", person, 160) { person = it }
            val friends = (book.groups.find { it.choice.id == groupId }?.members.orEmpty() + book.friends).distinctBy(::personKey)
            if (friends.isNotEmpty()) Picker("Choose friend", friends) { person = it }
            ready = ready && person.isNotBlank()
            action = mapOf("kind" to "FRIEND", "person" to person)
        }
        settle -> {
            if (entry != null) {
                val options = book.settlementOptions(credit, entry.amount)
                val names = options.mapIndexed { index, s ->
                    val scope = s.groupName?.let { "$it · " }.orEmpty()
                    "${index+1}. ${s.person} · $scope${s.shares.singleOrNull()?.bill ?: "Net"} · ${money(kotlin.math.abs(s.net))}"
                }
                if (options.isEmpty()) Note("No outstanding balance covers this payment.")
                else Picker(group?.person ?: "Choose settlement", names) { group = options[names.indexOf(it)] }
            }
            group?.let { selected ->
                SummaryRow(if (selected.net > 0) "Receive from ${selected.person}" else "Pay ${selected.person}", kotlin.math.abs(selected.net))
                Note("Reduce the amount for a partial repayment. Opposing shares offset first, oldest bill first.")
                action = total?.let { runCatching { selected.action(it) }.getOrNull() }
                val allocations = action?.get("allocations") as? List<*>
                allocations?.forEach { line ->
                    val item = line as Map<*, *>
                    val share = selected.shares.first { it.id == item["claimId"] }
                    SummaryRow(share.bill, requireNotNull(paise(item["amount"].toString())) * if (share.collect) 1 else -1)
                }
            }
            ready = ready && action != null
        }
        "Income" -> action = mapOf("kind" to "INCOME")
        "Needs review" -> action = mapOf("kind" to "REVIEW")
        "Pending" -> action = mapOf("kind" to "PENDING")
    }
    val changes = buildMap<String, Any?> {
        if (method != remote?.method) put("paymentMode", method)
        if (app.trim() != entry?.app.orEmpty()) put("app", app.trim().ifBlank { null })
        if (category != remote?.categoryId) put("categoryId", category)
        if (linkable && schedule != remote?.scheduleId) put("scheduleId", schedule)
        if (account != remote?.accountId) put("accountId", account)
        if (groupable && groupId != previousGroup) put("groupId", groupId)
        if (action != null) put("action", action)
    }
    Submit(if (entry == null) "Save transaction" else "Save changes", ready && (entry == null || changes.isNotEmpty()), close) {
        if (entry != null) desk.mobile.edit(desk.user, entry, changes)
        else {
            val day = requireNotNull(runCatching { LocalDate.parse(date) }.getOrNull()) { "Use YYYY-MM-DD for the date." }
            require(schedule == null || bills.any { it.id == schedule }) { "Choose a bill in the payment month." }
            desk.mobile.save(desk.user, PaymentInput(id, description.trim(), requireNotNull(total), day,
                if (mode == otherPayer) "" else requireNotNull(account), category, credit, method,
                app.trim().ifBlank { null }, reference.trim().ifBlank { null }, emptyList(), treatment = requireNotNull(action), scheduleId = schedule,
                groupId = groupId.takeIf { groupable }))
        }
    }
}

@Composable
private fun ShareFields(book: ConnectedBook, total: Long?, existing: List<Pair<String, Long>>, newBill: Boolean, members: List<String>): List<Pair<String, Long>>? {
    var division by remember { mutableStateOf(if (existing.isEmpty()) Division.Equal else Division.Amount) }
    val rows = remember { mutableStateListOf<Portion>().apply {
        addAll(existing.map { Portion(it.first, it.second.rupees()) })
        if (newBill) addAll(members.ifEmpty { listOf("") }.map { Portion(it) })
    } }
    Section("Shares")
    Picker(division.name, Division.entries.map { it.name }) { value ->
        if (division.name != value) {
            division = Division.valueOf(value)
            for (i in rows.indices) rows[i] = rows[i].copy(input = "")
        }
    }
    Note(if (division == Division.Item) "Repeat a name to group items. The remainder is yours."
        else "Enter the other people’s shares. The remainder is yours.")
    rows.forEachIndexed { i, row ->
        Field("person-$i", "Person ${i + 1}", row.person, 160) { rows[i] = row.copy(person = it) }
        if (book.friends.isNotEmpty()) Picker("Choose friend", book.friends) { rows[i] = row.copy(person = it) }
        if (division != Division.Equal) Field("share-$i", if (division == Division.Percentage) "Share (%)" else "Share (₹)",
            row.input, 16) { rows[i] = row.copy(input = it) }
        Link("Remove row") { rows.removeAt(i) }
    }
    if (rows.size < 100) Link(if (division == Division.Item) "Add item" else "Add person") { rows.add(Portion("")) }
    val shares = total?.let { runCatching { divide(it, division, rows) }.getOrNull() }
    if (shares == null || (newBill && shares.isEmpty())) {
        Note("Check names, amounts and the bill total.")
        return null
    }
    SummaryRow("My share", total - shares.sumOf { it.second })
    shares.forEach { SummaryRow(it.first, it.second) }
    return shares
}
