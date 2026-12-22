package com.usebestpayments.bot

import android.content.Context
import java.util.UUID

object BotPrefs {
    private const val PREFS = "ubp_bot"
    private const val KEY_DEVICE_ID = "device_id"
    private const val KEY_SERVER_URL = "server_url"
    private const val KEY_FORWARD_PACKAGES = "forward_packages"
    private const val KEY_HMAC_SECRET = "hmac_secret"

    const val DEFAULT_SECRET = "ubp-dev-secret"

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun deviceId(context: Context): String {
        val prefs = prefs(context)
        prefs.getString(KEY_DEVICE_ID, null)?.let { return it }
        val id = UUID.randomUUID().toString()
        prefs.edit().putString(KEY_DEVICE_ID, id).apply()
        return id
    }

    fun serverUrl(context: Context): String =
        prefs(context).getString(KEY_SERVER_URL, "")?.trim().orEmpty()

    fun setServerUrl(context: Context, value: String) {
        prefs(context).edit().putString(KEY_SERVER_URL, value.trim()).apply()
    }

    fun hmacSecret(context: Context): String =
        prefs(context).getString(KEY_HMAC_SECRET, DEFAULT_SECRET)
            ?.takeIf { it.isNotBlank() } ?: DEFAULT_SECRET

    fun setHmacSecret(context: Context, value: String) {
        prefs(context).edit().putString(KEY_HMAC_SECRET, value.trim()).apply()
    }

    fun forwardPackages(context: Context): Set<String> =
        prefs(context).getString(KEY_FORWARD_PACKAGES, "")
            .orEmpty()
            .split(',', '\n')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .toSet()

    fun setForwardPackages(context: Context, value: String) {
        prefs(context).edit().putString(KEY_FORWARD_PACKAGES, value.trim()).apply()
    }
}
