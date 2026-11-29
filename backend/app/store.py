"""In-memory Tactical State Store for JAMMAP.

Coordinates:
  - Telemetry ingestion (live, store-and-forward batch, GNSSLogger CSV, simulator ticks)
  - Real-hardware device preservation (`android_raw`, `mobile_pwa`, external devices)
  - Second-pass spatial corroboration & emitter geolocation
  - Alert feed deduplication & tactical KPI aggregation
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
import os
from typing import Deque, Dict, List, Optional, Sequence
import uuid

from .adsb_live import LiveAdsbCache
from .classifier import (
    PreviousFix,
    apply_spatial_corroboration,
    classify_telemetry,
)
from .geolocation import geolocate_emitters, is_covered_by_aircraft_layer
from .models import (
    AlertItem,
    EmitterEstimate,
    LoraRelayLink,
    NodeHistoryPoint,
    NodeState,
    ScenarioName,
    TacticalState,
    TacticalStats,
    TelemetryIn,
    TelemetryRecord,
    ThreatType,
    utc_now_iso,
)
from .simulator import FleetSimulator

MAX_HISTORY_POINTS = 40
MAX_RECENT_ALERTS = 50


@dataclass
class _NodeEntry:
    state: NodeState
    is_real_hardware: bool = False
    healthy_cn0_baseline: float = 36.0
    agc_baseline_db: Optional[float] = None
    last_alert_classification: str = "normal"
    history: Deque[NodeHistoryPoint] = field(
        default_factory=lambda: deque(maxlen=MAX_HISTORY_POINTS)
    )


class TacticalStore:
    """Central live tactical state store backing REST and WebSocket endpoints."""

    def __init__(self, initial_scenario: ScenarioName = "baltic_kaliningrad") -> None:
        self.simulator = FleetSimulator(scenario=initial_scenario)
        self.adsb_cache = LiveAdsbCache()
        self._entries: Dict[str, _NodeEntry] = {}
        self._effective_nodes: List[NodeState] = []
        self._emitters: List[EmitterEstimate] = []
        self._recent_alerts: Deque[AlertItem] = deque(maxlen=MAX_RECENT_ALERTS)
        self._store_forward_packets: int = 0
        self._lora_mesh_packets: int = 0
        self._lora_relays: Deque[LoraRelayLink] = deque(maxlen=12)

        # Seed initial snapshot immediately so the dashboard is never empty on boot
        self.tick_simulation(dt_sec=1.5)

    @property
    def scenario(self) -> ScenarioName:
        return self.simulator.scenario

    def ingest_telemetry(
        self,
        telemetry: TelemetryIn,
        is_real_hardware: bool = True,
        recompute: bool = True,
    ) -> TelemetryRecord:
        """Classify and store a single telemetry packet."""
        existing = self._entries.get(telemetry.device_id)
        prev_fix: Optional[PreviousFix] = None
        cn0_baseline: Optional[float] = None
        agc_baseline_override: Optional[float] = None

        if existing is not None:
            prev_fix = PreviousFix(
                lat=existing.state.lat,
                lon=existing.state.lon,
                timestamp=existing.state.last_seen,
                mean_cn0_dbhz=existing.healthy_cn0_baseline,
                agc_baseline_db=existing.agc_baseline_db,
            )
            cn0_baseline = existing.healthy_cn0_baseline
            agc_baseline_override = existing.agc_baseline_db

        res = classify_telemetry(
            telemetry=telemetry,
            previous_fix=prev_fix,
            cn0_baseline_dbhz=cn0_baseline,
            agc_baseline_override_db=agc_baseline_override,
        )

        record_id = str(uuid.uuid4())
        timestamp_str = telemetry.timestamp or utc_now_iso()

        record = TelemetryRecord(
            **telemetry.model_dump(exclude={"timestamp"}),
            id=record_id,
            timestamp=timestamp_str,
            classification=res.classification,
            confidence=res.confidence,
            severity=res.severity,
            reasons=res.reasons,
            agc_delta_db=res.agc_delta_db,
        )

        if telemetry.delivery_mode == "store_forward":
            self._store_forward_packets += 1
        elif telemetry.delivery_mode == "lora_mesh":
            self._lora_mesh_packets += 1

        history_point = NodeHistoryPoint(
            timestamp=timestamp_str,
            mean_cn0_dbhz=telemetry.mean_cn0_dbhz,
            agc_delta_db=res.agc_delta_db,
            classification=res.classification,
            satellites_used=telemetry.satellites_used,
        )

        if existing is None:
            entry = _NodeEntry(
                state=self._record_to_node_state(record, [], is_real_hardware=is_real_hardware),
                is_real_hardware=is_real_hardware,
                healthy_cn0_baseline=telemetry.mean_cn0_dbhz
                if res.classification == "normal"
                else 36.0,
                agc_baseline_db=(
                    telemetry.agc_baseline_db
                    if telemetry.agc_baseline_db is not None
                    else (
                        telemetry.agc_db
                        if (res.classification == "normal" and telemetry.agc_db is not None)
                        else None
                    )
                ),
            )
            entry.history.append(history_point)
            entry.state.history = list(entry.history)
            self._entries[telemetry.device_id] = entry
        else:
            # Upgrade to real hardware if a real device ever posts with this ID
            if is_real_hardware:
                existing.is_real_hardware = True
            # Slowly adapt healthy baselines during normal reception
            if res.classification == "normal":
                existing.healthy_cn0_baseline = round(
                    0.8 * existing.healthy_cn0_baseline + 0.2 * telemetry.mean_cn0_dbhz, 2
                )
                if telemetry.agc_baseline_db is not None:
                    existing.agc_baseline_db = telemetry.agc_baseline_db
                elif telemetry.agc_db is not None:
                    if existing.agc_baseline_db is None:
                        existing.agc_baseline_db = telemetry.agc_db
                    else:
                        existing.agc_baseline_db = round(
                            0.85 * existing.agc_baseline_db + 0.15 * telemetry.agc_db, 2
                        )
            elif telemetry.agc_baseline_db is not None:
                existing.agc_baseline_db = telemetry.agc_baseline_db

            existing.history.append(history_point)
            existing.state = self._record_to_node_state(
                record, list(existing.history), is_real_hardware=existing.is_real_hardware
            )
            entry = existing

        # Emit alert on new threat onset or real-hardware threat report
        if res.classification in ("jamming", "spoofing"):
            should_alert = (
                entry.last_alert_classification != res.classification
                or is_real_hardware
            )
            if should_alert:
                summary = self._format_alert_summary(record)
                self._recent_alerts.appendleft(
                    AlertItem(
                        id=str(uuid.uuid4()),
                        timestamp=timestamp_str,
                        device_id=record.device_id,
                        classification=record.classification,
                        confidence=record.confidence,
                        lat=record.lat,
                        lon=record.lon,
                        summary=summary,
                    )
                )
        entry.last_alert_classification = res.classification

        if recompute:
            self.recompute()

        return record

    def ingest_batch(
        self,
        records: Sequence[TelemetryIn],
        device_id_override: Optional[str] = None,
        is_real_hardware: bool = True,
    ) -> List[TelemetryRecord]:
        """Ingest a batch of telemetry records and run one spatial recompute at the end."""
        out: List[TelemetryRecord] = []
        for item in records:
            if device_id_override and item.device_id != device_id_override:
                item = item.model_copy(update={"device_id": device_id_override})
            out.append(
                self.ingest_telemetry(
                    item, is_real_hardware=is_real_hardware, recompute=False
                )
            )
        self.recompute()
        return out

    def tick_simulation(self, dt_sec: float = 1.5) -> None:
        """Advance the simulator and ingest updated simulated node telemetry."""
        sim_batch = self.simulator.tick(dt_sec=dt_sec)
        for item in sim_batch:
            # Never overwrite a live real hardware node that shares a device_id
            existing = self._entries.get(item.device_id)
            if existing is not None and existing.is_real_hardware:
                continue
            self.ingest_telemetry(item, is_real_hardware=False, recompute=False)
        self.recompute()

    def switch_scenario(
        self, scenario: ScenarioName, reset_simulated: bool = True
    ) -> None:
        """Switch active simulation scenario while preserving real hardware devices."""
        if reset_simulated:
            preserved = {
                dev_id: entry
                for dev_id, entry in self._entries.items()
                if entry.is_real_hardware
            }
            self._entries = preserved
            self._emitters = []
            self._recent_alerts.clear()
            self._lora_relays = deque(
                [r for r in self._lora_relays if r.device_id in preserved],
                maxlen=12,
            )
            self._store_forward_packets = sum(
                1 for e in preserved.values() if e.state.delivery_mode == "store_forward"
            )

        self.simulator.load_scenario(scenario)
        self.tick_simulation(dt_sec=1.5)

    def inject_event(
        self,
        threat_type: ThreatType,
        lat: float,
        lon: float,
        radius_m: float = 1200.0,
        node_count: int = 6,
    ) -> List[TelemetryRecord]:
        """Inject a live synthetic threat wave and immediately triangulate."""
        sim_records = self.simulator.inject_event(
            threat_type=threat_type,
            lat=lat,
            lon=lon,
            radius_m=radius_m,
            node_count=node_count,
        )
        return self.ingest_batch(sim_records, is_real_hardware=False)

    def recompute(self) -> None:
        """Run spatial corroboration across all active nodes and geolocate emitters."""
        raw_nodes = [entry.state for entry in self._entries.values()]
        corrob_radius = 3_500.0 if self.scenario == "berlin_live" else 60_000.0

        corroborated = apply_spatial_corroboration(
            raw_nodes,
            corroboration_radius_m=corrob_radius,
            isolation_radius_m=1_500.0,
        )
        corroborated.sort(key=lambda n: n.device_id)
        self._effective_nodes = corroborated

        self._emitters = geolocate_emitters(
            nodes=corroborated,
            aircraft_layer=self.simulator.aircraft_layer,
            scenario=self.scenario,
            previous_emitters=self._emitters,
        )

    def record_lora_relay(
        self,
        *,
        record: TelemetryRecord,
        gateway_id: str,
        payload_hex: str,
        payload_bytes: int,
        hop_count: int,
        rssi_dbm: float,
        snr_db: float,
        gateway_lat: Optional[float] = None,
        gateway_lon: Optional[float] = None,
    ) -> LoraRelayLink:
        """Build and record a multi-hop EU868 LoRa mesh relay path to an internet gateway."""
        src = [round(record.lat, 5), round(record.lon, 5)]

        # Pick gateway coordinates (explicit, or a healthy node / nearby backhaul gateway outside the jammed core)
        if gateway_lat is not None and gateway_lon is not None:
            gw = [round(gateway_lat, 5), round(gateway_lon, 5)]
        else:
            healthy = [
                n
                for n in self._effective_nodes
                if n.device_id != record.device_id and n.classification == "normal"
            ]
            if healthy:
                # Choose a healthy gateway roughly 4–65 km away when available
                healthy.sort(
                    key=lambda n: abs(
                        ((n.lat - record.lat) ** 2 + (n.lon - record.lon) ** 2) ** 0.5 - 0.14
                    )
                )
                gw = [round(healthy[0].lat, 5), round(healthy[0].lon, 5)]
            else:
                gw = [round(record.lat + 0.032, 5), round(record.lon + 0.048, 5)]

        # Route hop #1 through other nearby real paired phones first (true peer-to-peer mesh!)
        other_real = [
            n
            for n in self._effective_nodes
            if n.is_real_hardware and n.device_id != record.device_id
        ]
        other_real.sort(
            key=lambda n: ((n.lat - record.lat) ** 2 + (n.lon - record.lon) ** 2) ** 0.5
        )
        peer_hops: List[List[float]] = []
        for peer in other_real[:2]:
            dist_deg = ((peer.lat - record.lat) ** 2 + (peer.lon - record.lon) ** 2) ** 0.5
            # Connect peer phones within ~25 km (~0.25 deg) LoRa line-of-sight
            if 0.00005 < dist_deg <= 0.25:
                peer_hops.append([round(peer.lat, 5), round(peer.lon, 5)])

        hops = max(len(peer_hops) + 1, max(1, min(7, hop_count)))
        path: List[List[float]] = [src]
        if peer_hops:
            path.extend(peer_hops)
            hops = len(peer_hops) + 1
        elif hops >= 2:
            dlat = gw[0] - src[0]
            dlon = gw[1] - src[1]
            for h in range(1, hops):
                frac = h / hops
                perp = 0.14 * (1 if h % 2 == 1 else -1)
                mid_lat = src[0] + dlat * frac - dlon * perp
                mid_lon = src[1] + dlon * frac + dlat * perp
                path.append([round(mid_lat, 5), round(mid_lon, 5)])
        path.append(gw)

        link = LoraRelayLink(
            id=f"LORA-{str(uuid.uuid4())[:6].upper()}",
            timestamp=record.timestamp,
            device_id=record.device_id,
            gateway_id=gateway_id,
            frequency_mhz=868.1,
            spreading_factor=12,
            payload_bytes=payload_bytes,
            payload_hex=payload_hex,
            rssi_dbm=rssi_dbm,
            snr_db=snr_db,
            hop_count=hops,
            classification=record.classification,
            path=path,
        )
        # Keep at most one active relay visual per device so repeated tests update cleanly
        self._lora_relays = deque(
            [r for r in self._lora_relays if r.device_id != record.device_id],
            maxlen=12,
        )
        self._lora_relays.appendleft(link)
        return link

    def get_emitter(self, emitter_id: str) -> Optional[EmitterEstimate]:
        for em in self._emitters:
            if em.id == emitter_id:
                return em
        return None

    def get_emitters(self) -> List[EmitterEstimate]:
        return list(self._emitters)

    def get_state(self) -> TacticalState:
        nodes = self._effective_nodes
        emitters = self._emitters

        # Pull live commercial ADS-B (NIC/NACp) from adsb.lol / adsb.fi (cached, non-blocking locally)
        blocking = os.getenv("VERCEL") == "1"
        adsb_snap = self.adsb_cache.get_snapshot(
            self.scenario, blocking_if_missing=blocking
        )
        if adsb_snap is not None and adsb_snap.source != "fallback":
            live_aircraft = adsb_snap.aircraft
            # Use real live corroborated ADS-B zones (empty in clean airspace like Berlin!)
            aircraft = adsb_snap.zones
            adsb_source = adsb_snap.source
            adsb_updated_at = adsb_snap.updated_at
            live_aircraft_total = adsb_snap.total_raw
            live_aircraft_degraded = adsb_snap.degraded_total
        else:
            live_aircraft = []
            aircraft = self.simulator.aircraft_layer
            adsb_source = "fallback"
            adsb_updated_at = None
            live_aircraft_total = 0
            live_aircraft_degraded = 0

        jammed_nodes = sum(1 for n in nodes if n.classification == "jamming")
        spoofed_nodes = sum(1 for n in nodes if n.classification == "spoofing")
        multipath_filtered = sum(1 for n in nodes if n.classification == "multipath")

        threat_nodes = [n for n in nodes if n.classification in ("jamming", "spoofing")]
        if threat_nodes:
            blind_nodes = sum(
                1
                for n in threat_nodes
                if not is_covered_by_aircraft_layer(n.lat, n.lon, aircraft)
            )
            aircraft_blindspot_pct = int(round(100.0 * blind_nodes / len(threat_nodes)))
        elif emitters:
            blind_em = sum(1 for e in emitters if not e.aircraft_visible)
            aircraft_blindspot_pct = int(round(100.0 * blind_em / len(emitters)))
        else:
            aircraft_blindspot_pct = 0

        stats = TacticalStats(
            total_nodes=len(nodes),
            jammed_nodes=jammed_nodes,
            spoofed_nodes=spoofed_nodes,
            multipath_filtered=multipath_filtered,
            active_emitters=len(emitters),
            store_forward_packets=self._store_forward_packets,
            lora_mesh_packets=self._lora_mesh_packets,
            aircraft_blindspot_pct=aircraft_blindspot_pct,
            live_aircraft_total=live_aircraft_total,
            live_aircraft_degraded=live_aircraft_degraded,
        )

        return TacticalState(
            scenario=self.scenario,
            stats=stats,
            nodes=nodes,
            emitters=emitters,
            aircraft_layer=aircraft,
            live_aircraft=live_aircraft,
            lora_relays=list(self._lora_relays),
            adsb_source=adsb_source,
            adsb_updated_at=adsb_updated_at,
            recent_alerts=list(self._recent_alerts),
        )

    @staticmethod
    def _record_to_node_state(
        record: TelemetryRecord,
        history: List[NodeHistoryPoint],
        is_real_hardware: bool = False,
    ) -> NodeState:
        return NodeState(
            device_id=record.device_id,
            device_type=record.device_type,
            lat=record.lat,
            lon=record.lon,
            altitude_m=record.altitude_m,
            accuracy_m=record.accuracy_m,
            classification=record.classification,
            confidence=record.confidence,
            severity=record.severity,
            mean_cn0_dbhz=record.mean_cn0_dbhz,
            cn0_std_dbhz=record.cn0_std_dbhz,
            agc_db=record.agc_db,
            agc_delta_db=record.agc_delta_db,
            satellites_visible=record.satellites_visible,
            satellites_used=record.satellites_used,
            constellations=record.constellations,
            clock_bias_jump_ns=record.clock_bias_jump_ns,
            gnss_speed_mps=record.gnss_speed_mps,
            imu_speed_mps=record.imu_speed_mps,
            constellation_divergence_m=record.constellation_divergence_m,
            delivery_mode=record.delivery_mode,
            is_real_hardware=is_real_hardware,
            last_seen=record.timestamp,
            reasons=list(record.reasons),
            history=history,
        )

    @staticmethod
    def _format_alert_summary(record: TelemetryRecord) -> str:
        if record.classification == "spoofing":
            parts: List[str] = []
            if record.constellation_divergence_m and record.constellation_divergence_m >= 50:
                parts.append(f"GPS/Galileo {record.constellation_divergence_m:.0f}m divergence")
            if (
                record.gnss_speed_mps is not None
                and record.imu_speed_mps is not None
                and abs(record.gnss_speed_mps - record.imu_speed_mps) >= 8.0
            ):
                parts.append("IMU velocity mismatch")
            if record.clock_bias_jump_ns and abs(record.clock_bias_jump_ns) >= 500:
                parts.append(f"clock jump {record.clock_bias_jump_ns:+.0f}ns")
            detail = " + ".join(parts) if parts else "synthetic GNSS injection"
            return f"{detail} on {record.device_id}"
        else:
            agc_str = (
                f"AGC {record.agc_delta_db:.1f} dB"
                if record.agc_delta_db is not None
                else "RF denial"
            )
            return (
                f"Barrage jamming ({agc_str}, C/N0 {record.mean_cn0_dbhz:.1f} dB-Hz) "
                f"on {record.device_id}"
            )
