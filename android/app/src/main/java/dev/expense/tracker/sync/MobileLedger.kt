package dev.expense.tracker.sync

import android.content.Context
import androidx.fragment.app.FragmentActivity
import androidx.room.Room
import androidx.room.withTransaction
import androidx.work.*
import com.google.gson.Gson
import com.google.gson.JsonObject
import dagger.hilt.android.qualifiers.ApplicationContext
import dev.expense.tracker.BuildConfig
import dev.expense.tracker.TrackerApp
import dev.expense.tracker.data.Period
import java.io.IOException
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException

data class Profile(val id: String, val email: String, val biometric: Boolean, val generation: String)

@Singleton
class MobileLedger @Inject constructor(@param:ApplicationContext private val context: Context) {
    private val db by lazy { Room.databaseBuilder(context, LedgerDatabase::class.java, "ledger.db").build() }
    private val dao get() = db.store()
    private val vault by lazy { SessionVault(context) }
    private val work get() = WorkManager.getInstance(context)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val network = Mutex()
    private val auth = Mutex()
    @Volatile private var session: Session? = null
    private val current = MutableStateFlow<Profile?>(null)
    val profile = current.asStateFlow()
    val locked = MutableStateFlow(false)
    val opening = MutableStateFlow(BuildConfig.SERVER.isNotEmpty())
    val message = MutableStateFlow("")
    private val selection = MutableStateFlow(Filter())
    val filter = selection.asStateFlow()
    private val range = MutableStateFlow(Period.Month)

