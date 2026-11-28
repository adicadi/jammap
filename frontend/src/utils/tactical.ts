import type { Classification, DeviceType, ScenarioName, SensorNode, ThreatType } from '../types';

export type ThemeMode = 'day' | 'night';

export interface ScenarioMeta {
  id: ScenarioName;
  label: string;
  shortLabel: string;
  sectorTitle: string;
  summary: string;
  posture: string;
  coordLabel: string;
  center: [number, number];
  zoom: number;
  defaultInjectRadiusM: number;
}

export const SCENARIOS: Record<ScenarioName, ScenarioMeta> = {
  baltic_kaliningrad: {
    id: 'baltic_kaliningrad',
    label: 'Baltic and Kaliningrad',
    shortLabel: 'Baltic and Kaliningrad',
    sectorTitle: 'Baltic and Kaliningrad',
    summary:
      'Commercial vessels, coastal ferries, and road logistics along the Vistula Spit, Gdansk Bay, and Suwalki approaches',
    posture: 'Coastal jamming and maritime spoofing',
    coordLabel: '54.68°N 19.72°E',
    center: [54.68, 19.72],
    zoom: 8,
    defaultInjectRadiusM: 18000,
  },
  black_sea: {
    id: 'black_sea',
    label: 'Black Sea',
    shortLabel: 'Black Sea corridor',
    sectorTitle: 'Black Sea corridor',
    summary:
      'Grain corridor shipping lanes, Danube river approaches, and coastal monitoring from Constanta to Odesa',
    posture: 'Maritime denial and AIS displacement',
    coordLabel: '45.45°N 29.85°E',
    center: [45.45, 29.85],
    zoom: 7,
    defaultInjectRadiusM: 22000,
  },
  berlin_live: {
    id: 'berlin_live',
    label: 'Berlin live',
    shortLabel: 'Berlin live field test',
    sectorTitle: 'Berlin live field test',
    summary:
      'Urban multipath testbed in central Berlin for live paired phones, store-and-forward bursts, and GNSSLogger CSV uploads',
    posture: 'Live hardware and urban multipath filter',
    coordLabel: '52.52°N 13.41°E',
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

export interface DataPalette {
  bg: string;
  surface: string;
  fg: string;
  fgSecondary: string;
  fgMuted: string;
  line: string;
  lineStrong: string;
  jamming: string;
  jammingInk: string;
  spoofing: string;
  multipath: string;
  nominal: string;
  adsbStroke: string;
  adsbFill: string;
}

export function getDataPalette(theme: ThemeMode): DataPalette {
  if (theme === 'night') {
    return {
      bg: '#111316',
      surface: '#171a1f',
      fg: '#e8e8e3',
      fgSecondary: '#a1a6ae',
      fgMuted: '#787e88',
      line: 'rgba(232, 232, 227, 0.14)',
      lineStrong: 'rgba(232, 232, 227, 0.78)',
      jamming: '#e04f36',
      jammingInk: '#eb664f',
      spoofing: '#d69834',
      multipath: '#8d949e',
      nominal: '#4cc38a',
      adsbStroke: '#8d949e',
      adsbFill: '#8d949e',
    };
  }
  return {
    bg: '#ecece7',
    surface: '#f4f4f0',
    fg: '#121417',
    fgSecondary: '#4a5058',
    fgMuted: '#697079',
    line: 'rgba(18, 20, 23, 0.14)',
    lineStrong: 'rgba(18, 20, 23, 0.85)',
    jamming: '#c83219',
    jammingInk: '#b02812',
    spoofing: '#a66a10',
    multipath: '#697079',
    nominal: '#256f4d',
    adsbStroke: '#4a5058',
    adsbFill: '#697079',
  };
}

export function getClassificationColor(classification: Classification, theme: ThemeMode): string {
  const p = getDataPalette(theme);
  switch (classification) {
    case 'jamming':
      return p.jamming;
    case 'spoofing':
      return p.spoofing;
    case 'multipath':
      return p.multipath;
    case 'normal':
    default:
      return p.nominal;
  }
}

export function getThreatColor(threat: ThreatType, theme: ThemeMode): string {
  const p = getDataPalette(theme);
  return threat === 'jamming' ? p.jamming : p.spoofing;
}

export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  normal: 'Nominal',
  multipath: 'Multipath',
  jamming: 'Jamming',
  spoofing: 'Spoofing',
};

export const THREAT_LABEL: Record<ThreatType, string> = {
  jamming: 'Jamming',
  spoofing: 'Spoofing',
};

export function isHardwareNode(node: Pick<SensorNode, 'is_real_hardware'>): boolean {
  return Boolean(node.is_real_hardware);
}

export function formatDeviceType(deviceType: DeviceType): string {
  switch (deviceType) {
    case 'android_raw':
      return 'Android raw GNSS';
    case 'mobile_pwa':
      return 'Mobile field sensor';
    case 'maritime_ais':
      return 'Maritime vessel';
    case 'logistics_truck':
      return 'Logistics fleet';
    case 'border_patrol':
      return 'Border patrol';
    case 'uav_store_forward':
      return 'UAV store-and-forward';
    default: {
      const clean = String(deviceType).replace(/_/g, ' ');
      return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
    }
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
  if (!iso) return '--:--:-- UTC';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || '--:--:-- UTC';
  return `${d.toISOString().slice(11, 19)} UTC`;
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
