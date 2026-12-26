package dev.expense.tracker.sync

import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile
import java.nio.channels.Channels
import kotlinx.coroutines.*
import okhttp3.ResponseBody
import retrofit2.Response

suspend fun WorkerApi.csv(filter: Filter, personal: Boolean, output: OutputStream) =
    writeCsvPages(filter, personal, output, ::export)

internal suspend fun writeCsvPages(
    filter: Filter, personal: Boolean, output: OutputStream,
    fetch: suspend (Map<String, String>) -> Response<ResponseBody>,
) {
    var params = if (personal) filter.params + ("basis" to "personal") else filter.params
    while (true) {
        currentCoroutineContext().ensureActive()
        val response = fetch(params)
        if (!response.isSuccessful) throw retrofit2.HttpException(response)
        checkNotNull(response.body()).use { body ->
            val version = response.headers()["X-Ledger-Version"]
            check(version != null && version.toLongOrNull() != null)
            check(params["version"] == null || version == params["version"])
            body.byteStream().copyTo(output)
            val next = response.headers()["X-Next-Offset"] ?: return
            check(next.toLong() > (params["offset"]?.toLong() ?: 0L))
            params = params + mapOf("version" to version, "offset" to next)
        }
    }
}

// Complete the version-checked export in an unlinked file before opening (and
// potentially truncating) the chosen document. Only the spool owns its channel.
internal suspend fun exportDocument(
    cache: () -> File, active: () -> Boolean, prepare: suspend (OutputStream) -> Unit,
    destination: () -> OutputStream?,
) = withContext(Dispatchers.IO) {
    val temp = File.createTempFile("export-", ".csv", cache())
    try {
        RandomAccessFile(temp, "rw").use { spool ->
            check(temp.delete())
            prepare(Channels.newOutputStream(spool.channel))
            spool.seek(0)
            ensureActive()
            check(active())
            try {
                checkNotNull(destination()).use { out ->
                    val buffer = ByteArray(32768)
                    while (true) {
                        ensureActive()
                        check(active())
                        val size = spool.read(buffer)
                        if (size < 0) break
                        out.write(buffer, 0, size)
                    }
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { error("Could not complete export.") }
        }
    } finally { if (temp.exists()) temp.delete() }
}
