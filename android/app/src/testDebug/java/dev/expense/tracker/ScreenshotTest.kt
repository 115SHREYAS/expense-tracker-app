package dev.expense.tracker

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import dev.expense.tracker.data.*
import dev.expense.tracker.ui.*
import java.io.File
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Linux and Windows rasterize a few antialiased glyph edges differently. Keep
// flat fills, opacity and layout strict, even when comparing across hosts.
private fun Bitmap.matchesOverview(actual: Bitmap): Boolean {
    if (sameAs(actual)) return true
    if (width != actual.width || height != actual.height) return false
    fun Bitmap.pixels() = IntArray(width * height).also { getPixels(it, 0, width, 0, 0, width, height) }
    val expected = pixels()
    val rendered = actual.pixels()
    var changed = 0
    for (i in expected.indices) {
        val a = expected[i]
        val b = rendered[i]
        if (a == b) continue
        if (++changed > expected.size / 800 || a ushr 24 != b ushr 24) return false
        for (shift in 0..16 step 8) {
            if (kotlin.math.abs((a shr shift and 255) - (b shr shift and 255)) > 4) return false
        }
        val edge = (i % width > 0 && expected[i - 1] != a) ||
            (i % width < width - 1 && expected[i + 1] != a) ||
            (i >= width && expected[i - width] != a) ||
            (i + width < expected.size && expected[i + width] != a)
        if (!edge) return false
    }
    return true
}

