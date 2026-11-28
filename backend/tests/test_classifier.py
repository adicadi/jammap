"""Unit tests for the EW signal-physics classifier & spatial corroboration."""

from __future__ import annotations

from app.classifier import PreviousFix, apply_spatial_corroboration, classify_telemetry
from app.models import ConstellationMetrics, NodeState, TelemetryIn


def _base_constellations(cn0: float) -> dict[str, ConstellationMetrics]:
    return {
        "GPS": ConstellationMetrics(count=4, mean_cn0=cn0),
        "GALILEO": ConstellationMetrics(count=4, mean_cn0=cn0 + 0.4),
        "GLONASS": ConstellationMetrics(count=3, mean_cn0=cn0 - 0.3),
        "BEIDOU": ConstellationMetrics(count=3, mean_cn0=cn0 + 0.1),
    }


def test_classify_normal_reception():
    t = TelemetryIn(
        device_id="node-normal-01",
        device_type="android_raw",
        lat=54.50,
        lon=19.00,
        mean_cn0_dbhz=38.5,
        cn0_std_dbhz=2.8,
        agc_db=-1.6,
        agc_baseline_db=-1.5,
        satellites_visible=14,
        satellites_used=12,
        constellations=_base_constellations(38.5),
        clock_bias_jump_ns=5.0,
        gnss_speed_mps=10.2,
        imu_speed_mps=10.0,
        constellation_divergence_m=3.5,
    )
    res = classify_telemetry(t)
    assert res.classification == "normal"
    assert res.confidence >= 0.85
    assert res.severity <= 0.15
    assert res.agc_delta_db == -0.1
    assert len(res.reasons) >= 1


def test_classify_urban_multipath_not_jamming():
    """C/N0 drop with nominal AGC MUST be filtered as multipath, not jamming."""
    t = TelemetryIn(
        device_id="berlin-tunnel-01",
        device_type="android_raw",
        lat=52.52,
        lon=13.41,
        mean_cn0_dbhz=21.2,
        cn0_std_dbhz=5.4,
        agc_db=-2.1,
        agc_baseline_db=-1.5,  # delta = -0.6 dB (nominal!)
        satellites_visible=8,
        satellites_used=4,
        constellations=_base_constellations(21.2),
        clock_bias_jump_ns=8.0,
        gnss_speed_mps=4.1,
        imu_speed_mps=4.0,
        constellation_divergence_m=12.0,
    )
    res = classify_telemetry(t)
    assert res.classification == "multipath"
    assert res.agc_delta_db == -0.6
    assert any("multipath" in r.lower() for r in res.reasons)


def test_classify_barrage_jamming():
    """Sharp AGC compression + multi-constellation C/N0 collapse -> jamming."""
    t = TelemetryIn(
        device_id="baltic-vessel-01",
        device_type="maritime_ais",
        lat=54.72,
        lon=20.05,
        mean_cn0_dbhz=17.4,
        cn0_std_dbhz=2.0,
        agc_db=-9.4,
        agc_baseline_db=-1.5,  # delta = -7.9 dB
        satellites_visible=14,
        satellites_used=2,
        constellations=_base_constellations(17.4),
        clock_bias_jump_ns=12.0,
        gnss_speed_mps=7.1,
        imu_speed_mps=7.0,
        constellation_divergence_m=6.0,
    )
    res = classify_telemetry(t)
    assert res.classification == "jamming"
    assert res.agc_delta_db == -7.9
    assert res.confidence >= 0.78
    assert res.severity >= 0.65
    assert any("AGC" in r for r in res.reasons)


def test_classify_spoofing_multi_contradiction():
    """Elevated/uniform C/N0 + GPS/Galileo divergence + IMU & clock jump -> spoofing."""
    t = TelemetryIn(
        device_id="gdansk-cargo-01",
        device_type="maritime_ais",
        lat=54.48,
        lon=18.88,
        mean_cn0_dbhz=40.2,
        cn0_std_dbhz=0.7,
        agc_db=-1.7,
        agc_baseline_db=-1.5,
        satellites_visible=14,
        satellites_used=11,
        constellations=_base_constellations(40.2),
        clock_bias_jump_ns=980.0,
        gnss_speed_mps=21.5,
        imu_speed_mps=7.0,
        constellation_divergence_m=142.0,
    )
    res = classify_telemetry(t)
    assert res.classification == "spoofing"
    assert res.confidence >= 0.85
    assert res.severity >= 0.75
    assert any("divergence" in r.lower() for r in res.reasons)
    assert any("clock" in r.lower() for r in res.reasons)
    assert any("imu" in r.lower() for r in res.reasons)