    private val initialized = scope.launch {
        if (BuildConfig.SERVER.isEmpty()) return@launch
        try {
            if (vault.locked) locked.value = true
            else vault.read()?.let { activate(it) }
        } catch (_: Exception) {
            message.value = "Sign in again to open your ledger."
        } finally { opening.value = false }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    fun books(user: Profile): Flow<ConnectedBook?> = selection.flatMapLatest { filter ->
        combine(dao.observe(user.id, filter.key), dao.queue(user.id)) { records, queue ->
            connectedBook(records, queue, filter)
        }
    }.flowOn(Dispatchers.IO)

    private fun activate(s: Session) {
        session = s
        current.value = Profile(s.owner, s.email, vault.locked, s.generation)
        locked.value = false
        message.value = ""
    }

    suspend fun login(name: String, password: String) = withContext(Dispatchers.IO) {
        initialized.join()
        auth.withLock {
            if (session != null) return@withLock
            try {
                val data = api().send("auth/mobile/login",
                    Gson().toJson(mapOf("identifier" to name.trim(), "password" to password)))
                val user = data.getAsJsonObject("user")
                val s = Session(BuildConfig.SERVER + user.get("id").asString, user.get("email").asString, data.get("token").asString,
                    System.currentTimeMillis() + data.get("expiresIn").asLong * 1000)
                vault.save(s)
                selection.value = Filter()
                range.value = Period.Month
                activate(s)
            } catch (e: Exception) {
                message.value = when ((e as? HttpException)?.code()) {
                    401 -> "Check your email and password."
                    429 -> "Too many attempts. Try again later."
                    else -> "Couldn’t sign in. Check the connection and try again."
                }
            }
        }
    }

    fun biometric(activity: FragmentActivity) {
        val original = session
        scope.launch {
            try {
                val enable = original != null
                val cipher = vault.cipher(enable, true)
                prompt(activity, enable, cipher) { authorized ->
                    scope.launch {
                        auth.withLock {
                            if (session !== original) return@withLock
                            try {
                                if (original != null) {
                                    vault.save(original, authorized)
                                    activate(original)
                                } else {
                                    val restored = vault.read(authorized)
                                    if (restored != null) activate(restored) else expire()
                                }
                            } catch (_: Exception) { message.value = "Sign in with your password." }
                        }
                    }
                }
            } catch (_: Exception) { message.value = "Biometric unlock unavailable. Use your password." }
        }
    }

    fun lock() {
        if (current.value?.biometric == true) {
            locked.value = true
            current.value = null
            session = null
        }
    }

    private fun expire() {
        session = null
        current.value = null
        locked.value = false
        selection.value = Filter()
        range.value = Period.Month
        vault.clear()
        message.value = "Session expired. Sign in to resume sync."
    }

    fun logout() {
        val prior = session ?: return
        session = null
        current.value = null
        opening.value = true
        scope.launch {
            auth.withLock {
                try {
                    val slot = "logout-${prior.generation}"
                    vault.save(prior, slot = slot)
                    vault.clear()
                    work.cancelUniqueWork(prior.generation)
                    schedule(slot)
                    selection.value = Filter()
                    range.value = Period.Month
                    message.value = ""
                } finally { opening.value = false }
            }
            network.withLock { dao.clear(prior.owner) }
        }
    }

    private fun schedule(key: String) {
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setInputData(workDataOf("key" to key))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        work.enqueueUniqueWork(key, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    suspend fun retry(key: String): Boolean {
        initialized.join()
        if (key.startsWith("logout-")) {
            val prior = vault.read(slot = key)
            if (prior != null) api(prior.token).send("auth/mobile/logout", "{}")
            vault.clear(key)
            return true
        }
        val s = session ?: return true // A biometric session resumes on unlock.
        return key != s.generation || refresh(s, flush = true)
    }

    suspend fun save(user: Profile, input: PaymentInput) = withContext(Dispatchers.IO) {
        enqueue(user, Change(user.id, input.id, input.name, input.request()))
    }

    suspend fun categorize(user: Profile, id: String, revision: Int, merchant: String, category: Option) =
        withContext(Dispatchers.IO) {
            val body = Gson().toJson(mapOf("revision" to revision, "categoryId" to category.id))
            enqueue(user, Change(user.id, UUID.randomUUID().toString(), "$merchant → ${category.name}", body, id))
        }

    private suspend fun enqueue(user: Profile, change: Change) {
        check(current.value == user)
        dao.enqueue(change)
        schedule(user.generation)
    }

    fun discard(change: Change) {
        if (change.owner == current.value?.id && change.problem != null) scope.launch { dao.remove(change) }
    }

    suspend fun account(user: Profile, name: String, type: String, balance: Long, date: String): Boolean =
        withContext(Dispatchers.IO) {
            val s = session?.takeIf { it.generation == user.generation } ?: return@withContext false
            val body = Gson().toJson(mapOf("name" to name, "type" to type, "opening" to balance.rupees(), "openedOn" to date))
            val ok = execute(s) { it.send("ledger/accounts", body) }
            refresh(s)
            ok
        }

    fun resume() {
        scope.launch {
            initialized.join()
            val s = session ?: return@launch
            if (dao.waiting(s.owner).isNotEmpty()) {
                if (!refresh(s, flush = true)) schedule(s.generation)
            } else if (!refresh(s)) schedule(s.generation)
        }
    }

    fun choose(period: Period) {
        range.value = period
        resume()
    }

    private var search: Job? = null
    fun filter(value: Filter) {
        selection.value = value
        search?.cancel()
        val active = session ?: return
        search = scope.launch {
            delay(300)
            page(active, value, 1)
        }
    }

    fun next(number: Int) {
        val s = session ?: return
        val filter = selection.value
        scope.launch { page(s, filter, number) }
    }

    private suspend fun page(s: Session, filter: Filter, number: Int) = execute(s) { client ->
        if (filter == selection.value) dao.cache(client.fetch(s.owner, filter, number))
    }

    private suspend fun WorkerApi.fetch(owner: String, filter: Filter, number: Int): Cache {
        val page = read("transactions", filter.params + mapOf("page" to number.toString(), "limit" to "50"))
        return Cache(owner, filter.key, number, page.toString())
    }

    private suspend fun execute(s: Session, block: suspend (WorkerApi) -> Unit): Boolean = network.withLock {
        if (session !== s) return@withLock true
        try {
            if (s.expires <= System.currentTimeMillis()) {
                auth.withLock { if (session === s) expire() }
                return@withLock true
            }
            block(api(s.token))
            if (session === s) message.value = ""
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is HttpException && e.code() == 401) {
                auth.withLock { if (session === s) expire() }
                true
            } else {
                if (session === s) message.value = if (e is IOException) "Offline" else "Couldn’t refresh"
                false
            }
        }
    }

    // Keep a create until the refreshed totals and first page commit together. A lost
    // response (including process death after POST) reuses the exact same request body.
    private suspend fun refresh(s: Session, flush: Boolean = false) = execute(s) { client ->
        val accepted = mutableListOf<Change>()
        if (flush) for (change in dao.waiting(s.owner)) {
            if (session !== s) return@execute
            try {
                client.send("transactions", change.body, change.target)
                accepted.add(change)
            } catch (e: HttpException) {
                if (e.code() !in listOf(400, 404, 409)) throw e
                if (e.code() == 409 && change.target == null) throw e // Concurrent ledger write, safe to retry.
                val problem = if (e.code() == 409) "Changed on the web. Keep the latest version or review the category."
                    else "Couldn’t save. Check the account and details."
                dao.update(change.copy(problem = problem))
            }
        }
        val period = range.value
        val filter = selection.value
        val now = indianDay()
        val (first, last) = period.range(now)
        val home = JsonObject().apply {
            addProperty("period", period.name)
            addProperty("today", now.toString())
            add("overview", client.read("analytics/overview", mapOf("startDate" to "$first", "endDate" to "$last")))
            add("ledger", client.read("ledger"))
            add("categories", client.read("categories"))
            add("budgets", client.read("budgets", mapOf("year" to "${now.year}", "month" to "${now.monthValue}")))
        }
        val page = client.fetch(s.owner, Filter(), 1)
        val selected = if (filter.params.isEmpty()) null else client.fetch(s.owner, filter, 1)
        if (session === s) db.withTransaction {
            dao.clear(s.owner)
            dao.cache(Cache(s.owner, "home", 0, home.toString()), page)
            if (selected != null) dao.cache(selected)
            accepted.forEach { dao.remove(it) }
        }
    }
}

class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val key = inputData.getString("key") ?: return@withContext Result.failure()
        try {
            if ((applicationContext as TrackerApp).mobile.retry(key)) Result.success() else Result.retry()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) { Result.retry() }
    }
}
