package dev.expense.tracker.sync

import android.content.Context
import androidx.fragment.app.FragmentActivity
import androidx.room.Room
import androidx.work.*
import com.google.gson.Gson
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

internal typealias SmsDelivery = suspend (String, () -> Draft?) -> Unit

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

    private val smsGrant = MutableStateFlow<SmsGrant?>(null)
    val localSmsEnabled = smsGrant.map { it != null }.distinctUntilChanged()
    private val restoredSms = scope.async {
        if (BuildConfig.FLAVOR != "sms" || BuildConfig.SERVER.isEmpty()) return@async null
        try {
            vault.readSms()?.also { smsGrant.value = it }
        } catch (_: Exception) {
            runCatching { vault.saveSms(null) }
            null
        }
    }

    // A broadcast has a short lifetime. Publish the restored session before
    // inspecting pending logouts or opening the sync queue.
    private val restoredGeneration = scope.async {
        if (BuildConfig.SERVER.isEmpty()) return@async null
        try {
            restoredSms.join()
            masked.value = privacy.getBoolean("hidden", false)
            if (vault.locked) locked.value = true
            else vault.read()?.let(::activate)
            current.value?.generation
        } catch (_: Exception) {
            message.value = "Sign in again to open your ledger."
            null
        } finally { opening.value = false }
    }

    private val initialized = scope.launch {
        restoredGeneration.join()
        if (BuildConfig.SERVER.isEmpty()) return@launch
        // Repair a process death between the Room commit and WorkManager enqueue.
        // KEEP avoids extending a chain when it was the worker that started us.
        runCatching {
            vault.pendingLogouts().forEach { schedule(it, ExistingWorkPolicy.KEEP) }
            val saved = session ?: return@runCatching
            if (dao.waiting(saved.owner, 1).isNotEmpty() && session === saved)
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

    // Bind the broadcast before dispatch. A local grant never becomes a Profile
    // and cannot be used by notifications, sharing, sync or the ledger UI.
    internal fun smsRecipient(): suspend () -> SmsDelivery? {
        val restoring = !restoredSms.isCompleted
        val atDelivery = smsGrant.value
        val signedIn = captureRecipient()
        return resolve@{
            val grant = if (restoring) restoredSms.await() else atDelivery
            if (grant != null) {
                if (!personalCapture || smsGrant.value !== grant) return@resolve null
                return@resolve { bank, parse -> inbox.localSms(grant, bank, { smsGrant.value === grant }, parse) }
            }
            val user = signedIn() ?: return@resolve null
            return@resolve { bank, parse -> capture(user, bank, true, parse) }
        }
    }

    fun enableLocalSms(user: Profile) {
        scope.launch {
            auth.withLock {
                if (BuildConfig.FLAVOR != "sms" || !eligible(user)) return@withLock
                try {
                    val grant = SmsGrant(user.id, user.generation)
                    vault.saveSms(grant)
                    if (eligible(user)) smsGrant.value = grant else vault.saveSms(null)
                } catch (_: Exception) { message.value = "Couldn’t enable local SMS capture." }
            }
        }
    }

    fun stopLocalSms() {
        scope.launch {
            restoredSms.join()
            auth.withLock {
                try {
                    vault.saveSms(null)
                    smsGrant.value = null
                } catch (_: Exception) {
                    message.value = "Couldn’t stop local capture. Revoke SMS access in Android settings."
                }
            }
        }
    }

    private fun recipient(capture: Boolean): suspend () -> Profile? {
        // Check completion first. If restoration finishes between these reads,
        // either the snapshot or the deferred result will identify the owner.
        val restoring = !restoredGeneration.isCompleted && !locked.value
        val atDelivery = current.value
        return {
            val recipient = atDelivery ?: if (restoring) {
                val generation = restoredGeneration.await()
                current.value?.takeIf { it.generation == generation }
            } else null
            recipient?.takeIf { active(it) && (!capture || personalCapture) }
        }
    }

    suspend fun capture(user: Profile, source: String, sms: Boolean, parse: () -> Draft?): Boolean =
        withContext(Dispatchers.IO) {
            if (!eligible(user)) return@withContext false
            var captured = false
            inbox.update(user) { state ->
                if (!eligible(user) || !state.consent.accepts(user, source, sms)) return@update state
                val draft = parse()
                if (!eligible(user)) return@update state
                val next = if (sms) state.checkSms(draft) else draft?.let(state::receive) ?: state
                captured = next.drafts !== state.drafts
                next
            }
            captured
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

    internal suspend fun login(name: String, password: String, client: WorkerApi = api()) = withContext(Dispatchers.IO) {
        initialized.join()
        // Finish prior sync writes before renewing Inbox consent. The stop
        // control needs only auth, so it remains available during the request.
        network.withLock {
            if (session != null) return@withLock
            try {
                val data = client.send("auth/mobile/login",
                    Gson().toJson(mapOf("identifier" to name.trim(), "password" to password)))
                val user = data.getAsJsonObject("user")
                val s = Session(BuildConfig.SERVER + user.get("id").asString, user.get("email").asString, data.get("token").asString,
                    System.currentTimeMillis() + data.get("expiresIn").asLong * 1000)
                auth.withLock {
                    if (session != null) return@withContext
                    val renewed = smsGrant.value?.let {
                        try { inbox.renewSms(it, s) }
                        catch (e: CancellationException) { throw e }
                        catch (_: Exception) { null } // An unavailable Inbox must not block password login.
                    }
                    vault.save(s, sms = renewed)
                    smsGrant.value = renewed
                    selection.value = Filter()
                    range.value = Period.Month
                    activate(s)
                }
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

    // A request can finish after biometric relock. A late 401 must never
    // revoke another login, even if it belongs to the same account.
    private suspend fun unauthorized(s: Session) = auth.withLock {
        if ((session?.generation ?: smsGrant.value?.generation) == s.generation)
            expire(revoked = true)
    }

    private fun expire(revoked: Boolean = false) {
        if (revoked) smsGrant.value = null
        runCatching { stopReminders() }
        session = null
        current.value = null
        locked.value = false
        selection.value = Filter()
        range.value = Period.Month
        runCatching { vault.clear(revokeSms = revoked) }
        message.value = "Session expired. Sign in to resume sync."
    }

    fun logout() {
        val prior = session ?: return
        opening.value = true
        expiry?.cancel()
        smsGrant.value = null
        session = null
        current.value = null
        scope.launch {
            auth.withLock {
                smsGrant.value = null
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
                    runCatching { vault.clear(revokeSms = true) }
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
                    if (e.code() == 401) unauthorized(s)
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
        if (filter != selection.value) return@execute
        val version = dao.home(s.owner)?.let { json(it).text("ledgerVersion")?.toLongOrNull() }
        val last = dao.lastPage(s.owner, filter.key) ?: 0
        if (number > 1 && number != last + 1) return@execute
        val page = client.fetch(s.owner, filter, number, version)
        if (session === s && filter == selection.value) dao.cache(page)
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
                unauthorized(s)
                true
            } else {
                if (session === s) message.value = when {
                    e is LedgerChanged || (e is HttpException && e.code() == 409) -> "Activity changed. Refresh to reload."
                    e is UnsupportedLedger -> "Server update required. Waiting changes are safe."
                    e is HttpException && e.code() == 429 -> "Sync limit reached. Retry in a minute."
                    e is HttpException && e.code() >= 500 -> "Ledger unavailable. Waiting changes are safe."
                    e is IOException -> "Offline"
                    else -> "Couldn’t refresh"
                }
                false
            }
        }
    }

    // Keep a create until the refreshed totals and first page commit together. A lost
    // response (including process death after POST) reuses the exact same request body.
    private suspend fun refresh(s: Session, flush: Boolean = false, queueOnly: Boolean = false) = execute(s) { client ->
        val user = current.value?.takeIf { it.generation == s.generation } ?: return@execute
        syncBatch(client, db, inbox, user, range.value, selection.value, flush, queueOnly) {
            session === s && active(user)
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
