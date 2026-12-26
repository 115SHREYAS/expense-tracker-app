package dev.expense.tracker

import android.app.Application
import androidx.room.Room
import dev.expense.tracker.capture.*
import dev.expense.tracker.sync.*
import java.util.UUID
import javax.crypto.KeyGenerator
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

class CaptureTest {
    private fun event(f: Fixture) = f.parse()!!.copy(id = UUID.randomUUID().toString(), receivedAt = 123)

    @Test fun allOrdersHoldOneIdentityAndNeverMergeWeakPurchases() {
        val alerts = listOf(Fixture.Dinner, Fixture.Bank, Fixture.Sms)
        for (a in alerts) for (b in alerts - a) {
            val first = event(a)
            val state = InboxState().receive(first).receive(event(b)).receive(event((alerts - a - b).single())).receive(event(a))
            val draft = state.drafts.single()
            assertEquals(first.id, draft.id)
            assertEquals(3, draft.sources.size)
            assertEquals("Samsung Wallet", draft.app)
            assertEquals(2, state.receive(first.copy(id = "2", reference = "00000023")).drafts.size)
            assertTrue(state.receive(event(Fixture.Incomplete)).drafts.first().review)
            assertTrue(state.finish(draft, "ignored").receive(first).drafts.isEmpty())
        }
    }

    @Test fun notificationUpdatesAreDistinctFromSeparateWeakPurchases() {
        val first = event(Fixture.Incomplete).copy(delivery = "notice-1")
        val repeat = first.copy(id = "update")
        val state = InboxState().receive(first).receive(repeat)
        assertEquals(first.id, state.drafts.single().id)
        assertTrue(state.finish(state.drafts.single(), "ignored").receive(repeat).drafts.isEmpty())
        assertEquals(2, state.receive(repeat.copy(delivery = "notice-2")).drafts.size)
        assertEquals(2, state.receive(repeat.copy(amount = 60001)).drafts.size)
    }

    @Test fun consentIsPerSessionChannelAndSource() {
        val u = Profile("u", "u@example.test", false, "a")
        val c = Consent("a", setOf("Samsung Wallet"), setOf("HDFC"))
        assertTrue(c.accepts(u,"Samsung Wallet",false))
        assertTrue(c.accepts(u,"HDFC",true))
        assertFalse(c.accepts(u,"HDFC",false))
        assertFalse(c.copy(muteSms = true).accepts(u, "HDFC", true))
        assertTrue(c.copy(muteSms = true).accepts(u, "Samsung Wallet", false))
        assertFalse(c.copy(muteNotifications = true).accepts(u, "Samsung Wallet", false))
        assertFalse(c.copy(paused=true).accepts(u,"HDFC",true))
        assertFalse(c.accepts(u.copy(generation="b"),"HDFC",true))
    }

    @Test fun bankAndCardHintsStayMaskedAndSpecialCasesRequireReview() {
        for (bank in AlertParser.banks) for (sms in listOf(false, true)) {
            val draft = AlertParser.parse("id", bank, "Card XX6754 debited INR 600 at City Books Ref 00075918", sms)!!
            assertEquals("6754",draft.hint)
            assertEquals("00075918",draft.reference)
            assertNull(draft.account)
        }
        for (rail in listOf("IMPS","NEFT","RTGS","EMI","ATM","Card payment","Salary","Refund","Reversal")) {
            val d = AlertParser.parse("id", "Axis", "$rail INR 50 credited from Shop A/c XX5544 Ref 000003")!!
            assertNotNull(d.suggestion)
            assertTrue(InboxState().receive(d).drafts.single().review)
        }
        for (prefix in listOf("One-time password", "OTP", "Do not share PIN", "will be", "declined", "Payment request"))
            assertNull(AlertParser.parse("id","ICICI","$prefix " + Fixture.Bank.text))
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34])
class EncryptedInboxTest {
    @Test fun migrationKeepsPhaseTwoQueueAndCache() = runBlocking {
        val context = RuntimeEnvironment.getApplication()
        val file = "phase-two.db"
        context.openOrCreateDatabase(file, 0, null).use { old ->
            old.execSQL("""CREATE TABLE Cache (owner TEXT NOT NULL, `key` TEXT NOT NULL, page INTEGER NOT NULL,
                json TEXT NOT NULL, PRIMARY KEY(owner, `key`, page))""")
            old.execSQL("""CREATE TABLE Change (owner TEXT NOT NULL, id TEXT NOT NULL, description TEXT NOT NULL,
                body TEXT NOT NULL, target TEXT, problem TEXT, PRIMARY KEY(owner, id))""")
            old.execSQL("INSERT INTO Cache VALUES ('one', 'home', 0, 'snapshot')")
            old.execSQL("INSERT INTO Change VALUES ('one', 'request', 'Dinner', '{}', NULL, NULL)")
            old.version = 1
        }
        val db = Room.databaseBuilder(context, LedgerDatabase::class.java, file).addMigrations(inboxMigration).build()
        try {
            assertEquals("request", db.store().waiting("one").single().id)
            assertEquals("snapshot", db.store().observe("one", "{}").first().single().json)
            assertNull(db.store().readInbox("one"))
        } finally { db.close() }
    }

