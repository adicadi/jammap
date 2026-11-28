package com.jammap.collector

import android.content.Context
import android.util.Log
import java.io.File
import java.io.FileWriter

/**
 * Thread-safe persistent JSON-lines store-and-forward queue in app internal storage.
 * Survives process restarts and RF/network blackouts in contested environments.
 */
class OfflineQueue(context: Context) {

    private val lock = Any()
    private val queueFile = File(context.filesDir, QUEUE_FILENAME)

    fun enqueue(packet: TelemetryIn) {
        synchronized(lock) {
            try {
                if (!queueFile.exists()) {
                    queueFile.createNewFile()
                }
                val line = TelemetryJson.toJson(packet)
                FileWriter(queueFile, true).use { writer ->
                    writer.append(line)
                    writer.append('\n')
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to enqueue telemetry packet", e)
            }
            Unit
        }
    }

    fun peekAll(): List<TelemetryIn> {
        synchronized(lock) {
            if (!queueFile.exists()) return emptyList()
            val results = mutableListOf<TelemetryIn>()
            try {
                queueFile.forEachLine { rawLine ->
                    val line = rawLine.trim()
                    if (line.isNotEmpty()) {
                        try {
                            results.add(TelemetryJson.fromJson(line))
                        } catch (e: Exception) {
                            Log.w(TAG, "Skipping malformed offline queue entry", e)
                        }
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to read offline queue", e)
            }
            return results
        }
    }

    fun clear() {
        synchronized(lock) {
            try {
                if (queueFile.exists()) {
                    queueFile.writeText("")
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to clear offline queue", e)
            }
            Unit
        }
    }

    fun size(): Int {
        synchronized(lock) {
            if (!queueFile.exists()) return 0
            return try {
                var count = 0
                queueFile.forEachLine { line ->
                    if (line.isNotBlank()) count++
                }
                count
            } catch (e: Exception) {
                Log.e(TAG, "Failed to count offline queue entries", e)
                0
            }
        }
    }

    companion object {
        private const val TAG = "OfflineQueue"
        private const val QUEUE_FILENAME = "offline_telemetry.jsonl"
    }
}
