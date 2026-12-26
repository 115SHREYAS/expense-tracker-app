package dev.expense.tracker.ui

import androidx.compose.runtime.Composable
import dev.expense.tracker.sync.*

@Composable
internal fun CaptureSetup(mobile: MobileLedger, user: Profile, state: InboxState) {
    CaptureSettings(mobile, user, state)
}
