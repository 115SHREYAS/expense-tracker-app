package dev.expense.tracker

import androidx.test.platform.app.InstrumentationRegistry
import dev.expense.tracker.sync.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class StatementReaderTest {
    @Test fun readLocalStatements() = runBlocking {
        val test = InstrumentationRegistry.getInstrumentation()
        suspend fun workbook(filename: String, password: String = "") =
            parseStatement(test.targetContext, if (filename.startsWith("sbi")) "SBI" else "HDFC", password) {
                test.context.assets.open(filename)
            }
        for (format in listOf("UPI", "CARD")) {
            val input = "Date,Description,Amount,Type,Reference,App\n2026-04-01,Dinner,600.01,DEBIT,00075918,Samsung Wallet\n"
            val row = parseStatement(test.targetContext, format, "") { input.byteInputStream() }.single()
            assertEquals("00075918", row.text("reference"))
            assertEquals(60001L, row.pa("amount"))
            assertEquals(if (format == "UPI") "Samsung Wallet" else null, row.text("app"))
        }
        for (ext in listOf("xls", "xlsx")) {
            val rows = workbook("hdfc.$ext")
            assertEquals(2, rows.size)
            assertEquals(60001L, rows.first().pa("amount"))
            assertEquals(50000L, rows.last().pa("balance"))
        }
        assertTrue(runCatching { workbook("sbi.xlsx", "wrong") }.isFailure)
        assertEquals(60001L, workbook("sbi.xlsx", "test-only").single().pa("amount"))
    }
}
