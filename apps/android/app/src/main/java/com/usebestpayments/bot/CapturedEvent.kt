package com.usebestpayments.bot

import org.json.JSONObject

data class CapturedEvent(
    val eventId: String,
    val deviceId: String,
    val packageName: String,
    val postedAt: Long,
    val title: String?,
    val text: String?,
    val bigText: String?,
    val subText: String?,
    val parsed: ParsedPayment? = null,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("eventId", eventId)
        put("deviceId", deviceId)
        put("packageName", packageName)
        put("postedAt", postedAt)
        title?.let { put("title", it) }
        text?.let { put("text", it) }
        bigText?.let { put("bigText", it) }
        subText?.let { put("subText", it) }
        parsed?.let { p ->
            p.bankCode?.let { put("bankCode", it) }
            p.direction?.let { put("direction", it) }
            p.amountMinor?.let { put("amountMinor", it) }
            p.currency?.let { put("currency", it) }
            p.reference?.let { put("reference", it) }
            p.concept?.let { put("concept", it) }
            p.destinationAccount?.let { put("destinationAccount", it) }
            p.parserVersion.let { put("parserVersion", it) }
        }
    }

    fun toLogLine(): String {
        val content = bigText ?: text ?: ""
        return "[$packageName] ${title ?: ""} - $content"
    }
}
