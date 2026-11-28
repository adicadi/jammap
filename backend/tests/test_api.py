"""Integration tests for JAMMAP FastAPI REST & WebSocket API."""

from __future__ import annotations

from pathlib import Path
import xml.etree.ElementTree as ET

from fastapi.testclient import TestClient
import pytest

from app.main import app, store

SAMPLE_CSV = (
    Path(__file__).resolve().parent.parent
    / "sample_data"
    / "berlin_field_test_gnsslogger.csv"
)


@pytest.fixture(autouse=True)
def reset_store_between_tests():
    """Ensure clean store state before each API test."""
    store._entries.clear()
    store._emitters.clear()
    store._recent_alerts.clear()
    store._store_forward_packets = 0
    store.switch_scenario("baltic_kaliningrad")
    yield


def test_health_and_initial_baltic_state():
    store.switch_scenario("baltic_kaliningrad")
    with TestClient(app) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        health = r.json()
        assert health["status"] == "ok"
        assert health["scenario"] == "baltic_kaliningrad"
        assert health["active_nodes"] >= 25
        assert health["active_threats"] >= 10

        s = client.get("/api/state")
        assert s.status_code == 200
        state = s.json()
        assert state["stats"]["multipath_filtered"] >= 2
        assert state["stats"]["active_emitters"] >= 2
        assert state["stats"]["aircraft_blindspot_pct"] >= 50
        assert len(state["aircraft_layer"]) >= 1
        # Confirm both Kaliningrad jammer & Gdansk Bay spoofer are present and missed by ADS-B
        emitter_types = {e["threat_type"] for e in state["emitters"]}
        assert emitter_types == {"jamming", "spoofing"}
        assert any(e["aircraft_visible"] is False for e in state["emitters"])


def test_telemetry_and_real_hardware_preserved_on_scenario_switch():
    with TestClient(app) as client:
        payload = {
            "device_id": "android-berlin-live-01",
            "device_type": "android_raw",
            "lat": 52.5200,
            "lon": 13.4050,
            "mean_cn0_dbhz": 17.5,
            "agc_db": -9.5,
            "agc_baseline_db": -1.5,
            "satellites_visible": 12,
            "satellites_used": 2,
            "constellations": {
                "GPS": {"count": 4, "mean_cn0": 17.2},
                "GALILEO": {"count": 4, "mean_cn0": 17.8},
            },
        }
        r = client.post("/api/telemetry", json=payload)
        assert r.status_code == 200
        rec = r.json()
        assert rec["classification"] == "jamming"
        assert rec["agc_delta_db"] == -8.0

        # Switch scenario -> real hardware device must remain in store!
        sw = client.post("/api/scenario/black_sea")
        assert sw.status_code == 200
        assert sw.json()["scenario"] == "black_sea"

        state = client.get("/api/state").json()
        ids = {n["device_id"] for n in state["nodes"]}
        assert "android-berlin-live-01" in ids


