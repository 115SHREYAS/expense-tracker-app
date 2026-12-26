package dev.expense.tracker

import dev.expense.tracker.ui.*
import org.junit.Assert.*
import org.junit.Test

class VoiceTest {
    @Test fun explicitAmountAndMerchantOnly() {
        assertEquals(SpokenExpense(60001, "City Cafe"), spokenExpense("Paid ₹600.01 at City Cafe"))
        assertEquals(10000000L, spokenExpense("1,00,000 rupees for dinner")?.amount)
        for (text in listOf("", "100 and 20 at Store", "paid 1.234 at Store", "OTP 123456", "0 at Market", "42 at Shop 2"))
            assertNull(spokenExpense(text))
    }
}
