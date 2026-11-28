# JAMMAP — Demo Video Production & 3-Minute Live Pitch Playbook

**Event:** European Defense Tech Hackathon (EDTH Berlin 2026)  
**Target Formats:** 90-Second Submission Demo Video + 3-Minute Live Stage Pitch (`docs/slides.html` + Live C2 App)

---

## 1. Pre-Flight Checklist (T-5 Minutes Before Recording or Stage)

Run through these exact steps so the live demo is rock-solid and predictable:

### A. Launch & Verify the Local Stack
```bash
cd /Users/adicadi/Aditya/Projects/jammap
./scripts/run_dev.sh
```
Verify the terminal banner prints your active macOS Wi-Fi LAN IP (e.g., `192.168.1.118`):
- **C2 Dashboard (Local):** `http://localhost:5173`
- **Mobile QR Sensor URL (LAN):** `http://192.168.1.118:5173/sensor` *(replace with whatever `ipconfig getifaddr en0` prints)*
- **Backend Health Check:**
  ```bash
  curl -s http://localhost:8000/api/health
  ```
  Confirm `"status": "ok"` and `"scenario": "baltic_kaliningrad"`.

### B. Verify Browser Tabs & Files Ready
1. **Tab 1 — Pitch Deck:** Open `file:///Users/adicadi/Aditya/Projects/jammap/docs/slides.html` in Chrome/Edge. Press `F` to test fullscreen and `N` to verify speaker notes toggle.
2. **Tab 2 — Live Tactical C2:** Open `http://localhost:5173`.
   - Confirm top-left pill reads **`LIVE WS`** (green dot).
   - Confirm active scenario tab is **`Baltic / Kaliningrad`**.
   - Confirm map layer toggles (top-right map HUD): **`Sensor Nodes`**, **`Triangulated Emitters + CEP`**, and **`GPSJam.org (High-Alt ADS-B)`** are all checked ON.
3. **Sample Real-Format Android Trace Ready:** Have Finder / file-picker pre-pointed at:
   ```
   /Users/adicadi/Aditya/Projects/jammap/backend/sample_data/berlin_field_test_gnsslogger.csv
   ```
   *(Contains 15 epochs from a Pixel 8 Pro trace across GPS/Galileo/GLONASS/BeiDou transitioning from **Nominal** → **Multipath [Blocked]** → **Barrage Jamming [AGC Δ -8.5 dB]**.)*
4. **Smartphone Ready (Same Wi-Fi):**
   - Connect 1 Android (or iPhone) to the **exact same Wi-Fi network** as your Mac.
   - Pre-test scanning **`Connect Phone (QR)`** once so `/sensor` loads instantly (or keep `http://<LAN_IP>:5173/sensor` open in a phone tab).
   - Clear any stale offline queue in the PWA before starting.
5. **macOS Hygiene:**
   - Enable **Do Not Disturb** (Focus → Do Not Disturb).
   - Browser zoom at **100%**, hide bookmarks bar (`Cmd+Shift+B`), close Slack/Mail/notifications.

---

## 2. Optional Killer B-Roll: 60-Second Real Android Hardware Field Test

Capture genuine physical Android raw GNSS telemetry in 60 seconds with **zero app compilation** using Google's official Play Store **GNSSLogger**:

1. **Install & Configure (once):**
   - Install **GNSSLogger** (by Google LLC) from Google Play on an Android phone (Pixel, Samsung, Qualcomm Android 10+ with AGC support).
   - Open GNSSLogger → **Settings** tab → enable **`Measurements`** and **`Location`**.
   - Enable **Developer Options → USB Debugging** on the phone.
2. **Record the 60-Second Walk:**
   - Step **outside** (clear sky view) → tap **Log → Start Log** → wait **20 seconds** (captures Nominal: high $C/N_0 \approx 38\text{ dB-Hz}$, stable AGC).
   - Walk **into a concrete stairwell, basement, or elevator** → wait **20 seconds** (captures Urban/Indoor Multipath: $C/N_0$ drops below $24\text{ dB-Hz}$, **AGC stays near 0 dB delta**).
   - Step back **outside** for **10 seconds** → tap **Stop Log**.