def test_classify_spoofing_position_jump():
    """Consecutive fix teleportation implying >80 m/s speed triggers spoofing."""
    prev = PreviousFix(
        lat=54.4000,
        lon=18.8000,
        timestamp="2026-11-28T15:00:00Z",
        mean_cn0_dbhz=38.0,
    )
    curr = TelemetryIn(
        device_id="vessel-jump-01",
        device_type="maritime_ais",
        timestamp="2026-11-28T15:00:02Z",  # 2 seconds later, ~2.2 km jump -> ~1100 m/s!
        lat=54.4200,
        lon=18.8000,
        mean_cn0_dbhz=39.0,
        agc_db=-1.5,
        agc_baseline_db=-1.5,
        satellites_visible=12,
        satellites_used=10,
    )
    res = classify_telemetry(curr, previous_fix=prev)
    assert res.classification == "spoofing"
    assert any("position jump" in r.lower() for r in res.reasons)


def test_spatial_corroboration_boost_and_downgrade():
    """Corroborated jamming boosts confidence; isolated mild dip next to healthy peers downgrades to multipath."""
    nodes = [
        # Pair of nearby jammed nodes -> confidence should boost
        NodeState(
            device_id="jam-1",
            device_type="android_raw",
            lat=54.70,
            lon=20.10,
            classification="jamming",
            confidence=0.80,
            severity=0.82,
            mean_cn0_dbhz=17.0,
            agc_delta_db=-7.5,
            satellites_used=2,
            last_seen="2026-11-28T15:00:00Z",
            reasons=["AGC dropped -7.5 dB"],
        ),
        NodeState(
            device_id="jam-2",
            device_type="android_raw",
            lat=54.72,
            lon=20.14,
            classification="jamming",
            confidence=0.81,
            severity=0.79,
            mean_cn0_dbhz=18.0,
            agc_delta_db=-6.8,
            satellites_used=3,
            last_seen="2026-11-28T15:00:00Z",
            reasons=["AGC dropped -6.8 dB"],
        ),
        # Isolated mild jamming node in Berlin surrounded by 2 healthy neighbors < 1.5 km -> downgraded to multipath
        NodeState(
            device_id="mild-isolated",
            device_type="android_raw",
            lat=52.5200,
            lon=13.4050,
            classification="jamming",
            confidence=0.68,
            severity=0.45,
            mean_cn0_dbhz=23.5,
            agc_delta_db=-3.7,
            satellites_used=4,
            last_seen="2026-11-28T15:00:00Z",
            reasons=["AGC dropped -3.7 dB"],
        ),
        NodeState(
            device_id="berlin-ok-1",
            device_type="android_raw",
            lat=52.5215,
            lon=13.4060,
            classification="normal",
            confidence=0.95,
            severity=0.05,
            mean_cn0_dbhz=39.0,
            agc_delta_db=-0.2,
            satellites_used=12,
            last_seen="2026-11-28T15:00:00Z",
            reasons=["Nominal"],
        ),
        NodeState(
            device_id="berlin-ok-2",
            device_type="android_raw",
            lat=52.5190,
            lon=13.4035,
            classification="normal",
            confidence=0.94,
            severity=0.04,
            mean_cn0_dbhz=38.5,
            agc_delta_db=-0.1,
            satellites_used=11,
            last_seen="2026-11-28T15:00:00Z",
            reasons=["Nominal"],
        ),
    ]

    result = apply_spatial_corroboration(
        nodes, corroboration_radius_m=50_000.0, isolation_radius_m=1_500.0
    )
    by_id = {n.device_id: n for n in result}

    assert by_id["jam-1"].classification == "jamming"
    assert by_id["jam-1"].confidence > 0.80
    assert any("corroborated" in r.lower() for r in by_id["jam-1"].reasons)

    assert by_id["mild-isolated"].classification == "multipath"
    assert any("downgraded" in r.lower() for r in by_id["mild-isolated"].reasons)
