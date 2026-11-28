# JAMMAP — Shared System Architecture & API Contract

This document is the single source of truth for the Backend (`backend/`), Tactical C2 Dashboard & Mobile PWA (`frontend/`), and Android Raw GNSS Collector (`android/`).

---

## 1. Core EW Signal-Physics Model

Each telemetry report represents a snapshot from a terrestrial sensor node (Android raw `GnssMeasurements`, Google `GNSSLogger` CSV, Mobile PWA, or Fleet Simulator):

### Classification States (`classification`)
1. **`normal`** — Healthy GNSS reception:
   - Mean $C/N_0 \ge 28\text{ dB-Hz}$, normal AGC (baseline ~`0` to `-3 dB` delta), $\ge 6$ satellites across $\ge 2$ constellations, IMU/GNSS velocity delta $< 5\text{ m/s}$, no sudden position/clock jump.
2. **`multipath`** *(Urban Canyon / Tunnel / Indoor — Anti-False-Positive Filter)*:
   - $C/N_0$ drops ($< 26\text{ dB-Hz}$) OR satellite count drops ($< 5$), **BUT** AGC remains near nominal (`agc_delta_db > -2.5` or unavailable without correlated peer drops) and no contradictory high-$C/N_0$ lock, OR only a single isolated node degrades while nearby nodes ($< 1.5\text{ km}$) stay healthy.
   - Crucial operationally: prevents garages, tunnels, and dense Berlin streets from triggering fake EW alerts.
3. **`jamming`** *(Barrage / Narrowband RF Denial)*:
   - Sharp **AGC drop** (`agc_delta_db <= -3.5 dB` — receiver front-end compresses due to broadband noise power) **AND** **$C/N_0$ collapse** (`mean_cn0_dbhz < 24.0` or `cn0_drop_db >= 8.0`) across multiple constellations (GPS + Galileo + GLONASS), OR `satellites_used <= 3` with depressed AGC, **boosted in confidence when $\ge 2$ spatially proximate nodes corroborate**.
4. **`spoofing`** *(Meaconing / Synthetic GNSS Signal Injection)*:
   - **High or suspiciously uniform $C/N_0$** (`mean_cn0_dbhz >= 34.0` or low variance across satellites despite anomalous geometry), **PLUS** one or more physical contradictions:
     - **Clock/Pseudorange jump:** `abs(clock_bias_jump_ns) >= 500.0`
     - **Position jump:** implied speed between consecutive fixes $> 80\text{ m/s}$ (for ground/maritime assets)
     - **IMU divergence:** `abs(gnss_speed_mps - imu_speed_mps) >= 8.0` (phone/vehicle IMU disagrees with GNSS trajectory)
     - **Multi-constellation divergence:** `constellation_divergence_m >= 50.0` (e.g., GPS L1 spoofed while Galileo/GLONASS reports true location)

---

## 2. REST & WebSocket API Contract (Base URL: `http://<host>:8000`)

### `GET /api/health`
Returns `{ "status": "ok", "active_nodes": int, "active_threats": int, "scenario": str }`.

### `POST /api/telemetry`
Ingest a single live telemetry packet from Android, PWA, or Simulator.

**Request JSON (`TelemetryIn`):**
```json
{
  "device_id": "android-berlin-01",
  "device_type": "android_raw | mobile_pwa | maritime_ais | logistics_truck | border_patrol | uav_store_forward",
  "timestamp": "2026-11-28T15:00:00Z",
  "lat": 54.6872,
  "lon": 19.9001,
  "altitude_m": 12.0,
  "accuracy_m": 4.5,
  "mean_cn0_dbhz": 18.2,
  "cn0_std_dbhz": 2.1,
  "agc_db": -9.4,
  "agc_baseline_db": -1.5,
  "satellites_visible": 14,
  "satellites_used": 3,
  "constellations": {
    "GPS": { "count": 4, "mean_cn0": 17.5 },
    "GALILEO": { "count": 4, "mean_cn0": 18.8 },
    "GLONASS": { "count": 3, "mean_cn0": 18.1 },
    "BEIDOU": { "count": 3, "mean_cn0": 18.4 }
  },
  "clock_bias_ns": 120.0,
  "clock_bias_jump_ns": 12.0,
  "gnss_speed_mps": 14.2,
  "imu_speed_mps": 14.0,
  "constellation_divergence_m": 4.0,
  "delivery_mode": "live | store_forward",
  "simulated_label": null
}
```
*(Fields like `agc_db`, `agc_baseline_db`, `clock_bias_ns`, `clock_bias_jump_ns`, `gnss_speed_mps`, `imu_speed_mps`, `constellation_divergence_m`, `constellations`, `cn0_std_dbhz` are optional with sensible defaults so simple PWA devices can post lightweight payloads while Android raw collectors post full RF metrics.)*

**Response JSON (`TelemetryRecord`):**
Includes all input fields plus:
```json
{
  "id": "uuid",
  "classification": "normal | multipath | jamming | spoofing",
  "confidence": 0.91,
  "severity": 0.84,
  "reasons": ["AGC dropped -7.9 dB below baseline", "Multi-constellation C/N0 collapsed to 18.2 dB-Hz"],
  "agc_delta_db": -7.9
}
```

