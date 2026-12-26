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
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                withTimeout(8000) {
                    val user = mobile.captureUser() ?: return@withTimeout
                    val parts = Sms.Intents.getMessagesFromIntent(intent) ?: return@withTimeout
                    if (parts.size !in 1..12) return@withTimeout
                    val address = parts.first().originatingAddress ?: return@withTimeout
                    val bank = BankSms.source(address) ?: return@withTimeout
                    if (parts.any { it.originatingAddress != address }) return@withTimeout
                    mobile.capture(user, bank, true) {
                        if (!context.canReceiveSms()) return@capture null
                        val body = parts.map { it.messageBody ?: return@capture null }.joinToString("")
                        BankSms.parse(bank, body, received)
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
