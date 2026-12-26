package dev.expense.tracker

import android.os.Bundle
import android.view.WindowManager
import androidx.fragment.app.FragmentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dagger.hilt.android.AndroidEntryPoint
import dev.expense.tracker.ui.*

@AndroidEntryPoint
class MainActivity : FragmentActivity() {
    private val model: TrackerViewModel by viewModels()

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        accept(intent)
    }

    private fun accept(intent: android.content.Intent) {
        when (intent.action) {
            "dev.expense.PLAN" -> model.shortcut = "plan"
            android.content.Intent.ACTION_SEND -> {
                model.share(dev.expense.tracker.capture.sharedFile(intent))
                setIntent(android.content.Intent(this, MainActivity::class.java))
            }
            QUICK_ADD -> model.shortcut = "add"
        }
    }

    override fun onStop() {
        if (!isChangingConfigurations) model.mobile?.lock()
        super.onStop()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) accept(intent)
        enableEdgeToEdge()
        setContent {
            var appearance by rememberSaveable { mutableStateOf(Appearance.System) }
            var demoHidden by rememberSaveable { mutableStateOf(false) }
            val dark = appearance.darkMode()
            DisposableEffect(dark) {
                val style = if (dark) SystemBarStyle.dark(0) else SystemBarStyle.light(0, 0x66000000)
                enableEdgeToEdge(style, style)
                onDispose {}
            }
            val profile = model.mobile?.profile?.collectAsStateWithLifecycle()?.value
            val connectedHidden = model.mobile?.hidden?.collectAsStateWithLifecycle()?.value == true
            val hidden = if (profile == null) demoHidden else connectedHidden
            val locked = model.mobile?.locked?.collectAsStateWithLifecycle()?.value == true
            SideEffect {
                val secure = WindowManager.LayoutParams.FLAG_SECURE
                if (hidden || locked || profile?.biometric == true) window.addFlags(secure) else window.clearFlags(secure)
            }
            TrackerTheme(dark, hidden) {
                Tracker(model, appearance, { appearance = it }, {
                    if (profile == null) demoHidden = !demoHidden else model.mobile?.togglePrivacy()
                }, Modifier.safeDrawingPadding())
            }
        }
    }
}
