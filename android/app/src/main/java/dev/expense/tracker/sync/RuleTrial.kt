package dev.expense.tracker.sync

import com.google.gson.JsonObject
import dev.expense.tracker.capture.Draft
import dev.expense.tracker.data.Method
import java.time.LocalDate
import java.util.UUID

// No trial, user preference or imported file can change this build gate.
private const val automaticPostingAvailable = false

data class TrialRule(
    val source: String, val merchant: String, val account: String, val hint: String,
    val amount: Long, val method: Method, val format: String, val since: LocalDate,
    val id: String = UUID.randomUUID().toString(), val paused: Boolean = false,
    val observations: List<Observation> = emptyList(), val truncated: Boolean = false,
    val report: CycleReport? = null, val selected: Boolean = false,
) {
    val canSelect: Boolean get() = automaticPostingAvailable && !paused && !truncated && report?.clean == true

    fun select(enable: Boolean): TrialRule {
        require(!enable || canSelect) { "Automatic posting requires an independently validated cycle and a supported build." }
        return copy(selected = enable)
    }

    fun observe(d: Draft): TrialRule {
        if (paused || d.credit || source !in d.sources || personKey(d.merchant) != personKey(merchant)) return this
        val reason = when {
            d.conflict -> "Conflicting alerts"
            d.reference == null || d.method == null || d.hint == null -> "Incomplete"
            d.amount != amount -> "Amount changed"
            d.hint != hint -> "Account changed"
            d.method != method || d.formats?.get(source) != format -> "Format changed"
            else -> "Preview"
        }
        val item = Observation(d.id, d.date, d.reference, d.amount, reason)
        if (item in observations) return this
        return copy(observations = (observations + item).takeLast(512), truncated = truncated || observations.size >= 512,
            report = null, selected = false)
    }
}

data class Observation(val draft: String, val day: LocalDate, val reference: String?, val amount: Long, val reason: String)
data class Evidence(val ref: String?, val day: LocalDate, val amount: Long, val account: String?, val merchant: String)
data class CycleReport(
    val start: LocalDate, val end: LocalDate, val covered: Boolean, val verified: Int,
    val missed: Int, val amounts: Int, val accounts: Int, val merges: Int, val duplicates: Int,
    val falsePosts: Int, val held: Int,
) {
    val clean get() = covered && verified > 0 && listOf(missed, amounts, accounts, merges, duplicates, falsePosts, held).all { it == 0 }
}

fun Draft.template(source: String, account: String): TrialRule {
    require(!credit && !conflict && source in sources && reference != null && account.isNotBlank())
    return TrialRule(source, merchant, account, requireNotNull(hint), amount, requireNotNull(method),
        requireNotNull(formats?.get(source)), indianDay()).observe(this)
}

fun InboxState.startTrial(rule: TrialRule): InboxState {
    require(rules.size < 24) { "Remove an old preview first." }
    require(rules.none { it.source == rule.source && personKey(it.merchant) == personKey(rule.merchant) &&
        it.hint == rule.hint }) { "Manage the existing preview for this source and merchant." }
    return copy(rules = rules + rule)
}

// Both independent sets must agree. Never count same-price or approximate matches as verified.
private fun List<Observation>.distinctByLastDraft() = reversed().distinctBy { it.draft }

fun TrialRule.compare(start: LocalDate, end: LocalDate, ledger: List<Evidence>, statement: List<Evidence>): CycleReport {
    require(end >= start && end <= start.plusDays(61)) { "Choose a statement period up to 62 days." }
    val seen = observations.filter { it.day in start..end }.distinctByLastDraft()
    val proposed = seen.filter { it.reason == "Preview" && it.reference != null }.groupBy { it.reference }
    val confirmed = ledger.filter { it.day in start..end }
    val bank = statement.filter { it.day in start..end }
    val byLedger = confirmed.filter { it.ref != null }.groupBy { it.ref }
    val byBank = bank.filter { it.ref != null }.groupBy { it.ref }
    fun relevant(e: Evidence) = e.account == account && personKey(e.merchant) == personKey(merchant)
    val scope = (confirmed + bank).filter(::relevant)
    val expected = scope.mapNotNull { it.ref }.toSet()
    val misses = expected.count { it !in proposed } + scope.count { it.ref == null }
    var amounts = seen.count { it.reason == "Amount changed" }
    var accounts = seen.count { it.reason == "Account changed" }
    var duplicates = 0
    var merges = seen.count { it.reason == "Conflicting alerts" }
    var falsePosts = 0
    var verified = 0
    for (ref in expected + proposed.keys.filterNotNull()) {
        val payments = byLedger[ref].orEmpty()
        val lines = byBank[ref].orEmpty()
        val previews = proposed[ref].orEmpty()
        if (payments.size > 1 || previews.size > 1) duplicates++
        if (lines.size > 1 && previews.size == 1) merges++
        if (previews.isEmpty()) continue
        val wrongAmount = (payments + lines).any { it.amount != amount }
        val wrongAccount = (payments + lines).any { it.account != account }
        if (wrongAmount) amounts++
        if (wrongAccount) accounts++
        if (payments.size != 1 || lines.size != 1 || wrongAccount || wrongAmount ||
            !relevant(payments.single()) || previews.size != 1) falsePosts++ else verified++
    }
    val covered = !truncated && !paused && since <= start && end < indianDay() &&
        end >= start.plusMonths(1).minusDays(1) && statement.isNotEmpty() &&
        statement.minOf { it.day } <= start && statement.maxOf { it.day } >= end
    return CycleReport(start, end, covered, verified, misses, amounts, accounts, merges, duplicates,
        falsePosts, seen.count { it.reason != "Preview" })
}

