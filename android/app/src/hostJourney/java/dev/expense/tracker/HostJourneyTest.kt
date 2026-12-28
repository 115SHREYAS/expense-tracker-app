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
import okhttp3.RequestBody
import okhttp3.ResponseBody
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import retrofit2.HttpException
import retrofit2.Response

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
            client.put("analytics/planning", """{"startDay":25}""".jsonBody()).result()
            val bank = client.send("ledger/accounts",
                """{"name":"Bank","type":"BANK","opening":"1000.01","openedOn":"${indianDay()}"}""").text("id")!!
            val dinner = PaymentInput(UUID.randomUUID().toString(), "Dinner", 60001, indianDay(), bank,
                null, false, "UPI", "Samsung Wallet", "00075918", listOf("Asha"))
            val groupId = requireNotNull(client.send("ledger/groups",
                """{"name":"Flatmates","members":["Asha","Ravi"]}""").text("id"))
            val create = Change(owner.id, dinner.id, dinner.name, dinner.copy(groupId = groupId).request())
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
            assertEquals(listOf("Asha", "Ravi"), book.groups.single().members)
            assertEquals(30000L, book.balances(groupId).single().net)
            assertTrue(other.read("ledger").asJsonObject.list("groups").isEmpty())
            assertEquals(25, book.startDay)
            val planning = requireNotNull(book.planning)
            assertEquals(book.cycle.start.toString(), planning.getAsJsonObject("cycle").text("startDate"))
            assertEquals("30001", planning.text("personalPaise"))
            assertEquals("-30001", planning.text("availablePaise"))
            assertNull(planning.text("dailyPaise"))
            assertEquals("1", other.read("analytics/planning").asJsonObject.getAsJsonObject("cycle").text("startDay"))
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
            // Exercise a full checkpoint, a permanent rejection and the next
            // page of work. All accepted payments must survive reopening Room.
            val jobs = List(52) { index ->
                val item = dinner.copy(id = UUID.randomUUID().toString(), name = "Queued $index",
                    reference = "BATCH-" + (1000 + index), amount = 100L, people = emptyList(),
                    treatment = if (index < 2) sharing("EXPENSE", emptyList(), "one-bill") else null)
                Change(owner.id, item.id, item.name, item.request())
            }
            jobs.forEach { dao.enqueue(it) }
            db.close()
            db = open()
            assertEquals(jobs, db.store().waiting(owner.id))
            // Limit the final POST. The first 50 should already be checkpointed.
            // POST 51 committed remotely, but has no local acknowledgement yet.
            val throttled = object : WorkerApi by client {
                var attempts = 0
                override suspend fun post(path: String, body: RequestBody): Response<ResponseBody> {
                    if (path == "transactions" && ++attempts == 52)
                        return Response.error(429, "{}".toResponseBody())
                    return client.post(path, body)
                }
            }
            val failure = runCatching {
                syncBatch(throttled, db, PhoneInbox(db) { key }, owner, Period.Month, Filter(), true, false) { true }
            }.exceptionOrNull()
            assertEquals(429, (failure as HttpException).code())
            db.close()
            db = open()
            val store = db.store()
            assertEquals(jobs.takeLast(2), store.waiting(owner.id))
            assertEquals(50, decode(store.observe(owner.id, "{}").first()).total)
            assertEquals("51", client.read("transactions").asJsonObject.text("total"))
            val reopened = PhoneInbox(db) { key }
            suspend fun drain() = syncBatch(client, db, reopened, owner, Period.Month, Filter(), true, false) { true }
            drain()
            assertTrue(store.waiting(owner.id).isEmpty())
            assertEquals(2, store.queue(owner.id).first().count { it.problem != null })
            val version = json(store.home(owner.id)!!).text("ledgerVersion")!!.toLong()
            store.cache(client.fetch(owner.id, Filter(), 2, version))
            drain()
            val all = decode(store.observe(owner.id, "{}").first())
            assertEquals(52, all.total)
            assertEquals("52", all.totals!!.text("count"))
            assertEquals("35101", all.totals!!.text("personalPaise"))
            val selected = Filter("Dinner", startDate = all.cycle.start.toString(), endDate = all.cycle.endInclusive.toString())
            val export = ByteArrayOutputStream()
            client.csv(selected, true, export)
            assertTrue(export.toString("UTF-8").contains("Dinner"))
            assertFalse(export.toString("UTF-8").contains("Queued"))
            assertEquals(52, all.rows.map { it.id }.distinct().size)
            assertNotNull(all.syncedAt)
            val another = dinner.copy(id = UUID.randomUUID().toString(), reference = "BATCH-2000")
            client.send("transactions", another.request())
            assertTrue(runCatching { client.fetch(owner.id, Filter(), 2, version) }.exceptionOrNull() is LedgerChanged)
            drain()
            assertEquals(1, store.lastPage(owner.id, "{}"))
            assertEquals(53, decode(store.observe(owner.id, "{}").first()).total)
            val rentId = client.send("ledger/schedules",
                """{"name":"Rent","amount":18000,"start":"${indianDay()}","months":1}""").text("id")!!
            val bill = client.read("analytics/planning").asJsonObject.reservations().single { it.id == rentId }
            val rent = PaymentInput(UUID.randomUUID().toString(), "Rent", bill.amount, indianDay(), bank,
                null, false, "BANK", null, "RENT-001", emptyList(), scheduleId = rentId)
            val linked = Change(owner.id, rent.id, rent.name, rent.request())
            store.enqueue(linked)
            client.send("transactions", linked.wireBody())
            drain()
            val paid = decode(store.observe(owner.id, "{}").first())
            assertEquals(54, paid.total)
            assertEquals(rentId, paid.rows.single { it.merchant == "Rent" }.remote?.scheduleId)
            assertTrue(paid.planning!!.reservations().none { it.id == rentId })
            assertTrue(client.matchingPayments(bill, indianDay()).isEmpty())
            assertTrue(client.matchingPayments(bill.copy(amount = dinner.amount), indianDay()).any { it.id == row.id })
            assertTrue(client.previousBudgets(paid.cycle.start, 25).isEmpty())
            // A different request with the same bank reference needs review, not endless retries.
            val duplicate = rent.copy(id = UUID.randomUUID().toString())
            val later = dinner.copy(id = UUID.randomUUID().toString(), reference = "BATCH-2001")
            for (item in listOf(duplicate, later)) store.enqueue(Change(owner.id, item.id, item.name, item.request()))
            drain()
            assertTrue(store.waiting(owner.id).isEmpty())
            assertNotNull(store.queue(owner.id).first().single { it.id == duplicate.id }.problem)
            assertEquals(55, decode(store.observe(owner.id, "{}").first()).total)
            client.send("auth/mobile/logout", "{}")
            assertEquals(401, (runCatching { drain() }.exceptionOrNull() as HttpException).code())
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
