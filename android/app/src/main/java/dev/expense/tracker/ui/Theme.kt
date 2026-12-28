package dev.expense.tracker.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.*
import androidx.compose.ui.unit.sp
import dev.expense.tracker.R

enum class Appearance { System, Light, Dark }

@OptIn(androidx.compose.ui.text.ExperimentalTextApi::class)
private fun face(id: Int) = FontFamily(
    *listOf(400, 500, 600, 700).map { weight ->
        Font(id, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))
    }.toTypedArray()
)

val geist = face(R.font.geist)
val mono = face(R.font.geist_mono)
val action = Color(0xFFFF9148)
val actionInk = Color(0xFF201305)
val colors: ColorScheme @Composable get() = MaterialTheme.colorScheme
val privateAmounts = staticCompositionLocalOf { false }
internal val overviewColor = compositionLocalOf<Color?> { null }
val chartColor: Color @Composable get() = overviewColor.current ?:
    if (colors.background == Color(0xFF131417)) action else Color(0xFFE36314)

private val light = lightColorScheme(
    background = Color(0xFFFAFAFA), surface = Color.White, surfaceVariant = Color(0xFFEFEFF2),
    onBackground = Color(0xFF16171B), onSurface = Color(0xFF16171B), onSurfaceVariant = Color(0xFF5F606B),
    primary = Color(0xFFA74106), primaryContainer = Color(0xFFFFE8D9), outline = Color(0xFFC9C9D0),
    outlineVariant = Color(0xFFDFDFE4), error = Color(0xFFB23C32), surfaceContainer = Color.White,
)
private val dark = darkColorScheme(
    background = Color(0xFF131417), surface = Color(0xFF1B1C20), surfaceVariant = Color(0xFF26272D),
    onBackground = Color(0xFFF7F7F8), onSurface = Color(0xFFF7F7F8), onSurfaceVariant = Color(0xFFA5A5AE),
    primary = Color(0xFFFF9B58), primaryContainer = Color(0xFF39271C), outline = Color(0xFF404148),
    outlineVariant = Color(0xFF303137), error = Color(0xFFFF958B), surfaceContainer = Color(0xFF1B1C20),
)
private val body = TextStyle(fontFamily = geist, fontSize = 14.sp, lineHeight = 20.sp, fontFeatureSettings = "tnum")
private val typography = Typography(
    bodyLarge = body.copy(fontSize = 16.sp, lineHeight = 22.sp),
    bodyMedium = body,
    bodySmall = body.copy(fontSize = 12.sp, lineHeight = 17.sp),
    titleLarge = body.copy(fontWeight = FontWeight.SemiBold, fontSize = 28.sp, lineHeight = 34.sp, letterSpacing = (-1.2).sp),
    titleMedium = body.copy(fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 24.sp, letterSpacing = (-0.6).sp),
    labelLarge = body.copy(fontWeight = FontWeight.SemiBold),
    labelMedium = body.copy(fontWeight = FontWeight.Medium, fontSize = 13.sp),
)

@Composable
fun Appearance.darkMode() = this == Appearance.Dark || this == Appearance.System && isSystemInDarkTheme()

@Composable
fun TrackerTheme(isDark: Boolean, hidden: Boolean = false, content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isDark) dark else light, typography = typography,
        shapes = Shapes(extraSmall = corner, small = corner, medium = panel)) {
        CompositionLocalProvider(
            LocalTextStyle provides body,
            LocalContentColor provides colors.onBackground,
            privateAmounts provides hidden,
            content = content,
        )
    }
}
