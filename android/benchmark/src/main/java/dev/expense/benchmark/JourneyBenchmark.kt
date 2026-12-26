package dev.expense.benchmark

import androidx.benchmark.macro.*
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.benchmark.macro.junit4.BaselineProfileRule
import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.LargeTest
import androidx.test.uiautomator.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

private const val TARGET = "dev.expense.tracker.personal.benchmark"

@RunWith(AndroidJUnit4::class)
@LargeTest
class JourneyBenchmark {
    @get:Rule val benchmark = MacrobenchmarkRule()

    @Test fun cachedOverview() = benchmark.measureRepeated(
        packageName = TARGET,
        metrics = listOf(StartupTimingMetric()),
        compilationMode = CompilationMode.Partial(BaselineProfileMode.Require),
        startupMode = StartupMode.COLD,
        iterations = 30,
        setupBlock = { pressHome() },
    ) {
        startActivityAndWait()
        node(By.res("spending"))
    }

    private fun MacrobenchmarkScope.node(selector: BySelector): UiObject2 =
        checkNotNull(device.wait(Until.findObject(selector), 5000)) { "Missing $selector" }

    private fun journey(
        prepare: MacrobenchmarkScope.() -> Unit = {},
        run: MacrobenchmarkScope.() -> Unit,
    ) = benchmark.measureRepeated(
        packageName = TARGET,
        metrics = listOf(FrameTimingMetric()),
        compilationMode = CompilationMode.Partial(BaselineProfileMode.Require),
        iterations = 10,
        setupBlock = {
            killProcess()
            startActivityAndWait()
            node(By.res("spending"))
            prepare()
            device.waitForIdle()
        },
        measureBlock = run,
    )

    private fun MacrobenchmarkScope.activity() {
        node(By.res("tab-Activity")).click()
        node(By.text("10000 transactions"))
    }

    private fun MacrobenchmarkScope.inbox() {
        node(By.res("inbox-link")).click()
        node(By.text("Inbox (250)"))
    }

    private fun MacrobenchmarkScope.scroll(tag: String) {
        val list = node(By.res(tag))
        list.setGestureMargin(device.displayWidth / 6)
        repeat(5) { list.scroll(Direction.DOWN, 0.85f) }
    }

    @Test fun scrollActivity() = journey({ activity() }) { scroll("activity-list") }
    @Test fun scrollInbox() = journey({ inbox() }) { scroll("inbox-list") }

    @Test fun alertsDuringScroll() = journey({ inbox() }) {
        // Start the gesture immediately. A synchronous broadcast waits for all 50 events.
        val list = node(By.res("inbox-list"))
        list.setGestureMargin(device.displayWidth / 6)
        device.executeShellCommand("am broadcast --async -n $TARGET/dev.expense.tracker.BurstReceiver")
        repeat(5) { list.scroll(Direction.DOWN, 0.85f) }
        node(By.text("Inbox (275)"))
        activity()
    }

    @Test fun burstKeepsAnchor() = journey({ inbox(); scroll("inbox-list") }) {
        val visible = device.findObjects(By.res(java.util.regex.Pattern.compile("sample-draft-[0-9]+")))
        val anchor = visible[visible.size / 2]
        val tag = anchor.resourceName
        val y = anchor.visibleBounds.top
        device.executeShellCommand("am broadcast -n $TARGET/dev.expense.tracker.BurstReceiver")
        node(By.text("Inbox (275)"))
        device.waitForIdle()
        check(node(By.res(tag)).visibleBounds.top == y) { "Inbox anchor moved" }
        activity()
    }

    @Test fun quickEntry() = journey {
        startActivityAndWait(Intent("dev.expense.ADD").setClassName(TARGET, "dev.expense.tracker.MainActivity"))
        node(By.res("merchant"))
    }

    @Test fun openSplit() = journey({ activity() }) {
        node(By.text("Riverside Kitchen")).click()
        node(By.text("Split with Asha"))
    }

    @Test fun changePeriod() = journey {
        node(By.res("period")).click()
        node(By.text("Last 7 days")).click()
        node(By.text("24 Nov"))
    }

    @Test fun switchTab() = journey { activity() }

    @Test fun add() = journey {
        node(By.res("add")).click()
        node(By.res("merchant"))
    }

    @Test fun search() = journey({ activity() }) {
        node(By.res("search")).text = "Riverside"
        node(By.text("1250 transactions"))
    }

    @Test fun confirm() = journey({
        inbox()
        node(By.text("Paper & Ink")).click()
        val scrollable = node(By.scrollable(true))
        if (!device.hasObject(By.res("confirm"))) scrollable.scroll(Direction.DOWN, 1f)
    }) {
        node(By.res("confirm")).click()
        node(By.text("Inbox (249)"))
    }
}

@RunWith(AndroidJUnit4::class)
@LargeTest
class LedgerProfile {
    @get:Rule val profile = BaselineProfileRule()

    @Test fun startupActivityReviewAndQuickEntry() = profile.collect(
        packageName = TARGET,
        filterPredicate = { it.contains("Ldev/expense/tracker/") },
    ) {
        fun find(tag: String) = checkNotNull(device.wait(Until.findObject(By.res(tag)), 10000)) { tag }
        pressHome()
        startActivityAndWait()
        find("spending")
        find("tab-Activity").click()
        find("activity-list")
        find("inbox-link").click()
        find("sample-draft-0").click()
        find("merchant")
        device.pressBack()
        find("inbox-list")
        startActivityAndWait(Intent("dev.expense.ADD").setClassName(TARGET, "dev.expense.tracker.MainActivity"))
        find("merchant")
        check(device.wait(Until.hasObject(By.text("Voice entry")), 5000))
    }
}
