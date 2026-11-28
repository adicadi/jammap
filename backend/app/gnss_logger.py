"""Google Android GNSSLogger CSV Parser.

Parses real Android GNSSLogger v2/v3 CSV logs containing `# Raw,...`, `# Fix,...`,
`Raw,...`, and `Fix,...` rows. Dynamically maps column headers, groups raw
measurements into 1-second epochs, extracts C/N0, AGC, constellation breakdown,
and clock bias jumps, and converts epochs into `TelemetryIn` objects.
"""

from __future__ import annotations

from collections import defaultdict
import csv
from datetime import datetime, timezone
import io
import math
import statistics
from typing import Any, Dict, List, Optional, Tuple

from .models import ConstellationMetrics, TelemetryIn

CONSTELLATION_MAP: Dict[int, str] = {
    1: "GPS",
    2: "SBAS",
    3: "GLONASS",
    4: "QZSS",
    5: "BEIDOU",
    6: "GALILEO",
    7: "IRNSS",
}

# Fallback default headers (Android GNSSLogger v3.0.6 format) if # header lines are omitted
DEFAULT_RAW_COLUMNS = [
    "Raw",
    "utcTimeMillis",
    "TimeNanos",
    "LeapSecond",
    "TimeUncertaintyNanos",
    "FullBiasNanos",
    "BiasNanos",
    "BiasUncertaintyNanos",
    "DriftNanosPerSecond",
    "DriftUncertaintyNanosPerSecond",
    "HardwareClockDiscontinuityCount",
    "Svid",
    "TimeOffsetNanos",
    "State",
    "ReceivedSvTimeNanos",
    "ReceivedSvTimeUncertaintyNanos",
    "Cn0DbHz",
    "PseudorangeRateMetersPerSecond",
    "PseudorangeRateUncertaintyMetersPerSecond",
    "AccumulatedDeltaRangeState",
    "AccumulatedDeltaRangeMeters",
    "AccumulatedDeltaRangeUncertaintyMeters",
    "CarrierFrequencyHz",
    "CarrierCycles",
    "CarrierPhase",
    "CarrierPhaseUncertainty",
    "MultipathIndicator",
    "SnrInDb",
    "ConstellationType",
    "AgcDb",
]

DEFAULT_FIX_COLUMNS = [
    "Fix",
    "Provider",
    "LatitudeDegrees",
    "LongitudeDegrees",
    "AltitudeMeters",
    "SpeedMps",
    "AccuracyMeters",
    "BearingDegrees",
    "UnixTimeMillis",
]


def _safe_float(val: Optional[str]) -> Optional[float]:
    if val is None:
        return None
    s = val.strip()
    if not s or s.lower() in ("nan", "null", "none", "inf", "-inf"):
        return None
    try:
        num = float(s)
        if math.isnan(num) or math.isinf(num):
            return None
        return num
    except ValueError:
        return None


def _safe_int(val: Optional[str]) -> Optional[int]:
    f = _safe_float(val)
    if f is None:
        return None
    return int(round(f))


def _get_col(row: List[str], header_map: Dict[str, int], aliases: Tuple[str, ...]) -> Optional[str]:
    for name in aliases:
        idx = header_map.get(name.lower())
        if idx is not None and idx < len(row):
            return row[idx]
    return None


