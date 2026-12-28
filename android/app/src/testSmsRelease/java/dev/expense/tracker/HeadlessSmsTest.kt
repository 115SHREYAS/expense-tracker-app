package dev.expense.tracker

import android.Manifest
import android.app.Application
import android.content.Intent
import android.content.SharedPreferences
import android.os.Looper
import android.provider.Telephony.Sms
import androidx.room.Room
import dagger.hilt.internal.GeneratedComponentManager
import dev.expense.tracker.capture.BankSmsReceiver
import dev.expense.tracker.capture.BankSmsReceiver_GeneratedInjector
import dev.expense.tracker.sync.*
import dev.expense.tracker.ui.smsCheckTime
import java.security.Provider
import java.security.Security
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit.SECONDS
import javax.crypto.KeyGenerator
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.flow.first
import okhttp3.ResponseBody.Companion.toResponseBody
import org.bouncycastle.jcajce.provider.keystore.bc.BcKeyStoreSpi
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = HeadlessSmsTest.Phone::class, sdk = [34])
class HeadlessSmsTest {
    @Test fun consecutiveSmsChecksWithinAMinuteHaveDistinctTimes() {
        assertNotEquals(smsCheckTime(10_000L), smsCheckTime(11_000L))
    }

    // Replace only the Android hardware key lookup. Session and Inbox still use real encryption.
    class Keys : BcKeyStoreSpi.Std() {
        companion object {
            val session = KeyGenerator.getInstance("AES").generateKey()
            val inbox = KeyGenerator.getInstance("AES").generateKey()
        }
        override fun engineGetKey(alias: String, password: CharArray?) = when (alias) {
            "expense-session" -> session
            "expense-phone-inbox" -> inbox
            else -> null
        }
    }

    class Phone : Application(), GeneratedComponentManager<BankSmsReceiver_GeneratedInjector> {
        // Hold restoration until goAsync(), then keep pendingLogouts() blocked
        // beyond the receiver's eight-second deadline.
        val restore = CountDownLatch(1)
        val repair = CountDownLatch(1)
        val mobile by lazy { MobileLedger(this) }
        lateinit var receiver: BankSmsReceiver
        override fun generatedComponent() = BankSmsReceiver_GeneratedInjector {
            receiver = it
            it.mobile = mobile
        }
        override fun getSharedPreferences(name: String?, mode: Int): SharedPreferences {
            val prefs = super.getSharedPreferences(name, mode)
            if (name != "mobile-session") return prefs
            return object : SharedPreferences by prefs {
                override fun getBoolean(key: String, defValue: Boolean): Boolean {
                    if (key == "biometric") check(restore.await(12, SECONDS))
                    return prefs.getBoolean(key, defValue)
                }
                override fun getAll(): Map<String, *> {
                    check(repair.await(12, SECONDS))
                    return prefs.all
                }
            }
        }
    }

    // 3GPP SMS-DELIVER with a GSM 7-bit alphanumeric sender and body.
    private fun pdu(sender: String, body: String): ByteArray {
        fun pack(s: String): ByteArray {
            val bytes = ByteArray((7 * s.length + 7) / 8)
            s.forEachIndexed { index, c ->
                val value = c.code
                for (bit in 0..6) {
                    val pos = 7 * index + bit
                    if (value and (1 shl bit) != 0)
                        bytes[pos / 8] = (bytes[pos / 8].toInt() or (1 shl (pos % 8))).toByte()
                }
            }
            return bytes
        }
        return byteArrayOf(0, 0, ((sender.length * 7 + 3) / 4).toByte(), 0xd0.toByte()) +
            pack(sender) + byteArrayOf(0, 0, 0x62, 0x21, 0x72, 0x10, 0, 0, 0, body.length.toByte()) + pack(body)
    }

    private val app get() = RuntimeEnvironment.getApplication() as Phone
    private val session = Session(BuildConfig.SERVER + "owner", "test@example.test", "test", System.currentTimeMillis() + 60000)
    private val user = Profile(session.owner, session.email, false, session.generation)
    private val grant = SmsGrant(user.id, user.generation)
    private val vault get() = SessionVault(app)

    private val provider = object : Provider("TestKeys", 1.0, "Test keys") {
        init { put("KeyStore.AndroidKeyStore", Keys::class.java.name) }
    }

    @org.junit.Before fun setUp() = runBlocking {
        Security.addProvider(provider)
        shadowOf(app).grantPermissions(Manifest.permission.RECEIVE_SMS)
        withDatabase { db ->
            PhoneInbox(db).update(user) { it.copy(consent = Consent(user.generation, sms = setOf("HDFC"))) }
        }
    }

    @org.junit.After fun tearDown() {
        app.restore.countDown()
        app.repair.countDown()
        Security.removeProvider(provider.name)
    }

