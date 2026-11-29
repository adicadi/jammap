"""Pydantic v2 request and response models matching docs/ARCHITECTURE.md."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator


Classification = Literal["normal", "multipath", "jamming", "spoofing"]
ThreatType = Literal["jamming", "spoofing"]
DeliveryMode = Literal["live", "store_forward", "lora_mesh"]
ScenarioName = Literal["baltic_kaliningrad", "black_sea", "berlin_live"]


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 Z format."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class ConstellationMetrics(BaseModel):
    count: int = Field(default=0, ge=0)
    mean_cn0: float = Field(default=0.0, ge=0.0, le=70.0)


class TelemetryIn(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=128)
    device_type: str = Field(default="mobile_pwa", min_length=1, max_length=64)
    timestamp: Optional[str] = Field(default=None)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    altitude_m: Optional[float] = Field(default=0.0)
    accuracy_m: Optional[float] = Field(default=5.0, ge=0.0)
    mean_cn0_dbhz: float = Field(default=36.0, ge=0.0, le=70.0)
    cn0_std_dbhz: Optional[float] = Field(default=None, ge=0.0)
    agc_db: Optional[float] = Field(default=None)
    agc_baseline_db: Optional[float] = Field(default=None)
    satellites_visible: int = Field(default=12, ge=0)
    satellites_used: int = Field(default=10, ge=0)
    constellations: Dict[str, ConstellationMetrics] = Field(default_factory=dict)
    clock_bias_ns: Optional[float] = Field(default=None)
    clock_bias_jump_ns: Optional[float] = Field(default=None)
    gnss_speed_mps: Optional[float] = Field(default=None, ge=0.0)
    imu_speed_mps: Optional[float] = Field(default=None, ge=0.0)
    constellation_divergence_m: Optional[float] = Field(default=None, ge=0.0)
    delivery_mode: DeliveryMode = Field(default="live")
    simulated_label: Optional[str] = Field(default=None)

    @field_validator("timestamp", mode="before")
    @classmethod
    def normalize_timestamp(cls, value: Any) -> str:
        if value is None or (isinstance(value, str) and not value.strip()):
            return utc_now_iso()
        return str(value).strip()


class TelemetryRecord(TelemetryIn):
    id: str
    timestamp: str
    classification: Classification
    confidence: float = Field(..., ge=0.0, le=1.0)
    severity: float = Field(..., ge=0.0, le=1.0)
    reasons: List[str] = Field(default_factory=list)
    agc_delta_db: Optional[float] = None


class SyncBatchRequest(BaseModel):
    device_id: str = Field(..., min_length=1, max_length=128)
    records: List[TelemetryIn] = Field(default_factory=list)


class SyncBatchResponse(BaseModel):
    ingested: int
    threats_detected: int
    records: List[TelemetryRecord]


class UploadGnssLoggerResponse(BaseModel):
    epochs_ingested: int
    summary: Dict[str, Any]
    records: List[TelemetryRecord]


class NodeHistoryPoint(BaseModel):
    timestamp: str
    mean_cn0_dbhz: float
    agc_delta_db: Optional[float] = None
    classification: Classification
    satellites_used: int


class NodeState(BaseModel):
    device_id: str
    device_type: str
    lat: float
    lon: float
    altitude_m: Optional[float] = 0.0
    accuracy_m: Optional[float] = 5.0
    classification: Classification
    confidence: float = Field(..., ge=0.0, le=1.0)
    severity: float = Field(..., ge=0.0, le=1.0)
    mean_cn0_dbhz: float
    cn0_std_dbhz: Optional[float] = None
    agc_db: Optional[float] = None
    agc_delta_db: Optional[float] = None
    satellites_visible: int = 12
    satellites_used: int = 10
    constellations: Dict[str, ConstellationMetrics] = Field(default_factory=dict)
    clock_bias_jump_ns: Optional[float] = None
    gnss_speed_mps: Optional[float] = None
    imu_speed_mps: Optional[float] = None
    constellation_divergence_m: Optional[float] = None
    delivery_mode: DeliveryMode = "live"
    is_real_hardware: bool = False
    last_seen: str
    reasons: List[str] = Field(default_factory=list)
    history: List[NodeHistoryPoint] = Field(default_factory=list)


class EmitterEstimate(BaseModel):
    id: str
    threat_type: ThreatType
    estimated_lat: float
    estimated_lon: float
    cep_radius_m: float
    affected_radius_m: float
    confidence: float = Field(..., ge=0.0, le=1.0)
    estimated_erp_w: float
    corroborating_nodes: int
    first_detected: str
    last_updated: str
    region_label: str
    aircraft_visible: bool
    reasons: List[str] = Field(default_factory=list)
    node_ids: List[str] = Field(default_factory=list)


class AircraftZone(BaseModel):
    id: str
    lat: float
    lon: float
    radius_m: float
    nic_degradation: float = Field(..., ge=0.0, le=1.0)
    label: str


class LiveAircraft(BaseModel):
    hex: str
    callsign: str
    lat: float
    lon: float
    altitude_ft: Optional[int] = None
    ground_speed_kt: Optional[float] = None
    track_deg: Optional[float] = None
    nic: Optional[int] = None
    nac_p: Optional[int] = None
    gps_degraded: bool = False
    source: str = "adsb.lol"
    trail: List[List[float]] = Field(default_factory=list)


class AlertItem(BaseModel):
    id: str
    timestamp: str
    device_id: str
    classification: Classification
    confidence: float = Field(..., ge=0.0, le=1.0)
    lat: float
    lon: float
    summary: str


class LoraRelayLink(BaseModel):
    id: str
    timestamp: str
    device_id: str
    gateway_id: str
    frequency_mhz: float = 868.1
    spreading_factor: int = 12
    payload_bytes: int = 24
    payload_hex: str
    rssi_dbm: float = -114.0
    snr_db: float = -8.5
    hop_count: int = 2
    classification: Classification
    path: List[List[float]] = Field(default_factory=list)


class LoraIngestRequest(BaseModel):
    """Accepts either a real 24-byte LoRa binary frame (hex/base64) or structured fields to pack & relay."""

    payload_hex: Optional[str] = None
    payload_b64: Optional[str] = None
    gateway_id: str = Field(default="GW-EU868-01", min_length=1, max_length=64)
    gateway_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    gateway_lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    rssi_dbm: float = Field(default=-114.0)
    snr_db: float = Field(default=-8.5)
    # Optional fields when encoding on the fly from /sensor or /live test trigger
    device_id: Optional[str] = None
    device_type: str = Field(default="lora_mesh_node")
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    mean_cn0_dbhz: Optional[float] = Field(default=None, ge=0.0, le=70.0)
    agc_delta_db: Optional[float] = None
    clock_bias_jump_ns: Optional[float] = 0.0
    gnss_speed_mps: Optional[float] = 0.0
    imu_speed_mps: Optional[float] = 0.0
    constellation_divergence_m: Optional[float] = 0.0
    satellites_used: int = Field(default=6, ge=0, le=255)
    hop_count: int = Field(default=2, ge=1, le=7)
    is_simulated: bool = Field(default=False)
    # Optional TTN / ChirpStack webhook wrapper support
    uplink_message: Optional[Dict[str, Any]] = None


class LoraIngestResponse(BaseModel):
    payload_bytes: int
    payload_hex: str
    relay: LoraRelayLink
    record: TelemetryRecord


class TacticalStats(BaseModel):
    total_nodes: int
    jammed_nodes: int
    spoofed_nodes: int
    multipath_filtered: int
    active_emitters: int
    store_forward_packets: int
    lora_mesh_packets: int = 0
    aircraft_blindspot_pct: int
    live_aircraft_total: int = 0
    live_aircraft_degraded: int = 0


class TacticalState(BaseModel):
    scenario: str
    stats: TacticalStats
    nodes: List[NodeState]
    emitters: List[EmitterEstimate]
    aircraft_layer: List[AircraftZone]
    live_aircraft: List[LiveAircraft] = Field(default_factory=list)
    lora_relays: List[LoraRelayLink] = Field(default_factory=list)
    adsb_source: str = "fallback"
    adsb_updated_at: Optional[str] = None
    recent_alerts: List[AlertItem]


class HealthResponse(BaseModel):
    status: str = "ok"
    active_nodes: int
    active_threats: int
    scenario: str
    lan_ip: Optional[str] = None
    public_url: Optional[str] = None


class InjectEventRequest(BaseModel):
    threat_type: ThreatType
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    radius_m: float = Field(default=1200.0, gt=50.0, le=200000.0)
    node_count: int = Field(default=6, ge=1, le=50)


class ScenarioSwitchResponse(BaseModel):
    scenario: str
    message: str
    active_nodes: int
    active_emitters: int
