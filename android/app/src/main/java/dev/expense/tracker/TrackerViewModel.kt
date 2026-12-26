package dev.expense.tracker

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dev.expense.tracker.data.*
import javax.inject.Inject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch

data class Dashboard(val period: Period, val summary: Summary, val balances: Map<Account, Long>)

@HiltViewModel
class TrackerViewModel @Inject constructor(
    val ledger: SampleLedger,
    val mobile: dev.expense.tracker.sync.MobileLedger? = null,
) : ViewModel() {
    var shortcut by androidx.compose.runtime.mutableStateOf<String?>(null)
    var shared by androidx.compose.runtime.mutableStateOf<Pair<String, dev.expense.tracker.capture.SharedFile>?>(null)
    fun share(file: dev.expense.tracker.capture.SharedFile?) {
        val repo = mobile ?: return
        val recipient = repo.shareRecipient()
        viewModelScope.launch {
            val profile = recipient()
            if (profile == null || file == null) repo.message.value =
                "Unlock your ledger, then share one image or statement with read access."
            else shared = profile.generation to file
        }
    }

    val book = ledger.book
    private val period = MutableStateFlow(Period.Month)
    private val query = MutableStateFlow("")
    val search = query.asStateFlow()
    private val entries = book.map { it?.entries }.distinctUntilChanged()
    private val loading = MutableStateFlow(false)
    val opening = loading.asStateFlow()

    val dashboard = combine(entries, period) { rows, range ->
        rows?.let {
            Dashboard(range, it.summary(range), Account.entries.associateWith { account ->
                account.opening + it.sumOf { if (it.account == account) it.flow else 0L }
            })
        }
    }.flowOn(Dispatchers.Default).stateIn(viewModelScope, SharingStarted.Eagerly, null)

    // The ledger is in memory. Filter only while Activity is visible and page its presentation.
    val results = combine(entries, query) { rows, input ->
        val term = input.trim()
        if (term.isEmpty()) emptyList() else rows.orEmpty().filter {
            it.merchant.contains(term, true) || it.label.contains(term, true) ||
                it.account.label.contains(term, true)
        }
    }.flowOn(Dispatchers.Default).stateIn(viewModelScope, SharingStarted.WhileSubscribed(), emptyList())

    init {
        if (BuildConfig.BUILD_TYPE == "benchmark") signIn()
    }

    fun choose(value: Period) { period.value = value }
    fun search(value: String) { query.value = value }
    fun signIn() {
        if (!loading.compareAndSet(false, true)) return
        viewModelScope.launch(Dispatchers.Default) {
            ledger.open(BuildConfig.BUILD_TYPE == "benchmark")
            loading.value = false
        }
    }

    fun signOut() {
        ledger.signOut()
        period.value = Period.Month
        query.value = ""
    }

    fun dismiss(id: String) {
        viewModelScope.launch(Dispatchers.Default) { ledger.dismiss(id) }
    }

    fun save(entry: Entry, draftId: String?, done: (Boolean) -> Unit) {
        viewModelScope.launch {
            val ok = kotlinx.coroutines.withContext(Dispatchers.Default) { ledger.post(entry, draftId) }
            done(ok)
        }
    }
}
