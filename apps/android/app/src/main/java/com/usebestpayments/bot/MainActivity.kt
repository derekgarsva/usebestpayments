package com.usebestpayments.bot

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.TextView

class MainActivity : Activity() {
    private lateinit var serverUrl: EditText
    private lateinit var forwardPackages: EditText
    private lateinit var hmacSecret: EditText
    private lateinit var status: TextView
    private lateinit var queueInfo: TextView
    private lateinit var log: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        serverUrl = findViewById(R.id.serverUrl)
        forwardPackages = findViewById(R.id.forwardPackages)
        hmacSecret = findViewById(R.id.hmacSecret)
        status = findViewById(R.id.status)
        queueInfo = findViewById(R.id.queueInfo)
        log = findViewById(R.id.log)

        serverUrl.setText(BotPrefs.serverUrl(this))
        forwardPackages.setText(BotPrefs.forwardPackages(this).joinToString(","))
        hmacSecret.setText(BotPrefs.hmacSecret(this))

        findViewById<Button>(R.id.btnSave).setOnClickListener {
            BotPrefs.setServerUrl(this, serverUrl.text.toString())
            BotPrefs.setForwardPackages(this, forwardPackages.text.toString())
            BotPrefs.setHmacSecret(this, hmacSecret.text.toString())
            refresh()
        }

        findViewById<Button>(R.id.btnAccess).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.btnSync).setOnClickListener {
            EventQueue.flushAsync(this) { refresh() }
        }

        findViewById<Button>(R.id.btnClear).setOnClickListener {
            EventQueue.clearAll(this)
            refresh()
        }
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    private fun refresh() {
        val enabled = notificationAccessEnabled()
        status.text = if (enabled) {
            "Acceso a notificaciones: ACTIVO\nDispositivo: ${BotPrefs.deviceId(this)}"
        } else {
            "Acceso a notificaciones: INACTIVO - pulsa el botón de abajo"
        }
        queueInfo.text = "Pendientes de enviar: ${EventQueue.pendingCount(this)}\nServidor: ${BotPrefs.serverUrl(this).ifBlank { "(sin configurar)" }}"
        log.text = EventQueue.captureLog(this)
    }

    private fun notificationAccessEnabled(): Boolean {
        val flat = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
        return flat?.contains(packageName) == true
    }
}
