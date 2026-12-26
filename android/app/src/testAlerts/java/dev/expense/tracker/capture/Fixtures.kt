package dev.expense.tracker.capture

import dev.expense.tracker.data.today

enum class Fixture(val source: String, val text: String, val sms: Boolean = false) {
    Dinner("Samsung Pay", "Paid ₹600 to Kaveri Restaurant via UPI A/c XX4321 Ref DEMO-001"),
    Bank("HDFC", "A/c XX4321 debited INR 600.00 at Kaveri Restaurant via UPI Ref DEMO-001"),
    Sms("HDFC", "INR 600 debited A/c XX4321 at Kaveri Restaurant via UPI Ref DEMO-001", true),
    Repayment("Google Pay", "Received ₹100 from Asha via UPI A/c XX4321 Ref DEMO-002"),
    Tap("Samsung Wallet", "Spent Rs. 729.50 at City Books via contactless card XX9012 Ref 00075918"),
    Card("SBI", "Card XX9012 debited INR 729.50 at City Books Ref 00075918"),
    Grocery("PhonePe", "Paid ₹415 to Fresh Basket via UPI A/c XX7890 UTR 000000123456"),
    Train("Paytm", "Sent Rs. 225 to City Metro via UPI A/c XX4321 RRN 000000123457"),
    Tea("BHIM", "Paid INR 75 to Chai House via UPI A/c XX4321 Ref 000000123458"),
    Incomplete("Samsung Wallet", "Paid ₹600 to Kaveri Restaurant"),
    Failed("HDFC", "Failed to pay INR 600 to Kaveri Restaurant via UPI Ref DEMO-001");

    fun parse(): Draft? {
        val draft = AlertParser.parse(name, source, text, sms) ?: return null
        // Match the two dates in frontend/public/upi.csv.
        return when (this) {
            Dinner, Bank, Sms -> draft.copy(date = today.minusDays(1))
            else -> draft
        }
    }
}
