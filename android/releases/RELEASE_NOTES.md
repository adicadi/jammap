# Jammap Sensor — Android Raw GNSS Collector (`v1.0.0-edth2026`)

**APK File:** `android/releases/jammap-collector-v1.0.0.apk`  
**Package ID:** `com.jammap.collector`  
**Minimum Android Version:** Android 8.0 (API 26) · Target SDK 34 (Android 14)

---

## What Is Inside This APK

Unlike a mobile web browser (which can only access coarse latitude/longitude), **Jammap Sensor** hooks directly into Android's low-level hardware GNSS stack (`android.location.GnssMeasurementsEvent.Callback`) and inertial sensors (`SensorManager`):

1. **Hardware Carrier-to-Noise Density (`Cn0DbHz`):**
   - Reads per-satellite signal strength across **GPS, Galileo, GLONASS, and BeiDou** every epoch, computing mean $C/N_0$, standard deviation, and per-constellation breakdown.
2. **Hardware Automatic Gain Control (`AgcDb`):**
   - Captures receiver front-end gain compression (API 33+ `gnssAutomaticGainControls` and API 26+ `automaticGainControlLevelDb` fallback) with an adaptive nominal baseline—enabling the backend to distinguish **barrage jamming** (AGC drop + $C/N_0$ collapse) from **urban canyons/tunnels** (flat AGC + $C/N_0$ dip).
3. **Clock Bias Jump & IMU Spoofing Cross-Check:**
   - Tracks nanosecond receiver clock jumps (`clock.biasNanos`) and compares GNSS speed against short-window linear acceleration (`Sensor.TYPE_LINEAR_ACCELERATION`) to flag synthetic meaconing/spoofing.
4. **Offline Store-and-Forward Queue (`OfflineQueue.kt`):**
   - Includes an **Offline store-and-forward mode** toggle that buffers telemetry locally in persistent JSON-lines storage (`offline_telemetry.jsonl`) during comms blackouts or contested RF operation, and flushes in one burst to `POST /api/sync-batch` on command.
5. **Dark Graphite + Signal Amber Instrument UI:**
   - Pre-configured with default Server URL (`https://jammap-silk.vercel.app`, editable to any local LAN IP like `http://192.168.1.118:8000`), live classification badge returned by the backend, satellite/constellation telemetry, and queued offline packet counter.

---

## How to Install on Your Android Phone

### Option 1 — Via USB (`adb`)
```bash
adb install -r /Users/adicadi/Aditya/Projects/jammap/android/releases/jammap-collector-v1.0.0.apk
```

### Option 2 — Direct File Transfer (AirDrop / Drive / GitHub Download)
1. Download `jammap-collector-v1.0.0.apk` onto your Android phone.
2. Tap the file and allow **"Install unknown apps"** when prompted.
3. Open **Jammap Sensor**, grant **Precise Location (`ACCESS_FINE_LOCATION`)**, enter your Server URL (defaults to `https://jammap-silk.vercel.app`, or your local Mac IP `http://<LAN_IP>:8000` when running `./scripts/run_dev.sh`), and tap **Start raw GNSS sensor**.
