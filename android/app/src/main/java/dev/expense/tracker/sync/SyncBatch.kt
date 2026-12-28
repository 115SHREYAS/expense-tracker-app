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
    // Checkpoint long queues before the per-minute Worker limit. A failed
    // request then replays at most one batch, never the entire accepted prefix.
    var first = true
    while (active()) {
        val batch = if (flush) db.store().waiting(user.id, 50) else emptyList()
        if (batch.isEmpty() && (queueOnly || !first)) return
        syncPage(client, db, inbox, user, period, filter, batch, active)
        if (batch.size < 50) return
        first = false
    }
}

private suspend fun syncPage(
    client: WorkerApi, db: LedgerDatabase, inbox: PhoneInbox, user: Profile,
    period: Period, filter: Filter, pending: List<Change>, active: () -> Boolean,
) {
    val dao = db.store()
    val accepted = mutableListOf<Change>()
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
    // Older servers ignore the query and retain their calendar defaults.
    val ledger = client.read("ledger", mapOf("planning" to "1")).asJsonObject
    val plan = ledger.getAsJsonObject("planning")
    val now = plan?.text("asOf")?.let(java.time.LocalDate::parse) ?: indianDay()
    val day = plan?.getAsJsonObject("cycle")?.get("startDay")?.asInt ?: 1
    val budgetStart = cycleStart(now, day)
    val (first, last) = period.range(now, day)
    val home = JsonObject().apply {
        addProperty("ledgerVersion", version)
        addProperty("syncedAt", indiaNow().withSecond(0).withNano(0).toString())
        addProperty("period", period.name)
        addProperty("today", now.toString())
        add("overview", client.read("analytics/overview", mapOf("startDate" to "$first", "endDate" to "$last")))
        add("ledger", ledger)
        add("categories", client.read("categories"))
        add("goals", client.read("goals").asJsonObject.get("goals"))
        add("budgets", client.read("budgets", mapOf("year" to "${budgetStart.year}", "month" to "${budgetStart.monthValue}")))
    }
    val page = client.fetch(user.id, Filter(), 1, version)
    val selected = if (filter.params.isEmpty()) null else client.fetch(user.id, filter, 1, version)
    if (active()) db.withTransaction {
        // Preserve previously loaded pages across an unchanged resume. Never
        // combine two different revisions or keep unversioned pre-upgrade pages.
        val prior = dao.home(user.id)?.let { runCatching { json(it).text("ledgerVersion") }.getOrNull() }
        if (prior != version.toString()) dao.clear(user.id)
        dao.cache(Cache(user.id, "home", 0, home.toString()), page)
        if (selected != null) dao.cache(selected)
        val captured = accepted.filter { json(it.body).has("captured") }
        if (captured.isNotEmpty()) inbox.confirmAll(user, captured)
        accepted.forEach { dao.remove(it) }
    }
}
