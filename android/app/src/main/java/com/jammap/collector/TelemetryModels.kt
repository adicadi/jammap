package com.jammap.collector

import com.google.gson.Gson
import com.google.gson.GsonBuilder
import com.google.gson.annotations.SerializedName

/**
 * Matches docs/ARCHITECTURE.md Section 2:
 * - POST /api/telemetry -> TelemetryIn / TelemetryResponse
 * - POST /api/sync-batch -> SyncBatchRequest / SyncBatchResponse
 */
data class ConstellationMetrics(
    @SerializedName("count")
    val count: Int,
    @SerializedName("mean_cn0")
    val meanCn0: Double
)

data class TelemetryIn(
    @SerializedName("device_id")
    val deviceId: String,
    @SerializedName("device_type")
    val deviceType: String = "android_raw",
    @SerializedName("timestamp")
    val timestamp: String,
    @SerializedName("lat")
    val lat: Double,
    @SerializedName("lon")
    val lon: Double,
    @SerializedName("altitude_m")
    val altitudeM: Double,
    @SerializedName("accuracy_m")
    val accuracyM: Double,
    @SerializedName("mean_cn0_dbhz")
    val meanCn0DbHz: Double,
    @SerializedName("cn0_std_dbhz")
    val cn0StdDbHz: Double? = null,
    @SerializedName("agc_db")
    val agcDb: Double? = null,
    @SerializedName("agc_baseline_db")
    val agcBaselineDb: Double? = null,
    @SerializedName("satellites_visible")
    val satellitesVisible: Int,
    @SerializedName("satellites_used")
    val satellitesUsed: Int,
    @SerializedName("constellations")
    val constellations: Map<String, ConstellationMetrics> = emptyMap(),
    @SerializedName("clock_bias_ns")
    val clockBiasNs: Double? = null,
    @SerializedName("clock_bias_jump_ns")
    val clockBiasJumpNs: Double? = null,
    @SerializedName("gnss_speed_mps")
    val gnssSpeedMps: Double? = null,
    @SerializedName("imu_speed_mps")
    val imuSpeedMps: Double? = null,
    @SerializedName("constellation_divergence_m")
    val constellationDivergenceM: Double? = null,
    @SerializedName("delivery_mode")
    val deliveryMode: String = "live",
    @SerializedName("simulated_label")
    val simulatedLabel: String? = null
)

data class TelemetryResponse(
    @SerializedName("id")
    val id: String? = null,
    @SerializedName("classification")
    val classification: String? = null,
    @SerializedName("confidence")
    val confidence: Double? = null,
    @SerializedName("severity")
    val severity: Double? = null,
    @SerializedName("reasons")
    val reasons: List<String>? = null,
    @SerializedName("agc_delta_db")
    val agcDeltaDb: Double? = null
)

data class SyncBatchRequest(
    @SerializedName("device_id")
    val deviceId: String,
    @SerializedName("records")
    val records: List<TelemetryIn>
)

data class SyncBatchResponse(
    @SerializedName("ingested")
    val ingested: Int = 0,
    @SerializedName("threats_detected")
    val threatsDetected: Int = 0,
    @SerializedName("records")
    val records: List<TelemetryResponse>? = null
)

object TelemetryJson {
    val gson: Gson = GsonBuilder()
        .serializeNulls()
        .create()

    fun toJson(packet: TelemetryIn): String = gson.toJson(packet)

    fun fromJson(json: String): TelemetryIn = gson.fromJson(json, TelemetryIn::class.java)

    fun toBatchJson(request: SyncBatchRequest): String = gson.toJson(request)

    fun parseTelemetryResponse(json: String): TelemetryResponse =
        gson.fromJson(json, TelemetryResponse::class.java)

    fun parseSyncBatchResponse(json: String): SyncBatchResponse =
        gson.fromJson(json, SyncBatchResponse::class.java)
}
