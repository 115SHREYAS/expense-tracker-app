package dev.expense.tracker

import android.content.ClipData
import android.content.Intent
import android.graphics.*
import android.net.Uri
import dev.expense.tracker.capture.*
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ImageReaderTest {
    @Test fun oneGrantedContentStream() {
        val uri = Uri.parse("content://example.test/one")
        val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri)
        assertNull(sharedFile(send))
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        assertEquals(SharedFile(uri, true), sharedFile(send))
        send.type = "text/csv"
        assertEquals(SharedFile(uri, false), sharedFile(send))
        send.clipData = ClipData.newRawUri("", Uri.parse("content://example.test/other"))
        assertNull(sharedFile(send))
        send.clipData = ClipData.newRawUri("", uri).apply { addItem(ClipData.Item(uri)) }
        assertNull(sharedFile(send))
        send.clipData = null
        assertNull(sharedFile(send.putExtra(Intent.EXTRA_STREAM, Uri.parse("content://10%40example.test/one"))))
        assertNull(sharedFile(send.putExtra(Intent.EXTRA_STREAM, Uri.parse("content:///one"))))
        assertNull(sharedFile(send.putExtra(Intent.EXTRA_STREAM, Uri.parse("content://example.test/one#part"))))
        assertNull(sharedFile(send.putExtra(Intent.EXTRA_STREAM, Uri.parse("file:///tmp/x"))))
        assertNull(sharedFile(send.putExtra(Intent.EXTRA_STREAM, Uri.parse("content://10@example.test/one"))))
    }

    @Test fun readBundledModel() = runBlocking {
        suspend fun scan(vararg lines: String): Draft? {
            val image = Bitmap.createBitmap(1200, 500, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(image)
            canvas.drawColor(Color.WHITE)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 58f; color = Color.BLACK }
            lines.forEachIndexed { i, line -> canvas.drawText(line, 70f, 95f + i * 110f, paint) }
            val output = ByteArrayOutputStream()
            image.compress(Bitmap.CompressFormat.PNG, 100, output)
            return recognize { output.toByteArray().inputStream() }
        }
        assertEquals(4207L, scan("City Cafe", "Total INR 42.07")?.amount)
        val screenshot = scan("Paid to City Cafe", "INR 600", "UTR 00075918")
        assertEquals(60000L, screenshot?.amount)
        assertEquals("00075918", screenshot?.reference)
        assertTrue(runCatching { recognize { "invalid".byteInputStream() } }.isFailure)
    }
}
