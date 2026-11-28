"""Unit tests for pure-Python EW emitter clustering & geolocation."""

from __future__ import annotations

import math

from app.classifier import haversine_m
from app.geolocation import geolocate_emitters, local_xy_to_latlon
from app.models import AircraftZone, NodeState


def _make_jammed_ring(
    true_lat: float,
    true_lon: float,
    radii_m: list[float],
    prefix: str = "node",
) -> list[NodeState]:
    nodes: list[NodeState] = []
    for idx, radius in enumerate(radii_m):
        angle = 2.0 * math.pi * idx / len(radii_m)
        lat, lon = local_xy_to_latlon(
            radius * math.cos(angle), radius * math.sin(angle), true_lat, true_lon
        )
        # Closer nodes experience sharper AGC compression & lower C/N0
        ratio = max(0.2, 1.0 - radius / (max(radii_m) * 1.4))
        nodes.append(
            NodeState(
                device_id=f"{prefix}-{idx}",
                device_type="android_raw",
                lat=lat,
                lon=lon,
                classification="jamming",
                confidence=0.88,
                severity=round(0.45 + 0.50 * ratio, 2),
                mean_cn0_dbhz=round(22.5 - 8.5 * ratio, 1),
                agc_delta_db=round(-4.2 - 5.5 * ratio, 2),
                satellites_used=2,
                last_seen="2026-11-28T15:00:00Z",
                reasons=["AGC drop"],
            )
        )
    return nodes


def test_geolocate_urban_emitter_accuracy():
    true_lat, true_lon = 52.5200, 13.4050
    nodes = _make_jammed_ring(
        true_lat, true_lon, [250.0, 420.0, 680.0, 310.0, 540.0, 750.0], prefix="berlin"
    )
    emitters = geolocate_emitters(nodes, aircraft_layer=[], scenario="berlin_live")

    assert len(emitters) == 1
    em = emitters[0]
    assert em.threat_type == "jamming"
    assert em.corroborating_nodes == 6
    assert em.aircraft_visible is False
    assert em.cep_radius_m > 0
    assert em.affected_radius_m > em.cep_radius_m
    assert em.estimated_erp_w >= 1.0

    err_m = haversine_m(true_lat, true_lon, em.estimated_lat, em.estimated_lon)
    assert err_m < 350.0, f"Expected tight geolocation error, got {err_m:.1f} m"


def test_geolocate_separates_jamming_and_spoofing_and_checks_adsb():
    jam_nodes = _make_jammed_ring(
        54.715, 20.180, [10_000, 18_000, 24_000, 14_000], prefix="kalin"
    )
    spoof_nodes = []
    for idx in range(4):
        angle = 2.0 * math.pi * idx / 4.0
        lat, lon = local_xy_to_latlon(
            8000 * math.cos(angle), 8000 * math.sin(angle), 54.480, 18.880
        )
        spoof_nodes.append(
            NodeState(
                device_id=f"gdansk-{idx}",
                device_type="maritime_ais",
                lat=lat,
                lon=lon,
                classification="spoofing",
                confidence=0.91,
                severity=0.84,
                mean_cn0_dbhz=40.5,
                agc_delta_db=-0.2,
                satellites_used=11,
                constellation_divergence_m=150.0,
                clock_bias_jump_ns=1100.0,
                last_seen="2026-11-28T15:00:00Z",
                reasons=["GPS/Galileo divergence"],
            )
        )

    # High-altitude ADS-B zone offset far north over central Baltic -> misses both emitters!
    adsb = [
        AircraftZone(
            id="ADSB-HEX-01",
            lat=55.60,
            lon=19.40,
            radius_m=45_000.0,
            nic_degradation=0.72,
            label="High-Altitude ADS-B",
        )
    ]

    emitters = geolocate_emitters(
        jam_nodes + spoof_nodes, aircraft_layer=adsb, scenario="baltic_kaliningrad"
    )
    assert len(emitters) == 2
    by_type = {e.threat_type: e for e in emitters}
    assert "jamming" in by_type and "spoofing" in by_type
    assert by_type["jamming"].aircraft_visible is False
    assert by_type["spoofing"].aircraft_visible is False
    assert by_type["jamming"].region_label == "Kaliningrad Coastal Sector"
    assert by_type["spoofing"].region_label == "Gdansk Bay Maritime Approach"
