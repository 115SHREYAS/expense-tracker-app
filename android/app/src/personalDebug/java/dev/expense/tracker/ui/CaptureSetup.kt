package dev.expense.tracker.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import dev.expense.tracker.capture.testLedger
import dev.expense.tracker.sync.*

@Composable
internal fun CaptureSetup(mobile: MobileLedger, user: Profile, state: InboxState) {
    if (!user.testLedger()) return
    CaptureSettings(mobile, user, state) {
        val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
        if (Build.VERSION.SDK_INT >= 33) Link("Allow generic Inbox notices") {
            permission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}
