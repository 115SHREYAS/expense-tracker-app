package dev.expense.tracker.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import dev.expense.tracker.data.money
import dev.expense.tracker.sync.*

@Composable
internal fun GroupForm(desk: Desk, group: ExpenseGroup?, close: () -> Unit) {
    var name by remember { mutableStateOf(group?.choice?.name.orEmpty()) }
    val members = remember { mutableStateListOf<String>().apply { addAll(group?.members ?: listOf("")) } }
    Note("Private to you. You’re included automatically. Edits apply to future splits.")
    Field("group-name", "Group name", name, 160) { name = it }
    members.forEachIndexed { index, member ->
        Field("member-$index", "Member ${index + 1}", member, 160) { members[index] = it }
        if (desk.book.friends.isNotEmpty()) Picker("Choose friend", desk.book.friends) { members[index] = it }
        Link("Remove member") { members.removeAt(index) }
    }
    if (members.size < 100) Link("Add member") { members.add("") }
    val keys = members.map(::personKey)
    val valid = keys.isNotEmpty() && keys.none { it.isBlank() || it == "you" } && keys.distinct().size == keys.size
    if (!valid) Note("Enter at least one other person and use each name once.")
    val path = "ledger/groups" + (group?.let { "/${it.choice.id}" } ?: "")
    Submit("Save group", name.isNotBlank() && valid, close) {
        desk.write(path, mapOf("name" to name, "members" to members.toList()), group != null)
    }
    if (group != null) {
        var confirm by remember { mutableStateOf(false) }
        if (!confirm) Link("Remove group") { confirm = true }
        else {
            Note("Removing this group keeps all bills and repayments in People.")
            Submit("Confirm removal", done = close) { desk.delete(path) }
        }
    }
}

internal fun upiUri(address: String, person: String, paise: Long): Uri? {
    if (paise <= 0 || !address.trim().matches(Regex("[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}@[a-zA-Z0-9][a-zA-Z0-9.-]{0,63}"))) return null
    return Uri.Builder().scheme("upi").authority("pay").appendQueryParameter("pa", address.trim())
        .appendQueryParameter("pn", person).appendQueryParameter("am", paise.rupees())
        .appendQueryParameter("cu", "INR").build()
}

@Composable
internal fun PaymentHandoff(task: Handoff) {
    val context = LocalContext.current
    val balance = task.balance
    var status by remember { mutableStateOf("") }
    fun copy(value: String) {
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Payment", value))
        status = "Copied"
    }
    if (balance.net > 0) {
        val scope = task.group?.let { " in $it" }.orEmpty()
        val message = "Hi ${balance.person}, could you please send ${money(balance.net)} for our shared expenses$scope? Thanks!"
        Text(message)
        Note("Check the amount before sharing. Nothing is sent automatically.")
        Link("Copy reminder") { copy(message) }
    } else {
        var address by remember { mutableStateOf("") }
        SummaryRow("Pay ${balance.person}", -balance.net)
        Field("upi-id", "Recipient’s UPI ID", address, 193) { address = it; status = "" }
        Note("Verify the recipient and amount in your UPI app. Record the repayment separately after confirming success. This ID isn’t saved.")
        val link = upiUri(address, balance.person, -balance.net)
        if (link == null && address.isNotBlank()) Note("Use a UPI ID in the form name@bank.")
        if (link != null) {
            Link("Open UPI app") {
                try {
                    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_VIEW, link), "Pay via UPI"))
                } catch (_: android.content.ActivityNotFoundException) {
                    status = "No UPI app available. Copy the details to pay manually."
                }
            }
            Link("Copy UPI ID") { copy(address.trim()) }
            Link("Copy amount") { copy((-balance.net).rupees()) }
        }
    }
    if (status.isNotEmpty()) Note(status)
}
