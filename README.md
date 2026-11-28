# JAMMAP

**Crowdsourced Ground-Level GNSS Jamming & Spoofing Intelligence Network**

Built for [European Defense Tech Hackathon — Berlin 2026](https://events.eurodefense.tech/berlin-2026).

---

## Why JAMMAP?

Open GNSS interference maps (e.g., GPSJam.org, Flightradar24) rely on **high-altitude commercial aircraft ADS-B** data—creating a critical blind spot for **ground-level, low-altitude drone, maritime, and tactical border jamming & spoofing** across the Baltics, Poland, Finland, and the Black Sea.

**JAMMAP** turns existing terrestrial Android devices (commercial fleets, maritime vessels, border patrol, logistics trucks, and store-and-forward field units) into a passive, sovereign European EW intelligence network—with zero dedicated RF hardware required.

---

## System Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full signal-physics model and REST/WebSocket API contract.

| Component | Directory | Key Capabilities |
| :--- | :--- | :--- |
| **Backend EW Engine** | `backend/` | FastAPI + WebSocket `/ws/live`, pure-Python RF physics classifier (`normal` / `multipath` / `jamming` / `spoofing` + spatial corroboration), Haversine DBSCAN clustering & emitter CEP geolocation, MIL-STD-2525 **ATAK CoT XML** (`/api/cot`) + GeoJSON (`/api/geojson`), **Store-and-Forward** batch sync (`/api/sync-batch`), Google **Android GNSSLogger CSV** parser (`/api/upload-gnsslogger`), Baltic/Black Sea/Berlin simulator. |
| **Tactical C2 & Mobile PWA** | `frontend/` | React + Vite + TypeScript + Leaflet dark tactical C2 center (`/`), GPSJam.org high-altitude ADS-B blind-spot contrast overlay, Signal Forensics Drawer ($C/N_0$ vs. AGC quadrant diagnostic plot & timeline), live ATAK CoT preview, scannable QR onboarding modal, and mobile `/sensor` PWA with offline queue. |
| **Native Android Collector** | `android/` | Kotlin app using Android's `GnssMeasurementsEvent.Callback` (`Cn0DbHz`, hardware `AGC`, GPS/Galileo/GLONASS/BeiDou constellations, `clock.biasNanos`) + `SensorManager` IMU dead-reckoning + persistent JSONL offline store-and-forward queue. |
| **Field & DevOps Scripts** | `scripts/` | `run_dev.sh` (auto-detects LAN IP for phone QR onboarding) & `pull_android_gnss.sh` (one-command USB `adb` pull + upload from Google's Play Store `GNSSLogger` app). |

---

## Quick Start

### 1. Run Both Backend & Frontend (LAN-Accessible)
```bash
./scripts/run_dev.sh
```
- **Tactical C2 Dashboard:** `http://localhost:5173` (or `http://localhost:8000` serving the built bundle)
- **Mobile QR Sensor PWA:** `http://<YOUR_LAN_IP>:5173/sensor`
- **Interactive API Docs:** `http://localhost:8000/docs`

### 2. Run Automated Tests & Build
```bash
# Backend unit & integration tests (20 tests)
./backend/.venv/bin/pytest -v backend/tests

# Frontend TypeScript check & production build
cd frontend && npx tsc --noEmit && npm run build
```

### 3. Ingest Real Android Raw GNSS Data (Zero-Build 60s Field Test)
1. Install Google's official **GNSSLogger** app from Google Play on any Android phone.
2. Enable **Measurements** + **Location** and record a short walk (e.g., outside → concrete stairwell/elevator).
3. Plug the Android phone in via USB and run:
```bash
./scripts/pull_android_gnss.sh
```
Or upload `backend/sample_data/berlin_field_test_gnsslogger.csv` directly via the **GNSSLogger CSV** button in the top bar.
