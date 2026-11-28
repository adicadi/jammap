"""Pure-Python EW Emitter Clustering & Geolocation Engine.

Performs:
  1. Adaptive DBSCAN-style Haversine clustering of active jamming & spoofing nodes.
  2. Severity- and RF-power-weighted centroid initialization + log-distance path-loss
     gradient refinement (with soft repulsion from healthy normal nodes).
  3. Geometry-aware CEP (Circular Error Probable), affected radius, and ERP estimation.
  4. High-altitude ADS-B (`aircraft_layer`) blind-spot comparison.
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Sequence, Tuple

from .classifier import EARTH_RADIUS_M, haversine_m
from .models import AircraftZone, EmitterEstimate, NodeState, ThreatType, utc_now_iso


def latlon_to_local_xy(
    lat: float, lon: float, ref_lat: float, ref_lon: float
) -> Tuple[float, float]:
    """Convert WGS-84 (lat, lon) to local tangent-plane (east_m, north_m)."""
    cos_lat = math.cos(math.radians(ref_lat))
    x = math.radians(lon - ref_lon) * EARTH_RADIUS_M * cos_lat
    y = math.radians(lat - ref_lat) * EARTH_RADIUS_M
    return x, y


def local_xy_to_latlon(
    x: float, y: float, ref_lat: float, ref_lon: float
) -> Tuple[float, float]:
    """Convert local tangent-plane (east_m, north_m) back to WGS-84 (lat, lon)."""
    cos_lat = max(1e-6, math.cos(math.radians(ref_lat)))
    lat = ref_lat + math.degrees(y / EARTH_RADIUS_M)
    lon = ref_lon + math.degrees(x / (EARTH_RADIUS_M * cos_lat))
    return lat, lon


def _cluster_nodes_dbscan(
    nodes: Sequence[NodeState],
    eps_m: float,
    min_samples: int = 2,
) -> List[List[NodeState]]:
    """Pure-Python DBSCAN-style clustering using Haversine distance."""
    n = len(nodes)
    if n == 0:
        return []

    neighbors: List[List[int]] = [[] for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            if haversine_m(nodes[i].lat, nodes[i].lon, nodes[j].lat, nodes[j].lon) <= eps_m:
                neighbors[i].append(j)

    visited = [False] * n
    assigned = [False] * n
    clusters: List[List[NodeState]] = []

    for i in range(n):
        if visited[i]:
            continue
        visited[i] = True
        # Including self, a point is a core point if len(neighbors[i]) + 1 >= min_samples
        if len(neighbors[i]) + 1 < min_samples:
            continue

        cluster_indices: List[int] = [i]
        assigned[i] = True
        queue = list(neighbors[i])

        while queue:
            idx = queue.pop(0)
            if not visited[idx]:
                visited[idx] = True
                if len(neighbors[idx]) + 1 >= min_samples:
                    for nb in neighbors[idx]:
                        if not visited[nb]:
                            queue.append(nb)
            if not assigned[idx]:
                assigned[idx] = True
                cluster_indices.append(idx)

        clusters.append([nodes[idx] for idx in cluster_indices])

    return clusters


def _node_signal_weight(node: NodeState, threat_type: ThreatType) -> float:
    """Compute physical weight reflecting proximity to emitter."""
    sev = max(0.15, node.severity)
    if threat_type == "jamming":
        cn0_drop = max(1.0, 38.0 - node.mean_cn0_dbhz)
        agc_mag = abs(node.agc_delta_db) if (node.agc_delta_db is not None and node.agc_delta_db < 0) else 3.5
        # Power rises rapidly near emitter; dampened to avoid single-outlier instability.
        return (sev ** 2) * (1.0 + cn0_drop / 12.0) * (1.0 + min(agc_mag, 16.0) / 5.0)
    else:
        div_factor = 1.0 + min((node.constellation_divergence_m or 60.0), 300.0) / 100.0
        clk_factor = 1.0 + min(abs(node.clock_bias_jump_ns or 0.0), 2000.0) / 1000.0
        return (sev ** 2) * (0.6 + node.confidence) * div_factor * clk_factor


def _refine_emitter_xy(
    cluster: Sequence[NodeState],
    normal_nodes: Sequence[NodeState],
    threat_type: ThreatType,
    ref_lat: float,
    ref_lon: float,
) -> Tuple[float, float]:
    """Weighted centroid + damped gradient refinement using path-loss attenuation & healthy bounds."""
    pts: List[Tuple[float, float, float, float]] = []  # (x, y, weight, target_strength)
    for node in cluster:
        x, y = latlon_to_local_xy(node.lat, node.lon, ref_lat, ref_lon)
        w = _node_signal_weight(node, threat_type)
        # Normalized observed interference strength (0..1)
        if threat_type == "jamming":
            agc_term = min(abs(node.agc_delta_db), 14.0) / 14.0 if (node.agc_delta_db is not None and node.agc_delta_db < 0) else 0.45
            cn0_term = max(0.0, min(1.0, (36.0 - node.mean_cn0_dbhz) / 22.0))
            strength = 0.55 * agc_term + 0.45 * cn0_term
        else:
            strength = max(0.2, min(1.0, node.severity))
        pts.append((x, y, w, strength))

    total_w = sum(p[2] for p in pts)
    cx = sum(p[0] * p[2] for p in pts) / total_w
    cy = sum(p[1] * p[2] for p in pts) / total_w

    if len(pts) < 3:
        return cx, cy

    # Characteristic spatial scale of cluster
    dists_from_c = [math.hypot(p[0] - cx, p[1] - cy) for p in pts]
    scale = max(250.0, sum(dists_from_c) / len(dists_from_c))

    # Nearby healthy nodes act as soft negative-constraint boundaries
    healthy_pts: List[Tuple[float, float]] = []
    for hnode in normal_nodes:
        hx, hy = latlon_to_local_xy(hnode.lat, hnode.lon, ref_lat, ref_lon)
        if math.hypot(hx - cx, hy - cy) <= scale * 2.5:
            healthy_pts.append((hx, hy))

    # Normalize observed strengths to relative rank/intensity
    max_s = max(p[3] for p in pts)
    min_s = min(p[3] for p in pts)
    if max_s - min_s < 0.04 and not healthy_pts:
        return cx, cy

    # Gradient descent minimizing mismatch between predicted 1/(1 + (r/scale)^2) and observed strength
    ex, ey = cx, cy
    lr = scale * 0.12
    anchor_weight = 0.15  # keeps estimate physically anchored near weighted centroid

    for step in range(35):
        gx = 0.0
        gy = 0.0

        # Compute predicted intensity and optimal scalar gain alpha for current (ex, ey)
        preds: List[float] = []
        r_vals: List[float] = []
        for x, y, _, _ in pts:
            r = math.hypot(ex - x, ey - y)
            r_vals.append(r)
            preds.append(1.0 / (1.0 + (r / scale) ** 2))

        denom = sum(p * p for p in preds) + 1e-9
        alpha = sum(preds[k] * pts[k][3] for k in range(len(pts))) / denom
        alpha = max(0.3, min(2.0, alpha))

        for k, (x, y, w, strength) in enumerate(pts):
            pred_s = alpha * preds[k]
            err = pred_s - strength
            # d(pred_s)/d(ex) = alpha * (-2 * (ex - x) / scale^2) / (1 + (r/scale)^2)^2
            factor = -2.0 * alpha * (preds[k] ** 2) / (scale ** 2)
            nw = w / total_w
            gx += 2.0 * nw * err * factor * (ex - x)
            gy += 2.0 * nw * err * factor * (ey - y)

        # Soft repulsion if emitter estimate approaches healthy unaffected nodes
        safe_clearance = scale * 0.45
        for hx, hy in healthy_pts:
            dx = ex - hx
            dy = ey - hy
            dist_h = math.hypot(dx, dy)
            if dist_h < safe_clearance:
                push = (safe_clearance - dist_h) / (safe_clearance ** 2)
                inv = 1.0 / max(dist_h, 10.0)
                gx -= 0.18 * push * dx * inv
                gy -= 0.18 * push * dy * inv

        # Anchor regularization toward weighted centroid
        gx += anchor_weight * (ex - cx) / (scale ** 2)
        gy += anchor_weight * (ey - cy) / (scale ** 2)

        step_scale = lr / (1.0 + 0.08 * step)
        grad_norm = math.hypot(gx, gy)
        if grad_norm > 1e-12:
            # Cap single step displacement to avoid overshoot
            disp = min(scale * 0.15, step_scale * grad_norm * scale)
            ex -= (gx / grad_norm) * disp
            ey -= (gy / grad_norm) * disp

        # Clamp within 1.4x cluster spread of weighted centroid
        offset = math.hypot(ex - cx, ey - cy)
        max_offset = max(scale * 1.35, 300.0)
        if offset > max_offset:
            ex = cx + (ex - cx) * (max_offset / offset)
            ey = cy + (ey - cy) * (max_offset / offset)

    return ex, ey


def _compute_geometry_factor(
    cluster: Sequence[NodeState], est_lat: float, est_lon: float
) -> float:
    """Estimate GDOP-like geometry factor (1.0 = ideal 360° surround, up to 2.2 = one-sided)."""
    if len(cluster) < 3:
        return 1.85
    bearings: List[float] = []
    for node in cluster:
        x, y = latlon_to_local_xy(node.lat, node.lon, est_lat, est_lon)
        if math.hypot(x, y) > 5.0:
            bearings.append(math.atan2(y, x))
    if len(bearings) < 2:
        return 1.8
    bearings.sort()
    max_gap = 0.0
    for k in range(len(bearings)):
        nxt = bearings[(k + 1) % len(bearings)]
        gap = nxt - bearings[k]
        if gap < 0:
            gap += 2.0 * math.pi
        if gap > max_gap:
            max_gap = gap
    # A small max_gap (~60 deg) means sensors surround the emitter; ~270 deg means one-sided.
    gap_ratio = max(0.0, min(1.0, (max_gap - math.pi / 3.0) / (1.4 * math.pi)))
    return 1.0 + 1.15 * gap_ratio


def infer_region_label(lat: float, lon: float) -> str:
    """Map coordinates to a concise tactical region label."""
    if 54.55 <= lat <= 55.35 and 19.65 <= lon <= 22.85:
        return "Kaliningrad Coastal Sector"
    if 54.15 <= lat <= 54.85 and 18.20 <= lon <= 19.65:
        return "Gdansk Bay Maritime Approach"
    if 53.60 <= lat <= 54.55 and 21.50 <= lon <= 24.50:
        return "Suwalki Corridor Sector"
    if 55.10 <= lat <= 56.20 and 20.40 <= lon <= 21.60:
        return "Klaipeda Maritime Sector"
    if 44.80 <= lat <= 46.70 and 29.60 <= lon <= 31.40:
        return "Odesa–Constanța Grain Corridor"
    if 44.85 <= lat <= 45.65 and 28.50 <= lon <= 29.75:
        return "Danube Delta Logistics Sector"
    if 43.80 <= lat <= 44.80 and 28.30 <= lon <= 29.60:
        return "Constanța Coastal Approach"
    if 52.35 <= lat <= 52.68 and 13.08 <= lon <= 13.75:
        return "Berlin Metropolitan Tactical Sector"
    ns = "N" if lat >= 0 else "S"
    ew = "E" if lon >= 0 else "W"
    return f"Sector {abs(lat):.2f}{ns} {abs(lon):.2f}{ew}"


def is_covered_by_aircraft_layer(
    lat: float, lon: float, aircraft_layer: Sequence[AircraftZone]
) -> bool:
    """Return True if (lat, lon) falls inside any high-altitude ADS-B zone."""
    for zone in aircraft_layer:
        if haversine_m(lat, lon, zone.lat, zone.lon) <= zone.radius_m * 0.90:
            return True
    return False


def estimate_erp_watts(
    affected_radius_m: float,
    cluster: Sequence[NodeState],
    threat_type: ThreatType,
) -> float:
    """Approximate transmitter ERP in Watts from affected radius and AGC/CN0 impact."""
    r_km = max(0.2, affected_radius_m / 1000.0)
    if threat_type == "jamming":
        agc_drops = [
            abs(n.agc_delta_db)
            for n in cluster
            if n.agc_delta_db is not None and n.agc_delta_db < 0
        ]
        mean_agc_drop = sum(agc_drops) / len(agc_drops) if agc_drops else 5.5
        # Rough two-ray / ground-wave EW jammer ERP heuristic:
        # ~1 km urban -> ~2-8 W, ~35-50 km coastal -> ~100-350 W
        erp = 0.08 * (r_km ** 1.85) * (1.0 + mean_agc_drop / 8.0)
        return round(max(1.0, min(5000.0, erp)), 1)
    else:
        # Spoofers need far less ERP than barrage jammers (only slightly above -130 dBm GNSS)
        erp = 0.015 * (r_km ** 1.65)
        return round(max(0.5, min(500.0, erp)), 1)


def geolocate_emitters(
    nodes: Sequence[NodeState],
    aircraft_layer: Sequence[AircraftZone],
    scenario: str = "baltic_kaliningrad",
    previous_emitters: Optional[Sequence[EmitterEstimate]] = None,
    eps_m: Optional[float] = None,
    min_cluster_size: int = 2,
) -> List[EmitterEstimate]:
    """Cluster jammed/spoofed nodes and estimate emitter locations, CEP, and ERP."""
    if eps_m is None:
        eps_m = 3_500.0 if scenario == "berlin_live" else 65_000.0

    normal_nodes = [n for n in nodes if n.classification == "normal"]
    now_iso = utc_now_iso()
    prev_list = list(previous_emitters or [])
    used_prev_ids: set[str] = set()

    # Determine next sequential EMIT-XX number not yet used
    max_id_num = 0
    for pe in prev_list:
        if pe.id.startswith("EMIT-"):
            try:
                max_id_num = max(max_id_num, int(pe.id.split("-")[1]))
            except ValueError:
                pass

    estimates: List[EmitterEstimate] = []

    for threat_type in ("jamming", "spoofing"):
        threat_nodes = [n for n in nodes if n.classification == threat_type]
        if not threat_nodes:
            continue

        clusters = _cluster_nodes_dbscan(threat_nodes, eps_m=eps_m, min_samples=min_cluster_size)

        for cluster in clusters:
            ref_lat = sum(n.lat for n in cluster) / len(cluster)
            ref_lon = sum(n.lon for n in cluster) / len(cluster)

            ex, ey = _refine_emitter_xy(
                cluster=cluster,
                normal_nodes=normal_nodes,
                threat_type=threat_type,
                ref_lat=ref_lat,
                ref_lon=ref_lon,
            )
            est_lat, est_lon = local_xy_to_latlon(ex, ey, ref_lat, ref_lon)

            # Distances from estimated emitter to corroborating nodes
            dists = [haversine_m(est_lat, est_lon, n.lat, n.lon) for n in cluster]
            mean_dist = sum(dists) / len(dists)
            max_dist = max(dists)

            gdop = _compute_geometry_factor(cluster, est_lat, est_lon)
            cep_raw = (mean_dist * 0.42 * gdop) / math.sqrt(max(1, len(cluster)))
            # Scale minimum CEP & affected footprint to actual physical cluster spread
            # so two phones in the same venue produce a tight local circle instead of a multi-km dome
            if max_dist < 500.0:
                min_cep = round(max(35.0, max_dist * 0.65), 1)
                min_affected = 110.0
            elif eps_m <= 5_000.0 or max_dist <= 5_000.0:
                min_cep = 120.0
                min_affected = 350.0
            else:
                min_cep = 900.0
                min_affected = 1800.0

            cep_radius_m = round(max(min_cep, min(cep_raw, max(max_dist * 0.65, min_cep))), 1)

            affected_radius_m = round(
                max(max_dist * 1.25, cep_radius_m * 1.7, min_affected),
                1,
            )

            mean_conf = sum(n.confidence for n in cluster) / len(cluster)
            count_boost = min(0.10, 0.02 * max(0, len(cluster) - 2))
            confidence = round(min(0.99, mean_conf + count_boost), 2)

            erp_w = estimate_erp_watts(affected_radius_m, cluster, threat_type)
            aircraft_visible = is_covered_by_aircraft_layer(est_lat, est_lon, aircraft_layer)
            region_label = infer_region_label(est_lat, est_lon)

            # Match against previous emitter for stable ID & first_detected timestamp
            match_radius = max(eps_m * 0.75, 5_000.0)
            matched_prev: Optional[EmitterEstimate] = None
            best_d = float("inf")
            for pe in prev_list:
                if pe.id in used_prev_ids or pe.threat_type != threat_type:
                    continue
                d = haversine_m(est_lat, est_lon, pe.estimated_lat, pe.estimated_lon)
                if d <= match_radius and d < best_d:
                    best_d = d
                    matched_prev = pe

            if matched_prev is not None:
                emitter_id = matched_prev.id
                first_detected = matched_prev.first_detected
                used_prev_ids.add(emitter_id)
            else:
                max_id_num += 1
                emitter_id = f"EMIT-{max_id_num:02d}"
                first_detected = now_iso

            # Aggregate concise tactical reasons
            reasons: List[str] = []
            if threat_type == "jamming":
                agcs = [n.agc_delta_db for n in cluster if n.agc_delta_db is not None]
                avg_cn0 = sum(n.mean_cn0_dbhz for n in cluster) / len(cluster)
                if agcs:
                    avg_agc = sum(agcs) / len(agcs)
                    reasons.append(
                        f"Mean AGC compression {avg_agc:.1f} dB across {len(cluster)} corroborating ground/maritime nodes"
                    )
                reasons.append(
                    f"Multi-constellation C/N0 suppressed to {avg_cn0:.1f} dB-Hz over {affected_radius_m / 1000.0:.1f} km radius"
                )
            else:
                divs = [
                    n.constellation_divergence_m
                    for n in cluster
                    if n.constellation_divergence_m is not None
                ]
                avg_cn0 = sum(n.mean_cn0_dbhz for n in cluster) / len(cluster)
                if divs:
                    reasons.append(
                        f"GPS/Galileo solution divergence averaging {sum(divs) / len(divs):.0f} m across {len(cluster)} nodes"
                    )
                reasons.append(
                    f"Elevated C/N0 ({avg_cn0:.1f} dB-Hz) with synchronized IMU/clock contradictions"
                )

            if not aircraft_visible:
                reasons.append(
                    "UNDETECTED by high-altitude ADS-B aircraft layer (ground/maritime blind spot)"
                )

            estimates.append(
                EmitterEstimate(
                    id=emitter_id,
                    threat_type=threat_type,
                    estimated_lat=round(est_lat, 6),
                    estimated_lon=round(est_lon, 6),
                    cep_radius_m=cep_radius_m,
                    affected_radius_m=affected_radius_m,
                    confidence=confidence,
                    estimated_erp_w=erp_w,
                    corroborating_nodes=len(cluster),
                    first_detected=first_detected,
                    last_updated=now_iso,
                    region_label=region_label,
                    aircraft_visible=aircraft_visible,
                    reasons=reasons,
                    node_ids=sorted(n.device_id for n in cluster),
                )
            )

    estimates.sort(key=lambda e: e.id)
    return estimates
