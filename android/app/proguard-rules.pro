# Preserve Gson serialized models for JAMMAP telemetry API contract
-keep class com.jammap.collector.TelemetryIn { *; }
-keep class com.jammap.collector.ConstellationMetrics { *; }
-keep class com.jammap.collector.TelemetryResponse { *; }
-keep class com.jammap.collector.SyncBatchRequest { *; }
-keep class com.jammap.collector.SyncBatchResponse { *; }