3. **One-Command USB Pull & Live Ingest:**
   Plug the phone into your Mac via USB and run:
   ```bash
   ./scripts/pull_android_gnss.sh
   ```
   The script automatically finds the newest `gnss_log_*.txt` via `adb`, uploads it to `POST /api/upload-gnsslogger`, and prints the per-epoch classification breakdown in the terminal while plotting your live hardware node (cyan ring) on `http://localhost:5173`.
4. **Why This Kills in the Demo:** You can point straight at the **Forensics Drawer** and tell judges: *"This is a real Android phone walking into concrete right here in Berlin—our AGC physics gate classified it as `MULTIPATH` and blocked the false alert automatically."*

---

## 3. 90-Second Demo Video — Shot-by-Shot Storyboard

**Pacing Target:** ~225 words total (~150 WPM — crisp, authoritative, zero rushing).  
**Format:** 1920×1080 (16:9), 30/60 fps, dark tactical C2 fullscreen.

| Timestamp | Exact UI Clicks & On-Screen Visual Focus | Word-for-Word Voiceover Script |
| :--- | :--- | :--- |
| **0:00 – 0:15**<br>*(The Blind Spot)* | Start on `http://localhost:5173` (**`Baltic / Kaliningrad`** scenario). Hover over the dashed amber **`GPSJam.org (High-Alt ADS-B)`** circles, then uncheck and re-check the **`GPSJam.org (High-Alt ADS-B)`** toggle in the top-right map HUD. Highlight the crimson **`ADS-B Blind Spot`** KPI cell. | *"Public GPS jamming maps rely on commercial airliners above ten thousand feet—leaving a huge blind spot at ground and sea level. This is JAMMAP: a zero-hardware, crowdsourced terrestrial EW intelligence network. Here in the Baltic, high-altitude ADS-B completely misses this coastal Kaliningrad barrage jammer and Gdansk Bay maritime spoofer."* |
| **0:15 – 0:35**<br>*(RF Physics & Multipath Gate)* | Click a **violet** `MULTIPATH` node on the map to open the **Signal Forensics Drawer** (point to the $C/N_0$ vs. AGC quadrant plot showing low $C/N_0$ + flat AGC), then click a **crimson** `JAMMING` emitter (`EMIT-01`) to show AGC drop, multi-constellation collapse, and triangulated **CEP** ring. | *"Why isn't this just a noisy GPS-accuracy map? Real RF physics. Modern Android chipsets expose raw carrier-to-noise and hardware Automatic Gain Control across GPS, Galileo, and GLONASS. When a vehicle enters a tunnel or garage, signal drops—but AGC stays flat, so JAMMAP blocks the false positive. Real jamming compresses the receiver front-end and collapses every constellation at once, letting us triangulate the emitter's CEP."* |
| **0:35 – 0:55**<br>*(Real Android Raw GNSS CSV)* | Click **`Berlin Live`** in the top scenario bar. Click **`GNSSLogger CSV`** in the top bar → select `backend/sample_data/berlin_field_test_gnsslogger.csv`. Watch the cyan-ringed **Live Hardware Node** appear in Berlin. Click it to open the **Forensics Drawer** timeline showing `NOMINAL` → `MULTIPATH` → `JAMMING`. | *"Watch it work on real Android `GNSSLogger` raw data. Uploading this Pixel 8 Pro trace straight into our FastAPI engine, you can watch the timeline transition in real time: healthy open sky, into an urban canyon correctly filtered as multipath, and then a sharp minus-eight-point-five dB AGC drop triggering a confirmed jamming alert."* |
| **0:55 – 1:15**<br>*(Live QR Phone + Store-and-Forward)* | Click **`Connect Phone (QR)`** in the top bar (briefly show the QR modal, close it). Switch to phone screen overlay (or picture-in-picture) on `/sensor`: flip **`STEALTH / COMMS-DENIED MODE`** ON, tap **`Barrage Jamming`** twice (watch **`BUFFERED QUEUE: 2 PKTS`**), then tap **`Burst Sync Now (2)`**. Show the **`Store & Forward`** KPI increment and the node update live on Berlin map. | *"To protect OPSEC in contested areas, JAMMAP isn't built for frontline soldier phones—it rides on commercial maritime, logistics, and border fleets with an offline Stealth Mode. Watch this phone buffer RF anomalies locally with zero cellular transmission, then burst-sync the entire batch over `/api/sync-batch` the moment connectivity returns."* |
| **1:15 – 1:30**<br>*(NATO ATAK CoT & Close)* | Click an active emitter in the Threat Feed → scroll inside the **Forensics Drawer** to the live **ATAK CoT XML** preview (`a-h-G-E-X-J` / `a-h-G-E-X-S`). Click **`ATAK CoT`** in the top bar to download the `.cot` file. Finish with a clean zoom-out on the Baltic tactical map. | *"Every triangulated emitter exports in one click as standards-compliant MIL-STD-2525 ATAK Cursor-on-Target XML and GeoJSON—ready for NATO C2 and maritime authorities. Zero dedicated RF hardware. Sovereign European PNT resilience. That's JAMMAP."* |

