package dev.expense.tracker

import dev.expense.tracker.capture.*
import dev.expense.tracker.sync.*
import java.time.LocalDate
import org.junit.Assert.*
import org.junit.Test

class RuleTrialTest {
    private val first = LocalDate.parse("2026-01-01")
    private val last = first.plusDays(30)
    private val draft = PaymentAlerts.parse("HDFC", Fixture.Bank.text, 1767225600000L, false)!!.copy(date = first)
    private val rule = draft.template("HDFC", "bank").copy(since = first)
    private val dinner = Evidence(draft.reference, first, draft.amount, "bank", draft.merchant)
    private val other = dinner.copy(day = last, ref = "AAA0001", merchant = "Other")
    private val bank = listOf(dinner, other)

    @Test fun completeSyntheticCycleCannotEnableOrWrite() {
        val result = rule.compare(first, last, bank, bank)
        assertTrue(result.clean)
        val tested = rule.copy(report = result)
        assertFalse(tested.canSelect)
        assertThrows(IllegalArgumentException::class.java) { tested.select(true) }
        assertFalse(tested.select(false).selected)
        assertFalse(rule.compare(first, last, bank, listOf(dinner)).covered)
        assertFalse(rule.copy(truncated = true).compare(first, last, bank, bank).covered)
        val state = InboxState().receive(draft).startTrial(tested)
        assertEquals(state, state.receive(draft))
        assertTrue(state.sending.isEmpty())
        assertEquals(draft.id, state.drafts.single().id)
    }

    @Test fun originalRequestOnlyAndRevisionProtectedUndo() {
        val state = InboxState().receive(draft).startTrial(rule)
        val input = requireNotNull(state.proposal(draft))
        assertEquals(draft.id, json(input.request()).text("requestId"))
        assertTrue(input.captured)
        assertFalse(input.income)
        val entry = json("""{"id":"bill","hash":"manual:${draft.id}","date":"$first","type":"DEBIT",
            "kind":"EXPENSE","accountId":"bank","description":"Kaveri Restaurant","revision":2,
            "amount":600,"isSplit":false,"reference":"DEMO-001"}""").entry()
        val remote = requireNotNull(entry.remote)
        val undo = json(entry.edit(state.undoFields(entry)).encode())
        assertEquals(2, undo.get("revision").asInt)
        assertEquals("PENDING", undo.getAsJsonObject("action").text("kind"))
        for (changed in listOf(remote.copy(hash = "statement"), remote.copy(revision = 3),
            remote.copy(claims = listOf("Asha" to 1L)), remote.copy(accountId = "other")))
            assertFalse(state.reversible(entry.copy(remote = changed)))
        assertNull(state.copy(rules = listOf(rule, rule.copy(id = "ambiguous"))).proposal(draft))
        assertNull(state.copy(rules = listOf(rule.copy(paused = true))).proposal(draft))
    }

    @Test fun perSourceAndFailureDiagnostics() {
        val changed = dinner.copy(amount = 60001, account = "wrong")
        val bad = rule.compare(first, last, listOf(changed, changed), bank + dinner + other.copy(merchant = draft.merchant))
        assertEquals(1, bad.amounts)
        assertEquals(1, bad.accounts)
        assertEquals(1, bad.merges)
        assertEquals(1, bad.duplicates)
        assertEquals(1, bad.missed)
        assertEquals(1, bad.falsePosts)
        assertFalse(bad.clean)
        assertEquals(1, rule.compare(first, last, bank, emptyList()).falsePosts)
        assertSame(rule, rule.observe(draft.copy(sources = setOf("HDFC SMS"))))
        assertSame(rule, rule.observe(draft.copy(credit = true)))
        assertEquals("Account changed", rule.observe(draft.copy(hint = "9012")).observations.last().reason)
        assertEquals("Amount changed", rule.observe(draft.copy(amount = 1)).observations.last().reason)
        assertEquals("Incomplete", rule.observe(draft.copy(reference = null)).observations.last().reason)
        val different = PaymentAlerts.parse("HDFC", Fixture.Bank.text.replace("debited", "spent"), 1, false)!!
        assertEquals("Format changed", rule.observe(different).observations.last().reason)
        val state = InboxState().receive(draft).startTrial(rule).receive(draft.copy(merchant = "Another"))
        assertTrue(state.drafts.single().conflict)
        assertEquals("Conflicting alerts", state.rules.single().observations.last().reason)
        assertTrue(state.sending.isEmpty())
    }
}
