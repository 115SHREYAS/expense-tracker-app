package dev.expense.tracker.sync

import com.google.gson.GsonBuilder
import dev.expense.tracker.data.Entry
import dev.expense.tracker.data.paise
import java.text.Normalizer

typealias Fields = Map<String, Any?>
private val encoder = GsonBuilder().serializeNulls().create()
fun Fields.encode(): String = encoder.toJson(this)
fun Entry.edit(fields: Fields) = fields + ("revision" to requireNotNull(remote).revision)
fun personKey(name: String) = Normalizer.normalize(name, Normalizer.Form.NFC).trim()
    .replace(Regex("\\s+"), " ").lowercase()

enum class Division { Equal, Amount, Percentage, Item }
data class Portion(val person: String, val input: String = "")

// The payer keeps the remainder. Percentages are cumulative, like Sharing.tsx.
fun divide(total: Long, mode: Division, rows: List<Portion>): List<Pair<String, Long>> {
    require(total in 1..99_999_999_999_999L && rows.size <= 100)
    val results = linkedMapOf<String, Pair<String, Long>>()
    var points = 0L
    var allocated = 0L
    rows.forEachIndexed { i, row ->
        val name = row.person.trim()
        val key = personKey(name)
        val prior = results[key]
        require(name.length in 1..160 && (prior == null || mode == Division.Item))
        val count = rows.size + 1
        val share = when (mode) {
            Division.Equal -> total / count + if (i + 1 < total % count) 1 else 0
            Division.Percentage -> {
                points += requireNotNull(paise(row.input))
                require(points <= 10000)
                (total * points + 5000) / 10000 - allocated
            }
            else -> requireNotNull(paise(row.input))
        }
        allocated += share
        require(share > 0 && allocated <= total)
        results[key] = (prior?.first ?: name) to ((prior?.second ?: 0L) + share)
    }
    return results.values.toList()
}

fun sharing(kind: String, shares: List<Pair<String, Long>>, reference: String? = null): Fields =
    mapOf("kind" to kind, "externalBill" to reference, "claims" to shares.map { (name, part) ->
        mapOf("person" to name, "amount" to part.rupees())
    })

data class Obligation(val id: String, val person: String, val bill: String, val remaining: Long,
                      val collect: Boolean, val date: String, val receipts: List<Option>,
                      val groupId: String? = null, val billId: String? = null)
data class Settlement(val person: String, val shares: List<Obligation>, val groupName: String? = null) {
    val net = shares.sumOf { if (it.collect) it.remaining else -it.remaining }
    // Offset opposing balances first, then settle the oldest bills up to the actual receipt.
    fun action(amount: Long): Fields {
        require(amount in 1..kotlin.math.abs(net))
        val offset = shares.filter { it.collect != (net > 0) }.sumOf { it.remaining }
        var receive = offset + if (net > 0) amount else 0
        var pay = offset + if (net < 0) amount else 0
        val lines = shares.mapNotNull {
            val part = minOf(it.remaining, if (it.collect) receive else pay)
            if (part == 0L) return@mapNotNull null
            if (it.collect) receive -= part else pay -= part
            mapOf("claimId" to it.id, "amount" to part.rupees())
        }
        require(lines.size in 1..100 && receive == 0L && pay == 0L)
        return mapOf("kind" to "SETTLEMENT", "allocations" to lines)
    }
}

data class Statement(val closing: String, val due: String, val total: Long, val minimum: Long,
                     val paid: Long, val remaining: Long, val outstanding: Long)
data class BankRange(val source: String, val first: String, val last: String, val opening: Long, val close: Long)
data class Verified(val date: String, val balance: Long, val stale: Boolean)
data class Forecast(val choice: Option, val start: String, val months: Int?, val amount: Long, val next: String?)
data class Goal(val choice: Option, val saved: Long, val target: Long, val date: String?, val color: String)
