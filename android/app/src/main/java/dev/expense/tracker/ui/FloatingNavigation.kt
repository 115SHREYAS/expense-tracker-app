package dev.expense.tracker.ui

import android.view.HapticFeedbackConstants
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.expense.tracker.R

private val dockShape = RoundedCornerShape(26.dp)
private val selectionRadius = 21.dp

@Composable
internal fun FloatingAdd(needsAccount: Boolean, add: () -> Unit, modifier: Modifier = Modifier) {
    val view = LocalView.current
    val presses = remember { MutableInteractionSource() }
    // Keep contrast under the label while the edges let the moving list show through.
    val fill = remember {
        Brush.horizontalGradient(
            0f to action.copy(alpha = .74f), .22f to action.copy(alpha = .96f),
            .78f to action.copy(alpha = .96f), 1f to action.copy(alpha = .74f)
        )
    }
    Box(modifier.heightIn(min = 48.dp).testTag("add")
        .clickable(presses, indication = null, role = Role.Button) {
            view.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
            add()
        }, contentAlignment = Alignment.Center) {
        Row(Modifier.pressScale(presses, .95f).shadow(5.dp, corner).background(fill)
            .border(1.dp, Color.White.copy(alpha = .32f), corner).indication(presses, ripple(color = actionInk))
            .padding(horizontal = 16.dp, vertical = 11.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(painterResource(R.drawable.ic_plus), null, Modifier.size(20.dp), tint = actionInk)
            Text(if (needsAccount) "New account" else "Add transaction", color = actionInk,
                fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        }
    }
}

@Composable
internal fun FloatingNavigation(active: Tab, select: (Tab) -> Unit) {
    val view = LocalView.current
    Box(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp),
        contentAlignment = Alignment.Center) {
        Surface(Modifier.widthIn(max = 480.dp).fillMaxWidth().testTag("navigation"),
            shape = dockShape, color = colors.surface, shadowElevation = 7.dp,
            border = BorderStroke(1.dp, colors.outlineVariant)) {
            BoxWithConstraints(Modifier.padding(5.dp)) {
                val labels = !largeText && maxWidth >= 300.dp * LocalDensity.current.fontScale
                val highlight = colors.primaryContainer
                val position = animateFloatAsState(active.ordinal.toFloat(),
                    spring(dampingRatio = .85f, stiffness = 520f), label = "Selected tab")
                // Only invalidate drawing as the highlight moves. The ledger switches immediately.
                Row(Modifier.fillMaxWidth().selectableGroup().drawBehind {
                    val width = size.width / Tab.entries.size
                    val index = position.value.coerceIn(0f, Tab.entries.lastIndex.toFloat())
                    val x = if (layoutDirection == LayoutDirection.Ltr) index else Tab.entries.lastIndex - index
                    drawRoundRect(highlight, Offset(width * x, 0f), Size(width, size.height),
                        CornerRadius(selectionRadius.toPx()))
                }) {
                    Tab.entries.forEach { tab ->
                        val selected = active == tab
                        val tint by animateColorAsState(if (selected) colors.primary else colors.onSurfaceVariant,
                            tween(150), label = "Tab color")
                        val lift = animateFloatAsState(if (selected) 1f else 0f,
                            spring(dampingRatio = .62f, stiffness = 550f), label = "Tab icon")
                        Column(Modifier.weight(1f).height(if (labels) 54.dp else 50.dp)
                            .clip(RoundedCornerShape(selectionRadius)).testTag("tab-${tab.name}")
                            .selectable(selected, role = Role.Tab) {
                                if (!selected) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                                select(tab)
                            }, horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically)) {
                            Icon(painterResource(tab.icon), if (labels) null else tab.name,
                                Modifier.size(21.dp).graphicsLayer {
                                    scaleX = 1f + .1f * lift.value
                                    scaleY = scaleX
                                    translationY = -1.dp.toPx() * lift.value
                                }, tint)
                            if (labels) Text(tab.name, color = tint, fontSize = 12.sp, lineHeight = 16.sp,
                                maxLines = 1, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium)
                        }
                    }
                }
            }
        }
    }
}
