package dev.expense.tracker

import android.app.Application
import dagger.hilt.android.HiltAndroidApp

@HiltAndroidApp
class TrackerApp : Application() {
    @javax.inject.Inject lateinit var mobile: dev.expense.tracker.sync.MobileLedger
}
