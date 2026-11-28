# JAMMAP

**Crowdsourced Ground-Level GNSS Jamming & Spoofing Intelligence Network**

Built for [European Defense Tech Hackathon — Berlin 2026](https://events.eurodefense.tech/berlin-2026).

## Overview

Existing open GNSS interference maps (e.g. GPSJam.org) rely on high-altitude aircraft ADS-B data—leaving a blind spot for low-altitude, maritime, and ground-level tactical jamming and spoofing across Eastern Europe, the Baltics, and the Black Sea.

**JAMMAP** turns everyday Android devices (commercial fleets, maritime vessels, border patrol, logistics trucks, and store-and-forward field units) into a passive, real-time GNSS interference sensor network.

## Core Capabilities

- **Raw GNSS Telemetry (Android `GnssMeasurements`):** Captures carrier-to-noise density ($C/N_0$), Automatic Gain Control (AGC), multi-constellation divergence (GPS / Galileo / GLONASS), clock drift, and IMU cross-checks.
- **Jamming vs. Spoofing Classification:** Distinguishes barrage jamming (AGC drop + $C/N_0$ collapse) from spoofing/meaconing (elevated $C/N_0$ + pseudorange/clock jumps + IMU disagreement).
- **Emitter Triangulation & Live Map:** Clusters simultaneous reports to estimate interference zones and approximate emitter locations in real time.
- **Offline-First / Store-and-Forward:** Logs anomalies locally in contested or disconnected environments and syncs when back in safe comms.
