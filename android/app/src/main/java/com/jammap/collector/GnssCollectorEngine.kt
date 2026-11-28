package com.jammap.collector

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.GnssMeasurement
import android.location.GnssMeasurementsEvent
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.round
import kotlin.math.sqrt

/**
 * Hardware GNSS + IMU collector engine.
 *
 * Captures:
 * - Raw GnssMeasurements: per-satellite C/N0, constellation breakdown, hardware AGC (dB),
 *   and GnssClock bias/drift jump detection.
 * - GnssStatus: visible vs used-in-fix satellite counts.
 * - LocationManager fixes: lat, lon, altitude_m, accuracy_m, gnss_speed_mps.
 * - Linear Acceleration IMU: short-window leaky velocity estimator (imu_speed_mps).
 *
 * Emits a TelemetryIn packet every 2 seconds to POST /api/telemetry, or buffers into
 * OfflineQueue when stealthOfflineMode is enabled or network delivery fails.
 */
class GnssCollectorEngine(
    private val context: Context,
    private val listener: CollectorListener
) {

    interface CollectorListener {
        fun onTelemetryUpdated(
            packet: TelemetryIn,
            response: TelemetryResponse?,
            queuedCount: Int,
            statusMessage: String
        )

        fun onSyncCompleted(
            success: Boolean,
            ingested: Int,
            threatsDetected: Int,
            queuedCount: Int,
            latestClassification: String?,
            message: String
        )
    }

    private val locationManager =
        context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private val sensorManager =
        context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private val offlineQueue = OfflineQueue(context)

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .writeTimeout(4, TimeUnit.SECONDS)
        .build()

    private val worker: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
    private var emitTask: ScheduledFuture<*>? = null

    @Volatile
    var isRunning: Boolean = false
        private set

    @Volatile
    var stealthOfflineMode: Boolean = false

    @Volatile
    var serverUrl: String = "http://192.168.1.118:8000"

    @Volatile
    var deviceId: String = "android-berlin-01"

    // Synchronized snapshot state updated by hardware callbacks
    private val stateLock = Any()

    // Location state
    private var lastLocation: Location? = null

    // Raw GNSS measurement state
    private var latestMeanCn0: Double = 0.0
    private var latestCn0Std: Double? = null
    private var latestAgcDb: Double? = null
    private var latestConstellations: Map<String, ConstellationMetrics> = emptyMap()
    private var latestMeasuredSatCount: Int = 0
    private var latestLockedSatCount: Int = 0
    private var hasRawMeasurements: Boolean = false

    // Adaptive AGC baseline (updated only during nominal reception)
    private val nominalAgcWindow = ArrayDeque<Double>()
    private var fallbackAgcBaseline: Double? = null

    // GnssStatus state
    private var statusVisibleSats: Int = 0
    private var statusUsedSats: Int = 0
    private var hasGnssStatus: Boolean = false

    // Clock bias jump tracking
    private var prevClockTimeNanos: Long? = null
    private var prevFullBiasNanos: Long? = null
    private var prevBiasNanos: Double? = null
    private var prevDiscontinuityCount: Int? = null
    private var latestClockBiasNs: Double? = null
    private var latestClockBiasJumpNs: Double? = null

    // IMU short-window speed estimator state
    private var prevImuTimestampNs: Long? = null
    private var imuVx: Double = 0.0
    private var imuVy: Double = 0.0
    private var imuVz: Double = 0.0
    private var latestImuSpeedMps: Double? = null

    private val gnssMeasurementsCallback = object : GnssMeasurementsEvent.Callback() {
        override fun onGnssMeasurementsReceived(event: GnssMeasurementsEvent) {
            processRawMeasurements(event)
        }
    }

    private val gnssStatusCallback = object : GnssStatus.Callback() {
        override fun onSatelliteStatusChanged(status: GnssStatus) {
            var used = 0
            val visible = status.satelliteCount
            for (i in 0 until visible) {
                if (status.usedInFix(i)) used++
            }
            synchronized(stateLock) {
                statusVisibleSats = visible
                statusUsedSats = used
                hasGnssStatus = true
            }
        }
    }

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            synchronized(stateLock) {
                val existing = lastLocation
                val isNewGps = location.provider == LocationManager.GPS_PROVIDER
                val isExistingFreshGps = existing != null &&
                    existing.provider == LocationManager.GPS_PROVIDER &&
                    (location.time - existing.time) < 10_000L

                // Prefer GPS fixes over network fallback whenever GPS is active
                if (isNewGps || !isExistingFreshGps) {
                    lastLocation = location
                }
            }
        }

        @Deprecated("Deprecated in API 29")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
        override fun onProviderEnabled(provider: String) = Unit
        override fun onProviderDisabled(provider: String) = Unit
    }

    private val imuListener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent) {
            if (event.sensor.type != Sensor.TYPE_LINEAR_ACCELERATION) return
            val ts = event.timestamp
            synchronized(stateLock) {
                val prev = prevImuTimestampNs
                prevImuTimestampNs = ts
                if (prev == null) return

                val dt = ((ts - prev) / 1_000_000_000.0).coerceIn(0.0, 0.25)
                if (dt <= 0.0) return

                // Deadband MEMS noise floor when stationary
                val ax = deadband(event.values[0].toDouble(), 0.15)
                val ay = deadband(event.values[1].toDouble(), 0.15)
                val az = deadband(event.values[2].toDouble(), 0.15)

                // Short-window leaky integrator (~1.5s time constant) prevents unbounded drift
                val decay = exp(-dt / 1.5)
                imuVx = imuVx * decay + ax * dt
                imuVy = imuVy * decay + ay * dt
                imuVz = imuVz * decay + az * dt

                val speed = sqrt(imuVx * imuVx + imuVy * imuVy + imuVz * imuVz)
                latestImuSpeedMps = if (speed < 0.08) 0.0 else round2(speed)
            }
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
    }

    fun getQueuedCount(): Int = offlineQueue.size()

    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        if (isRunning) return true
        if (!hasLocationPermission()) {
            Log.w(TAG, "ACCESS_FINE_LOCATION not granted; cannot start collector.")
            return false
        }

        resetTransientState()

        try {
            // Seed last known position so indoor/startup packets still carry coordinates
            val lastGps = runCatching {
                locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER)
            }.getOrNull()
            val lastNet = runCatching {
                locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            }.getOrNull()
            synchronized(stateLock) {
                lastLocation = lastGps ?: lastNet
            }

            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    1000L,
                    0f,
                    locationListener,
                    Looper.getMainLooper()
                )
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    5000L,
                    0f,
                    locationListener,
                    Looper.getMainLooper()
                )
            }

            registerGnssCallbacks()

            val linearAccel = sensorManager.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
            if (linearAccel != null) {
                sensorManager.registerListener(
                    imuListener,
                    linearAccel,
                    SensorManager.SENSOR_DELAY_GAME
                )
            }

            isRunning = true
            emitTask = worker.scheduleAtFixedRate(
                { emitTelemetryTick() },
                EMIT_INTERVAL_MS,
                EMIT_INTERVAL_MS,
                TimeUnit.MILLISECONDS
            )
            return true
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start GnssCollectorEngine", e)
            stop()
            return false
        }
    }

    fun stop() {
        isRunning = false
        emitTask?.cancel(false)
        emitTask = null

        runCatching { locationManager.unregisterGnssMeasurementsCallback(gnssMeasurementsCallback) }
        runCatching { locationManager.unregisterGnssStatusCallback(gnssStatusCallback) }
        runCatching { locationManager.removeUpdates(locationListener) }
        runCatching { sensorManager.unregisterListener(imuListener) }
    }

    fun shutdown() {
        stop()
        worker.shutdownNow()
    }

    fun burstSyncOfflineQueue() {
        worker.execute {
            val pending = offlineQueue.peekAll()
            if (pending.isEmpty()) {
                postSyncResult(
                    success = true,
                    ingested = 0,
                    threatsDetected = 0,
                    queuedCount = 0,
                    latestClassification = null,
                    message = "Offline queue is empty — nothing to sync."
                )
                return@execute
            }

            val normalizedRecords = pending.map { it.copy(deliveryMode = "store_forward") }
            val batchReq = SyncBatchRequest(
                deviceId = deviceId.trim().ifEmpty { "android-raw-01" },
                records = normalizedRecords
            )
            val endpoint = "${normalizeBaseUrl(serverUrl)}/api/sync-batch"
            val body = TelemetryJson.toBatchJson(batchReq).toRequestBody(JSON_MEDIA_TYPE)
            val request = Request.Builder()
                .url(endpoint)
                .post(body)
                .build()

            try {
                httpClient.newCall(request).execute().use { resp ->
                    val respText = resp.body?.string().orEmpty()
                    if (resp.isSuccessful) {
                        val parsed = runCatching {
                            TelemetryJson.parseSyncBatchResponse(respText)
                        }.getOrNull()
                        offlineQueue.clear()
                        val ingested = parsed?.ingested ?: normalizedRecords.size
                        val threats = parsed?.threatsDetected ?: 0
                        val latestClass = parsed?.records?.lastOrNull()?.classification
                        postSyncResult(
                            success = true,
                            ingested = ingested,
                            threatsDetected = threats,
                            queuedCount = offlineQueue.size(),
                            latestClassification = latestClass,
                            message = "Burst sync OK: $ingested packets ingested ($threats threats detected)."
                        )
                    } else {
                        postSyncResult(
                            success = false,
                            ingested = 0,
                            threatsDetected = 0,
                            queuedCount = offlineQueue.size(),
                            latestClassification = null,
                            message = "Burst sync HTTP ${resp.code}: kept ${pending.size} queued."
                        )
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Burst sync failed", e)
                postSyncResult(
                    success = false,
                    ingested = 0,
                    threatsDetected = 0,
                    queuedCount = offlineQueue.size(),
                    latestClassification = null,
                    message = "Burst sync failed (${e.javaClass.simpleName}): ${pending.size} still queued."
                )
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun registerGnssCallbacks() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            locationManager.registerGnssMeasurementsCallback(
                context.mainExecutor,
                gnssMeasurementsCallback
            )
            locationManager.registerGnssStatusCallback(
                context.mainExecutor,
                gnssStatusCallback
            )
        } else {
            @Suppress("DEPRECATION")
            locationManager.registerGnssMeasurementsCallback(gnssMeasurementsCallback, mainHandler)
            @Suppress("DEPRECATION")
            locationManager.registerGnssStatusCallback(gnssStatusCallback, mainHandler)
        }
    }

    private fun processRawMeasurements(event: GnssMeasurementsEvent) {
        val measurements = event.measurements
        val allCn0 = mutableListOf<Double>()
        val byConstellation = linkedMapOf<String, MutableList<Double>>()
        var lockedCount = 0

        val agcSamples = mutableListOf<Double>()

        // API 33+ GnssAutomaticGainControl collection (preferred on Android 13+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            for (agc in event.gnssAutomaticGainControls) {
                val level = agc.levelDb
                if (level.isFinite() && level in -60.0..60.0) {
                    agcSamples.add(level)
                }
            }
        }

        for (m in measurements) {
            val cn0 = m.cn0DbHz
            if (cn0.isFinite() && cn0 > 0.0 && cn0 <= 65.0) {
                allCn0.add(cn0)
                val constName = mapConstellation(m.constellationType)
                if (constName != null) {
                    byConstellation.getOrPut(constName) { mutableListOf() }.add(cn0)
                }
            }

            // Count measurements with active tracking/sync lock as fallback for satellites_used
            val state = m.state
            val isLocked = (state and GnssMeasurement.STATE_TOW_DECODED) != 0 ||
                (state and GnssMeasurement.STATE_GLO_TOD_DECODED) != 0 ||
                (state and GnssMeasurement.STATE_GAL_E1BC_CODE_LOCK) != 0 ||
                (state and GnssMeasurement.STATE_CODE_LOCK) != 0
            if (isLocked && cn0 >= 16.0) {
                lockedCount++
            }

            // API 26+ per-measurement AGC fallback (when API 33+ collection is unavailable/empty)
            if (agcSamples.isEmpty() || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                @Suppress("DEPRECATION")
                if (m.hasAutomaticGainControlLevelDb()) {
                    @Suppress("DEPRECATION")
                    val level = m.automaticGainControlLevelDb
                    if (level.isFinite() && level in -60.0..60.0) {
                        agcSamples.add(level)
                    }
                }
            }
        }

        val meanCn0 = if (allCn0.isNotEmpty()) allCn0.average() else 0.0
        val cn0Std = if (allCn0.size >= 2) {
            val variance = allCn0.map { (it - meanCn0) * (it - meanCn0) }.average()
            sqrt(variance)
        } else if (allCn0.size == 1) {
            0.0
        } else {
            null
        }

        val meanAgc = if (agcSamples.isNotEmpty()) agcSamples.average() else null

        val constellationMap = linkedMapOf<String, ConstellationMetrics>()
        for (key in listOf("GPS", "GALILEO", "GLONASS", "BEIDOU")) {
            val values = byConstellation[key]
            if (!values.isNullOrEmpty()) {
                constellationMap[key] = ConstellationMetrics(
                    count = values.size,
                    meanCn0 = round2(values.average())
                )
            }
        }

        // Clock bias & jump calculation (subtracting expected oscillator drift)
        val clock = event.clock
        val timeNanos = clock.timeNanos
        val fullBiasNanos = if (clock.hasFullBiasNanos()) clock.fullBiasNanos else null
        val biasNanos = if (clock.hasBiasNanos() && clock.biasNanos.isFinite()) clock.biasNanos else null
        val driftNps = if (clock.hasDriftNanosPerSecond() && clock.driftNanosPerSecond.isFinite()) {
            clock.driftNanosPerSecond
        } else {
            0.0
        }
        val discontinuityCount = clock.hardwareClockDiscontinuityCount

        synchronized(stateLock) {
            hasRawMeasurements = true
            latestMeanCn0 = round2(meanCn0)
            latestCn0Std = cn0Std?.let { round2(it) }
            latestAgcDb = meanAgc?.let { round2(it) }
            latestConstellations = constellationMap
            latestMeasuredSatCount = allCn0.size
            latestLockedSatCount = lockedCount

            // Update adaptive rolling AGC baseline only during healthy nominal lock
            val currentUsedSats = if (hasGnssStatus) statusUsedSats else lockedCount
            if (meanAgc != null) {
                if (fallbackAgcBaseline == null) {
                    fallbackAgcBaseline = meanAgc
                }
                if (meanCn0 >= 28.0 && currentUsedSats >= 6) {
                    nominalAgcWindow.addLast(meanAgc)
                    while (nominalAgcWindow.size > MAX_AGC_BASELINE_SAMPLES) {
                        nominalAgcWindow.removeFirst()
                    }
                }
            }

            latestClockBiasNs = biasNanos?.let { round2(it) }

            val prevTime = prevClockTimeNanos
            val prevFull = prevFullBiasNanos
            val prevBias = prevBiasNanos
            val prevDisc = prevDiscontinuityCount

            if (prevTime != null && prevDisc == discontinuityCount) {
                val dtSec = (timeNanos - prevTime) / 1_000_000_000.0
                if (dtSec in 0.1..10.0) {
                    val fullDelta = if (fullBiasNanos != null && prevFull != null) {
                        (fullBiasNanos - prevFull).toDouble()
                    } else {
                        0.0
                    }
                    val fracDelta = if (biasNanos != null && prevBias != null) {
                        biasNanos - prevBias
                    } else {
                        0.0
                    }
                    val actualDelta = fullDelta + fracDelta
                    val expectedDrift = driftNps * dtSec
                    val jump = actualDelta - expectedDrift
                    latestClockBiasJumpNs = if (jump.isFinite()) round2(jump) else 0.0
                } else {
                    latestClockBiasJumpNs = 0.0
                }
            } else {
                latestClockBiasJumpNs = 0.0
            }

            prevClockTimeNanos = timeNanos
            prevFullBiasNanos = fullBiasNanos
            prevBiasNanos = biasNanos
            prevDiscontinuityCount = discontinuityCount
        }
    }

    private fun emitTelemetryTick() {
        val packet = buildTelemetryPacket()

        if (stealthOfflineMode) {
            val offlinePacket = packet.copy(deliveryMode = "store_forward")
            offlineQueue.enqueue(offlinePacket)
            val queued = offlineQueue.size()
            postTelemetryUpdate(
                packet = offlinePacket,
                response = null,
                queuedCount = queued,
                statusMessage = "STEALTH MODE: Buffered locally ($queued queued, zero RF TX)."
            )
            return
        }

        val endpoint = "${normalizeBaseUrl(serverUrl)}/api/telemetry"
        val requestBody = TelemetryJson.toJson(packet).toRequestBody(JSON_MEDIA_TYPE)
        val request = Request.Builder()
            .url(endpoint)
            .post(requestBody)
            .build()

        try {
            httpClient.newCall(request).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (resp.isSuccessful) {
                    val parsed = runCatching {
                        TelemetryJson.parseTelemetryResponse(bodyStr)
                    }.getOrNull()
                    val reasonText = parsed?.reasons?.take(2)?.joinToString(" • ").orEmpty()
                    val confPct = parsed?.confidence?.let { "${(it * 100).toInt()}%" } ?: "--"
                    val cls = parsed?.classification?.uppercase() ?: "OK"
                    val msg = if (reasonText.isNotEmpty()) {
                        "LIVE TX OK [$cls $confPct] — $reasonText"
                    } else {
                        "LIVE TX OK [$cls $confPct] -> $endpoint"
                    }
                    postTelemetryUpdate(
                        packet = packet,
                        response = parsed,
                        queuedCount = offlineQueue.size(),
                        statusMessage = msg
                    )
                } else {
                    val queuedPacket = packet.copy(deliveryMode = "store_forward")
                    offlineQueue.enqueue(queuedPacket)
                    val queued = offlineQueue.size()
                    postTelemetryUpdate(
                        packet = queuedPacket,
                        response = null,
                        queuedCount = queued,
                        statusMessage = "HTTP ${resp.code} — auto-buffered to offline queue ($queued queued)."
                    )
                }
            }
        } catch (e: Exception) {
            val queuedPacket = packet.copy(deliveryMode = "store_forward")
            offlineQueue.enqueue(queuedPacket)
            val queued = offlineQueue.size()
            postTelemetryUpdate(
                packet = queuedPacket,
                response = null,
                queuedCount = queued,
                statusMessage = "COMMS DENIED (${e.javaClass.simpleName}) — stored locally ($queued queued)."
            )
        }
    }

    private fun buildTelemetryPacket(): TelemetryIn {
        val nowIso = DateTimeFormatter.ISO_INSTANT.format(Instant.now())
        val nodeId = deviceId.trim().ifEmpty { "android-berlin-01" }

        synchronized(stateLock) {
            val loc = lastLocation
            // Default to Berlin EDTH venue coordinates only until first OS fix arrives
            val lat = loc?.latitude?.takeIf { it.isFinite() } ?: DEFAULT_BERLIN_LAT
            val lon = loc?.longitude?.takeIf { it.isFinite() } ?: DEFAULT_BERLIN_LON
            val alt = if (loc != null && loc.hasAltitude() && loc.altitude.isFinite()) {
                round2(loc.altitude)
            } else {
                34.0
            }
            val acc = if (loc != null && loc.hasAccuracy() && loc.accuracy.isFinite() && loc.accuracy >= 0f) {
                round2(loc.accuracy.toDouble())
            } else {
                25.0
            }
            val gnssSpeed = if (loc != null && loc.hasSpeed() && loc.speed.isFinite() && loc.speed >= 0f) {
                round2(loc.speed.toDouble())
            } else {
                0.0
            }

            val baselineAgc = when {
                nominalAgcWindow.isNotEmpty() -> round2(nominalAgcWindow.average())
                fallbackAgcBaseline != null -> round2(fallbackAgcBaseline!!)
                else -> null
            }

            val visible = maxOf(statusVisibleSats, latestMeasuredSatCount)
            val used = if (hasGnssStatus) statusUsedSats else latestLockedSatCount

            return TelemetryIn(
                deviceId = nodeId,
                deviceType = "android_raw",
                timestamp = nowIso,
                lat = round6(lat),
                lon = round6(lon),
                altitudeM = alt,
                accuracyM = acc,
                meanCn0DbHz = latestMeanCn0,
                cn0StdDbHz = latestCn0Std,
                agcDb = latestAgcDb,
                agcBaselineDb = baselineAgc,
                satellitesVisible = visible,
                satellitesUsed = used,
                constellations = latestConstellations.toMap(),
                clockBiasNs = latestClockBiasNs,
                clockBiasJumpNs = latestClockBiasJumpNs,
                gnssSpeedMps = gnssSpeed,
                imuSpeedMps = latestImuSpeedMps,
                constellationDivergenceM = null,
                deliveryMode = if (stealthOfflineMode) "store_forward" else "live",
                simulatedLabel = null
            )
        }
    }

    private fun postTelemetryUpdate(
        packet: TelemetryIn,
        response: TelemetryResponse?,
        queuedCount: Int,
        statusMessage: String
    ) {
        mainHandler.post {
            listener.onTelemetryUpdated(packet, response, queuedCount, statusMessage)
        }
    }

    private fun postSyncResult(
        success: Boolean,
        ingested: Int,
        threatsDetected: Int,
        queuedCount: Int,
        latestClassification: String?,
        message: String
    ) {
        mainHandler.post {
            listener.onSyncCompleted(
                success = success,
                ingested = ingested,
                threatsDetected = threatsDetected,
                queuedCount = queuedCount,
                latestClassification = latestClassification,
                message = message
            )
        }
    }

    private fun resetTransientState() {
        synchronized(stateLock) {
            prevClockTimeNanos = null
            prevFullBiasNanos = null
            prevBiasNanos = null
            prevDiscontinuityCount = null
            latestClockBiasJumpNs = 0.0
            prevImuTimestampNs = null
            imuVx = 0.0
            imuVy = 0.0
            imuVz = 0.0
        }
    }

    private fun hasLocationPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun mapConstellation(type: Int): String? = when (type) {
        GnssStatus.CONSTELLATION_GPS -> "GPS"
        GnssStatus.CONSTELLATION_GALILEO -> "GALILEO"
        GnssStatus.CONSTELLATION_GLONASS -> "GLONASS"
        GnssStatus.CONSTELLATION_BEIDOU -> "BEIDOU"
        else -> null
    }

    private fun normalizeBaseUrl(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
            trimmed
        } else {
            "http://$trimmed"
        }
    }

    private fun deadband(value: Double, threshold: Double): Double =
        if (abs(value) < threshold) 0.0 else value

    private fun round2(value: Double): Double =
        if (value.isFinite()) round(value * 100.0) / 100.0 else 0.0

    private fun round6(value: Double): Double =
        if (value.isFinite()) round(value * 1_000_000.0) / 1_000_000.0 else 0.0

    companion object {
        private const val TAG = "GnssCollectorEngine"
        private const val EMIT_INTERVAL_MS = 2000L
        private const val MAX_AGC_BASELINE_SAMPLES = 30
        private const val DEFAULT_BERLIN_LAT = 52.5200
        private const val DEFAULT_BERLIN_LON = 13.4050
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
