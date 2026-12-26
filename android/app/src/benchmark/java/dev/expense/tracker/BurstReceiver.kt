package dev.expense.tracker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dagger.hilt.android.AndroidEntryPoint
import dev.expense.tracker.capture.AlertParser
import dev.expense.tracker.data.SampleLedger
import javax.inject.Inject
import kotlinx.coroutines.*

/** Only present in the profileable test APK. Shell can request a fixed workload, never supply data. */
@AndroidEntryPoint
class BurstReceiver : BroadcastReceiver() {
    @Inject lateinit var ledger: SampleLedger

    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                repeat(50) { i ->
                    val body = "Paid INR 600 to Kaveri Restaurant via UPI A/c XX4321 Ref BURST-${1000 + i / 2}"
                    val source = if (i % 2 == 0) "Samsung Pay" else "HDFC"
                    AlertParser.parse("burst-$i", source, body)?.let(ledger::capture)
                    delay(25)
                }
            } finally {
                pending.finish()
            }
        }
    }
}
