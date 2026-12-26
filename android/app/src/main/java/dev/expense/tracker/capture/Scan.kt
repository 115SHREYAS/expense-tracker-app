package dev.expense.tracker.capture

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Process
import androidx.core.content.IntentCompat
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import dev.expense.tracker.sync.indianDay
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class SharedFile(val uri: Uri, val image: Boolean)
private val documents = setOf("text/csv", "text/comma-separated-values", "application/csv",
    "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

internal fun Uri.isLocalDocument() = scheme == "content" && !authority.isNullOrBlank() &&
    userInfo == null && '@' !in authority.orEmpty() && fragment == null

fun sharedFile(intent: Intent): SharedFile? = runCatching {
    val mime = intent.type ?: return null
    if (intent.action != Intent.ACTION_SEND || intent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION == 0 ||
        intent.data != null || (!mime.startsWith("image/") && mime !in documents)) return null
    val uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) ?: return null
    intent.clipData?.let { if (it.itemCount != 1 || it.getItemAt(0).uri != uri || it.getItemAt(0).intent != null) return null }
    if (!uri.isLocalDocument()) return null
    SharedFile(uri, mime.startsWith("image/"))
}.getOrNull()

fun Context.openGranted(uri: Uri): java.io.InputStream {
    require(uri.isLocalDocument() &&
        checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED) { "File access expired. Choose the file again." }
    return requireNotNull(contentResolver.openInputStream(uri)) { "Could not read this file." }
}

internal fun decodeImage(input: java.io.InputStream): Bitmap {
    val data = ByteArrayOutputStream()
    val buffer = ByteArray(32768)
    while (true) {
        val size = input.read(buffer)
        if (size < 0) break
        require(size > 0 && size + data.size() <= 10 * 1024 * 1024) { "Choose an image up to 10 MB." }
        data.write(buffer, 0, size)
    }
    val bytes = data.toByteArray()
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    with(options) {
        require(outMimeType in listOf("image/png", "image/jpeg", "image/webp") &&
            outWidth in 1..16000 && outHeight in 1..16000 && outWidth.toLong() * outHeight <= 48000000) {
            "Choose a PNG, JPEG or WebP up to 48 megapixels."
        }
        inJustDecodeBounds = false
        inSampleSize = 1
        while (maxOf(outWidth, outHeight) / inSampleSize > 2400) inSampleSize *= 2
    }
    return requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)) { "Unreadable image." }
}

suspend fun recognize(open: () -> java.io.InputStream): Draft? = withContext(Dispatchers.IO) {
    val bitmap = open().use(::decodeImage)
    val reader = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
        val text = Tasks.await(reader.process(InputImage.fromBitmap(bitmap, 0)), 45, TimeUnit.SECONDS)
        imagePayment(text.text, indianDay(), System.currentTimeMillis())
    } finally { reader.close() }
}