    private suspend fun withDatabase(block: suspend (LedgerDatabase) -> Unit) {
        val db = Room.databaseBuilder(app, LedgerDatabase::class.java, "ledger.db").build()
        try { block(db) } finally { db.close() }
    }

    private val body = "Sent Rs.1.00\nFrom HDFC Bank A/C *1234\nTo TEST  PAYEE\nOn 27/12/26\n" +
        "Ref 000123456789\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808"
    private fun deliver(text: String, sender: String = "AD-HDFCBK-S") {
        val intent = Intent(Sms.Intents.SMS_RECEIVED_ACTION)
            .putExtra("format", "3gpp").putExtra("pdus", arrayOf(pdu(sender, text)))
        assertEquals(text, Sms.Intents.getMessagesFromIntent(intent).single().messageBody)
        app.sendBroadcast(intent)
        shadowOf(Looper.getMainLooper()).idle()
        val broadcast = shadowOf(app.receiver)
        assertTrue(broadcast.wentAsync())
        app.restore.countDown()
        shadowOf(broadcast.originalPendingResult).future.get(10, SECONDS)
    }

    @Test fun coldBroadcastSavesBeforeQueueRecoveryFinishes() = runBlocking {
        vault.save(session)
        deliver(body)
        withDatabase { db ->
            val inbox = PhoneInbox(db)
            val state = inbox.observe(user).first()
            val draft = state.drafts.single()
            assertEquals(SmsResult.Captured, state.lastSms?.result)
            assertNull(state.forUser(user.copy(generation = "new")).lastSms)
            assertEquals(100L, draft.amount)
            assertEquals("TEST PAYEE", draft.merchant)
            assertEquals("000123456789", draft.reference)
            deliver(body, "VM-HDFCBK-S")
            assertEquals(SmsResult.Duplicate, inbox.observe(user).first().lastSms?.result)
            deliver("OTP 123456 " + body)
            val skipped = inbox.observe(user).first()
            assertEquals(SmsResult.Skipped, skipped.lastSms?.result)
            assertEquals(state.drafts, skipped.drafts)
            assertFalse(skipped.toString().contains("OTP"))
            deliver(body, "AD-SBIBNK-S")
            assertEquals(skipped, inbox.observe(user).first())
            deliver(body.replace("6789", "6790"))
            assertEquals(2, inbox.observe(user).first().drafts.size)
            assertTrue(db.store().waiting(user.id).isEmpty())
        }
    }

    @Test fun expiryWithoutOptInDropsSms() = runBlocking {
        vault.save(Session(user.id, user.email, "expired", 1, generation = user.generation))
        deliver(body)
        assertNull(app.mobile.smsRecipient()())
        withDatabase { db -> assertNull(PhoneInbox(db).observe(user).first().lastSms) }
    }

    @Test fun expiredSessionStillCapturesOnlySmsUntilRevoked() = runBlocking {
        vault.save(Session(user.id, user.email, "expired", 1, generation = user.generation), sms = grant)
        deliver(body)
        val mobile = app.mobile
        assertNull(mobile.captureRecipient()())
        assertNull(mobile.shareRecipient()())
        assertNull(mobile.profile.value)
        val pending = requireNotNull(mobile.smsRecipient()())
        mobile.stopLocalSms()
        withTimeout(5000) { mobile.localSmsEnabled.first { !it } }
        assertNull(vault.readSms())
        pending("HDFC") { error("Revoked delivery") }
        deliver(body.replace("6789", "6790"))
        withDatabase { db ->
            val inbox = PhoneInbox(db)
            assertEquals(100L, inbox.observe(user).first().drafts.single().amount)
            assertTrue(inbox.observe(user.copy(id = "other")).first().drafts.isEmpty())
            assertTrue(db.store().waiting(user.id).isEmpty())
        }
    }

    @Test fun lockedSessionKeepsSmsButCannotOpenLedger() = runBlocking {
        vault.save(session, sms = grant)
        // Simulate the biometric gate without attempting hardware authentication.
        app.getSharedPreferences("mobile-session", 0).edit().putBoolean("biometric", true).commit()
        deliver(body)
        withTimeout(5000) { app.mobile.locked.first { it } }
        assertNull(app.mobile.profile.value)
        assertNull(app.mobile.captureRecipient()())
        withDatabase { db ->
            val inbox = PhoneInbox(db)
            val state = inbox.observe(user).first()
            assertEquals(1, state.drafts.size)
            inbox.update(user) { it.copy(consent = it.consent.copy(paused = true)) }
            deliver(body.replace("6789", "6790"))
            assertEquals(state.lastSms, inbox.observe(user).first().lastSms)
        }
    }

