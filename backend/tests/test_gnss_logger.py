"""Unit tests for Google Android GNSSLogger CSV parser & Berlin sample dataset."""

from __future__ import annotations

from pathlib import Path

from app.classifier import classify_telemetry
from app.gnss_logger import parse_gnsslogger_csv

SAMPLE_CSV = (
    Path(__file__).resolve().parent.parent
    / "sample_data"
    / "berlin_field_test_gnsslogger.csv"
)


def test_parse_berlin_sample_gnsslogger_csv():
    assert SAMPLE_CSV.exists(), f"Missing sample file: {SAMPLE_CSV}"
    csv_text = SAMPLE_CSV.read_text(encoding="utf-8")

    epochs, meta = parse_gnsslogger_csv(csv_text, device_id="pixel8-berlin-test")
    assert meta["epochs_parsed"] == 15
    assert meta["fix_rows_parsed"] == 15
    assert meta["raw_rows_parsed"] > 100
    assert len(epochs) == 15

    classifications = [classify_telemetry(ep).classification for ep in epochs]
    # First 5 epochs normal, next 4 urban multipath, final 6 barrage jamming
    assert classifications[:5] == ["normal"] * 5
    assert classifications[5:9] == ["multipath"] * 4
    assert classifications[9:] == ["jamming"] * 6

    # Verify multi-constellation parsing (GPS, GALILEO, GLONASS, BEIDOU)
    first = epochs[0]
    assert set(first.constellations.keys()) == {"GPS", "GALILEO", "GLONASS", "BEIDOU"}
    assert abs(first.lat - 52.5200) < 0.001
    assert abs(first.lon - 13.4050) < 0.001


def test_parse_dynamic_reordered_headers():
    """Parser must dynamically read `# Raw,...` and `# Fix,...` column ordering."""
    csv_text = "\n".join(
        [
            "# Raw,Cn0DbHz,AgcDb,ConstellationType,Svid,utcTimeMillis,BiasNanos",
            "# Fix,LongitudeDegrees,LatitudeDegrees,UnixTimeMillis,SpeedMps,AccuracyMeters",
            "Fix,13.4050,52.5200,1795874400000,1.5,4.0",
            "Raw,39.2,-1.3,1,7,1795874400000,10.0",
            "Raw,38.4,-1.4,6,11,1795874400000,10.2",
            "Fix,13.4052,52.5201,1795874401000,1.6,4.0",
            "Raw,40.1,-1.3,1,7,1795874401000,960.0",
            "Raw,39.9,-1.3,6,11,1795874401000,962.0",
        ]
    )
    epochs, meta = parse_gnsslogger_csv(csv_text, device_id="custom-header-phone")
    assert meta["epochs_parsed"] == 2
    assert epochs[0].constellations["GPS"].count == 1
    assert epochs[0].constellations["GALILEO"].count == 1
    # Second epoch has ~950 ns clock bias jump!
    assert epochs[1].clock_bias_jump_ns is not None
    assert abs(epochs[1].clock_bias_jump_ns) >= 900.0
    assert classify_telemetry(epochs[1]).classification == "spoofing"
