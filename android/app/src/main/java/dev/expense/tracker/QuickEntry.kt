package dev.expense.tracker

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Build
import android.service.quicksettings.TileService
import android.widget.RemoteViews

const val QUICK_ADD = "dev.expense.ADD"

internal fun quickIntent(context: Context) = Intent(context, MainActivity::class.java)
    .setAction(QUICK_ADD).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

private fun Context.addAction() = PendingIntent.getActivity(this, 2, quickIntent(this), PendingIntent.FLAG_IMMUTABLE)

class ExpenseWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val view = RemoteViews(context.packageName, R.layout.quick_add)
        view.setOnClickPendingIntent(R.id.quick_add, context.addAction())
        manager.updateAppWidget(ids, view)
    }
}

class ExpenseTile : TileService() {
    @Suppress("DEPRECATION")
    override fun onClick() {
        unlockAndRun {
            if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(addAction())
            else startActivityAndCollapse(quickIntent(this))
        }
    }
}
