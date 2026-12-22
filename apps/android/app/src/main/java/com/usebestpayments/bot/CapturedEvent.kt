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
    }

    fun toLogLine(): String {
        val content = bigText ?: text ?: ""
        return "[$packageName] ${title ?: ""} - $content"
    }
}
