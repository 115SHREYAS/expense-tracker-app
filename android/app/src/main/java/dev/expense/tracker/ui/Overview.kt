package dev.expense.tracker.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import dev.expense.tracker.sync.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.Color
import kotlin.math.roundToLong
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.expense.tracker.Dashboard
import dev.expense.tracker.R
import dev.expense.tracker.data.*

@Composable
fun Overview(board: Dashboard, count: Int, shortPage: Boolean, endPadding: Dp, choose: (Period) -> Unit, inbox: () -> Unit,
             connected: ConnectedBook?, row: @Composable (Entry) -> Unit, owner: String? = null, go: (Tab) -> Unit) {
    val context = LocalContext.current
    val prefs = remember(owner) { owner?.let { context.getSharedPreferences("overview", android.content.Context.MODE_PRIVATE) } }
    var hidden by remember(owner) { mutableStateOf(prefs?.getStringSet("$owner:hidden", emptySet()).orEmpty()) }
    var accent by remember(owner) { mutableStateOf(prefs?.getString("$owner:accent", "Orange") ?: "Orange") }
    val dark = colors.background == Color(0xFF131417)
    val color = when (accent) {
        "Teal" -> if (dark) Color(0xFF55D5BD) else Color(0xFF008474)
        "Blue" -> if (dark) Color(0xFF8DB4FF) else Color(0xFF396AD3)
        else -> null
    }
    CompositionLocalProvider(overviewColor provides color) {
        val summary = board.summary
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 16.dp + endPadding)) {
            if (board.period == Period.Month && connected?.planning != null) AllowanceCard(connected, go)
            connected?.let {
                val (from, through) = board.period.range(it.asOf, it.startDay)
                Note((from..through).displayDates())
            }
            Trend(summary, board.period, shortPage, choose, connected?.planning != null)
            Spacer(Modifier.height(18.dp))
            val stats = listOf("Income" to summary.income, "Bank change" to summary.bank, "Owed to you" to summary.owed)
            if (largeText || stats.any { money(it.second).length > 9 }) {
                stats.forEach { (title, value) -> SummaryRow(title, value) }
            } else Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                stats.forEachIndexed { i, (title, value) ->
                    Column(horizontalAlignment = if (i == 2) Alignment.End else Alignment.Start) {
                        Note(title)
                        Spacer(Modifier.height(5.dp))
                        Text(if (privateAmounts.current) "••••" else money(value, i == 1),
                            fontSize = 16.sp, letterSpacing = (-0.45).sp, fontWeight = FontWeight.Medium,
                            color = if (i == 2) colors.primary else colors.onBackground)
                    }
                }
            }
            Spacer(Modifier.height(18.dp))
            DividerLine()
            val due = if (connected == null) Due("Internet due 2 Dec", 89900) else connected.upcoming.firstOrNull()
            if (connected != null && board.period == Period.Month && !privateAmounts.current &&
                "Spending pace" !in hidden && summary.trend.any { it != 0L }) {
                Section("Spending pace")
                val series = summary.trend
                SummaryRow("Daily average including today", (summary.spending.toDouble() / series.size).roundToLong())
                val peak = series.indices.maxBy { series[it] }
                val positive = series.sumOf { it.coerceAtLeast(0L) }
                if (series.size >= 7 && positive > 0 && series[peak] * series.size >= 2 * positive) {
                    SummaryRow(connected.cycle.start.plusDays(peak.toLong()).displayDate(), series[peak])
                    Note("At least twice the daily average, counting negative days as zero.")
                }
                DividerLine()
            }
            if (due != null && "Upcoming bills" !in hidden) {
                Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable { go(Tab.Plan) },
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Glyph(R.drawable.ic_calendar_days, size = 16)
                    Text(due.title, Modifier.weight(1f))
                    Amount(due.amount)
                    Glyph(R.drawable.ic_arrow_right, "View plan", 16)
                }
                DividerLine()
            }
            Spacer(Modifier.height(6.dp))
            if ("Recent" !in hidden) {
                Section("Recent") {
                    if (count > 0) InboxLink(count, inbox)
                }
                if (summary.recent.isEmpty()) Empty("No transactions", "Choose another period or add a transaction.")
                summary.recent.forEach { key(it.id) { row(it) } }
                Link("View all", Modifier.semantics { contentDescription = "View all activity" }) { go(Tab.Activity) }
            } else if (count > 0) InboxLink(count, inbox)
            if (summary.byCategory.isNotEmpty() && "Categories" !in hidden) {
                Section("By category")
                val peak = summary.byCategory.values.maxOf { kotlin.math.abs(it) }.coerceAtLeast(1)
                summary.byCategory.forEach { (name, amount) ->
                    SummaryRow(name, amount)
                    if (!privateAmounts.current) LinearProgressIndicator(
                        progress = { kotlin.math.abs(amount.toFloat()) / peak },
                        modifier = Modifier.fillMaxWidth().height(5.dp),
                        color = if (amount < 0) colors.primary else chartColor, trackColor = colors.outlineVariant,
                        gapSize = 0.dp, drawStopIndicator = {})
                }
                Spacer(Modifier.height(12.dp))
            }
            if (connected == null || (connected.budgets.isNotEmpty() && "Budgets" !in hidden)) {
                Section(if (connected == null) "Budgets" else "This cycle’s budgets") { Link("Plan") { go(Tab.Plan) } }
                if (connected != null) Note(connected.cycle.displayDates())
                BudgetRows(summary, connected)
            }
            if (prefs != null) {
                var editing by remember { mutableStateOf(false) }
                Link(if (editing) "Done" else "Customise overview") { editing = !editing }
                if (editing) {
                    Note("Saved on this device. Hidden bills still count towards safe to spend.")
                    Section("Chart colour")
                    Picker(accent, listOf("Orange", "Teal", "Blue")) {
                        accent = it
                        prefs.edit().putString("$owner:accent", it).apply()
                    }
                    for (title in listOf("Spending pace", "Upcoming bills", "Recent", "Categories", "Budgets")) {
                        Section(title) {
                            Switch(title !in hidden, { show ->
                                hidden = if (show) hidden - title else hidden + title
                                prefs.edit().putStringSet("$owner:hidden", hidden).apply()
                            }, Modifier.semantics { contentDescription = title })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Trend(summary: Summary, period: Period, shortPage: Boolean, choose: (Period) -> Unit, cycles: Boolean) {
    fun Period.title() = when {
        cycles && this == Period.Month -> "This cycle"
        cycles && this == Period.Previous -> "Previous cycle"
        else -> label
    }
    var bars by rememberSaveable { mutableStateOf(cycles) }
    var menu by remember { mutableStateOf(false) }
    val hidden = privateAmounts.current
    val label = if (period == Period.Year) "Monthly spending" else "Daily spending"
    val title = if (hidden) "••••" else money(summary.spending)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("My spending", Modifier.weight(1f), color = colors.onSurfaceVariant)
        Box {
            Row(Modifier.heightIn(min = 48.dp).testTag("period").clickable(role = Role.Button) { menu = true },
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(period.title(), fontWeight = FontWeight.Medium)
                Glyph(R.drawable.ic_chevron_down, "Change period or chart", 16)
            }
            DropdownMenu(menu, { menu = false }, containerColor = colors.surface) {
                Period.entries.forEach { option ->
                    DropdownMenuItem(text = { Text(option.title()) }, onClick = { menu = false; choose(option) })
                }
                DividerLine()
                DropdownMenuItem(text = { Text(if (bars) "Show line chart" else "Show bar chart") },
                    onClick = { bars = !bars; menu = false })
            }
        }
    }
    val totalSize = when {
        title.length > 15 -> 21
        title.length > 11 && largeText -> 26
        title.length > 11 -> 30
        else -> 36
    }
    Text(title, Modifier.testTag("spending"), fontSize = totalSize.sp, lineHeight = (totalSize + 7).sp,
        letterSpacing = (-1.6).sp, fontWeight = FontWeight.SemiBold)
    // Three-button system navigation can take 48 dp on a compact phone.
    val plotHeight = if (shortPage) 76.dp else 94.dp
    if (hidden || summary.trend.all { it == 0L }) {
        Box(Modifier.fillMaxWidth().height(plotHeight + 21.dp), contentAlignment = Alignment.Center) {
            Note(if (hidden) "Amounts hidden" else "No expenses in this period.")
        }
        return
    }
    val line = chartColor
    val divider = colors.outlineVariant
    val points = summary.trend
    val min = minOf(0L, points.min())
    val max = maxOf(0L, points.max())
    Canvas(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 8.dp).height(plotHeight)
        .semantics { contentDescription = "$label. Highest ${money(max)}" }) {
        val step = size.width / if (bars || points.size == 1) points.size else points.lastIndex
        fun y(value: Long) = size.height * (max - value) / (max - min)
        repeat(4) {
            val y = size.height * it / 3f
            drawLine(divider, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        }
        if (bars || points.size == 1) {
            val zero = y(0)
            points.forEachIndexed { i, value ->
                drawRect(line, Offset((i + .15f) * step, minOf(y(value), zero)),
                    Size(step * .7f, kotlin.math.abs(y(value) - zero)))
            }
        } else {
            val path = Path().apply {
                moveTo(0f, y(points.first()))
                for (i in 1..points.lastIndex) lineTo(step * i, y(points[i]))
            }
            drawPath(path, line, style = Stroke(2.5.dp.toPx()))
            path.lineTo(size.width, y(0))
            path.lineTo(0f, y(0))
            path.close()
            drawPath(path, Brush.verticalGradient(listOf(line.copy(alpha = .32f), line.copy(alpha = .01f))))
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        summary.ticks.filterIndexed { index, _ -> !largeText || index == 0 || index == summary.ticks.lastIndex }.forEach { Note(it) }
    }
}

@Composable
fun BudgetRows(summary: Summary, connected: ConnectedBook? = null) {
    val items = connected?.budgets ?: budgets.map { (name, limit) -> Budget(name, summary.byCategory[name] ?: 0, limit) }
    items.forEach { BudgetLine(it) }
}

@Composable
fun BudgetLine(budget: Budget, goal: Boolean = false) {
        val (name, spent, limit) = budget
        Column(Modifier.padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (largeText || money(spent).length + money(limit).length > 21) {
                Text(name, fontWeight = FontWeight.Medium)
                SummaryRow(if (goal) "Saved" else "Spent", spent)
                SummaryRow(if (goal) "Target" else "Limit", limit)
            } else Row(verticalAlignment = Alignment.CenterVertically) {
                Text(name, Modifier.weight(1f), fontWeight = FontWeight.Medium)
                Amount(spent, size = 13)
                Note(" of ")
                Amount(limit, size = 13)
            }
            if (!privateAmounts.current) {
                LinearProgressIndicator(progress = { (spent.toFloat() / limit).coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth().height(6.dp), color = if (spent > limit) colors.error else chartColor,
                    trackColor = colors.outlineVariant, gapSize = 0.dp, drawStopIndicator = {})
            }
        }
}

@Composable
fun SummaryRow(name: String, value: Long) {
    if (largeText || money(value).length > 14) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(vertical = 6.dp)) {
            Text(name)
            Amount(value, modifier = Modifier.align(Alignment.End))
        }
        return
    }
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween) {
        Text(name, Modifier.weight(1f, fill = false))
        Amount(value, modifier = Modifier.weight(1f, fill = false))
    }
}
