import type { Classification, DeviceType, ScenarioName, ThreatType } from '../types';

export interface ScenarioMeta {
  id: ScenarioName;
  label: string;
  shortLabel: string;
  center: [number, number];
  zoom: number;
  defaultInjectRadiusM: number;
}

export const SCENARIOS: Record<ScenarioName, ScenarioMeta> = {
  baltic_kaliningrad: {
    id: 'baltic_kaliningrad',
    label: 'Baltic / Kaliningrad',
    shortLabel: 'BALTIC / KALININGRAD',
    center: [54.68, 19.72],
    zoom: 8,
    defaultInjectRadiusM: 18000,
  },
  black_sea: {
    id: 'black_sea',
    label: 'Black Sea',
    shortLabel: 'BLACK SEA',
    center: [45.45, 29.85],
    zoom: 7,
    defaultInjectRadiusM: 22000,
  },
  berlin_live: {
    id: 'berlin_live',
    label: 'Berlin Live',
    shortLabel: 'BERLIN LIVE',
    center: [52.52, 13.405],
    zoom: 12,
    defaultInjectRadiusM: 1200,
  },
};

export const SCENARIO_LIST: ScenarioMeta[] = [
  SCENARIOS.baltic_kaliningrad,
  SCENARIOS.black_sea,
  SCENARIOS.berlin_live,
];

export const CLASSIFICATION_COLOR: Record<Classification, string> = {
  normal: '#10b981',
  multipath: '#a855f7',
  jamming: '#ff3b5c',
  spoofing: '#ffb020',
};

export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  normal: 'NOMINAL',
  multipath: 'MULTIPATH',
  jamming: 'JAMMING',
  spoofing: 'SPOOFING',
};

export const THREAT_COLOR: Record<ThreatType, string> = {
  jamming: '#ff3b5c',
  spoofing: '#ffb020',
};

export function isHardwareNode(deviceType: DeviceType): boolean {
  return deviceType === 'android_raw' || deviceType === 'mobile_pwa';
}

export function formatDeviceType(deviceType: DeviceType): string {
  switch (deviceType) {
    case 'android_raw':
      return 'ANDROID RAW GNSS';
    case 'mobile_pwa':
      return 'MOBILE PWA SENSOR';
    case 'maritime_ais':
      return 'MARITIME VESSEL';
    case 'logistics_truck':
      return 'LOGISTICS FLEET';
    case 'border_patrol':
      return 'BORDER PATROL';
    case 'uav_store_forward':
      return 'UAV STORE-FWD';
    default:
      return String(deviceType).toUpperCase().replace(/_/g, ' ');
  }
}

export function formatCoord(val: number, axis: 'lat' | 'lon'): string {
  const dir = axis === 'lat' ? (val >= 0 ? 'N' : 'S') : val >= 0 ? 'E' : 'W';
  return `${Math.abs(val).toFixed(4)}°${dir}`;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '—';
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2)} km`;
  }
  return `${Math.round(meters)} m`;
}

export function formatUtcTime(iso?: string): string {
  if (!iso) return '--:--:--Z';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || '--:--:--Z';
  return d.toISOString().slice(11, 19) + 'Z';
}

export function formatPercent(v: number): string {
  if (!Number.isFinite(v)) return '0%';
  const pct = v <= 1 ? v * 100 : v;
  return `${Math.round(pct)}%`;
}

export function formatSigned(val: number | null | undefined, decimals = 1): string {
  if (val == null || !Number.isFinite(val)) return 'N/A';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}`;
}

export function downloadTextFile(filename: string, content: string, mime = 'application/xml') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
