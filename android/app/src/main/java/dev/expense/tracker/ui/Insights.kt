package dev.expense.tracker.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import dev.expense.tracker.data.paise
import dev.expense.tracker.sync.*
import kotlinx.coroutines.delay

@Composable
internal fun Insights(desk: Desk) {
    val book = desk.book
    val now by produceState(indiaNow()) {
        while (true) { delay(60_000); value = indiaNow() }
    }
    Link("Reminders and digest") { desk.open(Alerts()) }
    if (!privateAmounts.current) {
        val alerts by produceState(emptyList<Reminder>(), book, now) {
            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { book.remindersAt(now) }
        }
        alerts.forEach { SummaryRow(it.title, it.amount) }
        if (alerts.isNotEmpty()) Note("Last synced ledger · ${book.asOf} · IST")
        if (book.inbox.reminders.digest >= 0 && book.daily == null) Note("Choose This month on Overview for today's digest.")
        val bills by produceState(emptyList<RepeatBill>(), book.history, book.forecasts) {
            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { repeats(book.history, book.forecasts) }
        }
        bills.take(5).forEach {
            Link("${if (it.fixed) "Possible subscription" else "Recurring payment"} · ${it.name}") {
                desk.open(Recurring(hint = it))
            }
        }
    }
}

@Composable
internal fun ReminderForm(desk: Desk, close: () -> Unit) {
    var config by remember { mutableStateOf(desk.book.inbox.reminders) }
    var amount by remember { mutableStateOf(config.unusual.takeIf { it > 0 }?.rupees().orEmpty()) }
    val hours = remember { (0..23).map { "%02d:00".format(java.util.Locale.ROOT, it) } }
    val budgets = listOf(0, 50, 75, 80, 90, 100)
    val labels = budgets.map { if (it == 0) "Off" else "$it%" }
    Text("Monthly budget warning")
    Picker(labels[budgets.indexOf(config.budget)], labels) { config = config.copy(budget = budgets[labels.indexOf(it)]) }
    Field("amount", "Large payment (₹)", amount, 16) { amount = it }
    Note("Leave blank to turn off large payment alerts.")
    Text("Bills and EMIs")
    val leads = listOf("Off", "On due date", "1 day ahead") + (2..7).map { "$it days ahead" }
    Picker(leads[config.leadDays + 1], leads) { config = config.copy(leadDays = leads.indexOf(it) - 1) }
    Text("Daily spending digest · IST")
    Picker(hours.getOrNull(config.digest) ?: "Off", listOf("Off") + hours) { config = config.copy(digest = hours.indexOf(it)) }
    Note("Plan uses the cached ledger. Large payments use recent Activity. Quiet hours silence background alerts only.")
    if (desk.mobile.personalCapture) {
        Text("Quiet from and until · IST")
        PairRow({ Picker(hours[config.quietStart], hours, it) { h -> config = config.copy(quietStart = hours.indexOf(h)) } },
            { Picker(hours[config.quietEnd], hours, it) { h -> config = config.copy(quietEnd = hours.indexOf(h)) } })
        Note("Optional generic notices contain no amounts. Android may delay delivery. Sign-out stops notices.")
        val context = androidx.compose.ui.platform.LocalContext.current
        var denied by remember { mutableStateOf(false) }
        androidx.lifecycle.compose.LifecycleResumeEffect(desk.user.generation) {
            val manager = context.getSystemService(android.app.NotificationManager::class.java)
            denied = config.notify && (!manager.areNotificationsEnabled() ||
                manager.getNotificationChannel("plan")?.importance == android.app.NotificationManager.IMPORTANCE_NONE)
            onPauseOrDispose {}
        }
        val permission = rememberLauncherForActivityResult(RequestPermission()) {
            config = config.copy(notify = it)
            denied = !it
        }
        if (denied) Note("Android blocked phone notices. Check notification settings or review reminders in Plan.")
        Link(if (config.notify) "Turn off phone notices" else "Allow phone notices") {
            if (!config.notify && Build.VERSION.SDK_INT >= 33) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
            else config = config.copy(notify = !config.notify)
        }
    } else Note("Reminders appear here in Plan.")
    Submit("Save reminders", done = close) {
        val limit = if (amount.isBlank()) 0L else requireNotNull(paise(amount)) { "Check the payment threshold." }
        desk.mobile.setReminders(desk.user, config.copy(unusual = limit))
    }
}
