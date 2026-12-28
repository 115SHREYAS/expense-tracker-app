package dev.expense.tracker.ui

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private val ledgerDate = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
internal fun ClosedRange<LocalDate>.displayDates() =
    "${start.format(ledgerDate)} – ${endInclusive.format(ledgerDate)}"
internal fun LocalDate.displayDate() = format(ledgerDate)
