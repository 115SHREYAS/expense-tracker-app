package dev.expense.tracker.data

import dev.expense.tracker.capture.Draft

private val shops = listOf(
    "Filter Coffee House" to "Food & dining",
    "Fresh Basket" to "Groceries",
    "Metro recharge" to "Transport",
    "Riverside Kitchen" to "Food & dining",
    "Paper & Ink" to "Shopping",
    "Indiranagar Farmers’ Cooperative and Organic Market" to "Groceries",
    "Auto ride" to "Transport",
    "Lunch club" to "Food & dining",
)

object Samples {
    fun entries(large: Boolean): List<Entry> = buildList {
        val prices = listOf(18000L, 125050L, 50000L, 148000L, 59900L, 84550L, 16200L, 46000L)
        val daysAgo = listOf(0L, 1L, 1L, 3L, 6L, 8L, 9L, 10L, 13L, 15L, 17L, 19L, 22L, 23L, 25L, 28L, 31L, 34L, 37L)
        for (i in 0 until if (large) 9999 else daysAgo.size) {
            val (name, category) = shops[i % shops.size]
            val days = daysAgo.getOrNull(i) ?: (38L + (i - daysAgo.size) / 25)
            add(Entry("sample-$i", name, prices[i % prices.size], category, split = i == 3,
                date = today.minusDays(days), app = "Google Pay"))
        }
        add(Entry("salary", "Studio payroll", 6850000, "Salary", Kind.Income, method = Method.Transfer,
            date = today.withDayOfMonth(1)))
        sortByDescending { it.date }
    }

    fun inbox(large: Boolean) = List(if (large) 250 else 1) { i ->
        Draft("sample-draft-$i", shops[(i + 4) % shops.size].first, 32900L + i, false, Account.Savings,
            Method.UPI, "PhonePe", "SAMPLE-${1000 + i}", setOf("PhonePe"))
    }
}
