package dev.expense.tracker.ui

import androidx.compose.runtime.*
import dev.expense.tracker.data.Entry
import dev.expense.tracker.data.money
import dev.expense.tracker.data.paise
import dev.expense.tracker.sync.*
import kotlin.math.abs

@Composable
internal fun FindPayment(desk: Desk, entry: Entry?, amount: Long?, mode: String, account: String?,
                         credit: Boolean = false): Entry? = key(mode, amount, account) {
    val pair = mode == "Transfer"
    val refund = mode == "Refund or reversal"
    var query by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<Entry?>(null) }
    var page by remember(query) { mutableIntStateOf(1) }
    var more by remember(query) { mutableStateOf(false) }
    var results by remember(query) { mutableStateOf<List<Entry>?>(null) }
    Note(when {
        pair -> "Optional · Pair the other side if it already appears in Activity."
        refund -> "Select the expense being refunded or reversed."
        else -> "Match a duplicate or the opposite side of a transfer."
    })
    Field("lookup", "Search description or reference", query, 128) { query = it }
    Submit("Find payments") {
        val response = desk.mobile.connected(desk.user) {
            val filter = buildMap {
                put("page", "$page")
                put("limit", "30")
                if (query.isNotBlank()) put("search", query.trim())
                if (refund) put("kind", "EXPENSE")
                else put("matchAmount", requireNotNull(amount).rupees())
                if (pair) {
                    put("type", if (credit) "DEBIT" else "CREDIT")
                    put("accountId", requireNotNull(account))
                }
            }
            read("transactions", filter).asJsonObject
        }
        more = page < response.get("totalPages").asInt
        results = response.list("transactions").map { it.entry() }.filter {
            val row = requireNotNull(it.remote)
            it.id != entry?.id && when {
                refund -> it.amount >= (amount ?: 0)
                pair -> row.accountId == account && row.kind in listOf("EXPENSE", "INCOME", "PENDING", "REVIEW")
                else -> row.kind !in listOf("PENDING", "MATCHED", "FRIEND") &&
                    (row.kind == "TRANSFER" || (row.accountId == account && row.credit == entry?.remote?.credit))
            }
        }
    }
    results?.let { list ->
        if (list.isEmpty()) Note("No candidate on this page.")
        list.forEach { row ->
            Link(listOfNotNull(row.date.toString(), row.merchant, row.remote?.account, money(row.amount), row.reference)
                .joinToString(" · ")) { selected = row }
        }
        if (more) Link("Next page") { page++; results = null }
    }
    selected?.let { row ->
        SummaryRow(row.merchant, row.amount)
        Note(listOfNotNull(row.date.toString(), row.remote?.account, row.reference).joinToString(" · "))
        Link("Clear selection") { selected = null }
    }
    selected
}

@Composable
internal fun UndoReceipt(desk: Desk, id: String, close: () -> Unit) {
    var entry by remember { mutableStateOf<Entry?>(null) }
    Note("This releases every share linked to the payment. Its account movement follows the previous treatment.")
    if (entry == null) Submit("Review receipt") {
        entry = desk.mobile.connected(desk.user) {
            val row = read("transactions", mapOf("id" to id)).asJsonObject.list("transactions").singleOrNull()?.entry()
            require(row != null && row.remote?.kind == "SETTLEMENT" && row.remote.undo) { "Refresh and check this receipt in Activity." }
            row
        }
    }
    entry?.let {
        SummaryRow(it.merchant, it.amount)
        Note("${it.date} · ${it.remote?.account}")
        Submit("Confirm undo", done = close) { desk.mobile.edit(desk.user, it, mapOf("undo" to true)) }
    }
}

@Composable
internal fun CategorySplit(desk: Desk, entry: Entry, add: Boolean, close: () -> Unit) {
    val path = "transactions/${entry.id}/split"
    val remote = requireNotNull(entry.remote)
    if (!add) {
        Submit("Confirm removal", done = close) { desk.delete(path, entry.edit(emptyMap())) }
        return
    }
    val rows = remember { mutableStateListOf(Portion(""), Portion("")) }
    SummaryRow("My share", abs(remote.personal))
    rows.forEachIndexed { i, row ->
        Select("Category ${i+1}", desk.book.categories, row.person) { rows[i] = row.copy(person = it.orEmpty()) }
        Field("allocation-$i", "Amount (₹)", row.input, 16) { rows[i] = row.copy(input = it) }
        if (rows.size > 2) Link("Remove") { rows.removeAt(i) }
    }
    if (rows.size < 100) Link("Add category") { rows.add(Portion("")) }
    val valid = rows.all { it.person.isNotBlank() && paise(it.input) != null } &&
        rows.distinctBy { it.person }.size == rows.size && rows.sumOf { paise(it.input) ?: 0 } == abs(remote.personal)
    Submit("Save categories", valid, close) {
        desk.write(path, entry.edit(mapOf("splits" to rows.map {
            mapOf("categoryId" to it.person, "amount" to requireNotNull(paise(it.input)).rupees())
        })))
    }
}
