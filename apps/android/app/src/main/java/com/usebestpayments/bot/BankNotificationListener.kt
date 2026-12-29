package com.usebestpayments.bot

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.UUID

class BankNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val extras = sbn.notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()

        if (title.isNullOrBlank() && text.isNullOrBlank() && bigText.isNullOrBlank()) return

        val event = CapturedEvent(
            eventId = UUID.randomUUID().toString(),
            deviceId = BotPrefs.deviceId(this),
            packageName = sbn.packageName,
            postedAt = sbn.postTime,
            title = title,
            text = text,
            bigText = bigText,
            subText = subText,
            parsed = BankParsers.parse(sbn.packageName, title, text, bigText),
        )
        EventQueue.onCaptured(this, event)
    }
}