def _epoch_sec_to_iso(epoch_sec: int) -> str:
    # Sanity check for realistic Unix epoch (> year 2000); otherwise use current UTC
    if epoch_sec >= 946_684_800:
        return datetime.fromtimestamp(epoch_sec, tz=timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        )
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_gnsslogger_csv(
    csv_text: str,
    device_id: str = "android-gnsslogger-01",
    default_lat: float = 52.5200,
    default_lon: float = 13.4050,
    delivery_mode: str = "store_forward",
) -> Tuple[List[TelemetryIn], Dict[str, Any]]:
    """Parse Google Android GNSSLogger CSV text into per-second TelemetryIn epochs."""
    raw_header_map: Dict[str, int] = {
        name.lower(): idx for idx, name in enumerate(DEFAULT_RAW_COLUMNS)
    }
    fix_header_map: Dict[str, int] = {
        name.lower(): idx for idx, name in enumerate(DEFAULT_FIX_COLUMNS)
    }

    raw_epochs: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    fixes_by_sec: Dict[int, Dict[str, float]] = {}
    ordered_fixes: List[Tuple[int, Dict[str, float]]] = []

    raw_row_count = 0
    fix_row_count = 0

    reader = csv.reader(io.StringIO(csv_text))
    for row in reader:
        if not row:
            continue
        first = row[0].strip()
        if not first:
            continue

        # Dynamic header parsing from `# Raw,...` and `# Fix,...` lines
        if first.startswith("#"):
            stripped = first.lstrip("#").strip()
            if stripped.lower() == "raw":
                cols = ["Raw"] + [c.strip() for c in row[1:]]
                raw_header_map = {c.lower(): i for i, c in enumerate(cols)}
            elif stripped.lower() == "fix":
                cols = ["Fix"] + [c.strip() for c in row[1:]]
                fix_header_map = {c.lower(): i for i, c in enumerate(cols)}
            continue

        record_type = first.lower()

        if record_type == "fix":
            lat = _safe_float(
                _get_col(row, fix_header_map, ("LatitudeDegrees", "Latitude"))
            )
            lon = _safe_float(
                _get_col(row, fix_header_map, ("LongitudeDegrees", "Longitude"))
            )
            if lat is None or lon is None or not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
                continue
            unix_ms = _safe_float(
                _get_col(
                    row,
                    fix_header_map,
                    ("UnixTimeMillis", "(UTC)TimeInMs", "utcTimeMillis", "TimeMillis"),
                )
            )
            epoch_sec = int(unix_ms // 1000) if unix_ms is not None else len(ordered_fixes)
            raw_acc = _safe_float(
                _get_col(row, fix_header_map, ("AccuracyMeters", "Accuracy"))
            )
            raw_spd = _safe_float(
                _get_col(row, fix_header_map, ("SpeedMps", "Speed"))
            )
            fix_data = {
                "lat": lat,
                "lon": lon,
                "altitude_m": _safe_float(
                    _get_col(row, fix_header_map, ("AltitudeMeters", "Altitude"))
                )
                or 0.0,
                "accuracy_m": max(0.0, raw_acc) if raw_acc is not None else 5.0,
                "speed_mps": max(0.0, raw_spd) if raw_spd is not None else 0.0,
            }
            fixes_by_sec[epoch_sec] = fix_data
            ordered_fixes.append((epoch_sec, fix_data))
            fix_row_count += 1

        elif record_type == "raw":
            cn0 = _safe_float(_get_col(row, raw_header_map, ("Cn0DbHz",)))
            if cn0 is None:
                continue
            utc_ms = _safe_float(
                _get_col(row, raw_header_map, ("utcTimeMillis", "UtcTimeMillis"))
            )
            time_nanos = _safe_float(_get_col(row, raw_header_map, ("TimeNanos",)))
            if utc_ms is not None:
                epoch_sec = int(utc_ms // 1000)
            elif time_nanos is not None:
                epoch_sec = int(time_nanos // 1_000_000_000)
            else:
                continue

            agc = _safe_float(
                _get_col(
                    row,
                    raw_header_map,
                    ("AgcDb", "AutomaticGainControlLevelDb", "AgcLevelDb"),
                )
            )
            const_type = _safe_int(
                _get_col(row, raw_header_map, ("ConstellationType",))
            )
            svid = _safe_int(_get_col(row, raw_header_map, ("Svid",)))
            bias_nanos = _safe_float(_get_col(row, raw_header_map, ("BiasNanos",)))
            full_bias_nanos = _safe_float(
                _get_col(row, raw_header_map, ("FullBiasNanos",))
            )
            drift_nps = _safe_float(
                _get_col(row, raw_header_map, ("DriftNanosPerSecond",))
            )
            state = _safe_int(_get_col(row, raw_header_map, ("State",)))

            raw_epochs[epoch_sec].append(
                {
                    "cn0": cn0,
                    "agc": agc,
                    "constellation": CONSTELLATION_MAP.get(const_type or 0, "OTHER"),
                    "svid": svid or 0,
                    "bias_nanos": bias_nanos,
                    "full_bias_nanos": full_bias_nanos,
                    "drift_nps": drift_nps,
                    "state": state,
                }
            )
            raw_row_count += 1

    sorted_epoch_secs = sorted(raw_epochs.keys())

    # Estimate AGC baseline across the file from the upper quartile (nominal/quiet epochs)
    epoch_agcs: List[float] = []
    for sec in sorted_epoch_secs:
        vals = [m["agc"] for m in raw_epochs[sec] if m["agc"] is not None]
        if vals:
            epoch_agcs.append(statistics.median(vals))

    estimated_agc_baseline: Optional[float] = None
    if epoch_agcs:
        sorted_agcs = sorted(epoch_agcs)
        q75_idx = min(len(sorted_agcs) - 1, int(0.75 * len(sorted_agcs)))
        # If the log starts healthy, upper quartile reflects nominal AGC nicely.
        estimated_agc_baseline = round(sorted_agcs[q75_idx], 2)

    def _find_fix(sec: int) -> Dict[str, float]:
        if sec in fixes_by_sec:
            return fixes_by_sec[sec]
        if ordered_fixes:
            # Find nearest fix by timestamp
            nearest = min(ordered_fixes, key=lambda pair: abs(pair[0] - sec))
            return nearest[1]
        return {
            "lat": default_lat,
            "lon": default_lon,
            "altitude_m": 0.0,
            "accuracy_m": 8.0,
            "speed_mps": 0.0,
        }

    telemetry_epochs: List[TelemetryIn] = []
    prev_bias_total: Optional[float] = None
    prev_sec: Optional[int] = None

    for sec in sorted_epoch_secs:
        meas_list = raw_epochs[sec]
        cn0_vals = [max(0.0, min(70.0, m["cn0"])) for m in meas_list]
        mean_cn0 = round(statistics.fmean(cn0_vals), 2)
        cn0_std = round(statistics.pstdev(cn0_vals), 2) if len(cn0_vals) > 1 else 0.0

        agc_vals = [m["agc"] for m in meas_list if m["agc"] is not None]
        agc_db = round(statistics.median(agc_vals), 2) if agc_vals else None

        # Constellation breakdown
        by_const: Dict[str, List[float]] = defaultdict(list)
        unique_sats = set()
        used_sats = set()
        for m in meas_list:
            cname = m["constellation"]
            clamped_cn0 = max(0.0, min(70.0, m["cn0"]))
            if cname in ("GPS", "GALILEO", "GLONASS", "BEIDOU"):
                by_const[cname].append(clamped_cn0)
            sat_key = (cname, m["svid"])
            unique_sats.add(sat_key)
            # Consider satellite usable if C/N0 >= 18 dB-Hz and tracking state > 0 (when provided)
            state_ok = m["state"] is None or m["state"] > 0
            if clamped_cn0 >= 18.0 and state_ok:
                used_sats.add(sat_key)

        constellations = {
            cname: ConstellationMetrics(
                count=len(vals),
                mean_cn0=round(statistics.fmean(vals), 2),
            )
            for cname, vals in by_const.items()
        }

        # Clock bias & jump estimation across consecutive epochs
        bias_vals = [m["bias_nanos"] for m in meas_list if m["bias_nanos"] is not None]
        drift_vals = [m["drift_nps"] for m in meas_list if m["drift_nps"] is not None]
        clock_bias_ns: Optional[float] = None
        clock_bias_jump_ns: Optional[float] = None

        if bias_vals:
            clock_bias_ns = round(statistics.median(bias_vals), 2)
            # Combine with FullBiasNanos delta if available; otherwise use BiasNanos delta
            full_vals = [
                m["full_bias_nanos"]
                for m in meas_list
                if m["full_bias_nanos"] is not None
            ]
            current_bias_total = (
                (statistics.median(full_vals) + clock_bias_ns)
                if full_vals
                else clock_bias_ns
            )
            if prev_bias_total is not None and prev_sec is not None:
                dt = max(1, sec - prev_sec)
                expected_drift = (
                    statistics.median(drift_vals) * dt if drift_vals else 0.0
                )
                jump = (current_bias_total - prev_bias_total) - expected_drift
                clock_bias_jump_ns = round(jump, 2)
            else:
                clock_bias_jump_ns = 0.0
            prev_bias_total = current_bias_total
            prev_sec = sec

        fix = _find_fix(sec)

        telemetry_epochs.append(
            TelemetryIn(
                device_id=device_id,
                device_type="android_raw",
                timestamp=_epoch_sec_to_iso(sec),
                lat=round(fix["lat"], 6),
                lon=round(fix["lon"], 6),
                altitude_m=round(fix["altitude_m"], 2),
                accuracy_m=round(fix["accuracy_m"], 2),
                mean_cn0_dbhz=mean_cn0,
                cn0_std_dbhz=cn0_std,
                agc_db=agc_db,
                agc_baseline_db=estimated_agc_baseline,
                satellites_visible=len(unique_sats),
                satellites_used=len(used_sats),
                constellations=constellations,
                clock_bias_ns=clock_bias_ns,
                clock_bias_jump_ns=clock_bias_jump_ns,
                gnss_speed_mps=round(fix["speed_mps"], 2),
                delivery_mode="store_forward" if delivery_mode == "store_forward" else "live",
            )
        )

    parse_meta = {
        "device_id": device_id,
        "raw_rows_parsed": raw_row_count,
        "fix_rows_parsed": fix_row_count,
        "epochs_parsed": len(telemetry_epochs),
        "estimated_agc_baseline_db": estimated_agc_baseline,
    }
    return telemetry_epochs, parse_meta
