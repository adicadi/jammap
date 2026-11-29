"""Compact 24-Byte EU868 LoRa Mesh Packet Codec for JAMMAP.

Wire format (big-endian, exact 24 bytes — fits inside EU868 SF12 51-byte max payload):
  Offset  Size  Type     Field
  0       1     uint8    magic (0x4A = 'J')
  1       1     uint8    version_flags (hi nibble=1, bit0=has_agc, bit1=vel_split, bit2=const_div)
  2       4     int32    lat * 1e5 (~1.1 m precision)
  6       4     int32    lon * 1e5 (~1.1 m precision)
  10      2     uint16   mean_cn0_dbhz * 10
  12      2     int16    agc_delta_db * 10 (-32768 = unavailable)
  14      2     uint16   abs(clock_bias_jump_ns), clamped 0..65535
  16      2     uint16   abs(gnss_speed - imu_speed) * 10
  18      1     uint8    satellites_used (0..255)
  19      1     uint8    hop_count (1..7)
  20      2     uint16   crc16(device_id) short hardware address
  22      2     uint16   CRC16-CCITT over bytes [0..21]
"""

from __future__ import annotations

import base64
import struct
from dataclasses import dataclass
from typing import Optional

from .models import ConstellationMetrics, TelemetryIn, utc_now_iso

LORA_MAGIC = 0x4A  # 'J'
LORA_VERSION = 1
LORA_FRAME_FMT = ">BBiiHhHHBBHH"
LORA_FRAME_SIZE = struct.calcsize(LORA_FRAME_FMT)  # 24 bytes
assert LORA_FRAME_SIZE == 24

AGC_NONE_SENTINEL = -32768


def crc16_ccitt(data: bytes) -> int:
    """Standard CRC-16/CCITT-FALSE checksum for LoRa radio frame integrity."""
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


@dataclass
class DecodedLoraFrame:
    telemetry: TelemetryIn
    hop_count: int
    node_short_id: str
    payload_hex: str
    payload_bytes: int


def encode_lora_frame(
    *,
    device_id: str,
    lat: float,
    lon: float,
    mean_cn0_dbhz: float,
    agc_delta_db: Optional[float] = None,
    clock_bias_jump_ns: Optional[float] = 0.0,
    gnss_speed_mps: Optional[float] = 0.0,
    imu_speed_mps: Optional[float] = 0.0,
    constellation_divergence_m: Optional[float] = 0.0,
    satellites_used: int = 8,
    hop_count: int = 2,
) -> bytes:
    """Pack GNSS RF telemetry into a 24-byte EU868 LoRa binary frame."""
    has_agc = agc_delta_db is not None
    speed_diff = abs((gnss_speed_mps or 0.0) - (imu_speed_mps or 0.0))
    vel_split = speed_diff >= 8.0
    const_div = (constellation_divergence_m or 0.0) >= 50.0

    flags = (1 if has_agc else 0) | (2 if vel_split else 0) | (4 if const_div else 0)
    version_flags = ((LORA_VERSION & 0x0F) << 4) | (flags & 0x0F)

    lat_e5 = max(-9_000_000, min(9_000_000, int(round(lat * 1e5))))
    lon_e5 = max(-18_000_000, min(18_000_000, int(round(lon * 1e5))))
    cn0_x10 = max(0, min(700, int(round(mean_cn0_dbhz * 10.0))))
    agc_x10 = (
        AGC_NONE_SENTINEL
        if not has_agc
        else max(-3000, min(3000, int(round((agc_delta_db or 0.0) * 10.0))))
    )
    clk_u16 = max(0, min(65535, int(round(abs(clock_bias_jump_ns or 0.0)))))
    spd_u16 = max(0, min(65535, int(round(speed_diff * 10.0))))
    sats_u8 = max(0, min(255, int(satellites_used)))
    hops_u8 = max(1, min(7, int(hop_count)))
    node_hash = crc16_ccitt(device_id.encode("utf-8"))

    body = struct.pack(
        ">BBiiHhHHBBH",
        LORA_MAGIC,
        version_flags,
        lat_e5,
        lon_e5,
        cn0_x10,
        agc_x10,
        clk_u16,
        spd_u16,
        sats_u8,
        hops_u8,
        node_hash,
    )
    crc = crc16_ccitt(body)
    return body + struct.pack(">H", crc)


