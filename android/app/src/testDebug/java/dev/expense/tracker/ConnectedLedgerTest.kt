package dev.expense.tracker

import android.app.Application
import androidx.room.Room
import dev.expense.tracker.data.Period
import dev.expense.tracker.sync.*
import java.time.LocalDate
import java.util.UUID
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

class PaymentTest {
    private val dinner = PaymentInput(UUID.randomUUID().toString(), "Dinner", 60001L,
        LocalDate.parse("2026-12-26"), "bank", null, false, "UPI", "Samsung Wallet", "00075918", listOf("Asha"))

    @Test fun stablePayloadPreservesReferencesAndPaise() {
        val data = json(dinner.request())
        assertEquals(dinner.id, data.text("requestId"))
        assertEquals("00075918", data.text("reference"))
        assertEquals("2026-12-26", data.text("date"))
        assertEquals(60001L, data.pa("amount"))
        assertEquals(30000L, data.getAsJsonObject("action").list("claims").single().pa("amount"))
        assertEquals(dinner.request(), dinner.copy().request())
        assertEquals(12345678L, json("""{"amount":123456.78}""").pa("amount"))
    }

    @Test fun splitRemaindersMatchWebOrderAndBadNamesAreRejected() {
        val three = dinner.copy(amount = 602, people = listOf("Asha", "Dev"))
        assertEquals(listOf("Asha" to 201L, "Dev" to 200L), three.shares())
        for (names in listOf(listOf(" Asha ", "asha"), listOf(""), listOf("Asha", "  "))) {
            assertThrows(IllegalArgumentException::class.java) { dinner.copy(people = names).request() }
        }
        assertThrows(IllegalArgumentException::class.java) { three.copy(amount = 2).request() }
    }

    @Test fun monthBoundariesAndPages() {
        val first = LocalDate.parse("2024-03-01")
        assertEquals(LocalDate.parse("2024-02-29"), Period.Previous.range(first).second)
        val home = Cache("one", "home", 0, """{"period":"Month","today":"2024-03-01",
            "ledger":{"toCollect":300,"claims":[{"person":"Asha","remaining":300,"receivable":true}]},
            "overview":{"summary":{"totalExpense":300.01,"bankChange":-600.01},"days":[{"date":"2024-03-01","amount":300.01}]},
            "budgets":{}}""")
        val filter = Filter(search = "Dinner", kind = "EXPENSE")
        fun page(n: Int) = Cache("one", filter.key, n, """{"totalPages":2,"total":2,"transactions":[
            {"id":"$n","revision":2,"description":"Dinner","kind":"EXPENSE","type":"DEBIT","date":"2024-03-01T00:00:00Z",
            "isSplit":false,"amount":600.01,"personalAmount":300.01,"reference":"0001"}]}""")
        fun decode(vararg pages: Cache) = connectedBook(listOf(home, *pages), emptyList(), filter)!!
        assertEquals(2, decode(page(1)).next)
        val all = decode(page(1), page(2))
        assertNull(all.next)
        assertEquals(listOf("1","2"), all.rows.map { it.id })
        assertEquals("0001", all.rows.first().reference)
        assertEquals(30001L, all.board.summary.trend.single())
        assertEquals(-60001L, all.board.summary.bank)
        assertEquals(30000L, all.people["Asha"])
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34])
class RoomIsolationTest {
    @Test fun queueSurvivesReopenAndOnlyItsOwnerCanReadIt() = runBlocking {
        val context = RuntimeEnvironment.getApplication()
        suspend fun withDatabase(test: suspend (LedgerDatabase) -> Unit) {
            val db = Room.databaseBuilder(context, LedgerDatabase::class.java, "isolation.db").build()
            try { test(db) } finally { db.close() }
        }
        val item = Change("one", "original", "Dinner", """{"requestId":"original"}""")
        withDatabase { db ->
            db.store().enqueue(item)
            db.store().enqueue(item.copy(body = "replacement"))
            db.store().cache(Cache("one", "home", 0, "cached"))
        }
        withDatabase { db ->
            val dao = db.store()
            assertEquals(listOf(item), dao.waiting("one"))
            assertTrue(dao.waiting("two").isEmpty())
            assertTrue(dao.observe("two", "{}").first().isEmpty())
            dao.clear("two")
            assertTrue(dao.observe("one", "{}").first().isNotEmpty())
            dao.update(item.copy(problem = "Stale revision"))
            assertTrue(dao.waiting("one").isEmpty())
            assertEquals("Stale revision", dao.queue("one").first().single().problem)
        }
    }
}

class SyncProtocolTest {
    @Test fun replayUsesOriginalRoomIdAndRevisionWithoutRewritingStoredJson() {
        val change = Change("one", UUID.randomUUID().toString(), "Dinner",
            """{"revision":7,"categoryId":null}""", "payment")
        assertEquals(change.id, json(change.wireBody()).text("requestId"))
        assertEquals("7", json(change.wireBody()).text("revision"))
        assertTrue(json(change.wireBody()).get("categoryId").isJsonNull)
        assertEquals(change.wireBody(), change.copy().wireBody())
        assertEquals(change.body, change.copy(target = null).wireBody())
    }

    @Test fun incompatibleServerWrongOwnerAndMixedSnapshotsFailClosed() {
        val owner = BuildConfig.SERVER + "one"
        val state = json("""{"syncProtocol":1,"user":{"id":"one"},"ledgerVersion":0}""")
        val version = state.snapshotVersion(owner)
        state.requireVersion(version)
        assertThrows(UnsupportedLedger::class.java) { state.snapshotVersion(BuildConfig.SERVER + "other") }
        assertThrows(UnsupportedLedger::class.java) { json("{}").snapshotVersion(owner) }
        assertThrows(LedgerChanged::class.java) { json("{}").requireVersion(version) }
        assertThrows(LedgerChanged::class.java) { state.requireVersion(version + 1) }
        assertThrows(LedgerChanged::class.java) { state.requireVersion(null) }
    }
}

class SalaryCycleTest {
    @Test fun independentlyClampedMonthsAndFilteredCache() {
        val march = LocalDate.parse("2024-03-01")
        assertEquals("2024-02-29..2024-03-30", cycleRange(march, 31).toString())
        assertEquals("2023-02-28..2023-03-30", cycleRange(march.minusYears(1), 31).toString())
        val january = LocalDate.parse("2027-01-03")
        val range = cycleRange(january, 25)
        assertEquals("2026-12-25..2027-01-24", range.toString())
        assertEquals(range.start to january, Period.Month.range(january, 25))
        assertEquals(range.start.minusDays(1), Period.Previous.range(january, 25).second)
        val filter = Filter("Dinner", startDate = range.start.toString(), endDate = range.endInclusive.toString())
        assertEquals("2026-12-25", filter.params["startDate"])
        assertNotEquals(Filter("Dinner").key, filter.key)
        val home = Cache("one", "home", 0, """{"period":"Month","today":"2027-01-03",
          "ledger":{"planning":{"cycle":{"startDay":25}}},"budgets":{},
          "overview":{"summary":{},"days":[{"date":"2026-12-25","amount":300}]}}""")
        val page = Cache("one", filter.key, 1, """{"transactions":[],"total":51,"totalPages":2,
          "totals":{"personalPaise":30000,"grossPaise":60000,"movementPaise":-60000}}""")
        val book = connectedBook(listOf(home, page), emptyList(), filter)!!
        assertEquals(range, book.cycle)
        assertEquals(30000L, book.totals!!.get("personalPaise").asLong)
        assertEquals(2, book.next)
    }
}
