package dev.expense.tracker.sync

import androidx.room.withTransaction
import com.google.gson.JsonObject
import dev.expense.tracker.data.Period
import kotlinx.coroutines.CancellationException
import retrofit2.HttpException

internal suspend fun WorkerApi.fetch(owner: String, filter: Filter, number: Int, version: Long?): Cache {
    val page = read("transactions", filter.params + mapOf("page" to number.toString(), "limit" to "50"))
    page.asJsonObject.requireVersion(version)
    return Cache(owner, filter.key, number, page.toString())
}

// Caller serializes the network and owns the session. A failed refresh never
// acknowledges queued writes until the corresponding snapshot commits to Room.
internal suspend fun syncBatch(
    client: WorkerApi, db: LedgerDatabase, inbox: PhoneInbox, user: Profile,
    period: Period, filter: Filter, flush: Boolean, queueOnly: Boolean, active: () -> Boolean,
) {
    val dao = db.store()
    val accepted = mutableListOf<Change>()
    // One worker drains a burst. Followers check inside the network mutex so a
    // concurrently enqueued change still gets its turn without another full refresh.
    val pending = if (flush) dao.waiting(user.id) else emptyList()
    if (queueOnly && pending.isEmpty()) return
    // Check the bearer owner and server support before releasing offline work.
    suspend fun snapshot() = client.read("auth/me").asJsonObject.snapshotVersion(user.id)
    val before = snapshot()
    for (change in pending) {
        if (!active()) return
        try {
            val result = client.send("transactions", change.wireBody(), change.target)
            if (change.target != null && json(change.body).has("categoryId") && result.text("kind") == "EXPENSE") {
                result.text("description")?.let { name ->
                    // Optional learning must never strand an accepted revision in the queue.
                    try { inbox.update(user) { it.correct(name, result.text("categoryId")) } }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { /* Keystore unavailable. Keep manual edits working. */ }
                }
            }
            accepted.add(change)
        } catch (e: HttpException) {
            if (e.code() !in listOf(400, 404, 409, 422)) throw e
            if (e.code() != 409 && json(change.body).has("captured") && inbox.resolve(user, change, false)) continue
            if (e.code() == 409 && change.target == null) throw e // Concurrent ledger write, safe to retry.
            val problem = if (e.code() == 409) "Changed on the web. Keep the latest version or reopen the payment."
                else e.ledgerMessage()
            dao.update(change.copy(problem = problem))
        }
    }
    val version = if (pending.isEmpty()) before else snapshot()
    val now = indianDay()
    val (first, last) = period.range(now)
    val home = JsonObject().apply {
        addProperty("ledgerVersion", version)
        addProperty("period", period.name)
        addProperty("today", now.toString())
        add("overview", client.read("analytics/overview", mapOf("startDate" to "$first", "endDate" to "$last")))
        add("ledger", client.read("ledger"))
        add("categories", client.read("categories"))
        add("goals", client.read("goals").asJsonObject.get("goals"))
        add("budgets", client.read("budgets", mapOf("year" to "${now.year}", "month" to "${now.monthValue}")))
    }
    val page = client.fetch(user.id, Filter(), 1, version)
    val selected = if (filter.params.isEmpty()) null else client.fetch(user.id, filter, 1, version)
    if (active()) db.withTransaction {
        dao.clear(user.id)
        dao.cache(Cache(user.id, "home", 0, home.toString()), page)
        if (selected != null) dao.cache(selected)
        val captured = accepted.filter { json(it.body).has("captured") }
        if (captured.isNotEmpty()) inbox.confirmAll(user, captured)
        accepted.forEach { dao.remove(it) }
    }
}
