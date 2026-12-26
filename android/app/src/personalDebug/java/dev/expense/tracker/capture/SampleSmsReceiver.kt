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

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Sms.Intents.SMS_RECEIVED_ACTION || ledger.book.value == null) return
        val result = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val message = Sms.Intents.getMessagesFromIntent(intent).singleOrNull() ?: return@launch
                if (message.originatingAddress != "5550" || message.messageBody != Fixture.Sms.text) return@launch
                Fixture.Sms.parse()?.let(ledger::capture)
            } finally {
                result.finish()
            }
        }
    }
}
