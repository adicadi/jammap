#!/usr/bin/env python3
"""
JAMMAP EU868 LoRa / Meshtastic Gateway Bridge.

Connects a physical €30 Meshtastic / Heltec / LilyGO T-Beam 868 MHz LoRa node
over USB serial (or runs in `--demo` loopback mode without hardware) and forwards
24-byte JAMMAP binary telemetry frames directly into `POST /api/lora/ingest`.

Usage:
  # With physical USB Meshtastic node (pip install meshtastic requests):
  python3 scripts/lora_gateway_bridge.py --server https://jammap-silk.vercel.app --gateway GW-BERLIN-868

  # Without hardware (encodes & sends a real 24-byte EU868 frame to verify end-to-end):
  python3 scripts/lora_gateway_bridge.py --demo --server http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))

from app.lora_mesh import LORA_MAGIC, LORA_FRAME_SIZE, encode_lora_frame  # noqa: E402


def forward_frame(
    server_url: str,
    raw_bytes: bytes,
    gateway_id: str,
    device_id: str | None = None,
    rssi_dbm: float = -112.0,
    snr_db: float = -7.5,
) -> dict:
    endpoint = f"{server_url.rstrip('/')}/api/lora/ingest"
    body = json.dumps(
        {
            "payload_hex": raw_bytes.hex().upper(),
            "gateway_id": gateway_id,
            "device_id": device_id,
            "rssi_dbm": rssi_dbm,
            "snr_db": snr_db,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_demo(server_url: str, gateway_id: str) -> None:
    frame = encode_lora_frame(
        device_id="lora-field-01",
        lat=52.5218,
        lon=13.4125,
        mean_cn0_dbhz=16.2,
        agc_delta_db=-8.6,
        clock_bias_jump_ns=15.0,
        satellites_used=2,
        hop_count=2,
    )
    print(f"[JAMMAP LoRa] Encoded {len(frame)}-byte EU868 SF12 frame: {frame.hex().upper()}")
    res = forward_frame(server_url, frame, gateway_id=gateway_id, device_id="lora-field-01")
    print(f"[JAMMAP LoRa] Gateway accepted -> classification={res['record']['classification']} hops={res['relay']['hop_count']}")


def run_meshtastic_usb(server_url: str, gateway_id: str, port: str | None) -> None:
    try:
        from pubsub import pub  # type: ignore
        import meshtastic.serial_interface  # type: ignore
    except ImportError:
        print("Install Meshtastic bridge dependencies: pip install meshtastic pypubsub")
        sys.exit(1)

    def on_receive(packet: dict, interface=None) -> None:  # noqa: ARG001
        decoded = packet.get("decoded") or {}
        payload = decoded.get("payload")
        if not isinstance(payload, (bytes, bytearray)):
            return
        if len(payload) != LORA_FRAME_SIZE or payload[0] != LORA_MAGIC:
            return
        rssi = float(packet.get("rxRssi", -114.0))
        snr = float(packet.get("rxSnr", -8.0))
        from_id = str(packet.get("fromId") or "lora-mesh-node")
        try:
            res = forward_frame(server_url, bytes(payload), gateway_id, device_id=from_id, rssi_dbm=rssi, snr_db=snr)
            print(f"[EU868 RX] {from_id} ({len(payload)}B, RSSI {rssi} dBm) -> {res['record']['classification']}")
        except Exception as exc:
            print(f"[EU868 ERR] Forward failed: {exc}")

    pub.subscribe(on_receive, "meshtastic.receive")
    print(f"[JAMMAP LoRa] Listening on Meshtastic EU868 serial ({port or 'auto'}) -> {server_url}/api/lora/ingest")
    iface = meshtastic.serial_interface.SerialInterface(devPath=port) if port else meshtastic.serial_interface.SerialInterface()
    try:
        import time
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        iface.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="JAMMAP EU868 LoRa Mesh Gateway Bridge")
    parser.add_argument("--server", default="https://jammap-silk.vercel.app", help="JAMMAP backend base URL")
    parser.add_argument("--gateway", default="GW-EU868-01", help="Gateway callsign")
    parser.add_argument("--port", default=None, help="Serial device path for Meshtastic radio (optional)")
    parser.add_argument("--demo", action="store_true", help="Send a real 24-byte test frame without LoRa hardware")
    args = parser.parse_args()

    if args.demo:
        run_demo(args.server, args.gateway)
    else:
        run_meshtastic_usb(args.server, args.gateway, args.port)
