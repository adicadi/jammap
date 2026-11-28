package com.jammap.collector

import android.Manifest
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.switchmaterial.SwitchMaterial
import java.util.Locale

class MainActivity : AppCompatActivity(), GnssCollectorEngine.CollectorListener {

    private lateinit var engine: GnssCollectorEngine

    private lateinit var etServerUrl: EditText
    private lateinit var etDeviceId: EditText
    private lateinit var btnToggleSensor: MaterialButton
    private lateinit var switchStealthMode: SwitchMaterial
    private lateinit var tvQueuedCount: TextView
    private lateinit var btnBurstSync: MaterialButton
    private lateinit var tvClassificationBadge: TextView
    private lateinit var tvMeanCn0: TextView
    private lateinit var tvAgc: TextView
    private lateinit var tvSatellites: TextView
    private lateinit var tvClockJump: TextView
    private lateinit var tvSpeedCompare: TextView
    private lateinit var tvPosition: TextView
    private lateinit var tvConstellations: TextView
    private lateinit var tvStatusLog: TextView

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val fineGranted = grants[Manifest.permission.ACCESS_FINE_LOCATION] == true
        if (fineGranted) {
            startCollector()
        } else {
            tvStatusLog.text = "PERMISSION DENIED: ACCESS_FINE_LOCATION is required for raw GNSS measurements."
            Toast.makeText(this, "Fine Location permission is required", Toast.LENGTH_LONG).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bindViews()

        engine = GnssCollectorEngine(applicationContext, this)
        etDeviceId.setText(buildDefaultDeviceId())
        updateQueuedCount(engine.getQueuedCount())
        updateClassificationBadge("STANDBY")

        btnToggleSensor.setOnClickListener {
            if (engine.isRunning) {
                stopCollector()
            } else {
                ensurePermissionsAndStart()
            }
        }

        switchStealthMode.setOnCheckedChangeListener { _, isChecked ->
            engine.stealthOfflineMode = isChecked
            tvStatusLog.text = if (isChecked) {
                "STEALTH MODE ARMED: Packets will buffer locally in offline_telemetry.jsonl."
            } else {
                "LIVE MODE ARMED: Telemetry will stream directly to C2 backend."
            }
        }

        btnBurstSync.setOnClickListener {
            syncConfigToEngine()
            tvStatusLog.text = "Initiating store-and-forward burst sync to ${engine.serverUrl}/api/sync-batch ..."
            engine.burstSyncOfflineQueue()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        engine.shutdown()
    }

    private fun bindViews() {
        etServerUrl = findViewById(R.id.etServerUrl)
        etDeviceId = findViewById(R.id.etDeviceId)
        btnToggleSensor = findViewById(R.id.btnToggleSensor)
        switchStealthMode = findViewById(R.id.switchStealthMode)
        tvQueuedCount = findViewById(R.id.tvQueuedCount)
        btnBurstSync = findViewById(R.id.btnBurstSync)
        tvClassificationBadge = findViewById(R.id.tvClassificationBadge)
        tvMeanCn0 = findViewById(R.id.tvMeanCn0)
        tvAgc = findViewById(R.id.tvAgc)
        tvSatellites = findViewById(R.id.tvSatellites)
        tvClockJump = findViewById(R.id.tvClockJump)
        tvSpeedCompare = findViewById(R.id.tvSpeedCompare)
        tvPosition = findViewById(R.id.tvPosition)
        tvConstellations = findViewById(R.id.tvConstellations)
        tvStatusLog = findViewById(R.id.tvStatusLog)
    }

    private fun ensurePermissionsAndStart() {
        val hasFine = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (hasFine) {
            startCollector()
        } else {
            locationPermissionLauncher.launch(
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                )
            )
        }
    }

    private fun syncConfigToEngine() {
        val url = etServerUrl.text.toString().trim()
            .ifEmpty { getString(R.string.default_server_url) }
        val devId = etDeviceId.text.toString().trim()
            .ifEmpty { buildDefaultDeviceId() }
        engine.serverUrl = url
        engine.deviceId = devId
        engine.stealthOfflineMode = switchStealthMode.isChecked
    }

    private fun startCollector() {
        syncConfigToEngine()
        if (engine.start()) {
            btnToggleSensor.text = getString(R.string.btn_stop_sensor)
            btnToggleSensor.backgroundTintList = ColorStateList.valueOf(
                ContextCompat.getColor(this, R.color.accent_crimson)
            )
            btnToggleSensor.setTextColor(ContextCompat.getColor(this, R.color.text_primary))
            etServerUrl.isEnabled = false
            etDeviceId.isEnabled = false
            updateClassificationBadge("ACQUIRING")
            tvStatusLog.text = "Raw GnssMeasurements + IMU active. Streaming every 2s -> ${engine.serverUrl}"
        } else {
            tvStatusLog.text = "Failed to start GNSS collector. Check Location settings and permissions."
        }
    }

