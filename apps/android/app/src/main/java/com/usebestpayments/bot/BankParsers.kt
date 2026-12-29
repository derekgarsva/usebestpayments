package com.usebestpayments.bot

/**
 * Parsers bancarios versionados. Solo extraen campos; si un formato no
 * coincide devuelven nulls y el evento crudo viaja igual a UBP para revisión.
 * Nunca se adivina: sin monto/dirección claros no hay match automático.
 */
data class ParsedPayment(
    val parserVersion: String,
    val bankCode: String?,
    val direction: String?,
    val amountMinor: Long?,
    val currency: String?,
    val reference: String?,
    val concept: String?,
    val destinationAccount: String?,
)

object BankParsers {
    const val VERSION = "bank-parsers-v1"

    private val amountRegex = Regex(
        """(?:Bs\.?|VES|\$)\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{2})?|[0-9]+(?:[.,][0-9]{2})?)""",
        RegexOption.IGNORE_CASE,
    )
    private val referenceRegex = Regex(
        """(?:ref(?:erencia)?|nro\.?\s*operaci[oó]n|operaci[oó]n)[:.\s#]*([0-9]{4,20})""",
        RegexOption.IGNORE_CASE,
    )
    private val ubpCodeRegex = Regex("""UBP-[A-Z0-9]{4,}""", RegexOption.IGNORE_CASE)
    private val accountRegex = Regex("""(?:cuenta|cta\.?|hacia)[:.\s]*([0-9]{10,20})""", RegexOption.IGNORE_CASE)

    private val inKeywords = listOf(
        "recibiste", "recibido", "recibida", "abono", "acreditado", "pago recibido",
        "transferencia recibida", "has recibido", "te pagaron", "ingreso",
    )
    private val outKeywords = listOf(
        "enviaste", "enviado", "pago enviado", "debito", "débito", "salida de dinero",
        "transferencia enviada", "pagaste",
    )

    fun detectBankCode(packageName: String, title: String?): String? {
        val haystack = "${packageName.lowercase()} ${title?.lowercase().orEmpty()}"
        return when {
            "banesco" in haystack -> "0134"
            "venezuela" in haystack || "bdv" in haystack -> "0102"
            "venezolano de credito" in haystack || "bvc" in haystack || "ubi" in haystack -> "0104"
            "mercantil" in haystack -> "0105"
            "provincial" in haystack -> "0108"
            else -> null
        }
    }

    fun parse(packageName: String, title: String?, text: String?, bigText: String?): ParsedPayment {
        val content = listOfNotNull(title, bigText, text).joinToString("\n")
        val lower = content.lowercase()

        val direction = when {
            inKeywords.any { it in lower } && !outKeywords.any { it in lower } -> "in"
            outKeywords.any { it in lower } && !inKeywords.any { it in lower } -> "out"
            else -> "unknown"
        }

        val amountMinor = amountRegex.find(content)?.groupValues?.get(1)?.let { parseVesMinor(it) }
        val reference = referenceRegex.find(content)?.groupValues?.get(1)
        val concept = ubpCodeRegex.find(content)?.value?.uppercase()
        val destination = accountRegex.find(content)?.groupValues?.get(1)

        return ParsedPayment(
            parserVersion = VERSION,
            bankCode = detectBankCode(packageName, title),
            direction = direction,
            amountMinor = amountMinor,
            currency = if (amountMinor != null) "VES" else null,
            reference = reference,
            concept = concept,
            destinationAccount = destination,
        )
    }

    /** "1.240,00" / "1240,00" / "10" -> centavos (124000 / 1000). null si ambiguo. */
    fun parseVesMinor(raw: String): Long? {
        val cleaned = raw.trim()
        return try {
            val hasDot = '.' in cleaned
            val hasComma = ',' in cleaned
            val normalized = when {
                hasDot && hasComma -> cleaned.replace(".", "").replace(',', '.')
                hasComma -> cleaned.replace(',', '.')
                hasDot -> {
                    val parts = cleaned.split('.')
                    // 1.240 (miles) vs 12.50 (decimal): último grupo de 2 dígitos = decimal
                    if (parts.lastOrNull()?.length == 2) cleaned else cleaned.replace(".", "")
                }
                else -> cleaned
            }
            val value = normalized.toDoubleOrNull() ?: return null
            if (value < 0) null else kotlin.math.round(value * 100).toLong()
        } catch (_: Exception) {
            null
        }
    }
}