    @Test fun renewalCarriesOnlyTheEnrolledAccountsSmsPolicy() = runBlocking {
        val renewed = Session(user.id, user.email, "new", session.expires)
        val other = Session(BuildConfig.SERVER + "other", "other@example.test", "new", session.expires)
        withDatabase { db ->
            val inbox = PhoneInbox(db)
            inbox.update(user) { it.copy(consent = it.consent.copy(notifications = setOf("Google Pay"), muteSms = true)) }
            assertNull(inbox.renewSms(grant, other))
            assertNull(inbox.renewSms(SmsGrant(user.id, "stale"), renewed))
            val next = requireNotNull(inbox.renewSms(grant, renewed))
            vault.save(renewed, sms = next)
            assertEquals(renewed.generation, vault.readSms()?.generation)
            val consent = inbox.observe(user.copy(generation = renewed.generation)).first().consent
            assertEquals(setOf("HDFC"), consent.sms)
            assertTrue(consent.notifications.isEmpty())
            assertTrue(consent.muteSms)
            inbox.localSms(grant, "HDFC", { true }) { error("Stale session") }
            inbox.localSms(next, "HDFC", { true }) { error("Muted") }
            vault.save(other)
            assertNull(vault.readSms())
        }
    }

    @Test fun optInIsExplicitAndLogoutRevokesQueuedSms() = runBlocking {
        vault.save(session)
        app.restore.countDown()
        val mobile = app.mobile
        withTimeout(5000) { mobile.profile.first { it == user } }
        assertFalse(mobile.localSmsEnabled.first())
        mobile.enableLocalSms(user)
        withTimeout(5000) { mobile.localSmsEnabled.first { it } }
        assertEquals(user.id, vault.readSms()?.owner)
        val pending = requireNotNull(mobile.smsRecipient()())
        mobile.logout()
        pending("HDFC") { error("Signed out") }
        withTimeout(5000) { mobile.opening.first { !it } }
        assertNull(vault.readSms())
        assertNull(vault.read())
    }

    @Test fun serverRejectionAfterUnlockRevokesGrantAndPendingDelivery() = runBlocking {
        vault.save(session, sms = grant)
        app.restore.countDown()
        val mobile = app.mobile
        withTimeout(5000) { mobile.profile.first { it == user } }
        val pending = requireNotNull(mobile.smsRecipient()())
        val failure = runCatching {
            mobile.connected<Unit>(user) {
                // Biometric unlock decrypts the same login into a different Session object.
                MobileLedger::class.java.getDeclaredField("session").apply { isAccessible = true }
                    .set(mobile, requireNotNull(vault.read()))
                throw retrofit2.HttpException(retrofit2.Response.error<Unit>(401, "".toResponseBody()))
            }
        }.exceptionOrNull()
        assertEquals(401, (failure as retrofit2.HttpException).code())
        assertNull(vault.readSms())
        assertNull(vault.read())
        pending("HDFC") { error("Revoked by server") }
        withDatabase { db -> assertNull(PhoneInbox(db).observe(user).first().lastSms) }
    }

    @Test fun stopCaptureDoesNotWaitForPasswordResponse() = runBlocking {
        vault.save(Session(user.id, user.email, "expired", 1, generation = user.generation), sms = grant)
        app.restore.countDown()
        app.repair.countDown()
        val mobile = app.mobile
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        val client = object : WorkerApi by api() {
            override suspend fun post(path: String, body: okhttp3.RequestBody): retrofit2.Response<okhttp3.ResponseBody> {
                started.complete(Unit)
                finish.await()
                return retrofit2.Response.success(
                    """{"user":{"id":"owner","email":"test@example.test"},"expiresIn":600,"token":"new"}""".toResponseBody())
            }
        }
        val login = async { mobile.login(user.email, "test", client) }
        withTimeout(5000) { started.await() }
        mobile.stopLocalSms()
        try {
            withTimeout(3000) { mobile.localSmsEnabled.first { !it } }
            assertNull(vault.readSms())
        } finally { finish.complete(Unit) }
        login.await()
        assertEquals(user.id, mobile.profile.value?.id)
        assertNull(vault.readSms())
        assertFalse(mobile.localSmsEnabled.first())
    }

    @Test fun revocationDuringParsingRollsBackTheInboxWrite() = runBlocking {
        withDatabase { db ->
            val inbox = PhoneInbox(db)
            var allowed = true
            val result = runCatching {
                inbox.localSms(grant, "HDFC", { allowed }) {
                    allowed = false
                    dev.expense.tracker.capture.BankSms.parse("HDFC", body, 1)
                }
            }
            assertTrue(result.isFailure)
            val state = inbox.observe(user).first()
            assertNull(state.lastSms)
            assertTrue(state.drafts.isEmpty())
        }
    }
}
