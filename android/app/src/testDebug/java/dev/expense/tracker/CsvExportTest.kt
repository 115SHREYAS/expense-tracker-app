package dev.expense.tracker

import dev.expense.tracker.sync.*
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.*
import okhttp3.Headers
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import retrofit2.Response

class CsvExportTest {
    @get:Rule val cache = TemporaryFolder()

    private fun page(text: String, version: String?, next: String? = null) =
        Response.success(text.toResponseBody(), Headers.Builder().apply {
            if (version != null) add("X-Ledger-Version", version)
            if (next != null) add("X-Next-Offset", next)
        }.build())

    @Test fun exportPreservesFiltersAndOpensDestinationOnlyAfterLastPage() = runBlocking {
        val filter = Filter("Cafe", account = "bank")
        val params = filter.params + ("basis" to "personal")
        val out = ByteArrayOutputStream()
        var requests = 0
        exportDocument({ cache.root }, { true }, { spool ->
            writeCsvPages(filter, true, spool) { query ->
                assertTrue(cache.root.list()!!.isEmpty())
                if (requests++ == 0) {
                    assertEquals(params, query)
                    page("Reference,Amount\r\n00075918,42.07", "12", "75")
                } else {
                    assertEquals(params + mapOf("version" to "12", "offset" to "75"), query)
                    page("\r\n00075919,600", "12")
                }
            }
        }) {
            assertEquals(2, requests)
            out
        }
        assertEquals("Reference,Amount\r\n00075918,42.07\r\n00075919,600", out.toString("UTF-8"))
        assertTrue(cache.root.list()!!.isEmpty())
    }

    @Test fun staleOrInvalidContinuationNeverOpensDocument() = runBlocking {
        for (invalid in listOf(page("changed", "13"), page("missing", null), page("stalled", "12", "75"))) {
            var requests = 0
            val result = runCatching {
                exportDocument({ cache.root }, { true }, { spool ->
                    writeCsvPages(Filter(), false, spool) {
                        when (++requests) {
                            1 -> page("first", "12", "75")
                            2 -> invalid
                            else -> throw AssertionError("Repeated continuation")
                        }
                    }
                }) { throw AssertionError("Opened destination") }
            }
            assertTrue(result.exceptionOrNull() is IllegalStateException)
            assertEquals(2, requests)
            assertTrue(cache.root.list()!!.isEmpty())
        }
    }

    @Test fun losingSessionOrCancellingBeforeCopyLeavesDestinationUntouched() = runBlocking {
        for (cancel in listOf(false, true)) {
            val result = runCatching {
                exportDocument({ cache.root }, { cancel }, { spool ->
                    spool.write(42)
                    if (cancel) currentCoroutineContext().cancel()
                }) { throw AssertionError("Opened destination") }
            }
            if (cancel) assertTrue(result.exceptionOrNull() is CancellationException)
            else assertTrue(result.exceptionOrNull() is IllegalStateException)
            assertTrue(cache.root.list()!!.isEmpty())
        }
    }

    @Test fun sessionLossDuringCopyStopsFurtherWritesAndClosesDocument() = runBlocking {
        var closed = false
        val out = object : ByteArrayOutputStream() {
            override fun close() { closed = true }
        }
        val result = runCatching {
            exportDocument({ cache.root }, { out.size() == 0 }, { it.write(ByteArray(100000)) }) { out }
        }
        assertTrue(result.exceptionOrNull() is IllegalStateException)
        assertTrue(out.size() in 1 until 100000)
        assertTrue(closed)
        assertTrue(cache.root.list()!!.isEmpty())
    }
}
