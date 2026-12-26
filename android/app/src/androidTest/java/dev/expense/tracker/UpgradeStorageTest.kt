package dev.expense.tracker

import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.platform.app.InstrumentationRegistry
import dev.expense.tracker.capture.Fixture
import dev.expense.tracker.sync.*
import java.util.UUID
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.junit.Assert.*
import org.junit.Test

/** A throwaway database, the actual Android SQLite runtime and the debug app's Keystore. */
class UpgradeStorageTest {
    @Test fun migrateReopenAndDrainOnlyApprovedRequests() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "upgrade-" + UUID.randomUUID() + ".db"
        val user = Profile("fixture-owner", "fixture@example.test", false, "fixture")
        val other = user.copy(id = "another-owner")
        fun open() = Room.databaseBuilder(context, LedgerDatabase::class.java, name)
            .addMigrations(inboxMigration).build()
        try {
            context.openOrCreateDatabase(name, 0, null).use { db ->
                db.execSQL("""CREATE TABLE Cache (owner TEXT NOT NULL, key TEXT NOT NULL, page INTEGER NOT NULL,
                    json TEXT NOT NULL, PRIMARY KEY(owner, key, page))""")
                db.execSQL("""CREATE TABLE Change (owner TEXT NOT NULL, id TEXT NOT NULL, description TEXT NOT NULL,
                    body TEXT NOT NULL, target TEXT, problem TEXT, PRIMARY KEY(owner, id))""")
                db.execSQL("INSERT INTO Cache VALUES ('fixture-owner', 'home', 0, 'synced')")
                db.execSQL("INSERT INTO Change VALUES ('fixture-owner', 'old-id', 'Edit', '{}', 'row', 'Stale revision')")
                db.version = 1
            }
            val original = requireNotNull(Fixture.Dinner.parse())
            val seed = List(250) { original.copy(id = "seed-$it", reference = "SEED-" + (1000 + it)) }
            val db = open()
            try {
                val inbox = PhoneInbox(db)
                inbox.update(user) { it.copy(drafts = seed) }
                coroutineScope {
                    repeat(50) { i ->
                        launch(Dispatchers.IO) {
                            val alert = original.copy(id = "delivery-$i", reference = "BURST-" + (1000 + i / 2))
                            inbox.update(user) { it.receive(alert) }
                        }
                    }
                }
                val drafts = inbox.observe(user).first().drafts
                assertEquals(275, drafts.size)
                assertEquals(seed, drafts.takeLast(250))
                assertTrue(db.store().waiting(user.id).isEmpty())
                drafts.take(3).forEach { row ->
                    val input = PaymentInput(row.id, row.merchant, row.amount, row.date, "bank", null,
                        false, "UPI", row.app, row.reference, listOf("Asha"), captured = true)
                    val attempts = List(2) { async { runCatching { inbox.approve(user, input) }.isSuccess } }
                    assertEquals(1, attempts.awaitAll().count { it })
                }
            } finally { db.close() }

            val reopened = open()
            try {
                val store = reopened.store()
                assertEquals("synced", store.observe(user.id, "{}").first().single().json)
                assertEquals("Stale revision", store.queue(user.id).first().first().problem)
                assertTrue(store.queue(other.id).first().isEmpty())
                val inbox = PhoneInbox(reopened)
                val waiting = store.waiting(user.id)
                assertEquals(3, waiting.size)
                waiting.forEach { assertEquals(it.id, json(it.body).text("requestId")) }
                val bytes = requireNotNull(store.readInbox(user.id)).sealed
                assertFalse(String(bytes).contains("Kaveri"))
                store.writeInbox(InboxRecord(other.id, bytes))
                assertTrue(runCatching { inbox.observe(other).first() }.isFailure)
                val before = inbox.observe(user).first()
                assertEquals(waiting.map { it.id }, before.sending.map { it.id })
                reopened.withTransaction {
                    inbox.confirmAll(user, waiting.take(2))
                    waiting.take(2).forEach { store.remove(it) }
                }
                val after = inbox.observe(user).first()
                assertEquals(waiting.last().id, after.sending.single().id)
                assertEquals(waiting.takeLast(1), store.waiting(user.id))
                assertEquals(272, after.drafts.size)
                assertEquals(after, before.sending.fold(after) { state, row -> state.receive(row) })
            } finally { reopened.close() }
        } finally { context.deleteDatabase(name) }
    }
}
