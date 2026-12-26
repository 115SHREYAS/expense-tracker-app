package dev.expense.tracker.capture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony.Sms
import dagger.hilt.android.AndroidEntryPoint
import dev.expense.tracker.data.SampleLedger
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

@AndroidEntryPoint
class SampleSmsReceiver : BroadcastReceiver() {
    @Inject lateinit var ledger: SampleLedger
    @Inject lateinit var mobile: dev.expense.tracker.sync.MobileLedger

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Sms.Intents.SMS_RECEIVED_ACTION) return
        val result = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val message = Sms.Intents.getMessagesFromIntent(intent).singleOrNull() ?: return@launch
                val sender = message.originatingAddress ?: return@launch
                if (ledger.book.value != null) {
                    if (sender == "5550" && message.messageBody == Fixture.Sms.text) Fixture.Sms.parse()?.let(ledger::capture)
                    return@launch
                }
                val user = mobile.captureUser() ?: return@launch
                val bank = if (sender == "5550") "HDFC" else bankSender(sender) ?: return@launch
                context.ingest(mobile, user, bank, true, System.currentTimeMillis()) {
                    message.messageBody?.takeIf { sender != "5550" || it == Fixture.Sms.text }
                }
            } catch (_: Exception) {
                // Drop malformed or unavailable broadcasts without logging their contents.
            } finally {
                result.finish()
            }
        }
    }
}
