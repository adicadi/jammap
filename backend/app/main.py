"""FastAPI application for JAMMAP Backend (REST + WebSocket Live Feed)."""

from __future__ import annotations

import asyncio
import os
import socket
import time
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from fastapi import (
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .cot import emitter_to_cot_xml, emitters_to_cot_xml, emitters_to_geojson
from .gnss_logger import parse_gnsslogger_csv
from .lora_mesh import decode_hex_or_b64, decode_lora_frame, encode_lora_frame
from .models import (
    HealthResponse,
    InjectEventRequest,
    LoraIngestRequest,
    LoraIngestResponse,
    ScenarioName,
    ScenarioSwitchResponse,
    SyncBatchRequest,
    SyncBatchResponse,
    TacticalState,
    TelemetryIn,
    TelemetryRecord,
    UploadGnssLoggerResponse,
)
from .store import TacticalStore


class ConnectionManager:
    """Manages active `/ws/live` WebSocket clients and broadcasts state snapshots."""

    def __init__(self) -> None:
        self._connections: Set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self._connections.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.discard(websocket)

    async def broadcast_json(self, payload: Dict[str, Any]) -> None:
        if not self._connections:
            return
        stale: List[WebSocket] = []
        for ws in list(self._connections):
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self._connections.discard(ws)


store = TacticalStore(initial_scenario="baltic_kaliningrad")
ws_manager = ConnectionManager()
SIM_TICK_SECONDS = 1.5
IS_VERCEL = os.getenv("VERCEL") == "1"
_last_tick_mono = time.monotonic()


def _maybe_lazy_tick() -> None:
    """In serverless deployments (e.g. Vercel), advance the simulator lazily on poll requests."""
    global _last_tick_mono
    now = time.monotonic()
    elapsed = now - _last_tick_mono
    if elapsed >= SIM_TICK_SECONDS:
        _last_tick_mono = now
        store.tick_simulation(dt_sec=min(elapsed, 6.0))


async def _simulation_loop() -> None:
    """Background coroutine ticking the tactical simulator and pushing WebSocket updates."""
    global _last_tick_mono
    while True:
        await asyncio.sleep(SIM_TICK_SECONDS)
        _last_tick_mono = time.monotonic()
        store.tick_simulation(dt_sec=SIM_TICK_SECONDS)
        state_dict = store.get_state().model_dump()
        await ws_manager.broadcast_json(state_dict)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if IS_VERCEL:
        yield
        return
    task = asyncio.create_task(_simulation_loop())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(
    title="JAMMAP EW Intelligence API",
    description="Crowdsourced Ground-Level GNSS Jamming & Spoofing Intelligence Network",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def _broadcast_current_state() -> None:
    await ws_manager.broadcast_json(store.get_state().model_dump())


def _detect_lan_ip() -> Optional[str]:
    env_ip = os.getenv("JAMMAP_LAN_IP", "").strip()
    if env_ip and env_ip != "127.0.0.1":
        return env_ip
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except Exception:
        pass
    return None


def _read_public_url() -> Optional[str]:
    env_url = os.getenv("JAMMAP_PUBLIC_URL", "").strip()
    if env_url.startswith("https://") or env_url.startswith("http://"):
        return env_url.rstrip("/")
    url_file = Path(os.getenv("JAMMAP_PUBLIC_URL_FILE", "/tmp/jammap_public_url"))
    try:
        if url_file.is_file():
            val = url_file.read_text(encoding="utf-8").strip().rstrip("/")
            if val.startswith("https://") or val.startswith("http://"):
                return val
    except Exception:
        pass
    return None


@app.get("/api/health", response_model=HealthResponse)
async def get_health() -> HealthResponse:
    state = store.get_state()
    return HealthResponse(
        status="ok",
        active_nodes=state.stats.total_nodes,
        active_threats=state.stats.jammed_nodes + state.stats.spoofed_nodes,
        scenario=state.scenario,
        lan_ip=_detect_lan_ip(),
        public_url=_read_public_url(),
    )


@app.get("/api/state", response_model=TacticalState)
async def get_state(
    scenario: Optional[ScenarioName] = Query(default=None),
) -> TacticalState:
    # On persistent servers, GET /api/state is strictly read-only so another device
    # (e.g. a paired phone refreshing /sensor or a second tab) can never reset the active sector.
    # On stateless serverless deployments (Vercel), an explicit ?scenario= hint aligns cold instances.
    if IS_VERCEL and scenario is not None and store.scenario != scenario:
        store.switch_scenario(scenario, reset_simulated=True)
    if IS_VERCEL:
        _maybe_lazy_tick()
    return store.get_state()


@app.get("/api/adsb")
async def get_live_adsb(
    scenario: Optional[ScenarioName] = Query(default=None),
) -> Dict[str, Any]:
    """Return live commercial aircraft ADS-B (NIC/NACp) snapshot for a sector."""
    target = scenario or store.scenario
    snap = store.adsb_cache.get_snapshot(target, blocking_if_missing=True)
    if snap is None:
        return {
            "scenario": target,
            "source": "fallback",
            "updated_at": None,
            "total_aircraft": 0,
            "degraded_aircraft": 0,
            "zones": [z.model_dump() for z in store.simulator.aircraft_layer],
            "aircraft": [],
        }
    return {
        "scenario": target,
        "source": snap.source,
        "updated_at": snap.updated_at,
        "total_aircraft": snap.total_raw,
        "degraded_aircraft": snap.degraded_total,
        "zones": [z.model_dump() for z in snap.zones],
        "aircraft": [a.model_dump() for a in snap.aircraft],
    }


@app.post("/api/telemetry", response_model=TelemetryRecord)
async def post_telemetry(payload: TelemetryIn) -> TelemetryRecord:
    record = store.ingest_telemetry(payload, is_real_hardware=True, recompute=True)
    await _broadcast_current_state()
    return record


@app.post("/api/lora/ingest", response_model=LoraIngestResponse)
async def post_lora_ingest(payload: LoraIngestRequest) -> LoraIngestResponse:
    """Ingest a 24-byte EU868 LoRa mesh frame (Meshtastic / TTN / ChirpStack gateway or live test relay)."""
    raw_hex = payload.payload_hex
    raw_b64 = payload.payload_b64
    if not raw_hex and not raw_b64 and payload.uplink_message:
        frm = payload.uplink_message.get("frm_payload")
        if isinstance(frm, str) and frm.strip():
            raw_b64 = frm.strip()

    try:
        if raw_hex or raw_b64:
            raw_bytes = decode_hex_or_b64(raw_hex, raw_b64)
        else:
            if payload.lat is None or payload.lon is None:
                raise HTTPException(
                    status_code=400,
                    detail="Provide either a 24-byte payload_hex/payload_b64 or lat/lon telemetry fields.",
                )
            raw_bytes = encode_lora_frame(
                device_id=payload.device_id or "lora-field-01",
                lat=payload.lat,
                lon=payload.lon,
                mean_cn0_dbhz=payload.mean_cn0_dbhz if payload.mean_cn0_dbhz is not None else 16.4,
                agc_delta_db=payload.agc_delta_db,
                clock_bias_jump_ns=payload.clock_bias_jump_ns,
                gnss_speed_mps=payload.gnss_speed_mps,
                imu_speed_mps=payload.imu_speed_mps,
                constellation_divergence_m=payload.constellation_divergence_m,
                satellites_used=payload.satellites_used,
                hop_count=payload.hop_count,
            )

        decoded = decode_lora_frame(
            raw_bytes,
            device_id_override=payload.device_id,
            device_type=payload.device_type,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid EU868 LoRa frame: {exc}") from exc

    record = store.ingest_telemetry(
        decoded.telemetry,
        is_real_hardware=not payload.is_simulated,
        recompute=True,
    )
    relay = store.record_lora_relay(
        record=record,
        gateway_id=payload.gateway_id,
        payload_hex=decoded.payload_hex,
        payload_bytes=decoded.payload_bytes,
        hop_count=decoded.hop_count,
        rssi_dbm=payload.rssi_dbm,
        snr_db=payload.snr_db,
        gateway_lat=payload.gateway_lat,
        gateway_lon=payload.gateway_lon,
    )
    await _broadcast_current_state()
    return LoraIngestResponse(
        payload_bytes=decoded.payload_bytes,
        payload_hex=decoded.payload_hex,
        relay=relay,
        record=record,
    )


@app.post("/api/sync-batch", response_model=SyncBatchResponse)
async def post_sync_batch(payload: SyncBatchRequest) -> SyncBatchResponse:
    # Ensure store-and-forward mode is preserved for offline burst uploads
    normalized = [
        rec.model_copy(
            update={
                "device_id": payload.device_id,
                "delivery_mode": "store_forward",
            }
        )
        for rec in payload.records
    ]
    records = store.ingest_batch(
        normalized, device_id_override=payload.device_id, is_real_hardware=True
    )
    threats = sum(1 for r in records if r.classification in ("jamming", "spoofing"))
    await _broadcast_current_state()
    return SyncBatchResponse(
        ingested=len(records),
        threats_detected=threats,
        records=records,
    )


async def _ingest_gnsslogger_text(
    csv_text: str, device_id: str
) -> UploadGnssLoggerResponse:
    if not csv_text.strip():
        raise HTTPException(
            status_code=400,
            detail="Empty GNSSLogger payload. Upload a CSV file or raw GNSSLogger text body.",
        )

    epochs, parse_meta = parse_gnsslogger_csv(
        csv_text=csv_text,
        device_id=device_id,
    )
    if not epochs:
        raise HTTPException(
            status_code=400,
            detail="No valid GNSSLogger `Raw` measurement epochs found in CSV.",
        )

    records = store.ingest_batch(
        epochs, device_id_override=device_id, is_real_hardware=True
    )
    counts = {
        "normal": sum(1 for r in records if r.classification == "normal"),
        "multipath": sum(1 for r in records if r.classification == "multipath"),
        "jamming": sum(1 for r in records if r.classification == "jamming"),
        "spoofing": sum(1 for r in records if r.classification == "spoofing"),
    }
    summary = {
        **parse_meta,
        "classifications": counts,
        "threats_detected": counts["jamming"] + counts["spoofing"],
    }

    await _broadcast_current_state()
    return UploadGnssLoggerResponse(
        epochs_ingested=len(records),
        summary=summary,
        records=records,
    )


@app.post("/api/upload-gnsslogger", response_model=UploadGnssLoggerResponse)
async def post_upload_gnsslogger(
    request: Request,
    file: Optional[UploadFile] = File(default=None),
    device_id: str = Query(default="android-gnsslogger-01"),
) -> UploadGnssLoggerResponse:
    """Ingest a Google Android GNSSLogger CSV via multipart file upload or raw text body."""
    csv_text = ""
    if file is not None:
        raw_bytes = await file.read()
        csv_text = raw_bytes.decode("utf-8", errors="replace")
    else:
        raw_bytes = await request.body()
        csv_text = raw_bytes.decode("utf-8", errors="replace")

    return await _ingest_gnsslogger_text(csv_text=csv_text, device_id=device_id)


@app.post("/api/load-sample-gnsslogger", response_model=UploadGnssLoggerResponse)
async def post_load_sample_gnsslogger(
    device_id: str = Query(default="PIXEL-BERLIN-LOG"),
) -> UploadGnssLoggerResponse:
    """One-click ingest of the bundled 15-epoch Berlin Android GNSSLogger field trace."""
    sample_path = (
        Path(__file__).resolve().parent.parent
        / "sample_data"
        / "berlin_field_test_gnsslogger.csv"
    )
    if not sample_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Bundled Berlin GNSSLogger sample CSV not found on server.",
        )
    csv_text = sample_path.read_text(encoding="utf-8", errors="replace")
    return await _ingest_gnsslogger_text(csv_text=csv_text, device_id=device_id)


@app.post("/api/scenario/inject", response_model=TacticalState)
async def post_scenario_inject(payload: InjectEventRequest) -> TacticalState:
    """Inject a live synthetic jamming or spoofing wave at (lat, lon) for demo triangulation."""
    store.inject_event(
        threat_type=payload.threat_type,
        lat=payload.lat,
        lon=payload.lon,
        radius_m=payload.radius_m,
        node_count=payload.node_count,
    )
    state = store.get_state()
    await ws_manager.broadcast_json(state.model_dump())
    return state


@app.post("/api/scenario/{name}", response_model=ScenarioSwitchResponse)
async def post_scenario_switch(
    name: ScenarioName,
    reset_simulated: bool = Query(default=True),
) -> ScenarioSwitchResponse:
    """Switch active scenario while preserving real hardware sensor nodes."""
    store.switch_scenario(scenario=name, reset_simulated=reset_simulated)
    state = store.get_state()
    await ws_manager.broadcast_json(state.model_dump())
    return ScenarioSwitchResponse(
        scenario=state.scenario,
        message=f"Switched active scenario to {state.scenario}",
        active_nodes=state.stats.total_nodes,
        active_emitters=state.stats.active_emitters,
    )


@app.get("/api/cot")
async def get_all_cot() -> Response:
    """Export all active emitters as MIL-STD-2525 ATAK Cursor-on-Target (CoT) XML."""
    xml_data = emitters_to_cot_xml(store.get_emitters())
    return Response(content=xml_data, media_type="application/xml")


@app.get("/api/cot/{emitter_id}")
async def get_emitter_cot(emitter_id: str) -> Response:
    """Export a single emitter as a MIL-STD-2525 ATAK Cursor-on-Target (CoT) XML event."""
    emitter = store.get_emitter(emitter_id)
    if emitter is None:
        raise HTTPException(status_code=404, detail=f"Emitter '{emitter_id}' not found")
    xml_data = emitter_to_cot_xml(emitter)
    return Response(content=xml_data, media_type="application/xml")


@app.get("/api/geojson")
async def get_geojson() -> Dict[str, Any]:
    """Export active emitters, affected zones, nodes, and ADS-B zones as GeoJSON."""
    state = store.get_state()
    return emitters_to_geojson(
        emitters=state.emitters,
        nodes=state.nodes,
        aircraft_layer=state.aircraft_layer,
    )


@app.websocket("/ws/live")
async def websocket_live(websocket: WebSocket) -> None:
    """Real-time tactical state WebSocket stream."""
    await ws_manager.connect(websocket)
    try:
        # Send immediate snapshot upon connection
        await websocket.send_json(store.get_state().model_dump())
        while True:
            # Keep connection alive and handle optional client pings
            msg = await websocket.receive_text()
            if msg.strip().lower() == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)


# Optional built frontend static serving + SPA fallback (for single-port demo/prod mode)
FRONTEND_DIST_DIR = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if (FRONTEND_DIST_DIR / "index.html").is_file():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="frontend-assets")

    _DIST_ROOT = FRONTEND_DIST_DIR.resolve()
    _INDEX_FILE = _DIST_ROOT / "index.html"

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa_frontend(full_path: str) -> FileResponse:
        # Never shadow unknown API/WebSocket paths with index.html
        if full_path.startswith("api/") or full_path == "api" or full_path.startswith("ws/"):
            raise HTTPException(status_code=404, detail="Not found")
        if full_path:
            candidate = (_DIST_ROOT / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(_DIST_ROOT):
                return FileResponse(str(candidate))
        return FileResponse(str(_INDEX_FILE))
