"""Unit tests for ATAK CoT XML & GeoJSON export."""

from __future__ import annotations

import xml.etree.ElementTree as ET

from app.cot import emitter_to_cot_xml, emitters_to_cot_xml, emitters_to_geojson
from app.models import EmitterEstimate


def _sample_emitters() -> list[EmitterEstimate]:
    return [
        EmitterEstimate(
            id="EMIT-01",
            threat_type="jamming",
            estimated_lat=54.715,
            estimated_lon=20.18,
            cep_radius_m=3200.0,
            affected_radius_m=42000.0,
            confidence=0.93,
            estimated_erp_w=165.0,
            corroborating_nodes=8,
            first_detected="2026-11-28T14:00:00Z",
            last_updated="2026-11-28T15:00:00Z",
            region_label="Kaliningrad Coastal Sector",
            aircraft_visible=False,
            reasons=["Mean AGC compression -7.8 dB"],
            node_ids=["BALTIC-VESSEL-01", "PL-BORDER-01"],
        ),
        EmitterEstimate(
            id="EMIT-02",
            threat_type="spoofing",
            estimated_lat=54.48,
            estimated_lon=18.88,
            cep_radius_m=2100.0,
            affected_radius_m=25000.0,
            confidence=0.91,
            estimated_erp_w=24.5,
            corroborating_nodes=6,
            first_detected="2026-11-28T14:05:00Z",
            last_updated="2026-11-28T15:00:00Z",
            region_label="Gdansk Bay Maritime Approach",
            aircraft_visible=False,
            reasons=["GPS/Galileo 150m divergence"],
            node_ids=["GDANSK-CARGO-01", "GDANSK-CARGO-02"],
        ),
    ]


def test_single_emitter_cot_xml_valid():
    emitters = _sample_emitters()
    xml_str = emitter_to_cot_xml(emitters[0])
    root = ET.fromstring(xml_str)

    assert root.tag == "event"
    assert root.attrib["version"] == "2.0"
    assert root.attrib["uid"] == "JAMMAP-EMIT-01"
    assert root.attrib["type"] == "a-h-G-E-X-J"

    point = root.find("point")
    assert point is not None
    assert float(point.attrib["lat"]) == 54.715
    assert float(point.attrib["lon"]) == 20.18
    assert float(point.attrib["ce"]) == 3200.0

    detail = root.find("detail")
    assert detail is not None
    contact = detail.find("contact")
    assert contact is not None and contact.attrib["callsign"] == "JAMMAP-EMIT-01"
    remarks = detail.find("remarks")
    assert remarks is not None and "BLINDSPOT" in (remarks.text or "")


def test_all_emitters_cot_xml_types():
    emitters = _sample_emitters()
    xml_str = emitters_to_cot_xml(emitters)
    root = ET.fromstring(xml_str)
    assert root.tag == "events"
    events = root.findall("event")
    assert len(events) == 2
    types = {ev.attrib["uid"]: ev.attrib["type"] for ev in events}
    assert types["JAMMAP-EMIT-01"] == "a-h-G-E-X-J"
    assert types["JAMMAP-EMIT-02"] == "a-h-G-E-X-S"


def test_emitters_to_geojson():
    emitters = _sample_emitters()
    gj = emitters_to_geojson(emitters)
    assert gj["type"] == "FeatureCollection"
    # 3 features per emitter: emitter_center, affected_zone, cep_zone
    assert len(gj["features"]) == 6
    kinds = [f["properties"]["feature_kind"] for f in gj["features"]]
    assert kinds.count("emitter_center") == 2
    assert kinds.count("affected_zone") == 2
    assert kinds.count("cep_zone") == 2
    # GeoJSON coordinates must be [lon, lat]
    center = next(f for f in gj["features"] if f["id"] == "EMIT-01-center")
    assert center["geometry"]["coordinates"] == [20.18, 54.715]
