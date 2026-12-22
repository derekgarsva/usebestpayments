package com.usebestpayments.bot

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

object EventSender {
    fun send(context: Context, body: String): Boolean {
        val url = BotPrefs.serverUrl(context)
        if (url.isBlank()) return false

        val timestamp = System.currentTimeMillis().toString()
        val signature = sign(BotPrefs.hmacSecret(context), timestamp, body)

        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 15_000
            doOutput = true
            setRequestProperty("content-type", "application/json; charset=utf-8")
            setRequestProperty("x-device-id", BotPrefs.deviceId(context))
            setRequestProperty("x-timestamp", timestamp)
            setRequestProperty("x-signature", signature)
        }

        return try {
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            connection.responseCode in 200..299
        } finally {
            connection.disconnect()
        }
    }

    private fun sign(secret: String, timestamp: String, body: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal("$timestamp.$body".toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }
}