def decode_lora_frame(
    raw: bytes,
    *,
    device_id_override: Optional[str] = None,
    device_type: str = "lora_mesh_node",
) -> DecodedLoraFrame:
    """Validate CRC-16 and unpack a 24-byte LoRa frame into a TelemetryIn object."""
    if len(raw) != LORA_FRAME_SIZE:
        raise ValueError(f"Expected {LORA_FRAME_SIZE}-byte LoRa frame, got {len(raw)} bytes")

    (
        magic,
        version_flags,
        lat_e5,
        lon_e5,
        cn0_x10,
        agc_x10,
        clk_u16,
        spd_u16,
        sats_u8,
        hops_u8,
        node_hash,
        rx_crc,
    ) = struct.unpack(LORA_FRAME_FMT, raw)

    if magic != LORA_MAGIC:
        raise ValueError(f"Invalid LoRa frame magic byte: 0x{magic:02x}")

    expected_crc = crc16_ccitt(raw[:-2])
    if rx_crc != expected_crc:
        raise ValueError(
            f"LoRa frame CRC16 mismatch (rx=0x{rx_crc:04x}, expected=0x{expected_crc:04x})"
        )

    flags = version_flags & 0x0F
    has_agc = bool(flags & 1) and agc_x10 != AGC_NONE_SENTINEL
    const_div = bool(flags & 4)

    lat = round(lat_e5 / 1e5, 6)
    lon = round(lon_e5 / 1e5, 6)
    mean_cn0 = round(cn0_x10 / 10.0, 1)
    agc_delta = round(agc_x10 / 10.0, 1) if has_agc else None
    agc_baseline = -1.5 if has_agc else None
    agc_db = round(agc_baseline + agc_delta, 1) if (has_agc and agc_delta is not None and agc_baseline is not None) else None
    speed_diff = round(spd_u16 / 10.0, 1)

    short_id = f"LORA-{node_hash:04X}"
    dev_id = (device_id_override or "").strip() or short_id

    telemetry = TelemetryIn(
        device_id=dev_id,
        device_type=device_type,
        timestamp=utc_now_iso(),
        lat=lat,
        lon=lon,
        altitude_m=32.0,
        accuracy_m=6.0 if mean_cn0 >= 30.0 else 48.0,
        mean_cn0_dbhz=mean_cn0,
        cn0_std_dbhz=0.5 if (clk_u16 >= 500 or const_div) else 2.2,
        agc_db=agc_db,
        agc_baseline_db=agc_baseline,
        satellites_visible=max(sats_u8, 12),
        satellites_used=sats_u8,
        constellations={
            "GPS": ConstellationMetrics(count=max(1, sats_u8 // 2), mean_cn0=mean_cn0),
            "GALILEO": ConstellationMetrics(count=max(1, sats_u8 - sats_u8 // 2), mean_cn0=max(0.0, mean_cn0 - (5.0 if const_div else 0.3))),
        },
        clock_bias_ns=float(clk_u16),
        clock_bias_jump_ns=float(clk_u16),
        gnss_speed_mps=speed_diff,
        imu_speed_mps=0.0,
        constellation_divergence_m=150.0 if const_div else 2.5,
        delivery_mode="lora_mesh",
    )

    return DecodedLoraFrame(
        telemetry=telemetry,
        hop_count=max(1, hops_u8),
        node_short_id=short_id,
        payload_hex=raw.hex().upper(),
        payload_bytes=len(raw),
    )


def decode_hex_or_b64(payload_hex: Optional[str], payload_b64: Optional[str]) -> bytes:
    """Decode either a hex string or base64 string (TTN/ChirpStack uplink) into raw bytes."""
    if payload_hex:
        cleaned = payload_hex.strip().replace(" ", "").replace("0x", "")
        return bytes.fromhex(cleaned)
    if payload_b64:
        return base64.b64decode(payload_b64.strip())
    raise ValueError("Provide either payload_hex or payload_b64")
