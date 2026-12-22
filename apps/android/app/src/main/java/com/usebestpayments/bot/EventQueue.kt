package com.usebestpayments.bot

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Local, append-only capture log plus the pending send queue.
 * The queue survives process death because it lives in files.
 */
object EventQueue {
    private const val QUEUE_FILE = "queue.jsonl"
    private const val CAPTURE_LOG = "captured.log"
    private const val MAX_LOG_LINES = 200

    private val lock = Any()
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)

    fun onCaptured(context: Context, event: CapturedEvent) {
        val line = "${stamp.format(Date(event.postedAt))} ${event.toLogLine()}"
        synchronized(lock) {
            appendCapped(File(context.filesDir, CAPTURE_LOG), line, MAX_LOG_LINES)
            if (event.packageName in BotPrefs.forwardPackages(context)) {
                File(context.filesDir, QUEUE_FILE).appendText(event.toJson().toString() + "\n")
            }
        }
        flushAsync(context)
    }

    fun flushAsync(context: Context, onDone: (() -> Unit)? = null) {
        val appContext = context.applicationContext
        executor.execute {
            flush(appContext)
            if (onDone != null) mainHandler.post(onDone)
        }
    }

    /** Sends queued events in order. Stops at the first failure to preserve ordering. */
    fun flush(context: Context): Int {
        synchronized(lock) {
            val file = File(context.filesDir, QUEUE_FILE)
            if (!file.exists()) return 0
            val lines = file.readLines().filter { it.isNotBlank() }
            if (lines.isEmpty()) return 0

            val remaining = mutableListOf<String>()
            var sent = 0
            var blocked = false
            for (line in lines) {
                if (blocked) {
                    remaining.add(line)
                    continue
                }
                val ok = try {
                    EventSender.send(context, line)
                } catch (_: Exception) {
                    false
                }
                if (ok) sent++ else {
                    blocked = true
                    remaining.add(line)
                }
            }
            file.writeText(remaining.joinToString("\n").let { if (it.isEmpty()) "" else "$it\n" })
            return sent
        }
    }

    fun pendingCount(context: Context): Int {
        synchronized(lock) {
            val file = File(context.filesDir, QUEUE_FILE)
            if (!file.exists()) return 0
            return file.readLines().count { it.isNotBlank() }
        }
    }

    fun captureLog(context: Context, maxLines: Int = 60): String {
        synchronized(lock) {
            val file = File(context.filesDir, CAPTURE_LOG)
            if (!file.exists()) return "(sin capturas todavia)"
            return file.readLines().takeLast(maxLines).joinToString("\n")
        }
    }

    fun clearAll(context: Context) {
        synchronized(lock) {
            File(context.filesDir, QUEUE_FILE).delete()
            File(context.filesDir, CAPTURE_LOG).delete()
        }
    }

    private fun appendCapped(file: File, line: String, maxLines: Int) {
        file.appendText(line + "\n")
        val lines = file.readLines()
        if (lines.size > maxLines * 2) {
            file.writeText(lines.takeLast(maxLines).joinToString("\n") + "\n")
        }
    }
}