@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [34], qualifiers = "w440dp-h960dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ScreenshotTest {
    @get:Rule val compose = createComposeRule()

    @Test fun comparisonRejectsFlatFillOpacityContrastAndWidespreadChanges() {
        val expected = Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888)
        expected.eraseColor(0xffcccccc.toInt())
        for (y in 0 until 40) expected.setPixel(0, y, 0xff111111.toInt())
        val actual = expected.copy(Bitmap.Config.ARGB_8888, true)
        actual.setPixel(1, 0, 0xffc8cccc.toInt())
        assertTrue(expected.matchesOverview(actual))
        actual.setPixel(1, 0, 0xffc7cccc.toInt())
        assertFalse(expected.matchesOverview(actual))
        actual.setPixel(1, 0, 0xfecccccc.toInt())
        assertFalse(expected.matchesOverview(actual))
        actual.setPixel(1, 0, 0xffcccccc.toInt())
        actual.setPixel(2, 0, 0xffcbcccc.toInt())
        assertFalse(expected.matchesOverview(actual))
        actual.setPixel(2, 0, 0xffcccccc.toInt())
        repeat(3) { actual.setPixel(1, it, 0xffcbcccc.toInt()) }
        assertFalse(expected.matchesOverview(actual))
    }

    @Test fun selectedTabHighlightTravelsAcrossTheDock() {
        var tab by mutableStateOf(Tab.Overview)
        lateinit var root: View
        compose.setContent {
            root = LocalView.current
            TrackerTheme(false) { FloatingNavigation(tab) { tab = it } }
        }
        val dock = compose.onNodeWithTag("navigation").fetchSemanticsNode().boundsInRoot
        // Sample the actual highlight, independently of the selected semantics, which change immediately.
        fun highlightCenter(): Double = compose.runOnIdle {
            val image = Bitmap.createBitmap(dock.width.toInt(), dock.height.toInt(), Bitmap.Config.ARGB_8888)
            val canvas = Canvas(image)
            canvas.translate(-dock.left, -dock.top)
            root.draw(canvas)
            val pixels = (0 until image.width).filter { image.getPixel(it, image.height / 2) == 0xffffe8d9.toInt() }
            pixels.average() / image.width
        }
        assertTrue(highlightCenter() < .2)
        compose.mainClock.autoAdvance = false
        try {
            compose.onNodeWithTag("tab-Plan").performClick()
            // On Android the layout pass that subcomposes the dock runs outside the test clock.
            val positions = List(14) {
                compose.mainClock.advanceTimeByFrame()
                compose.waitForIdle()
                highlightCenter()
            }
            compose.mainClock.advanceTimeBy(800)
            compose.onNodeWithTag("tab-Plan").assertIsSelected()
            assertTrue("Expected intermediate highlight, got $positions", positions.any { it in 0.2..0.8 })
            assertTrue(highlightCenter() > .8)
        } finally {
            compose.mainClock.autoAdvance = true
        }
    }

    @Test fun overview() {
        val model = TrackerViewModel(SampleLedger().apply { open() })
        var ime by mutableStateOf(false)
        var systemBars by mutableIntStateOf(0)
        var width by mutableIntStateOf(360)
        var scale by mutableFloatStateOf(1f)
        var dark by mutableStateOf(false)
        lateinit var root: View
        compose.setContent {
            root = LocalView.current
            CompositionLocalProvider(LocalDensity provides Density(1f, scale)) {
                TrackerTheme(dark) {
                    Tracker(model, if (dark) Appearance.Dark else Appearance.Light, {}, {},
                    Modifier.requiredSize(width.dp, ((if (width == 360) 800 else 892) - systemBars - if (ime) 300 else 0).dp).testTag("fixture"))
                }
            }
        }
        compose.waitUntil(15000) { model.dashboard.value != null }
        val mismatches = mutableListOf<String>()
        fun render(page: String, font: Float, keyboard: Boolean = false) {
            for (w in listOf(360, 412)) for (night in listOf(false, true)) {
                compose.runOnIdle { width = w; dark = night; scale = font; ime = keyboard }
                compose.waitForIdle()
                val bounds = compose.onNodeWithTag("fixture").fetchSemanticsNode().boundsInRoot
                // PixelCopy depends on a hardware window. Render the Compose view directly on the host.
                val bitmap = compose.runOnIdle {
                    Bitmap.createBitmap(bounds.width.toInt(), bounds.height.toInt(), Bitmap.Config.ARGB_8888).also {
                        val canvas = Canvas(it)
                        canvas.translate(-bounds.left, -bounds.top)
                        root.draw(canvas)
                    }
                }
                assertEquals(w, bitmap.width)
                assertEquals((if (w == 360) 800 else 892) - systemBars - if (ime) 300 else 0, bitmap.height)
                assertEquals(if (night) 0xff131417.toInt() else 0xfffafafa.toInt(), bitmap.getPixel(2, 2))
                val name = "$page-$w-" + if (night) "dark" else "light"
                val expected = File("src/test/screenshots/$name.png")
                val actual = File("build/screenshots/$name.png")
                actual.parentFile?.mkdirs()
                actual.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
                if (page != "overview") continue
                if (java.lang.Boolean.getBoolean("recordScreenshots")) {
                    expected.parentFile?.mkdirs()
                    actual.copyTo(expected, overwrite = true)
                } else {
                    assertTrue("Missing baseline $name", expected.exists())
                    val golden = BitmapFactory.decodeFile(expected.absolutePath)
                    if (!golden.matchesOverview(bitmap)) mismatches.add(name)
                }
            }
        }
        compose.onNodeWithText("My spending").assertIsDisplayed()
        render("overview", 1f)
        // Leave space for the status bar and three-button navigation on an API 35 phone.
        compose.runOnIdle { systemBars = 72 }
        render("system-bars", 1f)
        compose.runOnIdle { systemBars = 0 }
        model.ledger.post(Entry("long", "The Garden Restaurant and Bakery at Richmond Town", 12345678, categories.first(), split = true))
        compose.waitUntil(5000) { model.dashboard.value!!.summary.recent.first().id == "long" }
        render("large", 1.4f)
        compose.onNodeWithTag("tab-Activity").performClick()
        render("activity", 1f)
        render("activity-large", 1.4f)
        for (tab in listOf("Accounts", "People", "Plan")) {
            compose.onNodeWithTag("tab-$tab").performClick()
            render(tab.lowercase() + "-large", 1.4f)
        }
        compose.onNodeWithTag("tab-Activity").performClick()
        compose.runOnIdle { scale = 1f }
        compose.onNodeWithTag("inbox-link").performClick()
        render("inbox", 1f)
        render("inbox-large", 1.4f)
        compose.onNodeWithText("Paper & Ink").performClick()
        render("review-large", 1.4f)
        compose.onNodeWithContentDescription("Cancel").performClick()
        compose.onNodeWithContentDescription("Back to Activity").performClick()
        compose.runOnIdle { scale = 1f }
        compose.onNodeWithTag("add").performClick()
        render("add", 1f)
        compose.onNodeWithTag("amount").performTextInput("123456.78")
        render("ime", 1.4f, true)
        assertTrue("Inspect changed screenshots $mismatches", mismatches.isEmpty())
    }
}
