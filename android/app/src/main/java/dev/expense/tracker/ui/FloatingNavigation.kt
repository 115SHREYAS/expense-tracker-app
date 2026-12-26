package dev.expense.tracker.ui

import android.view.HapticFeedbackConstants
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.ui.geometry.*
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.expense.tracker.R

private val dockShape = RoundedCornerShape(26.dp)
private val selectionRadius = 21.dp

@Composable
internal fun FloatingNavigation(active: Tab, showAdd: Boolean, needsAccount: Boolean,
                                add: () -> Unit, select: (Tab) -> Unit) {
    val view = LocalView.current
    // Reserve the space in the layout so even the last payment stays readable and tappable.
    Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(9.dp)) {
        if (showAdd && WindowInsets.ime.getBottom(LocalDensity.current) == 0) {
            val presses = remember { MutableInteractionSource() }
            Surface(onClick = {
                view.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
                add()
            }, modifier = Modifier.size(52.dp).testTag("add").pressScale(presses, .91f),
                shape = panel, color = action, contentColor = actionInk, shadowElevation = 5.dp,
                interactionSource = presses) {
                Box(contentAlignment = Alignment.Center) {
                    Glyph(R.drawable.ic_plus, if (needsAccount) "New account" else "Add transaction", 29)
                }
            }
        }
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
