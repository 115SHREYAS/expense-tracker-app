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
import dev.expense.tracker.capture.Draft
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
    private val db by lazy { Room.databaseBuilder(context, LedgerDatabase::class.java, "ledger.db").addMigrations(inboxMigration).build() }
    private val inbox by lazy { PhoneInbox(db) }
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
    private val privacy by lazy { context.getSharedPreferences("display", Context.MODE_PRIVATE) }
    private val masked = MutableStateFlow(true)
    val hidden = masked.asStateFlow()
    private val displayWrites = Mutex()
    private var expiry: Job? = null

    fun togglePrivacy() {
        if (current.value == null) return
        masked.value = !masked.value
        scope.launch {
            displayWrites.withLock {
                privacy.edit().putBoolean("hidden", masked.value).commit()
            }
        }
    }
    private val selection = MutableStateFlow(Filter())
    val filter = selection.asStateFlow()
    private val range = MutableStateFlow(Period.Month)

    @Volatile private var restoredGeneration: String? = null
    private val initialized = scope.launch {
        if (BuildConfig.SERVER.isEmpty()) return@launch
        try {
            masked.value = privacy.getBoolean("hidden", false)
            if (vault.locked) locked.value = true
            else vault.read()?.let { saved ->
                restoredGeneration = saved.generation
                activate(saved)
            }
        } catch (_: Exception) {
            message.value = "Sign in again to open your ledger."
        } finally { opening.value = false }

        // Repair a process death between the Room commit and WorkManager enqueue.
        // KEEP avoids extending a chain when it was the worker that started us.
        runCatching {
            vault.pendingLogouts().forEach { schedule(it, ExistingWorkPolicy.KEEP) }
            val saved = session ?: return@runCatching
            if (dao.waiting(saved.owner).isNotEmpty() && session === saved)
                schedule(saved.generation, ExistingWorkPolicy.KEEP)
        }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    fun books(user: Profile): Flow<ConnectedBook?> = selection.flatMapLatest { filter ->
        dao.observe(user.id, filter.key).distinctUntilChanged().map { records ->
            try {
                connectedBook(records, emptyList(), filter)
            } catch (_: RuntimeException) {
                if (active(user)) message.value = "Couldn’t open cached rows. Refresh to reload."
                null
            }
        }
    }.combine(dao.queue(user.id).distinctUntilChanged()) { book, queue ->
        book?.copy(waiting = queue)
    }.combine(inbox.observe(user).catch {
        if (active(user)) message.value = "Couldn’t unlock Inbox. Manual entry is available."
        emit(InboxState())
    }) { book, state -> book?.copy(inbox = state) }.flowOn(Dispatchers.IO)

    val personalCapture = (BuildConfig.DEBUG && BuildConfig.FLAVOR == "personal") ||
        (BuildConfig.FLAVOR == "sms" && BuildConfig.BUILD_TYPE == "release" && BuildConfig.SERVER.startsWith("https://"))

    private fun eligible(user: Profile) = personalCapture && active(user)

    internal fun active(user: Profile) = current.value == user &&
        session?.let { it.generation == user.generation && it.expires > System.currentTimeMillis() } == true

    // Snapshot on delivery, before dispatch. A cold receiver may wait only for the
    // persisted session. Never reassign queued callbacks to a subsequent login.
    fun captureRecipient(): suspend () -> Profile? = recipient(true)

    fun shareRecipient(): suspend () -> Profile? = recipient(false)

    private fun recipient(capture: Boolean): suspend () -> Profile? {
        val atDelivery = current.value
        val restoring = !initialized.isCompleted && !locked.value
        return {
            if (atDelivery == null && restoring) initialized.join()
            val recipient = atDelivery ?: current.value?.takeIf {
                restoring && it.generation == restoredGeneration
            }
            recipient?.takeIf { active(it) && (!capture || personalCapture) }
        }
    }

    suspend fun capture(user: Profile, source: String, sms: Boolean, parse: () -> Draft?): Boolean =
        withContext(Dispatchers.IO) {
            if (!eligible(user)) return@withContext false
            inbox.update(user) { state ->
                if (!eligible(user) || !state.consent.accepts(user, source, sms)) return@update state
                val draft = parse() ?: return@update state
                if (eligible(user)) state.receive(draft) else state
            }
        }

    suspend fun saveImage(user: Profile, draft: Draft) = withContext(Dispatchers.IO) {
        require(draft.sources == setOf("Image") && draft.review && draft.amount > 0)
        inbox.update(user) {
            check(active(user))
            require((it.drafts + it.sending).none { row ->
                draft.reference != null && row.reference == draft.reference && row.credit == draft.credit &&
                    row.amount == draft.amount
            }) { "This payment is already in Inbox or waiting to sync." }
            it.receive(draft)
        }
    }

    suspend fun changeRules(user: Profile, change: (InboxState) -> InboxState) = withContext(Dispatchers.IO) {
        inbox.update(user) { check(eligible(user)); change(it) }
    }

    fun configure(user: Profile, change: (Consent) -> Consent) = modify(user) {
        it.copy(consent = change(it.consent))
    }

    fun clearDrafts(user: Profile) = modify(user) { it.copy(drafts = emptyList()) }

    fun dismiss(user: Profile, id: String, match: String? = null) = modify(user) { state ->
        val draft = state.drafts.find { it.id == id } ?: return@modify state
        state.finish(draft, match ?: "ignored")
    }

    private fun modify(user: Profile, change: (InboxState) -> InboxState) {
        scope.launch {
            try { inbox.update(user) { if (active(user)) change(it) else it } }
            catch (_: Exception) { message.value = "Couldn’t update Inbox. Check access and try again." }
        }
    }

    suspend fun setReminders(user: Profile, settings: Reminders) = withContext(Dispatchers.IO) {
        check(active(user) && (!settings.notify || personalCapture))
        inbox.update(user) { check(active(user)); it.copy(reminders = settings) }
        val name = "reminders-" + user.generation
        if (settings.notify && active(user)) {
            val job = PeriodicWorkRequestBuilder<ReminderWorker>(30, java.util.concurrent.TimeUnit.MINUTES)
                .setInputData(workDataOf("key" to user.generation)).build()
            work.enqueueUniquePeriodicWork(name, ExistingPeriodicWorkPolicy.UPDATE, job)
        } else {
            work.cancelUniqueWork(name)
            cancelNotice(context, user.generation)
        }
    }

    suspend fun remind(key: String): Boolean {
        initialized.join()
        val user = current.value?.takeIf { it.generation == key && eligible(it) } ?: return locked.value
        val book = connectedBook(dao.observe(user.id, Filter().key).first(), emptyList(), Filter()) ?: return true
        var enabled = false
        inbox.update(user) { state ->
            enabled = state.reminders.notify
            val now = indiaNow()
            if (!enabled || state.reminders.quiet(now.hour)) return@update state
            val fresh = book.copy(inbox = state).remindersAt(now).map { it.key }.filterNot { it in state.notified }
            if (fresh.isEmpty() || !eligible(user) || !postNotice(context, key)) state
            else state.copy(notified = (state.notified + fresh).toList().takeLast(1024).toSet())
        }
        if (!eligible(user)) cancelNotice(context, key)
        return enabled
    }

    private fun stopReminders() {
        session?.generation?.let {
            work.cancelUniqueWork("reminders-$it")
            cancelNotice(context, it)
        }
    }

    private fun activate(s: Session) {
        expiry?.cancel()
        session = s
        expiry = scope.launch {
            while (true) {
                val remaining = s.expires - System.currentTimeMillis()
                if (remaining <= 0) break
                delay(remaining)
            }
            auth.withLock { if (session === s) expire() }
        }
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
        if (original == null && !locked.value) return
        scope.launch {
            try {
                val enable = original != null
                val cipher = vault.cipher(enable, true)
                prompt(activity, enable, cipher) { authorized ->
                    scope.launch {
                        auth.withLock {
                            if (session !== original || (original == null && !locked.value)) return@withLock
                            try {
                                val restored = if (original != null) {
                                    vault.save(original, authorized)
                                    original
                                } else vault.read(authorized)
                                if (restored == null || restored.expires <= System.currentTimeMillis()) {
                                    if (session === original) expire()
                                    return@withLock
                                }
                                // Serialize publication with onStop and sign-out, even if Keystore was slow.
                                withContext(Dispatchers.Main.immediate) {
                                    if (session === original && (original != null || locked.value)) {
                                        if (activity.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) {
                                            activate(restored)
                                        } else {
                                            locked.value = true
                                            current.value = null
                                            session = null
                                        }
                                    }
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
        runCatching { stopReminders() }
        session = null
        current.value = null
        locked.value = false
        selection.value = Filter()
        range.value = Period.Month
        runCatching { vault.clear() }
        message.value = "Session expired. Sign in to resume sync."
    }

    fun logout() {
        val prior = session ?: return
        opening.value = true
        expiry?.cancel()
        session = null
        current.value = null
        scope.launch {
            auth.withLock {
                try {
                    val slot = "logout-${prior.generation}"
                    vault.save(prior, slot = slot)
                    schedule(slot)
                    work.cancelUniqueWork(prior.generation)
                    work.cancelUniqueWork("reminders-${prior.generation}")
                    cancelNotice(context, prior.generation)
                    selection.value = Filter()
                    range.value = Period.Month
                    message.value = ""
                } catch (_: Exception) {
                    runCatching { vault.clear() }
                    message.value = "Couldn’t queue sign-out. Check your session on the web."
                } finally { opening.value = false }
            }
            network.withLock {
                if (session?.owner != prior.owner) dao.clear(prior.owner)
            }
        }
    }

    private fun schedule(key: String, policy: ExistingWorkPolicy = ExistingWorkPolicy.APPEND_OR_REPLACE,
                         queueOnly: Boolean = false) {
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setInputData(workDataOf("key" to key, "queueOnly" to queueOnly))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build()
        work.enqueueUniqueWork(key, policy, request)
    }

    suspend fun retry(key: String, queueOnly: Boolean = false): Boolean {
        initialized.join()
        if (key.startsWith("logout-")) {
            val prior = vault.read(slot = key)
            if (prior != null) api(prior.token).send("auth/mobile/logout", "{}")
            vault.clear(key)
            return true
        }
        val s = session ?: return true // A biometric session resumes on unlock.
        return key != s.generation || refresh(s, flush = true, queueOnly = queueOnly)
    }

    suspend fun saveSpoken(user: Profile, input: PaymentInput) = withContext(Dispatchers.IO) {
        check(active(user) && !input.income && !input.captured)
        enqueue(user, Change(user.id, input.id, input.name, input.copy(captured = true).request()))
    }

    suspend fun save(user: Profile, input: PaymentInput) = withContext(Dispatchers.IO) {
        if (input.captured) {
            check(active(user) && inbox.approve(user, input))
            schedule(user.generation, queueOnly = true)
        } else enqueue(user, Change(user.id, input.id, input.name, input.request()))
    }

    suspend fun categorize(user: Profile, id: String, revision: Int, merchant: String, category: Option) =
        withContext(Dispatchers.IO) {
            val body = Gson().toJson(mapOf("revision" to revision, "categoryId" to category.id))
            enqueue(user, Change(user.id, UUID.randomUUID().toString(), "$merchant → ${category.name}", body, id))
        }

    suspend fun edit(user: Profile, entry: dev.expense.tracker.data.Entry, fields: Fields) =
        withContext(Dispatchers.IO) {
            enqueue(user, Change(user.id, UUID.randomUUID().toString(), entry.merchant,
                entry.edit(fields).encode(), entry.id))
        }

    // Foreground-only operations never survive an account switch. Do not replay
    // non-idempotent setup writes when just the subsequent refresh failed.
    suspend fun <T> connected(user: Profile, update: Boolean = false, block: suspend WorkerApi.() -> T): T =
        withContext(Dispatchers.IO) {
            val s = checkNotNull(session?.takeIf { it.generation == user.generation })
            val result = network.withLock {
                check(session === s)
                try {
                    if (s.expires <= System.currentTimeMillis()) {
                        auth.withLock { if (session === s) expire() }
                        error("Session expired")
                    }
                    block(api(s.token)).also { check(session === s) }
                } catch (e: HttpException) {
                    if (e.code() == 401) auth.withLock { if (session === s) expire() }
                    throw e
                }
            }
            if (update && !refresh(s)) schedule(s.generation)
            result
        }

    private suspend fun enqueue(user: Profile, change: Change) {
        check(active(user))
        dao.enqueue(change)
        schedule(user.generation, queueOnly = true)
    }

    fun discard(change: Change) {
        if (change.owner == current.value?.id && change.problem != null) scope.launch { dao.remove(change) }
    }

    suspend fun account(user: Profile, name: String, type: String, balance: Long?, date: String?): Boolean =
        withContext(Dispatchers.IO) {
            val s = session?.takeIf { it.generation == user.generation } ?: return@withContext false
            val body = Gson().toJson(mapOf("name" to name, "type" to type, "opening" to balance?.rupees(), "openedOn" to date))
            val ok = execute(s) { it.send("ledger/accounts", body) }
            refresh(s)
            ok
        }

    fun resume() {
        scope.launch {
            initialized.join()
            val s = session ?: return@launch
            if (s.expires <= System.currentTimeMillis()) {
                auth.withLock { if (session === s) expire() }
            } else if (!refresh(s, flush = true)) schedule(s.generation)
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
    private suspend fun refresh(s: Session, flush: Boolean = false, queueOnly: Boolean = false) = execute(s) { client ->
        val user = current.value?.takeIf { it.generation == s.generation } ?: return@execute
        val accepted = mutableListOf<Change>()
        // One worker drains a burst. Followers check inside the network mutex so a
        // concurrently enqueued change still gets its turn without another full refresh.
        val pending = if (flush) dao.waiting(s.owner) else emptyList()
        if (queueOnly && pending.isEmpty()) return@execute
        for (change in pending) {
            if (session !== s) return@execute
            try {
                val result = client.send("transactions", change.body, change.target)
                if (change.target != null && json(change.body).has("categoryId") && result.text("kind") == "EXPENSE") {
                    result.text("description")?.let { name ->
                        // Optional learning must never strand an accepted revision in the queue.
                        try { inbox.update(user) { it.correct(name, result.text("categoryId")) } }
                        catch (e: CancellationException) { throw e }
                        catch (_: Exception) { /* Keystore unavailable. Keep manual edits working. */ }
                    }
                }
                accepted.add(change)
            } catch (e: HttpException) {
                if (e.code() !in listOf(400, 404, 409, 422)) throw e
                if (e.code() != 409 && json(change.body).has("captured") && inbox.resolve(user, change, false)) continue
                if (e.code() == 409 && change.target == null) throw e // Concurrent ledger write, safe to retry.
                val problem = if (e.code() == 409) "Changed on the web. Keep the latest version or reopen the payment."
                    else e.ledgerMessage()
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
            add("goals", client.read("goals").asJsonObject.get("goals"))
            add("budgets", client.read("budgets", mapOf("year" to "${now.year}", "month" to "${now.monthValue}")))
        }
        val page = client.fetch(s.owner, Filter(), 1)
        val selected = if (filter.params.isEmpty()) null else client.fetch(s.owner, filter, 1)
        if (session === s) db.withTransaction {
            dao.clear(s.owner)
            dao.cache(Cache(s.owner, "home", 0, home.toString()), page)
            if (selected != null) dao.cache(selected)
            val captured = accepted.filter { json(it.body).has("captured") }
            if (captured.isNotEmpty()) inbox.confirmAll(user, captured)
            accepted.forEach { dao.remove(it) }
        }
    }
}

class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val key = inputData.getString("key") ?: return@withContext Result.failure()
        try {
            val queueOnly = inputData.getBoolean("queueOnly", false)
            if ((applicationContext as TrackerApp).mobile.retry(key, queueOnly)) Result.success() else Result.retry()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) { Result.retry() }
    }
}
