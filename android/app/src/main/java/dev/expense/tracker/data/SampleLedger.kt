package dev.expense.tracker.data

import dev.expense.tracker.capture.Draft
import dev.expense.tracker.capture.PaymentKey
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

data class Book(val entries: List<Entry>, val inbox: List<Draft>)

/** One offline sample session. Only a confirmed entry ever joins the ledger. */
@Singleton
class SampleLedger @Inject constructor() {
    private val current = MutableStateFlow<Book?>(null)
    val book = current.asStateFlow()
    private val handled = mutableSetOf<PaymentKey>()
    private val events = mutableSetOf<String>()

    @Synchronized
    fun open(large: Boolean = false) {
        if (current.value == null) current.value = Book(Samples.entries(large), Samples.inbox(large))
    }

    @Synchronized
    fun signOut() {
        current.value = null
        handled.clear()
        events.clear()
    }

    @Synchronized
    fun capture(incoming: Draft) {
        val old = current.value ?: return
        if (!events.add(incoming.id) || incoming.key in handled) return
        val index = old.inbox.indexOfFirst { incoming.key != null && it.key == incoming.key }
        val drafts = old.inbox.toMutableList()
        if (index >= 0) {
            val prior = drafts[index]
            drafts[index] = prior.copy(
                app = prior.app ?: incoming.app, method = prior.method ?: incoming.method,
                sources = prior.sources + incoming.sources,
                review = prior.review || (prior.method != null && incoming.method != null && prior.method != incoming.method)
            )
        } else {
            val uncertain = drafts.any { it.mayOverlap(incoming) } || old.entries.any {
                it.amount == incoming.amount && (it.flow > 0) == incoming.credit &&
                    (it.reference == null || incoming.reference == null || it.reference == incoming.reference) &&
                    it.merchant.equals(incoming.merchant, ignoreCase = true)
            }
            drafts.add(0, incoming.copy(review = uncertain || incoming.key == null))
        }
        current.value = old.copy(inbox = drafts)
    }

    @Synchronized
    fun dismiss(id: String) {
        val old = current.value ?: return
        val draft = old.inbox.find { it.id == id } ?: return
        draft.key?.let(handled::add)
        current.value = old.copy(inbox = old.inbox - draft)
    }

    @Synchronized
    fun post(entry: Entry, draftId: String? = null): Boolean {
        val old = current.value ?: return false
        if (old.entries.any { it.id == entry.id }) return false
        val draft = draftId?.let { id -> old.inbox.find { it.id == id } ?: return false }
        if (draft != null && (entry.id != draft.id || draft.credit != (entry.flow > 0))) return false
        if (entry.kind == Kind.Repayment && entry.amount > old.entries.sumOf { it.owed }) return false
        draft?.key?.let(handled::add)
        val position = old.entries.indexOfFirst { it.date <= entry.date }
        val entries = old.entries.toMutableList().apply { add(if (position < 0) size else position, entry) }
        current.value = Book(entries, if (draft == null) old.inbox else old.inbox - draft)
        return true
    }
}
