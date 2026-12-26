package dev.expense.tracker.ui

import android.view.HapticFeedbackConstants
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.expense.tracker.R
import dev.expense.tracker.data.money

val corner = RoundedCornerShape(14.dp)
val panel = RoundedCornerShape(18.dp)
val largeText: Boolean @Composable get() = LocalDensity.current.fontScale > 1.18f

@Composable
internal fun Modifier.pressScale(source: MutableInteractionSource, down: Float = .97f): Modifier {
    val pressed by source.collectIsPressedAsState()
    val scale = animateFloatAsState(if (pressed) down else 1f,
        if (pressed) tween(75) else spring(dampingRatio = .65f, stiffness = 650f), label = "Press")
    return graphicsLayer {
        scaleX = scale.value
        scaleY = scale.value
    }
}

@Composable
fun Glyph(id: Int, description: String? = null, size: Int = 19) {
    Icon(painterResource(id), description, Modifier.size(size.dp))
}

@Composable
fun DividerLine() = HorizontalDivider(color = colors.outlineVariant)

@Composable
fun Note(value: String, modifier: Modifier = Modifier) {
    Text(value, modifier, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
}

@Composable
fun Amount(value: Long, signed: Boolean = false, modifier: Modifier = Modifier, size: Int = 14) {
    Text(if (privateAmounts.current) "••••" else money(value, signed), modifier,
        fontFamily = mono, fontWeight = FontWeight.Medium, fontSize = size.sp, lineHeight = (size + 6).sp,
        letterSpacing = (-0.45).sp, textAlign = TextAlign.End,
        color = if (signed && value > 0) colors.primary else colors.onBackground)
}

@Composable
fun Action(label: String, modifier: Modifier = Modifier, icon: Int? = null, enabled: Boolean = true, click: () -> Unit) {
    val presses = remember { MutableInteractionSource() }
    Button(click, modifier.heightIn(min = 48.dp).pressScale(presses), shape = panel, enabled = enabled,
        interactionSource = presses,
        colors = ButtonDefaults.buttonColors(containerColor = action, contentColor = actionInk),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp)) {
        if (icon != null) {
            Glyph(icon, size = 16)
            Spacer(Modifier.width(6.dp))
        }
        Text(label, fontSize = 13.sp, textAlign = TextAlign.Center)
    }
}

@Composable
fun Link(label: String, modifier: Modifier = Modifier, click: () -> Unit) {
    val presses = remember { MutableInteractionSource() }
    Box(modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).pressScale(presses, .95f).clip(corner)
        .clickable(interactionSource = presses, indication = ripple(), role = Role.Button, onClick = click)
        .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center) {
        Text(label, color = colors.primary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
    }
}

@Composable
fun Picker(value: String, options: List<String>, modifier: Modifier = Modifier, icon: Int? = null, choose: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    val view = LocalView.current
    val angle = animateFloatAsState(if (expanded) 180f else 0f, tween(180), label = "Picker arrow")
    Box(modifier) {
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(corner).background(colors.surface)
            .border(1.dp, if (expanded) colors.primary else colors.outline, corner)
            .semantics { stateDescription = if (expanded) "Expanded" else "Collapsed" }
            .clickable(role = Role.Button, onClickLabel = "Choose option") { expanded = true }
            .padding(horizontal = 10.dp, vertical = 7.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp), verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) Glyph(icon, size = 16)
            Text(value, Modifier.weight(1f), fontSize = 13.sp, fontWeight = FontWeight.Medium)
            Box(Modifier.graphicsLayer { rotationZ = angle.value }) { Glyph(R.drawable.ic_chevron_down, size = 16) }
        }
        DropdownMenu(expanded, onDismissRequest = { expanded = false }, containerColor = colors.surface) {
            options.forEach {
                DropdownMenuItem(modifier = Modifier.semantics { selected = it == value }, text = { Text(it, color = if (it == value) colors.primary else colors.onSurface) },
                    onClick = {
                        expanded = false
                        if (it != value) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                        choose(it)
                    })
            }
        }
    }
}

@Composable
fun PairRow(first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    if (largeText) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            first(Modifier.fillMaxWidth())
            second(Modifier.fillMaxWidth())
        }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            first(Modifier.weight(1f))
            second(Modifier.weight(1f))
        }
    }
}

@Composable
fun Section(title: String, trailing: @Composable () -> Unit = {}) {
    val heading = Modifier.semantics { heading() }
    if (largeText) {
        Column(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalArrangement = Arrangement.Center) {
            Text(title, heading, style = MaterialTheme.typography.titleMedium)
            trailing()
        }
    } else Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Modifier.weight(1f).then(heading), style = MaterialTheme.typography.titleMedium)
        trailing()
    }
}

@Composable
fun Empty(title: String, text: String) {
    Column(Modifier.fillMaxWidth().padding(vertical = 34.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(painterResource(R.drawable.ic_inbox), null, Modifier.size(30.dp), colors.primary)
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Text(text, color = colors.onSurfaceVariant, textAlign = TextAlign.Center)
    }
}

@Composable
fun TileIcon(id: Int) {
    Box(Modifier.size(35.dp).background(colors.surfaceVariant, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
        Icon(painterResource(id), null, Modifier.size(18.dp), colors.onSurfaceVariant)
    }
}
