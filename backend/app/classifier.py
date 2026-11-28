"""EW Signal-Physics Classifier for JAMMAP.

Distinguishes:
  - normal: Healthy multi-constellation GNSS reception.
  - multipath: Urban canyon / tunnel / indoor C/N0 drop with nominal (or uncorroborated) AGC.
  - jamming: Sharp AGC front-end compression + C/N0 collapse / satellite starvation.
  - spoofing: Elevated or uniform C/N0 paired with physical contradictions
              (clock jump, position jump, IMU divergence, or multi-constellation divergence).

Also provides a second-pass spatial corroboration filter across active nodes.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
import math
from typing import Dict, List, Optional, Sequence, Tuple

from .models import Classification, NodeState, TelemetryIn

EARTH_RADIUS_M = 6_371_000.0
DEFAULT_AGC_BASELINE_DB = -1.5
DEFAULT_CN0_BASELINE_DBHZ = 36.0


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two WGS-84 coordinates in meters."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def _parse_iso_seconds(ts: Optional[str]) -> Optional[float]:
    if not ts:
        return None
    try:
        cleaned = ts.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        return datetime.fromisoformat(cleaned).timestamp()
    except ValueError:
        return None


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


@dataclass
class ClassificationResult:
    classification: Classification
    confidence: float
    severity: float
    agc_delta_db: Optional[float]
    reasons: List[str] = field(default_factory=list)


@dataclass
class PreviousFix:
    lat: float
    lon: float
    timestamp: str
    mean_cn0_dbhz: float = DEFAULT_CN0_BASELINE_DBHZ
    agc_baseline_db: Optional[float] = None


def classify_telemetry(
    telemetry: TelemetryIn,
    previous_fix: Optional[PreviousFix] = None,
    cn0_baseline_dbhz: Optional[float] = None,
    agc_baseline_override_db: Optional[float] = None,
) -> ClassificationResult:
    """Run single-node EW signal-physics classification on one telemetry report."""

    # 1. Derive AGC delta relative to baseline.
    agc_delta_db: Optional[float] = None
    if telemetry.agc_db is not None:
        baseline = (
            telemetry.agc_baseline_db
            if telemetry.agc_baseline_db is not None
            else (
                agc_baseline_override_db
                if agc_baseline_override_db is not None
                else (
                    previous_fix.agc_baseline_db
                    if (previous_fix and previous_fix.agc_baseline_db is not None)
                    else DEFAULT_AGC_BASELINE_DB
                )
            )
        )
        agc_delta_db = round(telemetry.agc_db - baseline, 2)

    # 2. Derive C/N0 drop relative to healthy baseline.
    cn0_ref = (
        cn0_baseline_dbhz
        if cn0_baseline_dbhz is not None
        else (
            max(previous_fix.mean_cn0_dbhz, 32.0)
            if previous_fix is not None
            else DEFAULT_CN0_BASELINE_DBHZ
        )
    )
    cn0_drop_db = max(0.0, cn0_ref - telemetry.mean_cn0_dbhz)

    # 3. Compute implied speed between consecutive fixes (position jump detector).
    implied_speed_mps: Optional[float] = None
    if previous_fix is not None:
        t_prev = _parse_iso_seconds(previous_fix.timestamp)
        t_curr = _parse_iso_seconds(telemetry.timestamp)
        if t_prev is not None and t_curr is not None:
            dt = t_curr - t_prev
            if 0.2 <= dt <= 300.0:
                dist_m = haversine_m(
                    previous_fix.lat, previous_fix.lon, telemetry.lat, telemetry.lon
                )
                implied_speed_mps = dist_m / dt

    # 4. Evaluate constellation health.
    active_constellations = [
        name for name, m in telemetry.constellations.items() if m.count > 0
    ]
    degraded_constellations = [
        name
        for name, m in telemetry.constellations.items()
        if m.count > 0 and m.mean_cn0 < 25.0
    ]

    # ------------------------------------------------------------------
    # SPOOFING DETECTION (Meaconing / Synthetic GNSS Signal Injection)
    # ------------------------------------------------------------------
    spoof_contradictions: List[Tuple[str, float]] = []

    if (
        telemetry.clock_bias_jump_ns is not None
        and abs(telemetry.clock_bias_jump_ns) >= 500.0
    ):
        mag = min(1.0, abs(telemetry.clock_bias_jump_ns) / 2000.0)
        spoof_contradictions.append(
            (
                f"Clock/pseudorange jump of {telemetry.clock_bias_jump_ns:+.0f} ns detected",
                0.35 + 0.35 * mag,
            )
        )

    if implied_speed_mps is not None and implied_speed_mps > 80.0:
        mag = min(1.0, implied_speed_mps / 400.0)
        spoof_contradictions.append(
            (
                f"Impossible position jump implying {implied_speed_mps:.1f} m/s ground/maritime speed",
                0.35 + 0.35 * mag,
            )
        )

    imu_delta_mps: Optional[float] = None
    if telemetry.gnss_speed_mps is not None and telemetry.imu_speed_mps is not None:
        imu_delta_mps = abs(telemetry.gnss_speed_mps - telemetry.imu_speed_mps)
        if imu_delta_mps >= 8.0:
            mag = min(1.0, imu_delta_mps / 25.0)
            spoof_contradictions.append(
                (
                    f"IMU/GNSS velocity divergence of {imu_delta_mps:.1f} m/s "
                    f"(GNSS {telemetry.gnss_speed_mps:.1f} vs IMU {telemetry.imu_speed_mps:.1f} m/s)",
                    0.35 + 0.35 * mag,
                )
            )

    if (
        telemetry.constellation_divergence_m is not None
        and telemetry.constellation_divergence_m >= 50.0
    ):
        mag = min(1.0, telemetry.constellation_divergence_m / 250.0)
        spoof_contradictions.append(
            (
                f"Multi-constellation solution divergence of {telemetry.constellation_divergence_m:.0f} m (GPS vs Galileo/GLONASS)",
                0.40 + 0.35 * mag,
            )
        )

    elevated_cn0 = telemetry.mean_cn0_dbhz >= 34.0
    uniform_cn0 = (
        telemetry.cn0_std_dbhz is not None
        and telemetry.cn0_std_dbhz <= 1.4
        and telemetry.mean_cn0_dbhz >= 30.0
    )

    # Spoofing triggers when physical contradictions occur alongside nominal/high/uniform C/N0
    # OR when >=2 independent physical contradictions agree simultaneously.
    is_spoofing = False
    if spoof_contradictions:
        if elevated_cn0 or uniform_cn0:
            is_spoofing = True
        elif len(spoof_contradictions) >= 2:
            is_spoofing = True
        elif telemetry.mean_cn0_dbhz >= 28.0 and (
            (telemetry.constellation_divergence_m or 0.0) >= 50.0
            or abs(telemetry.clock_bias_jump_ns or 0.0) >= 500.0
            or (imu_delta_mps or 0.0) >= 8.0
            or (implied_speed_mps or 0.0) > 80.0
        ):
            is_spoofing = True

    if is_spoofing:
        reasons = [msg for msg, _ in spoof_contradictions]
        if elevated_cn0:
            reasons.append(
                f"High C/N0 ({telemetry.mean_cn0_dbhz:.1f} dB-Hz) inconsistent with degraded geometry — synthetic RF injection signature"
            )
        elif uniform_cn0 and telemetry.cn0_std_dbhz is not None:
            reasons.append(
                f"Suspiciously uniform C/N0 across satellites (std {telemetry.cn0_std_dbhz:.2f} dB-Hz at {telemetry.mean_cn0_dbhz:.1f} dB-Hz)"
            )

        contradiction_score = sum(weight for _, weight in spoof_contradictions)
        count_bonus = 0.08 * (len(spoof_contradictions) - 1)
        cn0_bonus = 0.06 if (elevated_cn0 or uniform_cn0) else 0.0
        confidence = round(_clamp(0.58 + 0.28 * min(1.2, contradiction_score) + count_bonus + cn0_bonus, 0.62, 0.98), 2)
        severity = round(_clamp(0.45 + 0.35 * min(1.3, contradiction_score) + count_bonus, 0.50, 0.98), 2)

        return ClassificationResult(
            classification="spoofing",
            confidence=confidence,
            severity=severity,
            agc_delta_db=agc_delta_db,
            reasons=reasons,
        )

    # ------------------------------------------------------------------
    # JAMMING DETECTION (Barrage / Narrowband RF Denial)
    # ------------------------------------------------------------------
    sharp_agc_drop = agc_delta_db is not None and agc_delta_db <= -3.5
    moderate_agc_drop = agc_delta_db is not None and agc_delta_db <= -3.0
    cn0_collapse = telemetry.mean_cn0_dbhz < 24.0 or cn0_drop_db >= 8.0
    sat_starvation = telemetry.satellites_used <= 3

    is_jamming = (sharp_agc_drop and (cn0_collapse or sat_starvation)) or (
        moderate_agc_drop and sat_starvation and telemetry.mean_cn0_dbhz < 26.0
    )

    if is_jamming:
        reasons: List[str] = []
        assert agc_delta_db is not None
        reasons.append(
            f"AGC dropped {agc_delta_db:.1f} dB below baseline (receiver front-end compression)"
        )
        if len(degraded_constellations) >= 2:
            const_list = "/".join(degraded_constellations[:4])
            reasons.append(
                f"Multi-constellation ({const_list}) C/N0 collapsed to {telemetry.mean_cn0_dbhz:.1f} dB-Hz"
            )
        elif cn0_collapse:
            reasons.append(
                f"C/N0 collapsed to {telemetry.mean_cn0_dbhz:.1f} dB-Hz ({cn0_drop_db:.1f} dB drop)"
            )
        if sat_starvation:
            reasons.append(
                f"Severe tracking denial: only {telemetry.satellites_used} satellites used "
                f"({telemetry.satellites_visible} visible)"
            )

        agc_factor = _clamp((abs(agc_delta_db) - 3.0) / 8.0, 0.0, 1.0)
        cn0_factor = _clamp((28.0 - telemetry.mean_cn0_dbhz) / 16.0, 0.0, 1.0)
        sat_factor = _clamp((6 - telemetry.satellites_used) / 6.0, 0.0, 1.0)
        const_bonus = 0.08 if len(degraded_constellations) >= 2 else 0.0

        confidence = round(
            _clamp(0.66 + 0.14 * agc_factor + 0.10 * cn0_factor + const_bonus, 0.66, 0.96),
            2,
        )
        severity = round(
            _clamp(0.42 + 0.28 * agc_factor + 0.22 * cn0_factor + 0.12 * sat_factor, 0.42, 0.98),
            2,
        )

        return ClassificationResult(
            classification="jamming",
            confidence=confidence,
            severity=severity,
            agc_delta_db=agc_delta_db,
            reasons=reasons,
        )

    # ------------------------------------------------------------------
    # MULTIPATH FILTER (Urban Canyon / Tunnel / Indoor Anti-False-Positive)
    # ------------------------------------------------------------------
    degraded_cn0 = telemetry.mean_cn0_dbhz < 26.0
    low_satellites = telemetry.satellites_used < 5
    poor_accuracy_and_weak = (
        telemetry.accuracy_m is not None
        and telemetry.accuracy_m >= 25.0
        and telemetry.mean_cn0_dbhz < 28.0
    )

    if degraded_cn0 or low_satellites or poor_accuracy_and_weak:
        reasons = []
        if agc_delta_db is not None:
            reasons.append(
                f"C/N0 degraded ({telemetry.mean_cn0_dbhz:.1f} dB-Hz) while AGC stayed near nominal "
                f"({agc_delta_db:+.1f} dB delta) — urban canyon/tunnel multipath"
            )
        else:
            reasons.append(
                f"C/N0 degraded ({telemetry.mean_cn0_dbhz:.1f} dB-Hz) without AGC compression data — "
                f"filtered as multipath pending spatial corroboration"
            )
        if low_satellites:
            reasons.append(
                f"Reduced sky visibility ({telemetry.satellites_used} satellites used) consistent with structural obstruction"
            )

        cn0_dip = _clamp((28.0 - telemetry.mean_cn0_dbhz) / 14.0, 0.0, 1.0)
        confidence = round(_clamp(0.72 + 0.18 * (1.0 if agc_delta_db is not None and agc_delta_db > -2.5 else 0.4), 0.70, 0.92), 2)
        severity = round(_clamp(0.15 + 0.25 * cn0_dip, 0.15, 0.45), 2)

        return ClassificationResult(
            classification="multipath",
            confidence=confidence,
            severity=severity,
            agc_delta_db=agc_delta_db,
            reasons=reasons,
        )

    # ------------------------------------------------------------------
    # NORMAL RECEPTION
    # ------------------------------------------------------------------
    const_count = len(active_constellations)
    normal_reasons = [
        f"Nominal GNSS reception (mean C/N0 {telemetry.mean_cn0_dbhz:.1f} dB-Hz, "
        f"{telemetry.satellites_used} sats"
        + (f" across {const_count} constellations" if const_count >= 2 else "")
        + ")"
    ]
    if agc_delta_db is not None:
        normal_reasons.append(f"AGC nominal ({agc_delta_db:+.1f} dB delta)")

    health_factor = _clamp((telemetry.mean_cn0_dbhz - 26.0) / 14.0, 0.0, 1.0)
    confidence = round(_clamp(0.84 + 0.13 * health_factor, 0.84, 0.97), 2)
    severity = round(_clamp(0.08 * (1.0 - health_factor), 0.0, 0.12), 2)

    return ClassificationResult(
        classification="normal",
        confidence=confidence,
        severity=severity,
        agc_delta_db=agc_delta_db,
        reasons=normal_reasons,
    )


def apply_spatial_corroboration(
    nodes: Sequence[NodeState],
    corroboration_radius_m: float = 50_000.0,
    isolation_radius_m: float = 1_500.0,
) -> List[NodeState]:
    """Second-pass spatial corroboration across active sensor nodes.

    1. Boosts confidence when >=2 nearby nodes report matching jamming or spoofing.
    2. Upgrades AGC-less multipath nodes to jamming when >=2 nearby nodes report jamming
       and this node also exhibits severe C/N0 or satellite degradation.
    3. Downgrades isolated mild jamming reports to multipath when nearby neighbors (<1.5 km)
       remain completely healthy (anti-false-positive protection).
    """
    node_list = [node.model_copy(deep=True) for node in nodes]
    n = len(node_list)
    if n <= 1:
        return node_list

    # Precompute pairwise distances (pure Python; n is typically < 100).
    dist_matrix: List[List[float]] = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            d = haversine_m(
                node_list[i].lat, node_list[i].lon, node_list[j].lat, node_list[j].lon
            )
            dist_matrix[i][j] = d
            dist_matrix[j][i] = d

    original_classes = [node.classification for node in node_list]

    for i, node in enumerate(node_list):
        cls = original_classes[i]

        if cls in ("jamming", "spoofing"):
            matching_peers: List[Tuple[int, float]] = []
            healthy_close_peers = 0
            for j in range(n):
                if i == j:
                    continue
                d = dist_matrix[i][j]
                if original_classes[j] == cls and d <= corroboration_radius_m:
                    matching_peers.append((j, d))
                elif original_classes[j] == "normal" and d <= isolation_radius_m:
                    healthy_close_peers += 1

            if matching_peers:
                peer_count = len(matching_peers)
                max_peer_km = max(d for _, d in matching_peers) / 1000.0
                boost = min(0.12, 0.04 * peer_count)
                node.confidence = round(_clamp(node.confidence + boost, 0.0, 0.99), 2)
                corrob_msg = (
                    f"Spatially corroborated by {peer_count} nearby {cls} sensor"
                    + ("s" if peer_count != 1 else "")
                    + f" within {max_peer_km:.1f} km"
                )
                if not any(r.startswith("Spatially corroborated") for r in node.reasons):
                    node.reasons.append(corrob_msg)
            elif (
                cls == "jamming"
                and healthy_close_peers >= 2
                and node.severity < 0.60
                and (node.agc_delta_db is None or node.agc_delta_db > -4.8)
            ):
                # Isolated mild drop surrounded by healthy nodes -> urban multipath!
                node.classification = "multipath"
                node.confidence = round(_clamp(0.78, 0.0, 0.95), 2)
                node.severity = round(min(node.severity, 0.30), 2)
                node.reasons.append(
                    f"Downgraded to multipath: isolated mild RF dip while {healthy_close_peers} "
                    f"neighbors within {isolation_radius_m / 1000.0:.1f} km remain healthy"
                )

        elif cls == "multipath" and node.agc_delta_db is None:
            # Lightweight PWA device without AGC telemetry: check if >=2 nearby peers confirm jamming.
            if node.mean_cn0_dbhz < 24.0 or node.satellites_used <= 4:
                jammed_peers = [
                    j
                    for j in range(n)
                    if i != j
                    and original_classes[j] == "jamming"
                    and dist_matrix[i][j] <= corroboration_radius_m
                ]
                if len(jammed_peers) >= 2:
                    node.classification = "jamming"
                    node.confidence = round(
                        _clamp(0.74 + 0.04 * min(len(jammed_peers), 4), 0.74, 0.92), 2
                    )
                    node.severity = round(
                        _clamp(0.50 + max(0.0, 26.0 - node.mean_cn0_dbhz) / 30.0, 0.50, 0.85),
                        2,
                    )
                    node.reasons.append(
                        f"Upgraded from multipath: C/N0 collapse corroborated by {len(jammed_peers)} "
                        f"nearby jammed sensors"
                    )

    return node_list