private fun JsonObject.evidence(account: String?) = Evidence(text("reference")?.trim()?.uppercase()
    ?.takeIf { it.matches(Regex("[A-Z0-9][A-Z0-9-]{5,31}")) && it.any { c -> c in '1'..'9' } },
    LocalDate.parse(text("date")!!.take(10)), pa("amount"), account, text("description").orEmpty())

suspend fun WorkerApi.audit(rules: List<TrialRule>, start: LocalDate, end: LocalDate, rows: List<JsonObject>): Map<TrialRule, CycleReport> {
    require(start <= end && end <= indianDay() && end <= start.plusDays(61)) { "Check the cycle dates." }
    val ledger = mutableListOf<Evidence>()
    val ids = mutableSetOf<String>()
    var page = 1
    var total: Int? = null
    var version: Long? = null
    do {
        val result = read("transactions", mapOf("startDate" to "$start", "endDate" to "$end",
            "page" to "$page", "limit" to "200")).asJsonObject
        if (page == 1) version = result.text("ledgerVersion")?.toLongOrNull()
        result.requireVersion(version)
        val count = result.get("total").asInt
        require(count <= 10000 && (total == null || count == total)) { "Activity changed or exceeds 10,000 rows." }
        total = count
        for (row in result.list("transactions")) {
            require(ids.add(row.text("id")!!)) { "Activity changed. Compare again." }
            if (row.text("type") == "DEBIT" && row.text("kind") == "EXPENSE") ledger += row.evidence(row.text("accountId"))
        }
        page++
    } while (page <= result.get("totalPages").asInt)
    require(ids.size == total) { "Activity changed. Compare again." }
    val account = rules.map { it.account }.distinct().single()
    val bank = rows.filter { it.text("type") == "DEBIT" }.map { it.evidence(account) }
    return rules.associateWith { it.compare(start, end, ledger, bank) }
}

// A reversal can only target a fresh, unshared expense created by this approval.
// A capture matched to a statement or another device's manual entry has a different hash.
fun InboxState.reversible(row: dev.expense.tracker.data.Entry): Boolean {
    val r = row.remote ?: return false
    if (r.kind != "EXPENSE" || r.credit || r.revision != 2 || r.claims.isNotEmpty() ||
        r.splits.isNotEmpty() || r.scheduleId != null || r.linked != null || row.reference == null) return false
    return rules.any { rule ->
        rule.account == r.accountId && rule.amount == row.amount && personKey(rule.merchant) == personKey(row.merchant) &&
            rule.observations.any { it.reason == "Preview" && it.reference == row.reference && "manual:" + it.draft == r.hash }
    }
}

fun InboxState.undoFields(row: dev.expense.tracker.data.Entry): Fields {
    require(reversible(row)) { "Payment changed. Check Activity." }
    return mapOf("action" to mapOf("kind" to "PENDING"))
}

// Only a unique, unchanged preview can form a proposed expense. Never infer a
// treatment for credits or a funding account from masked digits alone.
fun InboxState.proposal(draft: Draft): PaymentInput? {
    if (draft.credit || draft.conflict || draft.reference == null || draft !in drafts ||
        drafts.any { it.id != draft.id && (it.reference == draft.reference || it.mayOverlap(draft)) } ||
        sending.any { it.reference == draft.reference || it.mayOverlap(draft) }) return null
    val rule = rules.singleOrNull { r ->
        !r.paused && r.source in draft.sources && r.hint == draft.hint && r.method == draft.method &&
            r.format == draft.formats?.get(r.source) && r.amount == draft.amount &&
            personKey(r.merchant) == personKey(draft.merchant) &&
            r.observations.lastOrNull { it.draft == draft.id }?.reason == "Preview"
    } ?: return null
    val mode = when (rule.method) {
        Method.UPI -> "UPI"
        Method.Card -> "CARD"
        else -> return null
    }
    return PaymentInput(draft.id, draft.merchant, draft.amount, draft.date, rule.account, null,
        false, mode, draft.app, draft.reference, emptyList(), captured = true)
}
