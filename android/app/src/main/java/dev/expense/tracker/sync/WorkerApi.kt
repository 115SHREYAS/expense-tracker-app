package dev.expense.tracker.sync

import com.google.gson.*
import dev.expense.tracker.BuildConfig
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import retrofit2.Retrofit
import retrofit2.http.*
import java.io.IOException
import java.math.BigDecimal
import java.time.LocalDate
import java.time.ZoneId

interface WorkerApi {
    @GET("{path}")
    suspend fun get(@Path(value = "path", encoded = true) path: String, @QueryMap query: Map<String, String>): ResponseBody

    @POST("{path}")
    suspend fun post(@Path(value = "path", encoded = true) path: String, @Body body: RequestBody): retrofit2.Response<ResponseBody>

    @PUT("{path}")
    suspend fun put(@Path(value = "path", encoded = true) path: String, @Body body: RequestBody): retrofit2.Response<ResponseBody>

    @HTTP(method = "DELETE", path = "{path}", hasBody = true)
    suspend fun remove(@Path(value = "path", encoded = true) path: String, @Body body: RequestBody): retrofit2.Response<ResponseBody>

    @GET("transactions/export")
    suspend fun export(@QueryMap query: Map<String, String>): retrofit2.Response<ResponseBody>

    @PATCH("transactions/{id}")
    suspend fun patch(@Path("id") id: String, @Body body: RequestBody): retrofit2.Response<ResponseBody>
}

private val http by lazy {
    OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(25, java.util.concurrent.TimeUnit.SECONDS).build()
}

fun api(token: String? = null): WorkerApi {
    val client = http.newBuilder().addInterceptor { chain ->
        val builder = chain.request().newBuilder().header("X-Expense-Client", "android")
        if (token != null) builder.header("Authorization", "Bearer $token")
        chain.proceed(builder.build())
    }.build()
    return Retrofit.Builder().baseUrl(BuildConfig.SERVER + "api/").client(client).build().create(WorkerApi::class.java)
}

internal class LedgerChanged : IOException()
internal class UnsupportedLedger : IOException()

internal fun JsonObject.snapshotVersion(owner: String): Long {
    if (text("syncProtocol") != "1" || BuildConfig.SERVER + getAsJsonObject("user")?.text("id") != owner)
        throw UnsupportedLedger()
    return text("ledgerVersion")?.toLongOrNull()?.takeIf { it >= 0 } ?: throw UnsupportedLedger()
}

internal fun JsonObject.requireVersion(expected: Long?) {
    if (expected == null || text("ledgerVersion")?.toLongOrNull() != expected) throw LedgerChanged()
}

fun String.jsonBody() = toRequestBody("application/json".toMediaType())
fun json(source: String): JsonObject = JsonParser.parseString(source).asJsonObject
fun JsonObject.text(key: String) = get(key)?.takeUnless { it.isJsonNull }?.asString
fun JsonObject.list(key: String) = getAsJsonArray(key)?.map { it.asJsonObject }.orEmpty()
fun JsonObject.pa(key: String) = text(key)?.toBigDecimal()?.movePointRight(2)?.longValueExact() ?: 0L
fun Long.rupees(): String = BigDecimal.valueOf(this, 2).toPlainString()
fun indianDay(): LocalDate = LocalDate.now(ZoneId.of("Asia/Kolkata"))

suspend fun WorkerApi.read(path: String, query: Map<String, String> = emptyMap()): JsonElement =
    get(path, query).use { JsonParser.parseReader(it.charStream()) }

suspend fun WorkerApi.send(path: String, body: String, edit: String? = null): JsonObject {
    val response = if (edit != null) patch(edit, body.jsonBody()) else post(path, body.jsonBody())
    return response.result()
}

fun retrofit2.Response<ResponseBody>.result(): JsonObject {
    val response = this
    if (!response.isSuccessful) throw retrofit2.HttpException(response)
    return response.body()?.use { json(it.string()) } ?: if (response.code() == 204) JsonObject()
        else throw IOException("Missing response")
}

data class Filter(val search: String = "", val account: String = "", val category: String = "", val kind: String = "",
                  val startDate: String = "", val endDate: String = "") {
    val params get() = mapOf("search" to search.trim(), "accountId" to account, "category" to category, "kind" to kind,
        "startDate" to startDate, "endDate" to endDate)
        .filterValues { it.isNotBlank() }
    val key get() = Gson().toJson(params)
}

data class PaymentInput(
    val id: String, val name: String, val amount: Long, val date: LocalDate,
    val accountId: String, val categoryId: String?, val income: Boolean,
    val method: String, val app: String?, val reference: String?, val people: List<String>,
    val captured: Boolean = false, val claimId: String? = null, val refundId: String? = null,
    val treatment: Fields? = null, val scheduleId: String? = null, val groupId: String? = null,
) {
    // The web assigns the first spare paise to the payer, then follows participant order.
    fun shares() = people.mapIndexed { index, person ->
        val count = people.size + 1
        person to amount / count + (if (index + 1 < amount % count) 1L else 0L)
    }

    fun request(): String {
        require(!income || (people.isEmpty() && scheduleId == null))
        require(people.size <= 100 && people.all { it.isNotBlank() && it.length <= 160 })
        require(people.distinctBy { java.text.Normalizer.normalize(it, java.text.Normalizer.Form.NFC)
            .trim().replace(Regex("\\s+"), " ").lowercase() }.size == people.size)
        require(amount > people.size && !(captured && treatment != null))
        val claims = shares().map { (person, part) -> mapOf("person" to person.trim(), "amount" to part.rupees()) }
        return Gson().toJson(mapOf(
            "requestId" to id, "date" to date.toString(), "amount" to amount.rupees(),
            "description" to name, "type" to if (income) "CREDIT" else "DEBIT",
            "accountId" to accountId, "categoryId" to categoryId, "paymentMode" to method,
            "app" to app, "reference" to reference, "scheduleId" to scheduleId, "groupId" to groupId,
            "captured" to true.takeIf { captured },
            "action" to (treatment ?: when {
                claimId != null -> mapOf("kind" to "SETTLEMENT", "allocations" to listOf(
                    mapOf("claimId" to claimId, "amount" to amount.rupees())))
                refundId != null -> mapOf("kind" to "REFUND", "linkedId" to refundId)
                income -> mapOf("kind" to "INCOME")
                else -> mapOf("kind" to "EXPENSE", "claims" to claims)
            }),
        ))
    }
}
fun retrofit2.HttpException.ledgerMessage(): String = runCatching {
    response()?.errorBody()?.use { json(it.string()).text("error") }
}.getOrNull() ?: "Couldn’t save. Refresh and check the details."
