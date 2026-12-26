package dev.expense.tracker

import android.app.Application
import androidx.room.Room
import dev.expense.tracker.data.Period
import dev.expense.tracker.sync.*
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import retrofit2.HttpException

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34])
class HostJourneyTest {
    @Test(timeout = 120000) fun retryAfterReopenAndSwitchOwners() = runBlocking {
        check(BuildConfig.DEBUG && BuildConfig.SERVER == "http://127.0.0.1:8787/")
        val server = ProcessBuilder("node", "--import", "tsx", "edge/tests/host-journey.ts")
            .directory(File("../../backend")).redirectError(ProcessBuilder.Redirect.INHERIT).start()
        val key = KeyGenerator.getInstance("AES").generateKey()
        val owner = Profile(BuildConfig.SERVER + "diner", "diner@example.test", false, "session")
        fun open() = Room.databaseBuilder(RuntimeEnvironment.getApplication(), LedgerDatabase::class.java, "journey.db").build()
        suspend fun login(id: String) = api(api().send("auth/mobile/login",
            """{"identifier":"$id","password":"local-fixture-only"}""").text("token")!!)
        var db = open()
        try {
            check(server.inputStream.bufferedReader().readLine() == "fixture-ready")
            val client = login("diner")
            val bank = client.send("ledger/accounts",
                """{"name":"Bank","type":"BANK","opening":"1000.01","openedOn":"${indianDay()}"}""").text("id")!!
            val dinner = PaymentInput(UUID.randomUUID().toString(), "Dinner", 60001, indianDay(), bank,
                null, false, "UPI", "Samsung Wallet", "00075918", listOf("Asha"))
            val create = Change(owner.id, dinner.id, dinner.name, dinner.request())
            db.store().enqueue(create)
            // Server committed, but the client died before the snapshot and queue acknowledgement.
            client.send("transactions", create.wireBody())
            db.close()
            db = open()
            val dao = db.store()
            val inbox = PhoneInbox(db) { key }
            suspend fun sync(api: WorkerApi = client) =
                syncBatch(api, db, inbox, owner, Period.Month, Filter(), true, false) { true }
            val other = login("other")
            assertTrue(runCatching { sync(other) }.exceptionOrNull() is UnsupportedLedger)
            assertEquals(listOf(create), dao.waiting(owner.id))
            assertEquals("0", other.read("transactions").asJsonObject.text("total"))
            sync()
            fun decode(records: List<Cache>) = connectedBook(records, emptyList(), Filter())!!
            val book = decode(dao.observe(owner.id, "{}").first())
            assertEquals(1, book.total)
            assertEquals(40000L, book.accounts.single().balance)
            assertEquals(30001L, book.board.summary.spending)
            assertEquals(30000L, book.people["Asha"])
            assertTrue(dao.waiting(owner.id).isEmpty())
            val row = book.rows.single()
            val edit = Change(owner.id, UUID.randomUUID().toString(), "Dinner",
                row.edit(mapOf("app" to "PhonePe")).encode(), row.id)
            dao.enqueue(edit)
            client.send("transactions", edit.wireBody(), edit.target)
            sync()
            assertTrue(dao.queue(owner.id).first().isEmpty())
            dao.enqueue(edit.copy(id = UUID.randomUUID().toString()))
            sync()
            assertNotNull(dao.queue(owner.id).first().single().problem)
            assertEquals("PhonePe", decode(dao.observe(owner.id, "{}").first()).rows.single().app)
            val csv = ByteArrayOutputStream()
            client.csv(Filter(), false, csv)
            assertTrue(csv.toString("UTF-8").contains("00075918"))
            client.send("auth/mobile/logout", "{}")
            assertEquals(401, (runCatching { sync() }.exceptionOrNull() as HttpException).code())
            assertEquals("0", other.read("transactions").asJsonObject.text("total"))
            other.send("auth/mobile/logout", "{}")
            Unit
        } finally {
            db.close()
            server.outputStream.close()
            if (!server.waitFor(5, TimeUnit.SECONDS)) server.destroyForcibly()
        }
    }
}
