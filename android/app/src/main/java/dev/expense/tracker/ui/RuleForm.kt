package dev.expense.tracker.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.*
import com.google.gson.JsonObject
import dev.expense.tracker.data.money
import dev.expense.tracker.sync.*
import java.time.LocalDate

@Composable
internal fun RuleForm(desk: Desk) {
    val inbox = desk.book.inbox
    Note("Automatic posting is off in this build. Preview one repeated debit using its exact source, merchant, method, format, masked account and amount. Check every payment in Inbox.")
    val choices = remember(inbox.drafts) {
        inbox.drafts.filterNot {
            it.conflict || it.credit || it.reference == null || it.hint == null ||
                it.method !in listOf(dev.expense.tracker.data.Method.UPI, dev.expense.tracker.data.Method.Card)
        }.flatMap { d -> d.formats.orEmpty().keys.map { d to it } }
    }
    if (choices.isEmpty()) Note("A complete new debit from a selected bank or app is needed to start a preview. Images and credits stay manual.")
    else {
        val labels = choices.mapIndexed { i, (d, source) -> "${i + 1}. $source · ${d.merchant} · ${money(d.amount)} · ••${d.hint}" }
        var example by remember { mutableStateOf<Pair<String, String>?>(null) }
        val choice = choices.indexOfFirst { (draft, source) -> example == (draft.id to source) }
        var account by remember(example) { mutableStateOf<String?>(null) }
        Picker(labels.getOrNull(choice) ?: "Choose Inbox example", labels) {
            val (draft, source) = choices[labels.indexOf(it)]
            example = draft.id to source
        }
        Select("Verify funding account", desk.book.accounts.map { it.choice }, account) { account = it }
        Submit("Start preview", choice in choices.indices && account != null) {
            val (draft, source) = choices[choice]
            val rule = draft.template(source, requireNotNull(account))
            desk.mobile.changeRules(desk.user) {
                require(draft in it.drafts) { "Choose a current example." }
                it.startTrial(rule)
            }
        }
    }
    Note("Compare a cycle in Activity → Import statement. Choose a file and account, then Compare rule previews. The comparison does not import payments.")
    for (rule in inbox.rules) key(rule.id) {
        DividerLine()
        SummaryRow("${rule.source} · ${rule.merchant}", rule.amount)
        val account = desk.book.accounts.find { it.choice.id == rule.account }?.choice?.name ?: "Missing account"
        Note("$account · ••${rule.hint} · ${rule.method} · Since ${rule.since}")
        Note(if (rule.paused) "Paused" else "${rule.observations.size} observations · Preview only")
        rule.observations.takeLast(4).reversed().forEach { Note("${it.day} · ${it.reason} · ${money(it.amount)}") }
        Note("Undo a confirmed, unchanged rule payment from its expanded Activity row. Only original unshared expenses can move back to Pending.")
        if (rule.truncated) Note("Older observations expired. Restart the trial for complete coverage.")
        rule.report?.let { Report(it) }
        if (rule.canSelect || rule.selected) {
            Submit(if (rule.selected) "Disable automatic posting" else "Enable automatic posting") {
                desk.mobile.changeRules(desk.user) { state ->
                    require(rule in state.rules)
                    state.copy(rules = state.rules.map { if (it == rule) it.select(!it.selected) else it })
                }
            }
        }
        Note("Pausing or resuming resets the observation window.")
        Submit(if (rule.paused) "Resume preview" else "Pause preview") {
            desk.mobile.changeRules(desk.user) { state -> state.copy(rules = state.rules.map {
                if (it.id != rule.id) it else it.copy(paused = !it.paused, selected = false, report = null,
                    since = indianDay(), observations = emptyList(), truncated = false)
            }) }
        }
        var confirm by remember { mutableStateOf(false) }
        if (!confirm) Link("Remove rule") { confirm = true }
        else {
            Note("Removing the preview clears its history. Inbox and ledger payments stay intact.")
            Submit("Confirm removal") {
                desk.mobile.changeRules(desk.user) { it.copy(rules = it.rules.filterNot { r -> r.id == rule.id }) }
            }
            Link("Cancel removal") { confirm = false }
        }
    }
}

@Composable
private fun Report(r: CycleReport) {
    Text("${r.start} – ${r.end} · ${if (r.covered) "Cycle spans dates" else "Partial coverage"}")
    Note("${r.verified} verified · ${r.missed} missed · ${r.held} held for review")
    Note("${r.amounts} wrong amounts · ${r.accounts} wrong accounts · ${r.merges} possible false merges")
    Note("${r.duplicates} duplicates · ${r.falsePosts} possible false postings")
}

@Composable
internal fun CompareCycle(desk: Desk, source: String, account: String, read: suspend () -> List<JsonObject>) {
    val rules = desk.book.inbox.rules.filter { it.account == account && !it.paused }
    if (rules.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Link(if (open) "Close comparison" else "Compare rule previews") { open = !open }
    if (!open) return
    val first = indianDay().withDayOfMonth(1)
    var from by remember { mutableStateOf(first.minusMonths(1).toString()) }
    var to by remember { mutableStateOf(first.minusDays(1).toString()) }
    Field("from", "Cycle start (YYYY-MM-DD)", from, 10) { from = it }
    Field("to", "Cycle end (YYYY-MM-DD)", to, 10) { to = it }
    Note("Read $source locally and fetch confirmed expenses for these dates. No statement rows will be staged. Counts flag possible problems, never eligibility.")
    Submit("Compare without importing") {
        val start = requireNotNull(runCatching { LocalDate.parse(from) }.getOrNull()) { "Check start date." }
        val end = requireNotNull(runCatching { LocalDate.parse(to) }.getOrNull()) { "Check end date." }
        val rows = read()
        val reports = desk.mobile.connected(desk.user) { audit(rules, start, end, rows) }
        desk.mobile.changeRules(desk.user) { state ->
            require(state.rules.containsAll(rules)) { "Previews changed. Compare again." }
            state.copy(rules = state.rules.map { r -> reports[r]?.let { r.copy(report = it) } ?: r })
        }
    }
    rules.forEach { r -> r.report?.let {
        Text("${r.source} · ${r.merchant}")
        Report(it)
    } }
    DividerLine()
}
