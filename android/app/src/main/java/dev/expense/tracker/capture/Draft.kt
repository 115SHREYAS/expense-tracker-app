package dev.expense.tracker.capture

import dev.expense.tracker.data.Account
import dev.expense.tracker.data.Method
import dev.expense.tracker.data.today
import java.time.LocalDate

data class PaymentKey(val account: Account, val credit: Boolean, val amount: Long, val reference: String)

data class Draft(
    val id: String,
    val merchant: String,
    val amount: Long,
    val credit: Boolean,
    val account: Account?,
    val method: Method?,
    val app: String?,
    val reference: String?,
    val sources: Set<String>,
    val review: Boolean = false,
    val date: LocalDate = today,
    val hint: String? = account?.digits,
    val receivedAt: Long = 0,
    val suggestion: String? = null,
    // Opaque notification instance identity. Never store the system tag or key.
    val delivery: String? = null,
    val formats: Map<String, String>? = null,
    val conflict: Boolean = false,
) {
    val key get() = if (account != null && reference != null) PaymentKey(account, credit, amount, reference) else null
    fun mayOverlap(other: Draft) = amount == other.amount && credit == other.credit &&
        (account == null || other.account == null || account == other.account) &&
        (reference == null || other.reference == null || reference == other.reference)
}
