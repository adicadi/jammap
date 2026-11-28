"""ATAK Cursor-on-Target (CoT) MIL-STD-2525 XML & RFC-7946 GeoJSON exporters."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
from typing import Any, Dict, List, Optional, Sequence
import xml.etree.ElementTree as ET

from .geolocation import local_xy_to_latlon
from .models import AircraftZone, EmitterEstimate, NodeState


COT_TYPE_MAP = {
    "jamming": "a-h-G-E-X-J",  # Hostile Ground Electronic Warfare Jammer
    "spoofing": "a-h-G-E-X-S",  # Hostile Ground Electronic Warfare Spoofer
}

COT_COLOR_ARGB = {
    "jamming": "-65536",  # 0xFFFF0000 Red
    "spoofing": "-23296",  # 0xFFFFA500 Amber/Orange
}


def _parse_or_now(iso_str: Optional[str]) -> datetime:
    if iso_str:
        try:
            cleaned = iso_str.strip()
            if cleaned.endswith("Z"):
                cleaned = cleaned[:-1] + "+00:00"
            return datetime.fromisoformat(cleaned).astimezone(timezone.utc)
        except ValueError:
            pass
    return datetime.now(timezone.utc)


def _fmt_cot_time(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _build_cot_event_element(
    emitter: EmitterEstimate, stale_minutes: int = 15
) -> ET.Element:
    now_dt = _parse_or_now(emitter.last_updated)
    start_dt = _parse_or_now(emitter.first_detected)
    stale_dt = now_dt + timedelta(minutes=stale_minutes)

    cot_type = COT_TYPE_MAP.get(emitter.threat_type, "a-h-G-E-W")
    uid = f"JAMMAP-{emitter.id}"

    event = ET.Element(
        "event",
        attrib={
            "version": "2.0",
            "uid": uid,
            "type": cot_type,
            "how": "m-g",
            "time": _fmt_cot_time(now_dt),
            "start": _fmt_cot_time(start_dt),
            "stale": _fmt_cot_time(stale_dt),
        },
    )

    ET.SubElement(
        event,
        "point",
        attrib={
            "lat": f"{emitter.estimated_lat:.6f}",
            "lon": f"{emitter.estimated_lon:.6f}",
            "hae": "0.0",
            "ce": f"{emitter.cep_radius_m:.1f}",
            "le": "9999999.0",
        },
    )

    detail = ET.SubElement(event, "detail")
    ET.SubElement(detail, "contact", attrib={"callsign": uid})
    ET.SubElement(
        detail,
        "color",
        attrib={"argb": COT_COLOR_ARGB.get(emitter.threat_type, "-65536")},
    )

    visibility_note = (
        "Visible to high-altitude ADS-B"
        if emitter.aircraft_visible
        else "BLINDSPOT: Missed by high-altitude ADS-B"
    )
    remarks_text = (
        f"JAMMAP Hostile EW {emitter.threat_type.upper()} Emitter | "
        f"Region: {emitter.region_label} | "
        f"Confidence: {int(round(emitter.confidence * 100))}% | "
        f"Est. ERP: {emitter.estimated_erp_w:.1f} W | "
        f"CEP: {emitter.cep_radius_m:.0f} m | "
        f"Affected Radius: {emitter.affected_radius_m / 1000.0:.1f} km | "
        f"Corroborating Nodes: {emitter.corroborating_nodes} | "
        f"{visibility_note}"
    )
    if emitter.reasons:
        remarks_text += " | " + "; ".join(emitter.reasons[:3])

    remarks = ET.SubElement(detail, "remarks")
    remarks.text = remarks_text

    ET.SubElement(
        detail,
        "jammap",
        attrib={
            "emitter_id": emitter.id,
            "threat_type": emitter.threat_type,
            "confidence": f"{emitter.confidence:.2f}",
            "estimated_erp_w": f"{emitter.estimated_erp_w:.1f}",
            "affected_radius_m": f"{emitter.affected_radius_m:.1f}",
            "corroborating_nodes": str(emitter.corroborating_nodes),
            "aircraft_visible": str(emitter.aircraft_visible).lower(),
            "region_label": emitter.region_label,
        },
    )

    return event


def emitter_to_cot_xml(emitter: EmitterEstimate) -> str:
    """Serialize a single EmitterEstimate into a valid ATAK CoT XML document."""
    event = _build_cot_event_element(emitter)
    ET.indent(event, space="  ")
    xml_body = ET.tostring(event, encoding="unicode")
    return f'<?xml version="1.0" encoding="UTF-8"?>\n{xml_body}\n'


def emitters_to_cot_xml(emitters: Sequence[EmitterEstimate]) -> str:
    """Serialize all active EmitterEstimates into a valid XML CoT feed."""
    root = ET.Element("events", attrib={"source": "JAMMAP", "count": str(len(emitters))})
    for emitter in emitters:
        root.append(_build_cot_event_element(emitter))
    ET.indent(root, space="  ")
    xml_body = ET.tostring(root, encoding="unicode")
    return f'<?xml version="1.0" encoding="UTF-8"?>\n{xml_body}\n'


def _circle_polygon_coords(
    lat: float, lon: float, radius_m: float, num_points: int = 36
) -> List[List[float]]:
    """Approximate a geodesic circle as a closed GeoJSON LinearRing [[lon, lat], ...]."""
    ring: List[List[float]] = []
    for k in range(num_points):
        angle = 2.0 * math.pi * k / num_points
        x = radius_m * math.cos(angle)
        y = radius_m * math.sin(angle)
        p_lat, p_lon = local_xy_to_latlon(x, y, lat, lon)
        ring.append([round(p_lon, 6), round(p_lat, 6)])
    ring.append(ring[0])
    return ring


def emitters_to_geojson(
    emitters: Sequence[EmitterEstimate],
    nodes: Optional[Sequence[NodeState]] = None,
    aircraft_layer: Optional[Sequence[AircraftZone]] = None,
) -> Dict[str, Any]:
    """Export emitters, affected zones, CEP circles, and optional nodes/ADS-B as GeoJSON."""
    features: List[Dict[str, Any]] = []

    for emitter in emitters:
        base_props = {
            "id": emitter.id,
            "threat_type": emitter.threat_type,
            "confidence": emitter.confidence,
            "cep_radius_m": emitter.cep_radius_m,
            "affected_radius_m": emitter.affected_radius_m,
            "estimated_erp_w": emitter.estimated_erp_w,
            "corroborating_nodes": emitter.corroborating_nodes,
            "region_label": emitter.region_label,
            "aircraft_visible": emitter.aircraft_visible,
            "first_detected": emitter.first_detected,
            "last_updated": emitter.last_updated,
            "reasons": emitter.reasons,
            "node_ids": emitter.node_ids,
            "cot_type": COT_TYPE_MAP.get(emitter.threat_type, "a-h-G-E-W"),
        }

        # 1. Emitter center point
        features.append(
            {
                "type": "Feature",
                "id": f"{emitter.id}-center",
                "geometry": {
                    "type": "Point",
                    "coordinates": [emitter.estimated_lon, emitter.estimated_lat],
                },
                "properties": {**base_props, "feature_kind": "emitter_center"},
            }
        )

        # 2. Affected radius polygon
        features.append(
            {
                "type": "Feature",
                "id": f"{emitter.id}-affected",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        _circle_polygon_coords(
                            emitter.estimated_lat,
                            emitter.estimated_lon,
                            emitter.affected_radius_m,
                        )
                    ],
                },
                "properties": {**base_props, "feature_kind": "affected_zone"},
            }
        )

        # 3. CEP uncertainty polygon
        features.append(
            {
                "type": "Feature",
                "id": f"{emitter.id}-cep",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        _circle_polygon_coords(
                            emitter.estimated_lat,
                            emitter.estimated_lon,
                            emitter.cep_radius_m,
                        )
                    ],
                },
                "properties": {**base_props, "feature_kind": "cep_zone"},
            }
        )

    if nodes:
        for node in nodes:
            features.append(
                {
                    "type": "Feature",
                    "id": f"node-{node.device_id}",
                    "geometry": {
                        "type": "Point",
                        "coordinates": [node.lon, node.lat],
                    },
                    "properties": {
                        "feature_kind": "sensor_node",
                        "device_id": node.device_id,
                        "device_type": node.device_type,
                        "classification": node.classification,
                        "confidence": node.confidence,
                        "severity": node.severity,
                        "mean_cn0_dbhz": node.mean_cn0_dbhz,
                        "agc_delta_db": node.agc_delta_db,
                        "satellites_used": node.satellites_used,
                        "delivery_mode": node.delivery_mode,
                        "last_seen": node.last_seen,
                    },
                }
            )

    if aircraft_layer:
        for zone in aircraft_layer:
            features.append(
                {
                    "type": "Feature",
                    "id": f"adsb-{zone.id}",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [
                            _circle_polygon_coords(zone.lat, zone.lon, zone.radius_m)
                        ],
                    },
                    "properties": {
                        "feature_kind": "aircraft_adsb_zone",
                        "id": zone.id,
                        "radius_m": zone.radius_m,
                        "nic_degradation": zone.nic_degradation,
                        "label": zone.label,
                    },
                }
            )

    return {
        "type": "FeatureCollection",
        "features": features,
    }
