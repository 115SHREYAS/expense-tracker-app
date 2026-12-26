package dev.expense.tracker.sync

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties.*
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.fragment.app.FragmentActivity
import com.google.gson.Gson
import dev.expense.tracker.BuildConfig
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal class Session(
    val owner: String, val email: String, val token: String, val expires: Long,
    val server: String = BuildConfig.SERVER, val generation: String = UUID.randomUUID().toString(),
)

// Only the ciphertext and IV leave Android Keystore's cipher. The password is never persisted.
internal class SessionVault(context: Context) {
    private val prefs = context.getSharedPreferences("mobile-session", Context.MODE_PRIVATE)
    val locked get() = prefs.getBoolean("biometric", false)
    private val store by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }

    fun cipher(encrypt: Boolean, biometric: Boolean, slot: String = "active"): Cipher {
        val alias = if (biometric) "expense-unlock" else "expense-session"
        val key = store.getKey(alias, null) as? SecretKey ?: run {
            check(encrypt)
            val spec = KeyGenParameterSpec.Builder(alias, PURPOSE_ENCRYPT or PURPOSE_DECRYPT)
                .setBlockModes(BLOCK_MODE_GCM).setEncryptionPaddings(ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(biometric).build()
            KeyGenerator.getInstance(KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
        }
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            if (encrypt) init(Cipher.ENCRYPT_MODE, key)
            else init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, decode("$slot.iv")))
        }
    }

    private fun decode(key: String) = Base64.decode(requireNotNull(prefs.getString(key, null)), Base64.NO_WRAP)

    fun save(session: Session, unlocked: Cipher? = null, slot: String = "active") {
        val c = unlocked ?: cipher(true, false)
        c.updateAAD(slot.toByteArray())
        val bytes = c.doFinal(Gson().toJson(session).toByteArray())
        val edit = prefs.edit().putString(slot, Base64.encodeToString(bytes, Base64.NO_WRAP))
            .putString("$slot.iv", Base64.encodeToString(c.iv, Base64.NO_WRAP))
        if (slot == "active") edit.putBoolean("biometric", unlocked != null)
        // A crash cannot restore a signed-out session between writing the
        // revocation and removing the active token.
        if (slot.startsWith("logout-")) edit.remove("active").remove("active.iv").remove("biometric")
        check(edit.commit())
    }

    fun read(unlocked: Cipher? = null, slot: String = "active"): Session? {
        if (!prefs.contains(slot)) return null
        val c = unlocked ?: cipher(false, false, slot)
        c.updateAAD(slot.toByteArray())
        return Gson().fromJson(String(c.doFinal(decode(slot))), Session::class.java)
            .takeIf { it.server == BuildConfig.SERVER && it.expires > System.currentTimeMillis() }
    }

    fun pendingLogouts() = prefs.all.keys.filter { it.startsWith("logout-") && !it.endsWith(".iv") }

    fun clear(slot: String = "active") {
        val edit = prefs.edit().remove(slot).remove("$slot.iv")
        if (slot == "active") edit.remove("biometric")
        check(edit.commit())
    }
}

fun supportsUnlock(context: Context) = BiometricManager.from(context)
    .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

internal suspend fun prompt(activity: FragmentActivity, encrypt: Boolean, cipher: Cipher, result: (Cipher) -> Unit) =
    withContext(Dispatchers.Main) {
        val info = BiometricPrompt.PromptInfo.Builder()
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .setTitle(if (encrypt) "Enable biometric unlock" else "Unlock Expense Tracker")
            .setNegativeButtonText("Cancel").build()
        BiometricPrompt(activity, object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(success: BiometricPrompt.AuthenticationResult) {
                success.cryptoObject?.cipher?.let(result)
            }
        }).authenticate(info, BiometricPrompt.CryptoObject(cipher))
    }
