package dev.expense.tracker

import dev.expense.tracker.capture.imagePayment
import dev.expense.tracker.data.today
import dev.expense.tracker.sync.readNBytesCompat
import org.junit.Assert.*
import org.junit.Test

class ImagePaymentTest {
    @Test fun shortStatementReadsAreCoalescedAndStallsFailClosed() {
        val input = object : java.io.ByteArrayInputStream("00075918".toByteArray()) {
            override fun read(b: ByteArray, off: Int, len: Int) = super.read(b, off, minOf(1, len))
        }
        val buffer = ByteArray(10)
        assertEquals(8, input.readNBytesCompat(buffer))
        assertEquals("00075918", String(buffer, 0, 8))
        assertEquals(-1, input.readNBytesCompat(buffer))
        val stalled = object : java.io.InputStream() {
            override fun read() = -1
            override fun read(b: ByteArray, off: Int, len: Int) = 0
        }
        assertThrows(IllegalArgumentException::class.java) { stalled.readNBytesCompat(buffer) }
    }

    @Test fun totalPayeeDirectionAndReference() {
        fun parse(s: String) = imagePayment(s, today, 1)
        val bill = parse("City Cafe\nTea 22.00\nGrand Total INR 42.07")!!
        assertEquals("City Cafe", bill.merchant)
        assertEquals(4207L, bill.amount)
        val payment = parse("Payment successful\nReceived from Asha\n₹100\nUPI transaction ID 00075919")!!
        assertTrue(payment.credit && payment.review)
        assertEquals("00075919", payment.reference)
        assertEquals("Asha", payment.merchant)
        assertNull(payment.account)
        for (bad in listOf("OTP 111111", "Payment failed", "₹999", "Request", "Pending", "CVV"))
            assertNull(parse("Paid to Cafe\nINR 42\n$bad"))
        assertNull(parse("INR 23.525"))
        assertNull(parse("INR 1\n" + "a".repeat(16000)))
    }
}