### `POST /api/sync-batch`
Offline **Store-and-Forward** burst upload from contested/disconnected devices.
**Request:** `{ "device_id": "...", "records": [ TelemetryIn, ... ] }`
**Response:** `{ "ingested": int, "threats_detected": int, "records": [ TelemetryRecord, ... ] }`

### `POST /api/upload-gnsslogger`
Multipart file upload (`file`) or raw text body containing a **Google Android GNSSLogger** CSV (`Raw,...` and `Fix,...` lines). Parses `Cn0DbHz`, `AgcDb`, `ConstellationType`, `BiasNanos`, computes per-epoch summaries, ingests them into the live store, and returns `{ "epochs_ingested": int, "summary": { ... }, "records": [...] }`.

### `GET /api/state`
Full tactical snapshot for dashboard initialization & polling fallback:
```json
{
  "scenario": "baltic_kaliningrad | black_sea | berlin_live",
  "stats": {
    "total_nodes": 42,
    "jammed_nodes": 11,
    "spoofed_nodes": 6,
    "multipath_filtered": 4,
    "active_emitters": 2,
    "store_forward_packets": 18,
    "aircraft_blindspot_pct": 68
  },
  "nodes": [
    {
      "device_id": "...",
      "device_type": "...",
      "lat": 54.68,
      "lon": 19.90,
      "classification": "jamming",
      "confidence": 0.92,
      "severity": 0.85,
      "mean_cn0_dbhz": 17.5,
      "agc_delta_db": -7.2,
      "satellites_used": 3,
      "delivery_mode": "live",
      "last_seen": "2026-11-28T15:00:00Z",
      "reasons": ["..."],
      "history": [
        { "timestamp": "...", "mean_cn0_dbhz": 38.0, "agc_delta_db": -0.3, "classification": "normal", "satellites_used": 12 }
      ]
    }
  ],
  "emitters": [
    {
      "id": "EMIT-01",
      "threat_type": "jamming | spoofing",
      "estimated_lat": 54.7104,
      "estimated_lon": 20.4522,
      "cep_radius_m": 4200.0,
      "affected_radius_m": 38000.0,
      "confidence": 0.93,
      "estimated_erp_w": 120.0,
      "corroborating_nodes": 9,
      "first_detected": "...",
      "last_updated": "...",
      "region_label": "Kaliningrad Coastal Sector",
      "aircraft_visible": false,
      "reasons": ["..."],
      "node_ids": ["..."]
    }
  ],
  "aircraft_layer": [
    {
      "id": "ADSB-HEX-01",
      "lat": 55.1,
      "lon": 20.2,
      "radius_m": 65000,
      "nic_degradation": 0.72,
      "label": "High-Altitude ADS-B Zone (GPSJam.org equivalent — 6h lag, >10,000ft only)"
    }
  ],
  "recent_alerts": [
    {
      "id": "...",
      "timestamp": "...",
      "device_id": "...",
      "classification": "spoofing",
      "confidence": 0.94,
      "lat": 54.42,
      "lon": 18.65,
      "summary": "GPS/Galileo 142m divergence + IMU mismatch on vessel BALTIC-07"
    }
  ]
}
```

### `POST /api/scenario/{name}`
Switches active simulation scenario (`baltic_kaliningrad`, `black_sea`, `berlin_live`) and optionally resets simulated nodes while preserving real hardware devices.
- `baltic_kaliningrad`: Default showcase! Commercial Baltic vessels, Polish/Lithuanian logistics trucks, border patrol vehicles hitting a Kaliningrad coastal barrage jammer (ground/sea level, missed by high-altitude ADS-B!) + Gdansk Bay maritime spoofing emitter + urban multipath decoys (correctly filtered out!).
- `black_sea`: Odesa–Constanța maritime corridor spoofing + Danube riverine drone/logistics jamming.
- `berlin_live`: Centered on Berlin (`52.5200, 13.4050`) with a few local baseline nodes ready for live Android phone & QR-scanned audience phones!

### `POST /api/scenario/inject`
Demo trigger to inject a live synthetic jamming or spoofing wave at any `(lat, lon)` (e.g., around Berlin venue during pitch!) to demonstrate real-time triangulation.
Body: `{ "threat_type": "jamming | spoofing", "lat": 52.52, "lon": 13.405, "radius_m": 1200, "node_count": 6 }`

### `GET /api/cot` and `GET /api/cot/{emitter_id}`
Returns valid **ATAK Cursor-on-Target (CoT) XML** (`application/xml`) using MIL-STD-2525 hostile EW emitter symbol type (`a-h-G-E-W` / `a-h-G-E-X-J` for jammer, `a-h-G-E-X-S` for spoofer), including `<point lat lon hae ce le/>` and `<detail>` with callsign, confidence, ERP estimate, and corroborating node count.

### `GET /api/geojson`
Returns standard GeoJSON `FeatureCollection` of emitters + affected zones for NATO/GIS integration.

### `WS /ws/live`
Pushes updated state snapshots (or incremental telemetry/emitter updates) every ~1.5s or immediately on new telemetry ingestion.
