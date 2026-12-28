package dev.expense.tracker.sync

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties.*
import androidx.room.withTransaction
import com.google.gson.*
import dev.expense.tracker.capture.Draft
import java.security.KeyStore
import java.time.LocalDate
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.map

data class Consent(
    val generation: String = "",
    val notifications: Set<String> = emptySet(),
    val sms: Set<String> = emptySet(),
    val paused: Boolean = false,
    // Defaults preserve prior opt-ins across an upgrade. Empty source sets are always off.
    val muteSms: Boolean = false,
    val muteNotifications: Boolean = false,
) {
    fun acceptsSms(source: String) = !paused && !muteSms && source in sms

    fun accepts(user: Profile, source: String, incomingSms: Boolean) =
        generation == user.generation &&
            if (incomingSms) acceptsSms(source) else !paused && !muteNotifications && source in notifications
}

private fun Draft.identity(): String? {
    if (hint != null && reference != null) return "$hint/$credit/$amount/$reference"
    return delivery?.let { "notice/$it/$credit/$amount/${hint.orEmpty()}/${reference.orEmpty()}" }
}

// Keep only the latest check for an opted-in bank, inside the encrypted Inbox.
enum class SmsResult { Captured, Duplicate, Skipped }
data class SmsCheck(val time: Long, val result: SmsResult)

data class InboxState(
    val consent: Consent = Consent(),
    val last: Long? = null,
    val drafts: List<Draft> = emptyList(),
    // Retain only identities after a decision. Approved drafts stay encrypted until sync succeeds.
    val handled: Map<String, String> = emptyMap(),
    val sending: List<Draft> = emptyList(),
    val reminders: Reminders = Reminders(),
    val notified: Set<String> = emptySet(),
    val corrections: Map<String, String> = emptyMap(),
    val rules: List<TrialRule> = emptyList(),
    val lastSms: SmsCheck? = null,
) {
    fun forUser(user: Profile) = if (consent.generation == user.generation) this
        else copy(consent = Consent(user.generation), reminders = reminders.copy(notify = false), lastSms = null)

    fun checkSms(draft: Draft?): InboxState {
        val next = draft?.let(::receive) ?: this
        val result = when {
            draft == null -> SmsResult.Skipped
            next === this -> SmsResult.Duplicate
            else -> SmsResult.Captured
        }
        return next.copy(lastSms = SmsCheck(System.currentTimeMillis(), result))
    }

    fun receive(d: Draft): InboxState {
        val key = d.identity()
        if (key != null && key in handled || sending.any { key != null && it.identity() == key }) return this
        val old = drafts.firstOrNull { key != null && it.identity() == key }
        val rows = if (old == null) {
            val uncertain = d.review || d.reference == null || d.hint == null || d.method == null || d.suggestion != null ||
                drafts.any { it.mayOverlap(d) || it.reference == d.reference }
            listOf(d.copy(review = uncertain)) + drafts
        } else {
            val conflict = old.conflict || personKey(old.merchant) != personKey(d.merchant) ||
                (old.method != null && d.method != null && old.method != d.method) ||
                (old.app != null && d.app != null && old.app != d.app) ||
                d.formats.orEmpty().any { (source, format) -> old.formats?.get(source)?.let { it != format } == true }
            val merged = old.copy(conflict = conflict, formats = (old.formats.orEmpty() + d.formats.orEmpty()).ifEmpty { null },
                sources = old.sources + d.sources, app = old.app ?: d.app,
                method = old.method ?: d.method, suggestion = old.suggestion ?: d.suggestion,
                review = old.review || (old.method != null && d.method != null && old.method != d.method) ||
                    (old.app != null && d.app != null && old.app != d.app))
            drafts.map { if (it.id == old.id) merged else it }
        }
        if (rows == drafts) return this
        val row = rows.first { it.id == (old?.id ?: d.id) }
        val conflict = row.conflict || rows.any { it.id != row.id && row.reference != null && it.reference == row.reference }
        val event = d.copy(id = row.id, conflict = conflict)
        return copy(last = maxOf(last ?: 0L, d.receivedAt), drafts = rows, rules = rules.map {
            if (conflict && it.source in row.sources) it.observe(row.copy(conflict = true)) else it.observe(event)
        })
    }

    fun finish(d: Draft, decision: String): InboxState {
        val key = d.identity()
        val history = if (key == null) handled else (handled + (key to decision)).toList().takeLast(512).toMap()
        return copy(drafts = drafts - d, sending = sending - d, handled = history)
    }
}

