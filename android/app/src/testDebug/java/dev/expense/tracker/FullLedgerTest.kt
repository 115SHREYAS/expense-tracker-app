package dev.expense.tracker

import dev.expense.tracker.sync.*
import org.junit.Assert.*
import org.junit.Test

class FullLedgerTest {
    @Test fun customDivisionPreservesPaiseAndGroupsItems() {
        assertEquals(15L, divide(50, Division.Percentage, listOf(Portion("Bea", "29"))).single().second)
        val rows = listOf(Portion("Asha", "33.33"), Portion("Dev", "66.67"))
        assertEquals(listOf("Asha" to 2000L, "Dev" to 4001L), divide(6001, Division.Percentage, rows))
        assertEquals(listOf("Asha" to 3333L, "Dev" to 6667L), divide(10000, Division.Amount, rows))
        val items = rows + Portion("  ASHA ", "0.01")
        assertEquals(3334L, divide(10001, Division.Item, items).first().second)
        for (mode in Division.entries) {
            assertThrows(IllegalArgumentException::class.java) { divide(10000, mode, items) }
        }
        assertEquals(listOf("Asha" to 201L, "Dev" to 200L), divide(602, Division.Equal, rows))
    }

    @Test fun settlementOffsetsBothDirectionsAndPreservesPartialBalance() {
        fun share(id: String, collect: Boolean, amount: Long) =
            Obligation(id, "Dev", "Bill", amount, collect, "", emptyList())
        val group = Settlement("Dev", listOf(share("a", true, 2222), share("b", false, 4555)))
        assertEquals(-2333L, group.net)
        val lines = json(group.action(1).encode()).list("allocations")
        assertEquals(listOf(2222L, 2223L), lines.map { it.pa("amount") })
        assertThrows(IllegalArgumentException::class.java) { group.action(2334) }
    }
}
