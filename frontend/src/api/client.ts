import type {
  GnssLoggerUploadResponse,
  InjectThreatRequest,
  LoraIngestResponse,
  ScenarioName,
  SyncBatchResponse,
  TacticalState,
  TelemetryIn,
  TelemetryRecord,
} from '../types';

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  return (await res.json()) as T;
}

export async function fetchState(scenario?: ScenarioName): Promise<TacticalState> {
  const qs = scenario ? `?scenario=${encodeURIComponent(scenario)}` : '';
  const res = await fetch(`/api/state${qs}`, { cache: 'no-store' });
  return handleJson<TacticalState>(res);
}

export async function switchScenario(name: ScenarioName): Promise<TacticalState | null> {
  const res = await fetch(`/api/scenario/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Scenario switch failed (${res.status}): ${text}`);
  }
  const data = await res.json().catch(() => null);
  if (data && typeof data === 'object' && 'nodes' in data && 'stats' in data) {
    return data as TacticalState;
  }
  return null;
}

export async function injectThreat(payload: InjectThreatRequest): Promise<unknown> {
  const res = await fetch('/api/scenario/inject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<unknown>(res);
}

export async function uploadGnssLogger(file: File): Promise<GnssLoggerUploadResponse> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/upload-gnsslogger', {
    method: 'POST',
    body: form,
  });
  return handleJson<GnssLoggerUploadResponse>(res);
}

export async function postTelemetry(payload: TelemetryIn): Promise<TelemetryRecord> {
  const res = await fetch('/api/telemetry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<TelemetryRecord>(res);
}

export async function relayViaLoraMesh(payload: {
  device_id?: string;
  device_type?: string;
  lat: number;
  lon: number;
  mean_cn0_dbhz: number;
  agc_delta_db?: number | null;
  clock_bias_jump_ns?: number;
  gnss_speed_mps?: number;
  imu_speed_mps?: number;
  constellation_divergence_m?: number;
  satellites_used?: number;
  hop_count?: number;
  gateway_id?: string;
  is_simulated?: boolean;
}): Promise<LoraIngestResponse> {
  const res = await fetch('/api/lora/ingest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson<LoraIngestResponse>(res);
}

export async function syncBatch(
  deviceId: string,
  records: TelemetryIn[],
): Promise<SyncBatchResponse> {
  const res = await fetch('/api/sync-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: deviceId, records }),
  });
  return handleJson<SyncBatchResponse>(res);
}

export async function fetchEmitterCot(emitterId: string): Promise<string> {
  const res = await fetch(`/api/cot/${encodeURIComponent(emitterId)}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch CoT XML (${res.status})`);
  }
  return res.text();
}

export async function loadSampleGnssLogger(): Promise<GnssLoggerUploadResponse> {
  const res = await fetch('/api/load-sample-gnsslogger', {
    method: 'POST',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Failed to load sample GNSSLogger CSV (${res.status})`);
  }
  return res.json();
}

export async function fetchAllCot(): Promise<string> {
  const res = await fetch('/api/cot', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to fetch CoT XML (${res.status})`);
  }
  return res.text();
}

export function getAllCotUrl(): string {
  return '/api/cot';
}

export function extractTacticalState(raw: unknown): TacticalState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if ('nodes' in obj && 'emitters' in obj && 'stats' in obj) {
    return obj as unknown as TacticalState;
  }
  for (const key of ['state', 'data', 'payload']) {
    const nested = obj[key];
    if (
      nested &&
      typeof nested === 'object' &&
      'nodes' in (nested as Record<string, unknown>) &&
      'stats' in (nested as Record<string, unknown>)
    ) {
      return nested as unknown as TacticalState;
    }
  }
  return null;
}

export function getLiveWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/live`;
}