private fun inboxKey(): SecretKey {
    val alias = "expense-phone-inbox"
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    return store.getKey(alias, null) as? SecretKey ?: KeyGenerator.getInstance(KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(KeyGenParameterSpec.Builder(alias, PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
            .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE).build())
        generateKey()
    }
}

internal class PhoneInbox(private val db: LedgerDatabase, keyProvider: () -> SecretKey = ::inboxKey) {
    private val key by lazy(keyProvider)
    private val codec = GsonBuilder()
        .registerTypeAdapter(LocalDate::class.java, JsonSerializer<LocalDate> { date, _, _ -> JsonPrimitive(date.toString()) })
        .registerTypeAdapter(LocalDate::class.java, JsonDeserializer<LocalDate> { value, _, _ -> LocalDate.parse(value.asString) })
        .create()
    private val dao get() = db.store()
    private fun open(record: InboxRecord?): InboxState {
        if (record == null) return InboxState()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, record.sealed, 0, 12))
        cipher.updateAAD(record.owner.toByteArray())
        return codec.fromJson(String(cipher.doFinal(record.sealed, 12, record.sealed.size - 12)), InboxState::class.java)
    }

    fun observe(user: Profile) = dao.inbox(user.id).map { open(it).forUser(user) }

    suspend fun update(user: Profile, transform: suspend (InboxState) -> InboxState) =
        write(user.id) { stored ->
            val state = stored.forUser(user)
            transform(state).takeUnless { it == state } ?: stored
        }

    suspend fun localSms(grant: SmsGrant, bank: String, valid: () -> Boolean, parse: () -> Draft?) =
        db.withTransaction {
            if (!valid()) return@withTransaction
            write(grant.owner) { old ->
                if (old.consent.generation != grant.generation || !old.consent.acceptsSms(bank) || !valid()) old
                else old.checkSms(parse())
            }
            // Roll back a delivery that raced revocation, even during encryption.
            check(valid())
        }

    // Only the same account with an explicit enrollment can carry SMS choices
    // over a fresh login. Notifications and reminders always require new consent.
    suspend fun renewSms(prior: SmsGrant, session: Session): SmsGrant? {
        if (prior.owner != session.owner || prior.server != session.server) return null
        val renewed = write(prior.owner) { old ->
            if (old.consent.generation != prior.generation) old
            else old.copy(consent = old.consent.copy(generation = session.generation, notifications = emptySet(),
                muteNotifications = false), reminders = old.reminders.copy(notify = false))
        }
        return if (renewed) SmsGrant(session.owner, session.generation) else null
    }

    // Room serializes ingestion, consent changes and the handoff to the existing outbox.
    private suspend fun write(owner: String, transform: suspend (InboxState) -> InboxState) = db.withTransaction {
        val old = open(dao.readInbox(owner))
        val next = transform(old)
        if (old == next) return@withTransaction false
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        cipher.updateAAD(owner.toByteArray())
        dao.writeInbox(InboxRecord(owner, cipher.iv + cipher.doFinal(codec.toJson(next).toByteArray())))
        true
    }

    suspend fun approve(user: Profile, input: PaymentInput) = update(user) { state ->
        val d = state.drafts.single { it.id == input.id }
        require(input.captured && d.credit == input.income)
        dao.enqueue(Change(user.id, d.id, input.name, input.request()))
        state.copy(drafts = state.drafts - d, sending = state.sending + d)
    }

    // Called within the same transaction as the cache and queue commit. Decrypt
    // and seal once for the whole batch, including mixed image and voice inputs.
    suspend fun confirmAll(user: Profile, accepted: List<Change>) = update(user) { state ->
        require(accepted.all { it.owner == user.id })
        val ids = accepted.mapTo(mutableSetOf()) { it.id }
        state.sending.filter { it.id in ids }.fold(state) { next, draft -> next.finish(draft, "confirmed") }
    }

    suspend fun resolve(user: Profile, change: Change, accepted: Boolean) = update(user) { state ->
        val d = state.sending.find { it.id == change.id } ?: return@update state
        dao.remove(change)
        if (accepted) state.finish(d, "confirmed")
        else state.copy(sending = state.sending - d, drafts = listOf(d.copy(review = true)) + state.drafts)
    }
}
