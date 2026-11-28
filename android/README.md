# JAMMAP Android Raw GNSS Collector — Field Guide

Three field-tested ways to feed **real terrestrial sensor telemetry** from any phone into the JAMMAP C2 backend (EDTH Berlin 2026).

---

## Path A — Zero-Build Instant Real Hardware Data (60 Seconds!)

The fastest way to ingest **real Android GNSS chipset `Cn0DbHz`, `AgcDb`, `ConstellationType`, and `BiasNanos`** without compiling an APK:

1. Install Google's official **[GNSSLogger](https://play.google.com/store/apps/details?id=com.google.android.apps.location.gps.gnsslogger)** from the Google Play Store on any Android 8.0+ phone.
2. Open **GNSSLogger** -> **Settings** and enable **`Measurements`** + **`Location`** (leave `GNSS` active).
3. Go to **Log**, tap **Start Log**, and take a 30-second walk (e.g., outdoors with clean sky view -> inside a concrete stairwell or elevator to demonstrate real $C/N_0$ drop with nominal AGC = **Multipath** anti-false-positive filtering).
4. Tap **Stop & Send** (or **Stop Log**).
5. Plug the Android phone into your Mac via USB (with USB Debugging enabled) and run from the repo root:

```bash
./scripts/pull_android_gnss.sh
```

The script automatically locates the newest `gnss_log_*.txt` / `*.csv` file on the phone, pulls it to `/tmp/`, uploads it to `POST http://localhost:8000/api/upload-gnsslogger`, and prints the parsed EW classification summary while populating the live tactical map.

---

## Path B — Native JAMMAP Raw GNSS APK (Live Streaming + Stealth Store-and-Forward)

Full native Kotlin app (`minSdk 26`, `targetSdk 34`) using Android's `LocationManager.registerGnssMeasurementsCallback()`, `GnssStatus.Callback`, `LocationManager.requestLocationUpdates()`, and `Sensor.TYPE_LINEAR_ACCELERATION` IMU fusion.

### Build & Run
1. Open the `android/` directory in **Android Studio** (Hedgehog / Iguana / Jellyfish / Koala / Ladybug+).
2. Let Gradle sync (minimal dependencies: AndroidX + Material + OkHttp + Gson).
3. Connect an Android 8.0+ phone over USB with **Developer Options -> USB Debugging** enabled, and click **Run** (`app`).
4. Start the local JAMMAP stack with `./scripts/run_dev.sh` and enter the printed LAN backend URL (e.g. `http://192.168.1.118:8000`) into **C2 Server URL** on the phone.
5. Tap **START RAW GNSS SENSOR** and grant **Fine Location**.

### Live Capabilities
- **Real-Time RF Metrics (every 2s -> `POST /api/telemetry`):**
  - Per-constellation (`GPS`, `GALILEO`, `GLONASS`, `BEIDOU`) satellite counts & mean $C/N_0$ (`dB-Hz`) + standard deviation.
  - Hardware **AGC (`dB`)** via API 33+ `GnssAutomaticGainControl` and API 26+ `GnssMeasurement.automaticGainControlLevelDb` (with graceful fallback when a chipset omits AGC), plus an adaptive rolling `agc_baseline_db` updated only during nominal lock.
  - Receiver **`GnssClock` bias jump (`ns`)** after subtracting expected oscillator drift (`driftNanosPerSecond * dt`).
  - Short-window leaky-integrated **IMU speed vs. GNSS speed (`m/s`)** for spoofing divergence detection.
- **Stealth / Store-and-Forward Mode:**
  - Toggle **Stealth / Store-and-Forward Mode** ON (or walk out of Wi-Fi/cellular coverage) to buffer telemetry locally into persistent JSON-lines storage (`offline_telemetry.jsonl`) with zero RF transmission.
  - When back in safe comms, tap **BURST SYNC NOW** to push the entire backlog via `POST /api/sync-batch` (`delivery_mode: "store_forward"`).

---

## Path C — Instant Browser QR Sensor (Any Phone, Zero Install)

1. Start the dev stack with `./scripts/run_dev.sh`.
2. Scan the QR code shown in the JAMMAP C2 Dashboard (or navigate directly to `http://<LAN_IP>:5173/sensor`) from any Android or iPhone browser.
3. Grant browser location access to immediately join the live Berlin tactical picture as a `mobile_pwa` sensor node.
