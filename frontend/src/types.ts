export type Classification = 'normal' | 'multipath' | 'jamming' | 'spoofing';

export type ThreatType = 'jamming' | 'spoofing';

export type ScenarioName = 'baltic_kaliningrad' | 'black_sea' | 'berlin_live';

export type DeliveryMode = 'live' | 'store_forward' | 'lora_mesh';

export type DeviceType =
  | 'android_raw'
  | 'mobile_pwa'
  | 'maritime_ais'
  | 'logistics_truck'
  | 'border_patrol'
  | 'uav_store_forward'
  | string;

export interface ConstellationStat {
  count: number;
  mean_cn0: number;
}

export interface NodeHistoryPoint {
  timestamp: string;
  mean_cn0_dbhz: number;
  agc_delta_db: number | null;
  classification: Classification;
  satellites_used: number;
}

export interface SensorNode {
  device_id: string;
  device_type: DeviceType;
  lat: number;
  lon: number;
  classification: Classification;
  confidence: number;
  severity: number;
  mean_cn0_dbhz: number;
  agc_delta_db: number | null;
  satellites_used: number;
  delivery_mode: DeliveryMode;
  is_real_hardware?: boolean;
  last_seen: string;
  reasons: string[];
  history: NodeHistoryPoint[];
  // Optional extended RF telemetry fields
  altitude_m?: number | null;
  accuracy_m?: number | null;
  cn0_std_dbhz?: number | null;
  agc_db?: number | null;
  agc_baseline_db?: number | null;
  satellites_visible?: number;
  constellations?: Record<string, ConstellationStat>;
  clock_bias_ns?: number | null;
  clock_bias_jump_ns?: number | null;
  gnss_speed_mps?: number | null;
  imu_speed_mps?: number | null;
  constellation_divergence_m?: number | null;
}

export interface Emitter {
  id: string;
  threat_type: ThreatType;
  estimated_lat: number;
  estimated_lon: number;
  cep_radius_m: number;
  affected_radius_m: number;
  confidence: number;
  estimated_erp_w: number;
  corroborating_nodes: number;
  first_detected: string;
  last_updated: string;
  region_label: string;
  aircraft_visible: boolean;
  reasons: string[];
  node_ids: string[];
}

export interface AircraftZone {
  id: string;
  lat: number;
  lon: number;
  radius_m: number;
  nic_degradation: number;
  label: string;
}

export interface LiveAircraft {
  hex: string;
  callsign: string;
  lat: number;
  lon: number;
  altitude_ft: number | null;
  ground_speed_kt: number | null;
  track_deg: number | null;
  nic: number | null;
  nac_p: number | null;
  gps_degraded: boolean;
  source: string;
  trail?: [number, number][];
}

export interface AlertItem {
  id: string;
  timestamp: string;
  device_id: string;
  classification: Classification;
  confidence: number;
  lat: number;
  lon: number;
  summary: string;
}

export interface LoraRelayLink {
  id: string;
  timestamp: string;
  device_id: string;
  gateway_id: string;
  frequency_mhz: number;
  spreading_factor: number;
  payload_bytes: number;
  payload_hex: string;
  rssi_dbm: number;
  snr_db: number;
  hop_count: number;
  classification: Classification;
  path: [number, number][];
}

export interface LoraIngestResponse {
  payload_bytes: number;
  payload_hex: string;
  relay: LoraRelayLink;
  record: TelemetryRecord;
}

export interface TacticalStats {
  total_nodes: number;
  jammed_nodes: number;
  spoofed_nodes: number;
  multipath_filtered: number;
  active_emitters: number;
  store_forward_packets: number;
  lora_mesh_packets?: number;
  aircraft_blindspot_pct: number;
  live_aircraft_total?: number;
  live_aircraft_degraded?: number;
}

export interface TacticalState {
  scenario: ScenarioName;
  stats: TacticalStats;
  nodes: SensorNode[];
  emitters: Emitter[];
  aircraft_layer: AircraftZone[];
  live_aircraft?: LiveAircraft[];
  lora_relays?: LoraRelayLink[];
  adsb_source?: string;
  adsb_updated_at?: string | null;
  recent_alerts: AlertItem[];
}

export interface TelemetryIn {
  device_id: string;
  device_type: DeviceType;
  timestamp: string;
  lat: number;
  lon: number;
  altitude_m?: number;
  accuracy_m?: number;
  mean_cn0_dbhz: number;
  cn0_std_dbhz?: number;
  agc_db?: number;
  agc_baseline_db?: number;
  satellites_visible?: number;
  satellites_used: number;
  constellations?: Record<string, ConstellationStat>;
  clock_bias_ns?: number;
  clock_bias_jump_ns?: number;
  gnss_speed_mps?: number;
  imu_speed_mps?: number;
  constellation_divergence_m?: number;
  delivery_mode?: DeliveryMode;
  simulated_label?: string | null;
}

export interface TelemetryRecord extends TelemetryIn {
  id: string;
  classification: Classification;
  confidence: number;
  severity: number;
  reasons: string[];
  agc_delta_db: number | null;
}

export interface SyncBatchResponse {
  ingested: number;
  threats_detected: number;
  records: TelemetryRecord[];
}

export interface GnssLoggerUploadResponse {
  epochs_ingested: number;
  summary?: Record<string, unknown>;
  records?: TelemetryRecord[];
}

export interface InjectThreatRequest {
  threat_type: ThreatType;
  lat: number;
  lon: number;
  radius_m: number;
  node_count: number;
}

export type SelectedEntity =
  | { kind: 'node'; id: string }
  | { kind: 'emitter'; id: string }
  | null;

export interface MapLayerVisibility {
  nodes: boolean;
  realOnly: boolean;
  emitters: boolean;
  aircraft: boolean;
}

export type ConnectionMode = 'live' | 'polling' | 'connecting';
