package dev.expense.tracker.data

import java.math.BigInteger

private val operand = Regex("""(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})""")

// Use fractions, including for intermediate divisions. Round only once, on acceptance.
fun calculatedPaise(expression: String): Long? {
    if (expression.length !in 1..64) return null
    val input = expression.replace('×', '*').replace('÷', '/').replace('−', '-')
    val scale = BigInteger.valueOf(100)
    var numerator = BigInteger.ZERO
    var denominator = BigInteger.ONE
    var term = BigInteger.ZERO
    var divisor = BigInteger.ONE
    var index = 0
    var op = '+'
    while (true) {
        val token = operand.matchAt(input, index) ?: return null
        val part = token.value.toBigDecimal().movePointRight(2).toBigIntegerExact()
        when (op) {
            '*' -> { term *= part; divisor *= scale }
            '/' -> {
                if (part.signum() == 0) return null
                term *= scale
                divisor *= part
            }
            else -> {
                numerator = numerator * divisor + term * denominator
                denominator *= divisor
                term = if (op == '-') -part else part
                divisor = BigInteger.ONE
            }
        }
        index += token.value.length
        if (index == input.length) break
        op = input[index++]
        if (op !in "+-*/") return null
    }
    numerator = numerator * divisor + term * denominator
    denominator *= divisor
    val result = (numerator + denominator.shiftRight(1)) / denominator
    return result.takeIf { it.signum() > 0 && it < BigInteger.valueOf(1_000_000_000_000L) }?.toLong()
}