    @Test fun encryptedBurstRestartAndAtomicApproval() = runBlocking {
        val key = KeyGenerator.getInstance("AES").generateKey()
        val u = Profile("one","a@example.test",false,"active")
        val other = u.copy(id="two", generation="other")
        fun open() = Room.databaseBuilder(RuntimeEnvironment.getApplication(), LedgerDatabase::class.java, "inbox.db").build()
        val db = open()
        val box = PhoneInbox(db) { key }
        val original = Fixture.Dinner.parse()!!
        val seed = List(250) { original.copy(id = "seed-$it", reference = "SEED-" + (1000 + it)) }
        box.update(u) { it.copy(drafts = seed) }
        coroutineScope {
            repeat(50) { n -> launch(Dispatchers.IO) {
                val d = original.copy(id=UUID.randomUUID().toString(), reference="DEMO-00" + n%25)
                box.update(u) { it.receive(d) }
            } }
        }
        val bytes = db.store().readInbox(u.id)!!.sealed
        assertFalse(String(bytes).contains("Kaveri"))
        assertTrue(box.observe(other).first().drafts.isEmpty())
        db.store().writeInbox(InboxRecord(other.id,bytes))
        assertTrue(runCatching { box.observe(other).first() }.isFailure)
        assertTrue(db.store().waiting(u.id).isEmpty())
        db.close()
        val reopened = open()
        try {
            val inbox = PhoneInbox(reopened) { key }
            val drafts = inbox.observe(u).first().drafts
            assertEquals(275, drafts.size)
            assertEquals(seed, drafts.takeLast(250))
            assertEquals(275, drafts.distinctBy { it.reference }.size)
            val d = drafts.first()
            val payment = PaymentInput(d.id,d.merchant,d.amount,d.date,"bank",null,false,"UPI",d.app,d.reference,listOf("Asha"),true)
            val results = List(4) { async { runCatching { inbox.approve(u,payment) }.isSuccess } }.awaitAll()
            assertEquals(1,results.count { it })
            val change = reopened.store().waiting(u.id).single()
            assertEquals(d.id,json(change.body).text("requestId"))
            assertFalse(change.body.contains("sources"))
            assertEquals(274, inbox.observe(u).first().drafts.size)
            val restored = PhoneInbox(reopened) { key }.observe(u.copy(generation = "new-login")).first()
            assertEquals(d, restored.sending.single())
            assertEquals(seed, restored.drafts.takeLast(250))
            assertFalse(restored.consent.accepts(u, "HDFC", true))
            assertFalse(String(reopened.store().readInbox(u.id)!!.sealed).contains("SEED-"))
            assertTrue(inbox.resolve(u,change,false))
            assertTrue(inbox.observe(u).first().drafts.first().review)
            assertTrue(reopened.store().waiting(u.id).isEmpty())
            val batch = inbox.observe(u).first().drafts.take(3)
            batch.forEach { row -> inbox.approve(u, payment.copy(id = row.id, reference = row.reference)) }
            val accepted = reopened.store().waiting(u.id).take(2)
            assertTrue(runCatching { inbox.confirmAll(other, accepted) }.isFailure)
            assertTrue(inbox.confirmAll(u, accepted))
            val after = inbox.observe(u).first()
            assertEquals(batch.last(), after.sending.single())
            assertEquals(after, batch.fold(after) { state, row -> state.receive(row) })
            assertEquals(272, after.drafts.size)
        } finally { reopened.close() }
    }
}