def test_sync_batch_store_and_forward():
    with TestClient(app) as client:
        r = client.post(
            "/api/sync-batch",
            json={
                "device_id": "uav-offline-99",
                "records": [
                    {
                        "device_id": "uav-offline-99",
                        "device_type": "uav_store_forward",
                        "lat": 54.65,
                        "lon": 20.12,
                        "mean_cn0_dbhz": 38.0,
                        "agc_db": -1.5,
                        "agc_baseline_db": -1.5,
                        "satellites_used": 11,
                    },
                    {
                        "device_id": "uav-offline-99",
                        "device_type": "uav_store_forward",
                        "lat": 54.67,
                        "lon": 20.14,
                        "mean_cn0_dbhz": 16.5,
                        "agc_db": -9.2,
                        "agc_baseline_db": -1.5,
                        "satellites_used": 2,
                    },
                ],
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["ingested"] == 2
        assert body["threats_detected"] == 1
        assert body["records"][1]["delivery_mode"] == "store_forward"


def test_upload_gnsslogger_multipart_and_raw():
    csv_bytes = SAMPLE_CSV.read_bytes()
    with TestClient(app) as client:
        # Multipart upload
        r = client.post(
            "/api/upload-gnsslogger?device_id=pixel-upload-01",
            files={"file": ("berlin_field_test_gnsslogger.csv", csv_bytes, "text/csv")},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["epochs_ingested"] == 15
        assert body["summary"]["classifications"]["normal"] == 5
        assert body["summary"]["classifications"]["multipath"] == 4
        assert body["summary"]["classifications"]["jamming"] == 6

        # Raw text body upload
        r2 = client.post(
            "/api/upload-gnsslogger?device_id=pixel-raw-02",
            content=csv_bytes,
            headers={"Content-Type": "text/csv"},
        )
        assert r2.status_code == 200
        assert r2.json()["epochs_ingested"] == 15

        # One-click bundled sample endpoint (for Vercel / judge demos)
        r3 = client.post("/api/load-sample-gnsslogger?device_id=PIXEL-SAMPLE-01")
        assert r3.status_code == 200
        b3 = r3.json()
        assert b3["epochs_ingested"] == 15
        assert b3["summary"]["classifications"]["multipath"] == 4
        assert b3["summary"]["classifications"]["jamming"] == 6
        state = client.get("/api/state").json()
        sample_node = next(
            (n for n in state["nodes"] if n["device_id"] == "PIXEL-SAMPLE-01"), None
        )
        assert sample_node is not None and sample_node["is_real_hardware"] is True


def test_berlin_live_inject_cot_geojson_and_ws():
    with TestClient(app) as client:
        sw = client.post("/api/scenario/berlin_live")
        assert sw.status_code == 200

        # Inject a live jamming wave at Berlin venue
        inj = client.post(
            "/api/scenario/inject",
            json={
                "threat_type": "jamming",
                "lat": 52.5200,
                "lon": 13.4050,
                "radius_m": 1200,
                "node_count": 6,
            },
        )
        assert inj.status_code == 200
        state = inj.json()
        assert state["stats"]["active_emitters"] >= 1
        emitter_id = state["emitters"][0]["id"]

        # CoT feed (all + single)
        cot_all = client.get("/api/cot")
        assert cot_all.status_code == 200
        assert "application/xml" in cot_all.headers["content-type"]
        root_all = ET.fromstring(cot_all.text)
        assert len(root_all.findall("event")) >= 1

        cot_one = client.get(f"/api/cot/{emitter_id}")
        assert cot_one.status_code == 200
        root_one = ET.fromstring(cot_one.text)
        assert root_one.tag == "event"
        assert root_one.attrib["type"] == "a-h-G-E-X-J"

        # GeoJSON export
        gj = client.get("/api/geojson")
        assert gj.status_code == 200
        assert gj.json()["type"] == "FeatureCollection"
        assert len(gj.json()["features"]) >= 3

        # WebSocket initial snapshot + ping/pong
        with client.websocket_connect("/ws/live") as ws:
            snapshot = ws.receive_json()
            assert snapshot["scenario"] == "berlin_live"
            assert "emitters" in snapshot
            ws.send_text("ping")
            assert ws.receive_text() == "pong"


def test_android_null_agc_and_pwa_presets_contract():
    """Verify exact Android Gson serializeNulls() payload and all 4 SensorPwa presets."""
    with TestClient(app) as client:
        android_null_agc = {
            "device_id": "android-chipset-noagc",
            "device_type": "android_raw",
            "timestamp": "2026-11-28T14:10:00.123Z",
            "lat": 52.52,
            "lon": 13.405,
            "altitude_m": 34.0,
            "accuracy_m": 6.5,
            "mean_cn0_dbhz": 21.4,
            "cn0_std_dbhz": 4.2,
            "agc_db": None,
            "agc_baseline_db": None,
            "satellites_visible": 11,
            "satellites_used": 4,
            "constellations": {"GPS": {"count": 4, "mean_cn0": 21.4}},
            "clock_bias_ns": None,
            "clock_bias_jump_ns": 0.0,
            "gnss_speed_mps": 0.0,
            "imu_speed_mps": 0.0,
            "constellation_divergence_m": None,
            "delivery_mode": "live",
            "simulated_label": None,
        }
        r = client.post("/api/telemetry", json=android_null_agc)
        assert r.status_code == 200
        rec = r.json()
        assert rec["classification"] == "multipath"
        assert rec["agc_delta_db"] is None

        pwa_cases = [
            ("normal", 39.0, 2.8, -1.4, -1.5, 13, 4.0, 0.4, 0.4, 2.1),
            ("multipath", 21.2, 5.2, -1.9, -1.5, 4, 15.0, 0.4, 0.4, 11.0),
            ("jamming", 16.0, 1.9, -10.3, -1.5, 2, 18.0, 0.4, 0.4, 6.5),
            ("spoofing", 44.0, 0.45, -1.1, -1.5, 12, 1420.0, 31.4, 0.4, 168.0),
        ]
        for idx, (label, cn0, std, agc, base, sats, clk, gspd, ispd, div) in enumerate(pwa_cases):
            res = client.post(
                "/api/telemetry",
                json={
                    "device_id": "pwa-contract-01",
                    "device_type": "mobile_pwa",
                    "timestamp": f"2026-11-28T14:15:{idx * 5:02d}Z",
                    "lat": 52.52,
                    "lon": 13.405,
                    "altitude_m": 34.0,
                    "accuracy_m": 4.5,
                    "mean_cn0_dbhz": cn0,
                    "cn0_std_dbhz": std,
                    "agc_db": agc,
                    "agc_baseline_db": base,
                    "satellites_visible": 16,
                    "satellites_used": sats,
                    "constellations": {
                        "GPS": {"count": 4, "mean_cn0": cn0},
                        "GALILEO": {"count": 4, "mean_cn0": cn0},
                    },
                    "clock_bias_ns": clk,
                    "clock_bias_jump_ns": clk,
                    "gnss_speed_mps": gspd,
                    "imu_speed_mps": ispd,
                    "constellation_divergence_m": div,
                    "delivery_mode": "live",
                    "simulated_label": label,
                },
            )
            assert res.status_code == 200
            assert res.json()["classification"] == label


def test_optional_frontend_spa_fallback_and_api_404():
    """When frontend/dist exists, `/` and `/sensor` serve index.html while unknown `/api/*` returns 404."""
    from app.main import FRONTEND_DIST_DIR

    with TestClient(app) as client:
        assert client.get("/api/does-not-exist").status_code == 404
        if (FRONTEND_DIST_DIR / "index.html").is_file():
            r_root = client.get("/")
            r_sensor = client.get("/sensor")
            assert r_root.status_code == 200
            assert r_sensor.status_code == 200
            assert "<div id=\"root\">" in r_root.text
            assert "<div id=\"root\">" in r_sensor.text


def test_get_state_does_not_reset_active_scenario_on_persistent_server():
    """A secondary client calling GET /api/state?scenario=baltic_kaliningrad must not hijack berlin_live."""
    with TestClient(app) as client:
        sw = client.post("/api/scenario/berlin_live")
        assert sw.status_code == 200
        assert sw.json()["scenario"] == "berlin_live"

        # Another device (e.g. phone or fresh tab) queries /api/state with default scenario param
        s = client.get("/api/state?scenario=baltic_kaliningrad")
        assert s.status_code == 200
        assert s.json()["scenario"] == "berlin_live"

        # Restore default for subsequent runs
        client.post("/api/scenario/baltic_kaliningrad")
