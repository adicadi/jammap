"""Tactical Fleet & EW Threat Simulator for JAMMAP.

Supports three operational scenarios:
  1. `baltic_kaliningrad` (default): ~28 maritime, logistics, border patrol, UAV,
     and urban multipath decoy nodes around Kaliningrad, Gdansk Bay, and the Suwalki
     corridor, with a coastal barrage jammer and a Gdansk Bay maritime spoofer —
     both outside the high-altitude ADS-B aircraft layer!
  2. `black_sea`: Odesa–Constanța grain corridor maritime spoofing + Danube
     riverine logistics jamming.
  3. `berlin_live`: Centered on Berlin (52.5200, 13.4050) with 8 baseline local
     nodes (including 1 urban canyon multipath node) ready for live Android/PWA
     phones and pitch-time event injection.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
import random
from typing import Dict, List, Optional, Tuple

from .classifier import haversine_m
from .geolocation import local_xy_to_latlon
from .models import AircraftZone, ConstellationMetrics, ScenarioName, TelemetryIn, ThreatType, utc_now_iso


@dataclass
class _SimEmitter:
    name: str
    threat_type: ThreatType
    lat: float
    lon: float
    radius_m: float
    peak_agc_drop_db: float = -8.5
    peak_cn0_drop_db: float = 20.0
    peak_divergence_m: float = 165.0
    peak_clock_jump_ns: float = 1100.0


@dataclass
class _SimNode:
    device_id: str
    device_type: str
    lat: float
    lon: float
    heading_deg: float
    speed_mps: float
    home_lat: float
    home_lon: float
    roam_radius_m: float
    is_multipath_decoy: bool = False
    is_injected: bool = False
    store_forward_capable: bool = False
    base_agc_db: float = -1.5
    base_cn0_dbhz: float = 38.5
    altitude_m: float = 8.0


class FleetSimulator:
    """Stateful real-time generator of physics-faithful GNSS sensor fleets."""

    def __init__(self, scenario: ScenarioName = "baltic_kaliningrad", seed: int = 2026) -> None:
        self._rng = random.Random(seed)
        self.scenario: ScenarioName = scenario
        self._nodes: List[_SimNode] = []
        self._emitters: List[_SimEmitter] = []
        self._aircraft_layer: List[AircraftZone] = []
        self._tick_count: int = 0
        self._inject_seq: int = 0
        self.load_scenario(scenario)

    @property
    def aircraft_layer(self) -> List[AircraftZone]:
        return list(self._aircraft_layer)

    def load_scenario(self, scenario: ScenarioName) -> None:
        self.scenario = scenario
        self._tick_count = 0
        self._inject_seq = 0
        self._nodes.clear()
        self._emitters.clear()
        self._aircraft_layer.clear()

        if scenario == "baltic_kaliningrad":
            self._init_baltic_kaliningrad()
        elif scenario == "black_sea":
            self._init_black_sea()
        elif scenario == "berlin_live":
            self._init_berlin_live()
        else:
            raise ValueError(f"Unknown scenario: {scenario}")

    def _add_node(
        self,
        device_id: str,
        device_type: str,
        lat: float,
        lon: float,
        heading_deg: float,
        speed_mps: float,
        roam_radius_m: float = 8000.0,
        is_multipath_decoy: bool = False,
        store_forward_capable: bool = False,
        altitude_m: float = 10.0,
    ) -> None:
        self._nodes.append(
            _SimNode(
                device_id=device_id,
                device_type=device_type,
                lat=lat,
                lon=lon,
                heading_deg=heading_deg,
                speed_mps=speed_mps,
                home_lat=lat,
                home_lon=lon,
                roam_radius_m=roam_radius_m,
                is_multipath_decoy=is_multipath_decoy,
                store_forward_capable=store_forward_capable,
                base_agc_db=round(self._rng.uniform(-2.0, -1.0), 2),
                base_cn0_dbhz=round(self._rng.uniform(36.5, 41.0), 2),
                altitude_m=altitude_m,
            )
        )

    def _init_baltic_kaliningrad(self) -> None:
        # Ground/coastal emitters — deliberately outside the high-altitude ADS-B polygons!
        self._emitters = [
            _SimEmitter(
                name="Kaliningrad Coastal Barrage Jammer",
                threat_type="jamming",
                lat=54.715,
                lon=20.180,
                radius_m=52_000.0,
                peak_agc_drop_db=-9.4,
                peak_cn0_drop_db=22.0,
            ),
            _SimEmitter(
                name="Gdansk Bay Maritime Spoofer",
                threat_type="spoofing",
                lat=54.480,
                lon=18.880,
                radius_m=30_000.0,
                peak_divergence_m=175.0,
                peak_clock_jump_ns=1250.0,
            ),
        ]

        # High-altitude ADS-B layer offset north over the commercial flight corridor
        self._aircraft_layer = [
            AircraftZone(
                id="ADSB-HEX-01",
                lat=55.52,
                lon=19.35,
                radius_m=52_000.0,
                nic_degradation=0.74,
                label="High-Altitude ADS-B Zone (GPSJam.org equivalent — 6h lag, >10,000ft only)",
            ),
            AircraftZone(
                id="ADSB-HEX-02",
                lat=55.68,
                lon=20.95,
                radius_m=46_000.0,
                nic_degradation=0.61,
                label="High-Altitude ADS-B Zone (FL320+ commercial corridor — misses sea/ground EW)",
            ),
        ]

        # 8 nodes in Kaliningrad coastal barrage jammer footprint (maritime, border, logistics, UAV)
        jam_fleet = [
            ("BALTIC-VESSEL-01", "maritime_ais", 54.82, 19.86, 120.0, 6.5, False, 4.0),
            ("BALTIC-VESSEL-02", "maritime_ais", 54.68, 19.68, 45.0, 7.2, False, 5.0),
            ("BALTIC-VESSEL-03", "maritime_ais", 54.96, 20.02, 210.0, 6.0, False, 4.0),
            ("PL-BORDER-01", "border_patrol", 54.43, 20.12, 85.0, 14.0, False, 35.0),
            ("PL-BORDER-02", "border_patrol", 54.41, 20.52, 260.0, 13.5, True, 42.0),
            ("LT-LOGISTICS-01", "logistics_truck", 55.02, 20.68, 190.0, 19.0, False, 18.0),
            ("BALTIC-UAV-01", "uav_store_forward", 54.56, 19.85, 35.0, 22.0, True, 180.0),
            ("BALTIC-UAV-02", "uav_store_forward", 54.86, 20.48, 300.0, 24.0, True, 210.0),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, sf, alt in jam_fleet:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=9000.0, store_forward_capable=sf, altitude_m=alt
            )

        # 6 vessels in Gdansk Bay maritime spoofing footprint
        spoof_fleet = [
            ("GDANSK-CARGO-01", "maritime_ais", 54.54, 18.78, 140.0, 6.8, False),
            ("GDANSK-CARGO-02", "maritime_ais", 54.45, 18.96, 310.0, 7.5, False),
            ("GDANSK-TANKER-03", "maritime_ais", 54.60, 19.04, 200.0, 5.8, False),
            ("GDANSK-FERRY-04", "maritime_ais", 54.40, 18.72, 60.0, 9.2, False),
            ("GDANSK-PILOT-05", "maritime_ais", 54.51, 18.66, 95.0, 8.4, False),
            ("BALTIC-UAV-03", "uav_store_forward", 54.36, 19.06, 25.0, 20.0, True),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, sf in spoof_fleet:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=6000.0, store_forward_capable=sf, altitude_m=6.0
            )

        # 3 urban canyon multipath decoys (MUST classify as multipath, NOT jamming!)
        multipath_decoys = [
            ("GDANSK-URBAN-01", "android_raw", 54.352, 18.646, 90.0, 3.5),
            ("KLAIPEDA-PORT-01", "android_raw", 55.706, 21.138, 180.0, 4.0),
            ("ELBLAG-CITY-01", "android_raw", 54.156, 19.404, 270.0, 5.0),
        ]
        for dev_id, dtype, lat, lon, hdg, spd in multipath_decoys:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=800.0, is_multipath_decoy=True, altitude_m=14.0
            )

        # 11 healthy baseline nodes across Suwalki corridor, Lithuania, Poland, Northern Baltic
        healthy_fleet = [
            ("SUWALKI-TRUCK-01", "logistics_truck", 54.11, 22.93, 15.0, 21.0, False),
            ("SUWALKI-TRUCK-02", "logistics_truck", 54.24, 23.12, 195.0, 22.0, False),
            ("SUWALKI-TRUCK-03", "logistics_truck", 53.92, 22.75, 40.0, 20.0, False),
            ("PL-BORDER-03", "border_patrol", 54.31, 22.45, 290.0, 12.0, False),
            ("LT-BORDER-04", "border_patrol", 55.28, 21.58, 160.0, 13.0, False),
            ("LT-LOGISTICS-02", "logistics_truck", 55.55, 21.42, 345.0, 21.5, False),
            ("PL-LOGISTICS-04", "logistics_truck", 53.85, 20.48, 355.0, 23.0, False),
            ("PL-LOGISTICS-05", "logistics_truck", 54.05, 19.05, 180.0, 22.0, False),
            ("BALTIC-VESSEL-08", "maritime_ais", 55.48, 19.30, 75.0, 8.0, False),
            ("BALTIC-VESSEL-09", "maritime_ais", 55.62, 20.62, 250.0, 7.6, False),
            ("BALTIC-UAV-04", "uav_store_forward", 54.18, 21.95, 110.0, 23.0, True),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, sf in healthy_fleet:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=12_000.0, store_forward_capable=sf, altitude_m=40.0
            )

    def _init_black_sea(self) -> None:
        self._emitters = [
            _SimEmitter(
                name="Odesa–Constanța Corridor Maritime Spoofer",
                threat_type="spoofing",
                lat=45.58,
                lon=30.22,
                radius_m=48_000.0,
                peak_divergence_m=190.0,
                peak_clock_jump_ns=1350.0,
            ),
            _SimEmitter(
                name="Danube Delta Riverine Jammer",
                threat_type="jamming",
                lat=45.26,
                lon=29.32,
                radius_m=36_000.0,
                peak_agc_drop_db=-9.0,
                peak_cn0_drop_db=21.0,
            ),
        ]

        self._aircraft_layer = [
            AircraftZone(
                id="ADSB-BLK-01",
                lat=44.45,
                lon=31.35,
                radius_m=62_000.0,
                nic_degradation=0.69,
                label="High-Altitude ADS-B Zone (Central Black Sea FL340+ — misses coastal corridor)",
            ),
        ]

        # Grain corridor vessels hitting maritime spoofing
        spoof_vessels = [
            ("GRAIN-BULK-01", "maritime_ais", 45.78, 30.35, 210.0, 6.2, False),
            ("GRAIN-BULK-02", "maritime_ais", 45.42, 30.08, 30.0, 6.8, False),
            ("GRAIN-TANKER-03", "maritime_ais", 45.64, 29.95, 185.0, 7.1, False),
            ("GRAIN-CARGO-04", "maritime_ais", 45.36, 30.44, 345.0, 6.5, False),
            ("GRAIN-CARGO-05", "maritime_ais", 45.82, 30.12, 165.0, 5.9, False),
            ("BLK-UAV-01", "uav_store_forward", 45.55, 30.52, 260.0, 22.0, True),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, sf in spoof_vessels:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=8000.0, store_forward_capable=sf, altitude_m=8.0
            )

        # Danube riverine logistics & border patrol hitting jamming
        danube_jammed = [
            ("DANUBE-BARGE-01", "maritime_ais", 45.34, 29.22, 95.0, 4.5, False),
            ("DANUBE-BARGE-02", "maritime_ais", 45.16, 29.48, 280.0, 4.8, False),
            ("RO-TRUCK-01", "logistics_truck", 45.18, 29.05, 45.0, 18.0, False),
            ("UA-TRUCK-02", "logistics_truck", 45.40, 29.38, 225.0, 19.0, False),
            ("RO-BORDER-01", "border_patrol", 45.22, 29.55, 315.0, 13.0, True),
            ("DANUBE-UAV-02", "uav_store_forward", 45.32, 29.02, 120.0, 21.0, True),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, sf in danube_jammed:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=6000.0, store_forward_capable=sf, altitude_m=15.0
            )

        # Urban multipath decoys
        self._add_node(
            "ODESA-PORT-01", "android_raw", 46.485, 30.742, 150.0, 3.0,
            roam_radius_m=700.0, is_multipath_decoy=True
        )
        self._add_node(
            "CONSTANTA-PORT-01", "android_raw", 44.162, 28.652, 40.0, 3.5,
            roam_radius_m=700.0, is_multipath_decoy=True
        )

        # Healthy nodes along corridor & inland Romania/Ukraine
        healthy = [
            ("CONSTANTA-VESSEL-06", "maritime_ais", 44.28, 28.92, 25.0, 7.4, False),
            ("CONSTANTA-VESSEL-07", "maritime_ais", 44.58, 29.25, 200.0, 7.0, False),
            ("ODESA-VESSEL-08", "maritime_ais", 46.32, 30.88, 175.0, 6.4, False),
            ("RO-TRUCK-03", "logistics_truck", 44.65, 28.42, 10.0, 22.0, False),
            ("RO-TRUCK-04", "logistics_truck", 45.05, 28.35, 190.0, 21.0, False),
            ("UA-TRUCK-05", "logistics_truck", 46.22, 30.18, 250.0, 20.0, False),
            ("RO-BORDER-02", "border_patrol", 44.82, 28.88, 35.0, 14.0, False),
            ("BLK-UAV-03", "uav_store_forward", 44.52, 31.10, 295.0, 23.0, True),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, sf in healthy:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=10_000.0, store_forward_capable=sf, altitude_m=20.0
            )

    def _init_berlin_live(self) -> None:
        # Clean Berlin field-test baseline — ready for live Android/QR phones & live injection!
        self._emitters = []
        self._aircraft_layer = []

        baseline_nodes = [
            ("BERLIN-MITTE-01", "android_raw", 52.5218, 13.4045, 75.0, 2.5, False),
            ("BERLIN-ALEX-02", "android_raw", 52.5219, 13.4132, 210.0, 1.8, True),  # urban canyon multipath!
            ("BERLIN-TIERGARTEN-03", "mobile_pwa", 52.5145, 13.3501, 110.0, 5.0, False),
            ("BERLIN-KREUZBERG-04", "logistics_truck", 52.4995, 13.4033, 320.0, 11.0, False),
            ("BERLIN-FH-05", "mobile_pwa", 52.5158, 13.4540, 255.0, 4.0, False),
            ("BERLIN-PBERG-06", "android_raw", 52.5385, 13.4244, 175.0, 3.2, False),
            ("BERLIN-CHARL-07", "border_patrol", 52.5162, 13.3041, 45.0, 10.5, False),
            ("BERLIN-MOABIT-08", "logistics_truck", 52.5256, 13.3455, 140.0, 9.5, False),
        ]
        for dev_id, dtype, lat, lon, hdg, spd, is_mp in baseline_nodes:
            self._add_node(
                dev_id, dtype, lat, lon, hdg, spd,
                roam_radius_m=900.0, is_multipath_decoy=is_mp, altitude_m=38.0
            )

    def inject_event(
        self,
        threat_type: ThreatType,
        lat: float,
        lon: float,
        radius_m: float = 1200.0,
        node_count: int = 6,
    ) -> List[TelemetryIn]:
        """Inject a synthetic live emitter + radially distributed affected sensor nodes."""
        self._inject_seq += 1
        tag = f"INJ-{self._inject_seq:02d}"

        emitter = _SimEmitter(
            name=f"Injected {threat_type.title()} Emitter {tag}",
            threat_type=threat_type,
            lat=lat,
            lon=lon,
            radius_m=max(radius_m, 300.0),
            peak_agc_drop_db=-9.2,
            peak_cn0_drop_db=21.5,
            peak_divergence_m=170.0,
            peak_clock_jump_ns=1150.0,
        )
        self._emitters.append(emitter)

        injected_nodes: List[_SimNode] = []
        for idx in range(node_count):
            # Spread nodes around full 360° with varied distances (20%..80% of radius)
            angle = (2.0 * math.pi * idx / max(1, node_count)) + self._rng.uniform(-0.22, 0.22)
            dist = radius_m * self._rng.uniform(0.18, 0.78)
            dx = dist * math.cos(angle)
            dy = dist * math.sin(angle)
            n_lat, n_lon = local_xy_to_latlon(dx, dy, lat, lon)

            dtype = "android_raw" if idx % 2 == 0 else "logistics_truck"
            snode = _SimNode(
                device_id=f"{tag}-NODE-{idx + 1:02d}",
                device_type=dtype,
                lat=n_lat,
                lon=n_lon,
                heading_deg=self._rng.uniform(0.0, 360.0),
                speed_mps=self._rng.uniform(3.0, 12.0),
                home_lat=n_lat,
                home_lon=n_lon,
                roam_radius_m=max(120.0, radius_m * 0.15),
                is_injected=True,
                base_agc_db=round(self._rng.uniform(-1.8, -1.2), 2),
                base_cn0_dbhz=round(self._rng.uniform(37.5, 40.5), 2),
                altitude_m=35.0,
            )
            self._nodes.append(snode)
            injected_nodes.append(snode)

        now_iso = utc_now_iso()
        return [self._build_telemetry_for_node(n, now_iso) for n in injected_nodes]

    def _move_node(self, node: _SimNode, dt_sec: float) -> None:
        # Advance position along heading, gently turning back if roaming beyond home radius
        node.heading_deg = (node.heading_deg + self._rng.uniform(-12.0, 12.0)) % 360.0
        dist_home = haversine_m(node.lat, node.lon, node.home_lat, node.home_lon)
        if dist_home > node.roam_radius_m:
            # Steer back toward home anchor
            dy = node.home_lat - node.lat
            dx = (node.home_lon - node.lon) * math.cos(math.radians(node.lat))
            bearing_rad = math.atan2(dx, dy)
            node.heading_deg = (math.degrees(bearing_rad) + self._rng.uniform(-20.0, 20.0)) % 360.0

        step_m = node.speed_mps * dt_sec * 4.0  # slightly accelerated motion for smooth map visibility
        rad = math.radians(node.heading_deg)
        dx = step_m * math.sin(rad)
        dy = step_m * math.cos(rad)
        new_lat, new_lon = local_xy_to_latlon(dx, dy, node.lat, node.lon)
        node.lat = max(-89.0, min(89.0, new_lat))
        node.lon = max(-179.9, min(179.9, new_lon))

    def _build_telemetry_for_node(self, node: _SimNode, timestamp_iso: str) -> TelemetryIn:
        # Determine strongest emitter affecting this node
        strongest_emitter: Optional[_SimEmitter] = None
        strongest_ratio = 0.0  # 1.0 at center, 0.0 at edge

        for em in self._emitters:
            d = haversine_m(node.lat, node.lon, em.lat, em.lon)
            if d <= em.radius_m:
                # Smooth attenuation curve (stronger near emitter)
                ratio = max(0.18, 1.0 - (d / em.radius_m) ** 1.35)
                if ratio > strongest_ratio:
                    strongest_ratio = ratio
                    strongest_emitter = em

        delivery_mode = (
            "store_forward"
            if (node.store_forward_capable and self._tick_count % 3 == 0)
            else "live"
        )

        # Case 1: Multipath urban canyon decoy (unless hit by a real emitter)
        if node.is_multipath_decoy and strongest_emitter is None:
            mean_cn0 = round(self._rng.uniform(19.5, 24.2), 1)
            agc_noise = self._rng.uniform(-1.1, 0.3)
            agc_db = round(node.base_agc_db + agc_noise, 2)
            return TelemetryIn(
                device_id=node.device_id,
                device_type=node.device_type,
                timestamp=timestamp_iso,
                lat=round(node.lat, 6),
                lon=round(node.lon, 6),
                altitude_m=node.altitude_m,
                accuracy_m=round(self._rng.uniform(14.0, 28.0), 1),
                mean_cn0_dbhz=mean_cn0,
                cn0_std_dbhz=round(self._rng.uniform(4.2, 6.8), 2),
                agc_db=agc_db,
                agc_baseline_db=node.base_agc_db,
                satellites_visible=9,
                satellites_used=self._rng.randint(3, 4),
                constellations={
                    "GPS": ConstellationMetrics(count=2, mean_cn0=round(mean_cn0 - 0.8, 1)),
                    "GALILEO": ConstellationMetrics(count=2, mean_cn0=round(mean_cn0 + 1.1, 1)),
                    "GLONASS": ConstellationMetrics(count=1, mean_cn0=round(mean_cn0 - 0.3, 1)),
                },
                clock_bias_ns=round(self._rng.uniform(-40.0, 40.0), 1),
                clock_bias_jump_ns=round(self._rng.uniform(-18.0, 18.0), 1),
                gnss_speed_mps=round(node.speed_mps + self._rng.uniform(-0.8, 0.8), 2),
                imu_speed_mps=round(node.speed_mps, 2),
                constellation_divergence_m=round(self._rng.uniform(6.0, 18.0), 1),
                delivery_mode=delivery_mode,
                simulated_label="multipath",
            )

        # Case 2: Affected by active barrage jammer
        if strongest_emitter is not None and strongest_emitter.threat_type == "jamming":
            agc_drop = strongest_emitter.peak_agc_drop_db * (0.48 + 0.52 * strongest_ratio)
            agc_drop += self._rng.uniform(-0.4, 0.4)
            agc_drop = min(-4.2, agc_drop)
            agc_db = round(node.base_agc_db + agc_drop, 2)

            cn0_drop = strongest_emitter.peak_cn0_drop_db * (0.55 + 0.45 * strongest_ratio)
            mean_cn0 = round(
                max(11.5, min(22.5, node.base_cn0_dbhz - cn0_drop + self._rng.uniform(-1.0, 1.0))),
                1,
            )
            sats_used = 1 if strongest_ratio > 0.72 else (2 if strongest_ratio > 0.45 else 3)

            return TelemetryIn(
                device_id=node.device_id,
                device_type=node.device_type,
                timestamp=timestamp_iso,
                lat=round(node.lat, 6),
                lon=round(node.lon, 6),
                altitude_m=node.altitude_m,
                accuracy_m=round(18.0 + 65.0 * strongest_ratio, 1),
                mean_cn0_dbhz=mean_cn0,
                cn0_std_dbhz=round(self._rng.uniform(1.6, 3.2), 2),
                agc_db=agc_db,
                agc_baseline_db=node.base_agc_db,
                satellites_visible=13,
                satellites_used=sats_used,
                constellations={
                    "GPS": ConstellationMetrics(count=4, mean_cn0=round(max(10.5, mean_cn0 - 0.6), 1)),
                    "GALILEO": ConstellationMetrics(count=4, mean_cn0=round(max(10.5, mean_cn0 + 0.5), 1)),
                    "GLONASS": ConstellationMetrics(count=3, mean_cn0=round(max(10.5, mean_cn0 - 0.2), 1)),
                    "BEIDOU": ConstellationMetrics(count=2, mean_cn0=round(max(10.5, mean_cn0 + 0.3), 1)),
                },
                clock_bias_ns=round(self._rng.uniform(-80.0, 80.0), 1),
                clock_bias_jump_ns=round(self._rng.uniform(-25.0, 25.0), 1),
                gnss_speed_mps=round(max(0.0, node.speed_mps + self._rng.uniform(-1.5, 1.5)), 2),
                imu_speed_mps=round(node.speed_mps, 2),
                constellation_divergence_m=round(self._rng.uniform(4.0, 16.0), 1),
                delivery_mode=delivery_mode,
                simulated_label="jamming",
            )

        # Case 3: Affected by active spoofer / meaconer
        if strongest_emitter is not None and strongest_emitter.threat_type == "spoofing":
            # Spoofer pushes strong, artificially uniform C/N0 + GPS/Galileo divergence + IMU/clock mismatch
            mean_cn0 = round(37.0 + 5.5 * strongest_ratio + self._rng.uniform(-0.6, 0.6), 1)
            div_m = round(
                max(75.0, strongest_emitter.peak_divergence_m * (0.45 + 0.55 * strongest_ratio) + self._rng.uniform(-10.0, 10.0)),
                1,
            )
            clk_jump = round(
                max(560.0, strongest_emitter.peak_clock_jump_ns * (0.5 + 0.5 * strongest_ratio) + self._rng.uniform(-60.0, 60.0)),
                1,
            )
            imu_err = 9.5 + 8.0 * strongest_ratio + self._rng.uniform(-0.8, 0.8)
            agc_db = round(node.base_agc_db + self._rng.uniform(-1.2, 0.6), 2)

            return TelemetryIn(
                device_id=node.device_id,
                device_type=node.device_type,
                timestamp=timestamp_iso,
                lat=round(node.lat, 6),
                lon=round(node.lon, 6),
                altitude_m=node.altitude_m,
                accuracy_m=round(self._rng.uniform(2.5, 6.0), 1),  # spoofed receiver thinks accuracy is great!
                mean_cn0_dbhz=mean_cn0,
                cn0_std_dbhz=round(self._rng.uniform(0.4, 1.1), 2),  # unnaturally uniform
                agc_db=agc_db,
                agc_baseline_db=node.base_agc_db,
                satellites_visible=14,
                satellites_used=11,
                constellations={
                    "GPS": ConstellationMetrics(count=5, mean_cn0=round(mean_cn0 + 2.2, 1)),
                    "GALILEO": ConstellationMetrics(count=4, mean_cn0=round(mean_cn0 - 1.8, 1)),
                    "GLONASS": ConstellationMetrics(count=3, mean_cn0=round(mean_cn0 - 1.2, 1)),
                    "BEIDOU": ConstellationMetrics(count=2, mean_cn0=round(mean_cn0 - 1.5, 1)),
                },
                clock_bias_ns=round(clk_jump + self._rng.uniform(-30.0, 30.0), 1),
                clock_bias_jump_ns=clk_jump,
                gnss_speed_mps=round(node.speed_mps + imu_err, 2),
                imu_speed_mps=round(node.speed_mps, 2),
                constellation_divergence_m=div_m,
                delivery_mode=delivery_mode,
                simulated_label="spoofing",
            )

        # Case 4: Healthy normal reception
        mean_cn0 = round(node.base_cn0_dbhz + self._rng.uniform(-1.8, 1.8), 1)
        agc_db = round(node.base_agc_db + self._rng.uniform(-0.6, 0.5), 2)
        return TelemetryIn(
            device_id=node.device_id,
            device_type=node.device_type,
            timestamp=timestamp_iso,
            lat=round(node.lat, 6),
            lon=round(node.lon, 6),
            altitude_m=node.altitude_m,
            accuracy_m=round(self._rng.uniform(2.2, 5.5), 1),
            mean_cn0_dbhz=mean_cn0,
            cn0_std_dbhz=round(self._rng.uniform(2.4, 4.1), 2),
            agc_db=agc_db,
            agc_baseline_db=node.base_agc_db,
            satellites_visible=15,
            satellites_used=self._rng.randint(10, 13),
            constellations={
                "GPS": ConstellationMetrics(count=5, mean_cn0=round(mean_cn0 + 0.6, 1)),
                "GALILEO": ConstellationMetrics(count=4, mean_cn0=round(mean_cn0 - 0.3, 1)),
                "GLONASS": ConstellationMetrics(count=3, mean_cn0=round(mean_cn0 - 0.7, 1)),
                "BEIDOU": ConstellationMetrics(count=3, mean_cn0=round(mean_cn0 + 0.1, 1)),
            },
            clock_bias_ns=round(self._rng.uniform(-25.0, 25.0), 1),
            clock_bias_jump_ns=round(self._rng.uniform(-10.0, 10.0), 1),
            gnss_speed_mps=round(max(0.0, node.speed_mps + self._rng.uniform(-0.5, 0.5)), 2),
            imu_speed_mps=round(node.speed_mps, 2),
            constellation_divergence_m=round(self._rng.uniform(1.5, 6.0), 1),
            delivery_mode=delivery_mode,
            simulated_label="normal",
        )

    def tick(self, dt_sec: float = 1.5) -> List[TelemetryIn]:
        """Advance all simulated nodes by `dt_sec` and emit fresh telemetry snapshots."""
        self._tick_count += 1
        now_iso = utc_now_iso()
        batch: List[TelemetryIn] = []
        for node in self._nodes:
            if self._tick_count > 1:
                self._move_node(node, dt_sec)
            batch.append(self._build_telemetry_for_node(node, now_iso))
        return batch
