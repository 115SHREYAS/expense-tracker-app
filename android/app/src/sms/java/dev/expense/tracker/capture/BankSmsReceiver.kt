package dev.expense.tracker.capture

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Telephony.Sms
import dagger.hilt.android.AndroidEntryPoint
import dev.expense.tracker.sync.MobileLedger
import javax.inject.Inject
import kotlinx.coroutines.*

internal fun Context.canReceiveSms() =
    checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED

@AndroidEntryPoint
class BankSmsReceiver : BroadcastReceiver() {
    @Inject lateinit var mobile: MobileLedger

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Sms.Intents.SMS_RECEIVED_ACTION || !context.canReceiveSms()) return
        val received = System.currentTimeMillis()
        val recipient = mobile.smsRecipient()
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                withTimeout(8000) {
                    val deliver = recipient() ?: return@withTimeout
                    val parts = Sms.Intents.getMessagesFromIntent(intent) ?: return@withTimeout
                    if (parts.size !in 1..12) return@withTimeout
                    val address = parts.first().originatingAddress ?: return@withTimeout
                    val bank = BankSms.source(address) ?: return@withTimeout
                    deliver(bank) {
                        // Abort the transaction, including its status, if access was revoked.
                        check(context.canReceiveSms())
                        BankSms.multipart(address, parts.map { it.originatingAddress to it.messageBody }, received)
                    }
                }
            } catch (_: Exception) {
                // Do not log message contents or broadcast extras on failure.
            } finally {
                pending.finish()
            }
        }
    }
}
