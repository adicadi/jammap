"""Tests for EU868 24-byte LoRa mesh binary codec and POST /api/lora/ingest gateway endpoint."""

from __future__ import annotations

import base64
import pytest
from fastapi.testclient import TestClient

from app.lora_mesh import LORA_FRAME_SIZE, decode_lora_frame, encode_lora_frame
from app.main import app


def test_lora_24_byte_codec_roundtrip_and_crc():
    raw = encode_lora_frame(
        device_id="lora-unit-07",
        lat=54.71234,
        lon=20.12345,
        mean_cn0_dbhz=16.4,
        agc_delta_db=-8.7,
        clock_bias_jump_ns=18.0,
        satellites_used=2,
        hop_count=3,
    )
    assert len(raw) == LORA_FRAME_SIZE == 24

    decoded = decode_lora_frame(raw, device_id_override="lora-unit-07")
    assert decoded.payload_bytes == 24
    assert decoded.hop_count == 3
    assert decoded.telemetry.device_id == "lora-unit-07"
    assert decoded.telemetry.delivery_mode == "lora_mesh"
    assert abs(decoded.telemetry.lat - 54.71234) < 0.0001
    assert abs(decoded.telemetry.lon - 20.12345) < 0.0001
    assert decoded.telemetry.mean_cn0_dbhz == pytest.approx(16.4, abs=0.1)
    assert decoded.telemetry.agc_db is not None and decoded.telemetry.agc_baseline_db is not None
    assert (decoded.telemetry.agc_db - decoded.telemetry.agc_baseline_db) == pytest.approx(-8.7, abs=0.2)

    # Corrupting 1 bit must fail CRC16 validation
    corrupted = bytearray(raw)
    corrupted[10] ^= 0x01
    with pytest.raises(ValueError, match="CRC16"):
        decode_lora_frame(bytes(corrupted))


def test_lora_gateway_ingest_hex_ttn_b64_and_state():
    with TestClient(app) as client:
        raw = encode_lora_frame(
            device_id="lora-baltic-01",
            lat=54.705,
            lon=20.115,
            mean_cn0_dbhz=15.8,
            agc_delta_db=-9.1,
            satellites_used=2,
            hop_count=2,
        )
        # 1) Direct hex ingest (Meshtastic / local gateway bridge)
        r = client.post(
            "/api/lora/ingest",
            json={
                "payload_hex": raw.hex(),
                "gateway_id": "GW-GDANSK-868",
                "device_id": "lora-baltic-01",
                "rssi_dbm": -115.0,
                "snr_db": -9.0,
            },
        )
        assert r.status_code == 200
        body = r.json()
        assert body["payload_bytes"] == 24
        assert body["record"]["classification"] == "jamming"
        assert body["record"]["delivery_mode"] == "lora_mesh"
        assert body["relay"]["hop_count"] == 2
        assert len(body["relay"]["path"]) == 3  # source -> relay -> gateway

        # 2) TTN / ChirpStack base64 uplink_message ingest
        r_ttn = client.post(
            "/api/lora/ingest",
            json={
                "gateway_id": "TTN-BERLIN-GW",
                "uplink_message": {
                    "frm_payload": base64.b64encode(raw).decode("ascii"),
                },
            },
        )
        assert r_ttn.status_code == 200
        assert r_ttn.json()["record"]["delivery_mode"] == "lora_mesh"

        # 3) Verify state exposes lora_relays and lora_mesh_packets
        st = client.get("/api/state").json()
        assert st["stats"]["lora_mesh_packets"] >= 2
        assert len(st["lora_relays"]) >= 1
        assert st["lora_relays"][0]["frequency_mhz"] == 868.1
