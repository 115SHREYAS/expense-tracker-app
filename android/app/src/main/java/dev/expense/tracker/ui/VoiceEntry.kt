package dev.expense.tracker.ui

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import dev.expense.tracker.data.paise
import dev.expense.tracker.sync.rupees

data class SpokenExpense(val amount: Long, val merchant: String)

fun spokenExpense(text: String): SpokenExpense? {
    if (text.length > 160) return null
    val pattern = Regex("""(?i)(?:paid |spent )?(?:₹|inr |rs[.]? ?)?([0-9,]+(?:[.][0-9]{1,2})?)(?: rupees?)? (?:at|to|for) ([\p{L}][\p{L} .&'-]{0,79})""")
    val match = pattern.matchEntire(text.trim()) ?: return null
    val value = paise(match.groupValues[1]) ?: return null
    return SpokenExpense(value, match.groupValues[2].trim())
}

@Composable
internal fun VoiceEntry(apply: (String, String) -> Unit) {
    var prompt by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var hint by remember { mutableStateOf<SpokenExpense?>(null) }
    val voice = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (!prompt) return@rememberLauncherForActivityResult
        val item = if (result.resultCode != Activity.RESULT_OK) null else runCatching {
            result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.let(::spokenExpense)
        }.getOrNull()
        hint = item
        error = if (item == null) "No suggestion. Type the details or try again." else ""
    }
    Link(if (prompt) "Close voice entry" else "Voice entry") { prompt = !prompt; hint = null; error = "" }
    if (prompt) {
        Note("Try “600 rupees at City Cafe”. Android handles speech. We request offline recognition but your speech provider may use its network.")
        Link("Start speaking") {
            hint = null
            error = ""
            try {
                voice.launch(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
                    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1))
            } catch (_: RuntimeException) { error = "Voice unavailable. Type your expense below." }
        }
        if (error.isNotEmpty()) Note(error)
        hint?.let { suggestion ->
            Link("Use ₹${suggestion.amount.rupees()} · ${suggestion.merchant}") {
                apply(suggestion.amount.rupees(), suggestion.merchant)
                hint = null
                prompt = false
            }
        }
    }
}