---

## 4. 3-Minute Live Stage Pitch Timing Guide

Aligned 1:1 with [`docs/slides.html`](file:///Users/adicadi/Aditya/Projects/jammap/docs/slides.html). Keep **Tab 1** on `slides.html` (fullscreen) and **Tab 2** on `http://localhost:5173`. Use `Cmd+Tab` or `Ctrl+Tab` once for the live demo block.

| Time | Slide / Window | Key Beat & Action |
| :--- | :--- | :--- |
| **0:00 – 0:15** | **Slide 1 — Cover** | Hook: *"Today, Europe tracks GPS jamming using passenger jets at 35,000 feet. We built JAMMAP to close the ground and maritime blind spot."* |
| **0:15 – 0:35** | **Slide 2 — The Blind Spot** | Point to the altitude cross-section: aircraft ADS-B (6h lag, >10k ft, coarse hexes) misses coastal Kaliningrad jammers, Baltic ships, logistics convoys, and low-alt drones. |
| **0:35 – 0:55** | **Slide 3 — The Insight** | Zero hardware CapEx: Android raw `GnssMeasurements` ($C/N_0$ + AGC + Clock + IMU). **Explicitly state OPSEC-first:** commercial maritime/logistics/border fleets + offline Store-and-Forward — *never* frontline soldier phones. |
| **0:55 – 1:15** | **Slide 4 — Real RF Physics** | Point to the 4 quadrants: Concrete tunnel drops $C/N_0$ with flat AGC (**blocked**). Barrage jamming drops AGC $\le -3.5\text{ dB}$ + multi-constellation $C/N_0$. Spoofing spikes uniform $C/N_0$ + Clock/IMU/Galileo divergence. |
| **1:15 – 1:30** | **Slide 5 — Architecture** | 15-second left-to-right sweep: Kotlin / GNSSLogger / PWA → FastAPI RF Engine → Pure-Python DBSCAN CEP Solver → Live WebSocket C2 + **MIL-STD-2525 ATAK CoT XML**. |
| **1:30 – 2:25** | **Slide 6 → LIVE DEMO** *(55s)* | Flash Slide 6 for 3 seconds, switch to **`http://localhost:5173`**:<br>1. Toggle **`GPSJam.org (High-Alt ADS-B)`** on Baltic map (10s).<br>2. Switch to **`Berlin Live`**, click **`GNSSLogger CSV`** → upload `berlin_field_test_gnsslogger.csv` → open Forensics Drawer showing Multipath blocked → Jamming (20s).<br>3. Trigger **`Burst Sync Now`** from pre-paired phone on `/sensor` OR click **`Inject Threat` → `Barrage Jamming Wave`** (15s).<br>4. Click **`ATAK CoT`** button & flash XML `a-h-G-E-X-J` (10s). |
| **2:25 – 2:42** | **Slide 7 — Market & Moat** | Quick contrast vs. GPSJam.org (aerial/laggy) & Zephr.xyz (US/AFRL, closed). Baltic maritime & Eastern flank fleet beachhead + data-network flywheel. |
| **2:42 – 3:00** | **Slide 8 — Verified + Ask** | Hit proof points (**20/20 pytest**, native Kotlin app, live C2 + PWA, pure-Python CEP, ATAK CoT, real ADB pipeline) and deliver the 3-part **Ask** (Baltic pilot fleets, EW operator feedback, dual-use backers). |
| **Q&A** | **Slide 9 — Appendix** | Keep Slide 9 ready on screen for instant visual backing on garages/tunnels, OPSEC, legal Berlin testing, and non-AGC phones. |

### Venue Wi-Fi / Live Demo Fallback Protocol (Zero-Panic Plan)
If venue Wi-Fi blocks phone-to-laptop LAN traffic or drops during your slot:
1. **Everything on `localhost:5173` still runs 100% offline** (FastAPI + Vite + Leaflet + SQLite/in-memory + CSV upload + `Inject Threat` require zero internet — only basemap tiles cache in Chrome, so pan Baltic & Berlin once before going on stage!).
2. **If phone `/sensor` can't reach LAN:** Skip QR pairing and use **`Inject Threat` → `Click Map to Place Jammer`** on `Berlin Live` + **`GNSSLogger CSV`** upload (`berlin_field_test_gnsslogger.csv`). You still prove real raw GNSS ingestion, multipath filtering, live triangulation, and ATAK CoT XML!
3. **Total laptop/browser crash fallback:** Keep your exported 90-second MP4 (`jammap_demo_90s.mp4`) open in QuickTime Player on a separate macOS Space so you can swipe over in 1 second.

---

## 5. macOS Screen Recording & Export Tips

### Recording Clean 1080p 16:9 Footage
1. **Display / Window Framing:**
   - Press **`Cmd+Shift+5`** → select **Record Selected Portion** (or full 16:9 screen).
   - Size the browser window cleanly to **1920×1080** (or 1280×720 scaled cleanly) so there are no black bars or macOS menu-bar clutter.
   - In **Options** (`Cmd+Shift+5`), choose your external mic / AirPods (avoid built-in fan noise) and uncheck *Show Floating Thumbnail* if doing back-to-back takes.
2. **Visual Polish Checklist:**
   - macOS **Dark Mode ON**, **Do Not Disturb ON**.
   - Browser zoom **100%** (`Cmd+0`), Chrome DevTools closed, bookmarks hidden (`Cmd+Shift+B`).
   - Pre-load Baltic & Berlin map tiles by visiting both scenarios once before hitting Record so CARTO dark tiles render instantaneously with zero gray squares.
   - Move the mouse smoothly and pause **1.5 seconds** on each KPI / Forensics chart so viewers can read the numbers.
3. **Exporting Slides to PDF (for Hackathon Submission Portal):**
   - Open `docs/slides.html` in Chrome → press **`P`** (or `Cmd+P`).
   - Set **Destination:** `Save as PDF`, **Layout:** `Landscape`, **Margins:** `None`, **Background graphics:** `Checked ON`.
   - Result: crisp 9-page 16:9 dark-tactical PDF deck.
4. **Fast Trim & Web-Ready MP4 Compression (Optional `ffmpeg`):**
   ```bash
   # Convert macOS .mov screen recording to crisp, lightweight 1080p H.264 MP4
   ffmpeg -i jammap_raw.mov -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#070b12" \
     -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -c:a aac -b:a 160k -movflags +faststart \
     jammap_demo_90s.mp4
   ```
