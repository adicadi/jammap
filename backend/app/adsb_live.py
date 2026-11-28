"""Live Commercial Aircraft ADS-B (NIC / NACp) Ingestion & Clustering.

Fetches real-time ADS-B state vectors with Navigation Integrity Category (NIC)
and Navigation Accuracy Category for Position (NACp) from community ADS-B
networks (adsb.lol primary, adsb.fi automatic fallback).

- Zero API keys required.
- Non-blocking background refresh locally; bounded-timeout cached refresh on
  Vercel serverless (`VERCEL=1`).
- Automatically bypassed under pytest or `JAMMAP_DISABLE_LIVE_ADSB=1`.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
import json
import math
import os
import threading
import time
from typing import Deque, Dict, List, Optional, Tuple
import urllib.request

from .geolocation import haversine_m
from .models import AircraftZone, LiveAircraft, ScenarioName, utc_now_iso

SECTOR_QUERY: Dict[ScenarioName, Tuple[float, float, int]] = {
    "baltic_kaliningrad": (54.70, 20.50, 250),
    "black_sea": (44.60, 33.50, 250),
    "berlin_live": (52.52, 13.405, 180),
}

CACHE_TTL_SEC = 18.0
MAX_AIRCRAFT_PER_SECTOR = 100
USER_AGENT = "JAMMAP-EW/1.0 (+https://jammap-silk.vercel.app)"


@dataclass
class AdsbSnapshot:
    aircraft: List[LiveAircraft] = field(default_factory=list)
    zones: List[AircraftZone] = field(default_factory=list)
    source: str = "fallback"
    updated_at: Optional[str] = None
    fetched_mono: float = 0.0
    total_raw: int = 0
    degraded_total: int = 0


def _is_disabled() -> bool:
    if os.getenv("JAMMAP_DISABLE_LIVE_ADSB") == "1":
        return True
    if "PYTEST_CURRENT_TEST" in os.environ:
        return True
    return False


def _safe_int(val: object) -> Optional[int]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return int(round(val))
    if isinstance(val, str):
        s = val.strip()
        if not s or s.lower() == "ground":
            return 0 if s.lower() == "ground" else None
        try:
            return int(round(float(s)))
        except ValueError:
            return None
    return None


def _safe_float(val: object) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _project_backtrack(
    lat: float,
    lon: float,
    track_deg: Optional[float],
    speed_kt: Optional[float],
    minutes_back: float = 3.5,
) -> List[List[float]]:
    """Compute a short realistic trailing wake from heading & groundspeed when only 1 sample exists."""
    if track_deg is None or not math.isfinite(track_deg):
        return [[round(lat, 5), round(lon, 5)]]
    spd = speed_kt if (speed_kt is not None and speed_kt > 40.0) else 380.0
    # Distance in meters over `minutes_back` minutes (1 knot = 0.514444 m/s)
    dist_m = min(65_000.0, max(8_000.0, spd * 0.514444 * (minutes_back * 60.0)))
    back_rad = math.radians((track_deg + 180.0) % 360.0)
    cos_lat = max(0.15, math.cos(math.radians(lat)))
    # 3 intermediate vertices along the recent wake for smooth map rendering
    pts: List[List[float]] = []
    for frac in (1.0, 0.5, 0.0):
        d = dist_m * frac
        dlat = (d * math.cos(back_rad)) / 111_320.0
        dlon = (d * math.sin(back_rad)) / (111_320.0 * cos_lat)
        pts.append([round(lat + dlat, 5), round(lon + dlon, 5)])
    return pts


def _cluster_degraded_aircraft(
    degraded: List[LiveAircraft],
    all_aircraft: List[LiveAircraft],
    source: str,
) -> List[AircraftZone]:
    """Cluster live GPS-degraded aircraft (NIC < 7 or NACp < 8) into live ADS-B zones."""
    if not degraded:
        return []

    eps_m = 190_000.0
    visited = [False] * len(degraded)
    clusters: List[List[LiveAircraft]] = []

    for i in range(len(degraded)):
        if visited[i]:
            continue
        visited[i] = True
        queue = [i]
        comp: List[LiveAircraft] = []
        while queue:
            idx = queue.pop()
            a = degraded[idx]
            comp.append(a)
            for j in range(len(degraded)):
                if visited[j]:
                    continue
                b = degraded[j]
                if haversine_m(a.lat, a.lon, b.lat, b.lon) <= eps_m:
                    visited[j] = True
                    queue.append(j)
        clusters.append(comp)

    clusters.sort(key=len, reverse=True)
    zones: List[AircraftZone] = []

    for comp in clusters:
        # Require >= 2 corroborated degraded aircraft to declare a live ADS-B interference zone.
        # A single NIC=0 flight among healthy traffic is usually a transponder quirk or carry-over
        # from an earlier jamming corridor (e.g., Baltic/Middle East).
        if len(comp) < 2:
            continue
        if len(zones) >= 4:
            break
        idx = len(zones) + 1
        lat_c = sum(a.lat for a in comp) / len(comp)
        lon_c = sum(a.lon for a in comp) / len(comp)
        max_dist = max(
            (haversine_m(lat_c, lon_c, a.lat, a.lon) for a in comp),
            default=0.0,
        )
        radius_m = max(45_000.0, min(220_000.0, max_dist + 35_000.0))

        # Compute actual share of aircraft degraded inside this live footprint
        in_zone = [
            a
            for a in all_aircraft
            if haversine_m(lat_c, lon_c, a.lat, a.lon) <= radius_m * 1.1
        ]
        deg_in_zone = sum(1 for a in in_zone if a.gps_degraded)
        ratio = deg_in_zone / max(1, len(in_zone))

        sample_calls = ", ".join(a.callsign for a in comp[:3] if a.callsign)
        label = (
            f"Live ADS-B NIC<7 cluster ({source}) · {len(comp)} degraded "
            f"{'flight' if len(comp) == 1 else 'flights'}"
            + (f" ({sample_calls})" if sample_calls else "")
        )
        zones.append(
            AircraftZone(
                id=f"LIVE-ADSB-{idx:02d}",
                lat=round(lat_c, 5),
                lon=round(lon_c, 5),
                radius_m=round(radius_m, 1),
                nic_degradation=round(max(0.15, min(1.0, ratio)), 2),
                label=label,
            )
        )

    return zones


def fetch_sector_adsb(
    scenario: ScenarioName,
    timeout_sec: float = 3.5,
) -> Optional[AdsbSnapshot]:
    """Query adsb.lol (fallback: adsb.fi) for live commercial aircraft NIC/NACp."""
    center_lat, center_lon, dist_nm = SECTOR_QUERY.get(
        scenario, SECTOR_QUERY["baltic_kaliningrad"]
    )

    endpoints = [
        (
            "adsb.lol",
            f"https://api.adsb.lol/v2/point/{center_lat:.3f}/{center_lon:.3f}/{dist_nm}",
        ),
        (
            "adsb.fi",
            f"https://opendata.adsb.fi/api/v2/lat/{center_lat:.3f}/lon/{center_lon:.3f}/dist/{dist_nm}",
        ),
    ]

    for source_name, url in endpoints:
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
        except Exception:
            continue

        raw_list = raw.get("ac") or raw.get("aircraft") or []
        parsed: List[LiveAircraft] = []
        for item in raw_list:
            lat = _safe_float(item.get("lat"))
            lon = _safe_float(item.get("lon"))
            if lat is None or lon is None:
                continue
            alt_raw = item.get("alt_baro")
            if isinstance(alt_raw, str) and alt_raw.strip().lower() == "ground":
                continue
            alt_ft = _safe_int(alt_raw)
            nic = _safe_int(item.get("nic"))
            nac_p = _safe_int(item.get("nac_p"))
            # ICAO Annex 10 / GPSJam.org criterion: NIC < 7 or NACp < 8 indicates GNSS degradation
            degraded = (nic is not None and nic < 7) or (
                nac_p is not None and nac_p < 8
            )
            hex_code = str(item.get("hex") or "").strip().upper() or "UNK"
            callsign = str(item.get("flight") or "").strip() or hex_code
            gs = _safe_float(item.get("gs"))
            trk = _safe_float(item.get("track"))
            parsed.append(
                LiveAircraft(
                    hex=hex_code,
                    callsign=callsign,
                    lat=round(lat, 5),
                    lon=round(lon, 5),
                    altitude_ft=alt_ft,
                    ground_speed_kt=gs,
                    track_deg=trk,
                    nic=nic,
                    nac_p=nac_p,
                    gps_degraded=degraded,
                    source=source_name,
                    trail=_project_backtrack(lat, lon, trk, gs, minutes_back=3.5),
                )
            )

        degraded_ac = [a for a in parsed if a.gps_degraded]
        nominal_ac = [a for a in parsed if not a.gps_degraded]
        nominal_ac.sort(
            key=lambda a: haversine_m(center_lat, center_lon, a.lat, a.lon)
        )
        selected = (degraded_ac + nominal_ac)[:MAX_AIRCRAFT_PER_SECTOR]
        zones = _cluster_degraded_aircraft(degraded_ac, parsed, source=source_name)

        return AdsbSnapshot(
            aircraft=selected,
            zones=zones,
            source=source_name,
            updated_at=utc_now_iso(),
            fetched_mono=time.monotonic(),
            total_raw=len(parsed),
            degraded_total=len(degraded_ac),
        )

    return None


class LiveAdsbCache:
    """Thread-safe per-sector cache for live ADS-B NIC/NACp telemetry and trails."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cache: Dict[ScenarioName, AdsbSnapshot] = {}
        self._inflight: Dict[ScenarioName, bool] = {}
        self._trails: Dict[str, Deque[Tuple[float, float, float]]] = {}

    def _enrich_trails(self, snap: AdsbSnapshot) -> AdsbSnapshot:
        """Append live aircraft positions to rolling history and attach multi-point trails."""
        now = time.monotonic()
        cutoff = now - 420.0  # retain 7 minutes of flight path breadcrumbs
        for ac in snap.aircraft:
            hist = self._trails.get(ac.hex)
            if hist is None:
                hist = deque(maxlen=18)
                self._trails[ac.hex] = hist
            while hist and hist[0][2] < cutoff:
                hist.popleft()
            if not hist or haversine_m(hist[-1][0], hist[-1][1], ac.lat, ac.lon) >= 250.0:
                hist.append((ac.lat, ac.lon, now))
            if len(hist) >= 2:
                # Prepend a short wake before the oldest recorded point for visual continuity
                head_wake = _project_backtrack(
                    hist[0][0], hist[0][1], ac.track_deg, ac.ground_speed_kt, minutes_back=2.0
                )[:-1]
                ac.trail = head_wake + [[round(p[0], 5), round(p[1], 5)] for p in hist]
            else:
                ac.trail = _project_backtrack(
                    ac.lat, ac.lon, ac.track_deg, ac.ground_speed_kt, minutes_back=3.5
                )
        # Prune stale aircraft trails periodically
        if len(self._trails) > 400:
            stale = [h for h, dq in self._trails.items() if not dq or dq[-1][2] < cutoff]
            for h in stale:
                self._trails.pop(h, None)
        return snap

    def get_snapshot(
        self,
        scenario: ScenarioName,
        blocking_if_missing: bool = False,
    ) -> Optional[AdsbSnapshot]:
        if _is_disabled():
            return None

        now = time.monotonic()
        with self._lock:
            snap = self._cache.get(scenario)
            is_fresh = snap is not None and (now - snap.fetched_mono) < CACHE_TTL_SEC
            already_fetching = self._inflight.get(scenario, False)

            if is_fresh:
                return snap

            if blocking_if_missing and (snap is None or (now - snap.fetched_mono) >= CACHE_TTL_SEC):
                if not already_fetching:
                    self._inflight[scenario] = True
                else:
                    return snap
            else:
                if not already_fetching:
                    self._inflight[scenario] = True
                    t = threading.Thread(
                        target=self._refresh_worker,
                        args=(scenario,),
                        daemon=True,
                    )
                    t.start()
                return snap

        try:
            fresh = fetch_sector_adsb(scenario, timeout_sec=3.0)
            with self._lock:
                if fresh is not None:
                    self._enrich_trails(fresh)
                    self._cache[scenario] = fresh
                    return fresh
                return self._cache.get(scenario)
        finally:
            with self._lock:
                self._inflight[scenario] = False

    def _refresh_worker(self, scenario: ScenarioName) -> None:
        try:
            fresh = fetch_sector_adsb(scenario, timeout_sec=4.5)
            if fresh is not None:
                with self._lock:
                    self._enrich_trails(fresh)
                    self._cache[scenario] = fresh
        finally:
            with self._lock:
                self._inflight[scenario] = False