    private fun stopCollector() {
        engine.stop()
        btnToggleSensor.text = getString(R.string.btn_start_sensor)
        btnToggleSensor.backgroundTintList = ColorStateList.valueOf(
            ContextCompat.getColor(this, R.color.accent_emerald)
        )
        btnToggleSensor.setTextColor(ContextCompat.getColor(this, R.color.bg_tactical))
        etServerUrl.isEnabled = true
        etDeviceId.isEnabled = true
        updateClassificationBadge("STANDBY")
        tvStatusLog.text = "Sensor stopped. ${engine.getQueuedCount()} packets in offline queue."
    }

    override fun onTelemetryUpdated(
        packet: TelemetryIn,
        response: TelemetryResponse?,
        queuedCount: Int,
        statusMessage: String
    ) {
        updateQueuedCount(queuedCount)

        val badgeLabel = when {
            response?.classification != null -> response.classification.uppercase(Locale.US)
            packet.deliveryMode == "store_forward" -> "BUFFERED"
            else -> "LIVE"
        }
        updateClassificationBadge(badgeLabel)

        val cn0StdStr = packet.cn0StdDbHz?.let { String.format(Locale.US, " ±%.1f", it) } ?: ""
        tvMeanCn0.text = String.format(Locale.US, "%.1f%s", packet.meanCn0DbHz, cn0StdStr)

        tvAgc.text = if (packet.agcDb != null) {
            val baseStr = packet.agcBaselineDb?.let { String.format(Locale.US, " / %.1f", it) } ?: ""
            String.format(Locale.US, "%.1f%s", packet.agcDb, baseStr)
        } else {
            "N/A (chipset)"
        }

        tvSatellites.text = String.format(
            Locale.US,
            "%d / %d",
            packet.satellitesUsed,
            packet.satellitesVisible
        )

        tvClockJump.text = packet.clockBiasJumpNs?.let {
            String.format(Locale.US, "%+.1f ns", it)
        } ?: "--"

        val imuStr = packet.imuSpeedMps?.let { String.format(Locale.US, "%.1f", it) } ?: "--"
        val gnssStr = packet.gnssSpeedMps?.let { String.format(Locale.US, "%.1f", it) } ?: "--"
        tvSpeedCompare.text = "IMU $imuStr | GNSS $gnssStr"

        tvPosition.text = String.format(
            Locale.US,
            "%.5f, %.5f (±%.0fm)",
            packet.lat,
            packet.lon,
            packet.accuracyM
        )

        val c = packet.constellations
        tvConstellations.text = listOf(
            formatConstellation("GPS", c["GPS"]),
            formatConstellation("GAL", c["GALILEO"]),
            formatConstellation("GLO", c["GLONASS"]),
            formatConstellation("BDS", c["BEIDOU"])
        ).joinToString("  |  ")

        tvStatusLog.text = statusMessage
    }

    override fun onSyncCompleted(
        success: Boolean,
        ingested: Int,
        threatsDetected: Int,
        queuedCount: Int,
        latestClassification: String?,
        message: String
    ) {
        updateQueuedCount(queuedCount)
        if (latestClassification != null) {
            updateClassificationBadge(latestClassification.uppercase(Locale.US))
        }
        tvStatusLog.text = message
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    private fun updateQueuedCount(count: Int) {
        tvQueuedCount.text = String.format(Locale.US, "QUEUED: %d packets", count)
    }

    private fun updateClassificationBadge(state: String) {
        tvClassificationBadge.text = state
        val colorRes = when (state.lowercase(Locale.US)) {
            "normal" -> R.color.accent_emerald
            "multipath" -> R.color.accent_amber
            "jamming" -> R.color.accent_crimson
            "spoofing" -> R.color.accent_violet
            "buffered" -> R.color.accent_amber
            "acquiring", "live" -> R.color.accent_cyan
            else -> R.color.accent_slate
        }
        val bg = tvClassificationBadge.background.mutate() as? GradientDrawable
        bg?.setColor(ContextCompat.getColor(this, colorRes))
        val useDarkText = state.lowercase(Locale.US) in setOf("normal", "multipath", "buffered", "acquiring", "live")
        tvClassificationBadge.setTextColor(
            ContextCompat.getColor(this, if (useDarkText) R.color.bg_tactical else R.color.text_primary)
        )
    }

    private fun formatConstellation(shortName: String, stats: ConstellationMetrics?): String {
        return if (stats == null) {
            "$shortName: --"
        } else {
            String.format(Locale.US, "%s: %d (%.0f)", shortName, stats.count, stats.meanCn0)
        }
    }

    private fun buildDefaultDeviceId(): String {
        val model = (Build.MODEL ?: "android")
            .lowercase(Locale.US)
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .take(14)
        return "android-$model"
    }
}
