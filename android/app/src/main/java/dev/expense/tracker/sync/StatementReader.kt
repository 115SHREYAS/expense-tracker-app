package dev.expense.tracker.sync

import android.annotation.SuppressLint
import android.content.Context
import android.util.Base64
import android.webkit.*
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import kotlinx.coroutines.*
import java.io.InputStream
import kotlin.coroutines.resume

private const val limit = 10 * 1024 * 1024

// Coalesce short reads from document providers before crossing the WebView boundary.
internal fun InputStream.readNBytesCompat(buffer: ByteArray): Int {
    var used = 0
    while (used < buffer.size) {
        val n = read(buffer, used, buffer.size - used)
        if (n < 0) break
        require(n > 0)
        used += n
    }
    return if (used == 0) -1 else used
}

private suspend fun WebView.eval(script: String): String = suspendCancellableCoroutine { continuation ->
    evaluateJavascript(script) { result -> continuation.resume(result ?: "null") }
}

// Run the packaged web parser in a disposable, offline, opaque-origin worker.
// No file URLs, navigation, network, JavaScript interfaces, credentials or Web storage.
@SuppressLint("SetJavaScriptEnabled")
suspend fun parseStatement(context: Context, source: String, password: String, open: () -> InputStream): List<JsonObject> =
    withContext(Dispatchers.IO) {
        require(source in listOf("UPI", "CARD", "SBI", "HDFC"))
        val chunks = try {
            open().use { stream ->
                val buffer = ByteArray(96 * 1024)
                val parts = mutableListOf<String>()
                var total = 0
                while (true) {
                    ensureActive()
                    val n = stream.readNBytesCompat(buffer)
                    if (n == -1) break
                    total += n
                    require(total <= limit) { "Choose a statement up to 10 MB." }
                    parts.add(Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP))
                }
                require(total > 0) { "This file is empty." }
                parts
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            throw IllegalArgumentException("Choose a readable, non-empty statement up to 10 MB.")
        }
        val bundle = context.assets.open("statement.js").use { Base64.encodeToString(it.readBytes(), Base64.NO_WRAP) }
        val secret = Base64.encodeToString(password.toByteArray(), Base64.NO_WRAP)
        val output = withTimeoutOrNull(60_000) {
            withContext(Dispatchers.Main) {
                val view = WebView(context.applicationContext)
                try {
                    val loaded = CompletableDeferred<Unit>()
                    view.settings.apply {
                        blockNetworkLoads = true
                        allowFileAccess = false
                        allowContentAccess = false
                        cacheMode = WebSettings.LOAD_NO_CACHE
                        javaScriptEnabled = true
                    }
                    view.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest) = true
                        override fun onPageFinished(v: WebView, url: String?) { loaded.complete(Unit) }
                        override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                            loaded.completeExceptionally(IllegalArgumentException("Could not open the statement."))
                            return true
                        }
                    }
                    view.loadData("""<meta http-equiv="Content-Security-Policy" content="default-src 'none'; worker-src blob:">""",
                        "text/html", "utf-8")
                    loaded.await()
                    val started = view.eval("""
                        window.bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
                        window.parts = [];
                        window.result = null;
                        window.worker = new Worker(URL.createObjectURL(new Blob([bytes('$bundle')],{type:'text/javascript'})));
                        worker.onmessage = e => { result = JSON.stringify(e.data); worker.terminate() };
                        worker.onerror = () => { result = '{"error":"Could not start the statement reader."}' };
                        true
                    """)
                    require(started == "true") { "Could not start the statement reader." }
                    for (part in chunks) view.eval("parts.push(bytes('$part'))")
                    view.eval("""
                        worker.postMessage({file:new Blob(parts), source:'$source',
                            password:new TextDecoder().decode(bytes('$secret'))}); parts = []
                    """)
                    while (view.eval("result !== null") != "true") delay(100)
                    view.eval("result")
                } finally { view.destroy() }
            }
        } ?: throw IllegalArgumentException("Reading took too long. Try a shorter statement.")
        val parsed = json(JsonParser.parseString(output).asString)
        if (parsed.text("error") != null) throw IllegalArgumentException("Check the statement format and password.")
        parsed.list("rows").also { require(it.size in 1..5000) }
    }

data class Preview(val batch: String, val total: Int, val imported: Int, val duplicates: Int, val review: Int,
                   val possible: Int, val sample: List<JsonObject>, val range: JsonObject?)

suspend fun WorkerApi.preview(source: String, account: String, rows: List<JsonObject>): Preview {
    val batch = send("imports", mapOf("source" to source, "accountId" to account, "total" to rows.size).encode()).text("batch")!!
    var imported = 0
    var duplicates = 0
    var review = 0
    var possible = 0
    val sample = mutableListOf<JsonObject>()
    var range: JsonObject? = null
    for (offset in rows.indices step 50) {
        val page = rows.subList(offset, minOf(offset + 50, rows.size))
        val result = send("imports/$batch/rows", mapOf("offset" to offset, "rows" to page).encode())
        imported += result.get("imported").asInt
        duplicates += result.get("duplicates").asInt
        review += result.get("review").asInt
        possible += result.get("possible").asInt
        sample.addAll(result.list("sample").take(8 - sample.size))
        range = result.get("range")?.takeIf { it.isJsonObject }?.asJsonObject
    }
    return Preview(batch, rows.size, imported, duplicates, review, possible, sample, range)
}

suspend fun WorkerApi.csv(filter: Filter, personal: Boolean, output: java.io.OutputStream) {
    val params = filter.params.toMutableMap()
    if (personal) params["basis"] = "personal"
    while (true) {
        val response = export(params)
        if (!response.isSuccessful) throw retrofit2.HttpException(response)
        requireNotNull(response.body()).use { it.byteStream().copyTo(output) }
        params["offset"] = response.headers()["X-Next-Offset"] ?: return
        params["version"] = requireNotNull(response.headers()["X-Ledger-Version"])
    }
}
