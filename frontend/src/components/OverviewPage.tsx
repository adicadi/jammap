import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Anchor,
  ArrowRight,
  Check,
  Compass,
  Cpu,
  Download,
  Minus,
  Plane,
  QrCode,
  Radio,
  Shield,
  ShieldAlert,
  Smartphone,
  Truck,
} from 'lucide-react';
import type { Classification, ScenarioName, SensorNode, TacticalState } from '../types';
import type { AppRoute } from './SiteHeader';
import {
  CLASSIFICATION_LABEL,
  DATA_PALETTE,
  SCENARIO_LIST,
  SCENARIOS,
  THREAT_LABEL,
  formatDistance,
  formatSigned,
  getClassificationColor,
  isHardwareNode,
} from '../utils/tactical';
import { fetchAllCot, getAllCotUrl } from '../api/client';

interface OverviewPageProps {
  state: TacticalState;
  onNavigate: (route: AppRoute) => void;
  onOpenSector: (scenario: ScenarioName) => void;
  onOpenQr: () => void;
  onStartGuide: () => void;
}

interface RegimeDemo {
  id: Classification;
  label: string;
  dotColor: string;
  agcValue: string;
  agcPct: number;
  cn0Value: string;
  cn0Pct: number;
  crosscheck: string;
  action: string;
  verdict: string;
  explanation: string;
  cotTag: string;
}

const REGIME_DEMOS: RegimeDemo[] = [
  {
    id: 'jamming',
    label: 'Barrage jamming',
    dotColor: DATA_PALETTE.jamming,
    agcValue: '−8.4 dB',
    agcPct: 86,
    cn0Value: '17.2 dB-Hz',
    cn0Pct: 24,
    crosscheck: 'All GNSS bands compressed · corroborated across nearby nodes',
    action: 'Triangulate CEP + emit ATAK CoT',
    verdict: 'Hostile RF noise floor elevated — geolocating emitter',
    explanation:
      'High-power broadband interference forces the Android RF front-end AGC to compress sharply while collapsing C/N0 across GPS, Galileo, and GLONASS simultaneously. Spatial clustering pins the emitter centroid and CEP within seconds.',
    cotTag: 'a-h-G-E-X-J · Hostile Jammer',
  },
  {
    id: 'spoofing',
    label: 'GNSS spoofing',
    dotColor: DATA_PALETTE.spoofing,
    agcValue: '+0.4 dB',
    agcPct: 18,
    cn0Value: '43.6 dB-Hz',
    cn0Pct: 88,
    crosscheck: 'Clock bias jump +1,420 ns · IMU / GPS velocity split',
    action: 'Flag spoofing + emit ATAK CoT',
    verdict: 'Synthetic signal injection detected — position fix untrusted',
    explanation:
      'A counterfeit transmitter broadcasts unnaturally strong, uniform signals that leave hardware AGC flat or elevated. Jammap catches it via nanosecond receiver clock jumps, IMU speed disagreement, and GPS/Galileo divergence.',
    cotTag: 'a-h-G-E-X-S · Hostile Spoofer',
  },
  {
    id: 'multipath',
    label: 'Urban multipath',
    dotColor: DATA_PALETTE.multipath,
    agcValue: '−0.4 dB',
    agcPct: 14,
    cn0Value: '21.0 dB-Hz',
    cn0Pct: 34,
    crosscheck: 'Flat AGC baseline · isolated single receiver only',
    action: 'Filtered locally — zero false alert',
    verdict: 'Building shadow / tunnel attenuation — suppressed automatically',
    explanation:
      'Concrete garages, bridges, and urban canyons weaken satellite C/N0 without raising the RF noise floor, so hardware AGC stays flat. Comparing C/N0 against per-device AGC eliminates false jamming alarms.',
    cotTag: 'Suppressed · Not forwarded to C2',
  },
  {
    id: 'normal',
    label: 'Nominal clear sky',
    dotColor: DATA_PALETTE.nominal,
    agcValue: '−0.2 dB',
    agcPct: 10,
    cn0Value: '39.4 dB-Hz',
    cn0Pct: 78,
    crosscheck: 'Multi-constellation lock · 13 satellites · IMU aligned',
    action: 'Update clear-sky device baseline',
    verdict: 'Healthy RF spectrum — calibrating per-handset AGC baseline',
    explanation:
      'Clean sky reception updates each handset’s rolling clear-sky AGC and C/N0 reference so every Android chipset self-calibrates before entering a contested corridor.',
    cotTag: 'Nominal · Baseline telemetry',
  },
];

const PIPELINE_CARDS = [
  {
    step: '01',
    icon: Plane,
    title: 'Live ADS-B air layer',
    tag: 'Zero cold-start',
    body: 'Streams real-time commercial flights from adsb.lol and adsb.fi right now, flagging NIC < 7 and NACp < 8 integrity drops across the Baltic, Black Sea, and Central Europe.',
    detail: 'Requires ≥ 2 corroborated aircraft before drawing a live zone',
  },
  {
    step: '02',
    icon: Smartphone,
    title: 'Android raw RF SDK',
    tag: 'Surface truth',
    body: 'Lightweight Kotlin collector reads Android GnssMeasurements hardware AGC, per-constellation C/N0, clock drift, and IMU velocity — with offline store-and-forward for comms-denied zones.',
    detail: 'Compiled Android APK + real GNSSLogger CSV ingestion',
  },
  {
    step: '03',
    icon: Cpu,
    title: '4-regime physics & CEP',
    tag: 'Sub-2s engine',
    body: 'Separates barrage jamming, spoofing, and urban multipath in real time, then clusters corroborated nodes via Haversine DBSCAN and severity-weighted gradient refinement.',
    detail: 'Outputs estimated lat/lon, CEP radius, ERP, and bearing lines',
  },
  {
    step: '04',
    icon: Activity,
    title: '3D C2 map & ATAK CoT',
    tag: 'NATO ready',
    body: 'Displays live aircraft on altitude stems above surface emitters in 2D or 3D perspective, with one-click MIL-STD-2525 Cursor-on-Target (.cot XML) and GeoJSON export.',
    detail: 'WebSocket live feed · drops directly into TAK / C2',
  },
];

const DEPLOYMENT_SECTORS = [
  {
    icon: Anchor,
    title: 'Baltic maritime & ferries',
    body: 'Bridge tablets on commercial ferries, cargo vessels, and port pilot boats crossing Kaliningrad and Gulf of Finland jamming zones daily.',
  },
  {
    icon: Truck,
    title: 'Cross-border logistics fleets',
    body: 'Existing Android ELD and telematics hardware on freight trucks running Polish, Lithuanian, and Finnish corridors — zero new consumer app installs.',
  },
  {
    icon: Shield,
    title: 'Border patrol & infrastructure',
    body: 'Fixed and mobile rugged Android terminals guarding energy grids, ports, and border crossings with persistent clear-sky RF baselines.',
  },
  {
    icon: Radio,
    title: 'UAS ground control & defense C2',
    body: 'Offline store-and-forward logging on drone ground control tablets and vehicles that sync jamming heatmaps only after returning to safe comms.',
  },
];

const COMPARISON_ROWS: Array<{
  capability: string;
  publicAdsb: string;
  jammap: string;
  publicStatus: 'partial' | 'no';
}> = [
  {
    capability: 'Alert latency',
    publicAdsb: '1 to 24 hour aggregated hex grids',
    jammap: 'Sub-2-second live WebSocket pipeline',
    publicStatus: 'partial',
  },
  {
    capability: 'Low-altitude & coastal jammers',
    publicAdsb: 'Blind below ~10,000 ft radio horizon',
    jammap: 'Detected at road, port, and sea level',
    publicStatus: 'no',
  },
  {
    capability: 'Jamming vs. spoofing vs. multipath',
    publicAdsb: 'Coarse NIC/NACp flag only (no raw RF)',
    jammap: '4-regime classifier (AGC + C/N0 + clock/IMU)',
    publicStatus: 'no',
  },
  {
    capability: 'Emitter geolocation & CEP radius',
    publicAdsb: 'Broad affected region only',
    jammap: 'Estimated lat/lon, CEP ring, ERP & bearing lines',
    publicStatus: 'no',
  },
  {
    capability: 'Zero cold-start coverage',
    publicAdsb: 'Uses existing commercial ADS-B flights',
    jammap: 'Ingests live adsb.lol flights + adds ground SDK',
    publicStatus: 'partial',
  },
  {
    capability: 'Tactical C2 interoperability',
    publicAdsb: 'Web map visualization only',
    jammap: 'MIL-STD-2525 ATAK CoT XML & GeoJSON export',
    publicStatus: 'no',
  },
];

const LiveRfMatrixPlot: React.FC<{ nodes: SensorNode[] }> = ({ nodes }) => {
  const p = DATA_PALETTE;
  const W = 580;
  const H = 264;
  const pad = { top: 20, right: 20, bottom: 36, left: 48 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const xMin = -12;
  const xMax = 2;
  const yMin = 10;
  const yMax = 50;

  const xPos = (agc: number) => {
    const c = Math.max(xMin, Math.min(xMax, agc));
    return pad.left + ((c - xMin) / (xMax - xMin)) * plotW;
  };
  const yPos = (cn0: number) => {
    const c = Math.max(yMin, Math.min(yMax, cn0));
    return pad.top + ((yMax - c) / (yMax - yMin)) * plotH;
  };

  const xSplit = xPos(-3.5);
  const yLow = yPos(26);
  const ySpoof = yPos(34);

  const counts = useMemo(() => {
    const c = { normal: 0, multipath: 0, jamming: 0, spoofing: 0 };
    nodes.forEach((n) => {
      c[n.classification] = (c[n.classification] || 0) + 1;
    });
    return c;
  }, [nodes]);

  return (
    <div className="rf-matrix-block">
      <div className="rf-matrix-head">
        <div className="rf-matrix-title">Live RF diagnostic matrix (C/N0 vs. hardware AGC)</div>
        <div className="rf-matrix-legend" aria-label="Classification legend">
          <span className="rf-legend-item">
            <span className="rf-legend-dot" style={{ background: p.nominal }} />
            <span>Nominal {counts.normal}</span>
          </span>
          <span className="rf-legend-item">
            <span className="rf-legend-dot" style={{ background: p.multipath }} />
            <span>Multipath {counts.multipath}</span>
          </span>
          <span className="rf-legend-item">
            <span className="rf-legend-dot" style={{ background: p.jamming }} />
            <span>Jamming {counts.jamming}</span>
          </span>
          <span className="rf-legend-item">
            <span className="rf-legend-dot" style={{ background: p.spoofing }} />
            <span>Spoofing {counts.spoofing}</span>
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="rf-matrix-svg"
        role="img"
        aria-label="Live scatter plot of reporting sensor nodes by AGC delta and mean C/N0 across four physical interference regimes"
      >
        <rect
          x={pad.left}
          y={yLow}
          width={xSplit - pad.left}
          height={pad.top + plotH - yLow}
          fill={p.jamming}
          fillOpacity="0.07"
        />
        <rect
          x={xSplit}
          y={pad.top}
          width={pad.left + plotW - xSplit}
          height={ySpoof - pad.top}
          fill={p.spoofing}
          fillOpacity="0.06"
        />

        {[15, 20, 30, 40, 45].map((v) => (
          <line
            key={`hy-${v}`}
            x1={pad.left}
            y1={yPos(v)}
            x2={pad.left + plotW}
            y2={yPos(v)}
            stroke={p.line}
            strokeWidth="1"
          />
        ))}

        {[-10, -8, -6, -2, 0].map((v) => (
          <line
            key={`vx-${v}`}
            x1={xPos(v)}
            y1={pad.top}
            x2={xPos(v)}
            y2={pad.top + plotH}
            stroke={p.line}
            strokeWidth="1"
          />
        ))}

        <line
          x1={xSplit}
          y1={pad.top}
          x2={xSplit}
          y2={pad.top + plotH}
          stroke={p.fgMuted}
          strokeOpacity="0.65"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <line
          x1={pad.left}
          y1={yLow}
          x2={pad.left + plotW}
          y2={yLow}
          stroke={p.fgMuted}
          strokeOpacity="0.65"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <line
          x1={xSplit}
          y1={ySpoof}
          x2={pad.left + plotW}
          y2={ySpoof}
          stroke={p.spoofing}
          strokeOpacity="0.45"
          strokeDasharray="3 4"
          strokeWidth="1"
        />

        <text
          x={pad.left + 10}
          y={pad.top + plotH - 10}
          fill={p.jamming}
          fontSize="10.5"
          fontWeight="500"
          fontFamily="IBM Plex Mono, monospace"
        >
          Barrage jamming
        </text>
        <text
          x={pad.left + plotW - 10}
          y={pad.top + plotH - 10}
          textAnchor="end"
          fill={p.fgMuted}
          fontSize="10.5"
          fontFamily="IBM Plex Mono, monospace"
        >
          Urban multipath (filtered)
        </text>
        <text
          x={pad.left + plotW - 10}
          y={yLow - 8}
          textAnchor="end"
          fill={p.nominal}
          fontSize="10.5"
          fontFamily="IBM Plex Mono, monospace"
        >
          Nominal clear sky
        </text>
        <text
          x={pad.left + plotW - 10}
          y={pad.top + 16}
          textAnchor="end"
          fill={p.spoofing}
          fontSize="10.5"
          fontWeight="500"
          fontFamily="IBM Plex Mono, monospace"
        >
          Spoofing (+ clock / IMU split)
        </text>

        {nodes.map((node) => {
          const hasAgc = node.agc_delta_db != null && Number.isFinite(node.agc_delta_db);
          const agcVal = hasAgc ? (node.agc_delta_db as number) : -0.4;
          const cx = xPos(agcVal);
          const cy = yPos(node.mean_cn0_dbhz);
          const color = getClassificationColor(node.classification);
          const isHw = isHardwareNode(node);
          const r = node.classification === 'normal' ? 3.5 : 4.5;

          return (
            <g
              key={node.device_id}
              className="rf-node-dot"
              style={{ transform: `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)` }}
            >
              <title>
                {`${node.device_id} · ${CLASSIFICATION_LABEL[node.classification]} · C/N0 ${node.mean_cn0_dbhz.toFixed(1)} dB-Hz · AGC ${hasAgc ? `${formatSigned(node.agc_delta_db)} dB` : 'N/A'}`}
              </title>
              {isHw && (
                <circle
                  cx={0}
                  cy={0}
                  r={r + 3.2}
                  fill="none"
                  stroke={p.fg}
                  strokeWidth="1.2"
                />
              )}
              <circle
                cx={0}
                cy={0}
                r={r}
                fill={hasAgc ? color : p.chrome}
                fillOpacity={node.classification === 'normal' ? 0.85 : 0.96}
                stroke={hasAgc ? p.chrome : color}
                strokeWidth="1.25"
              />
            </g>
          );
        })}

        {nodes.length === 0 && (
          <text
            x={pad.left + plotW / 2}
            y={pad.top + plotH / 2}
            textAnchor="middle"
            fill={p.fgMuted}
            fontSize="11"
            fontFamily="IBM Plex Mono, monospace"
          >
            Connecting to live telemetry stream...
          </text>
        )}

        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="none"
          stroke={p.lineStrong}
          strokeWidth="1"
        />

        {[10, 20, 30, 40, 50].map((v) => (
          <text
            key={`yt-${v}`}
            x={pad.left - 8}
            y={yPos(v) + 3.5}
            textAnchor="end"
            fill={p.fgMuted}
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
          >
            {v}
          </text>
        ))}
        <text
          x={14}
          y={pad.top + plotH / 2}
          textAnchor="middle"
          fill={p.fgMuted}
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
          transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
        >
          C/N0 (dB-Hz)
        </text>

        {[-12, -8, -3.5, 0, 2].map((v) => (
          <text
            key={`xt-${v}`}
            x={xPos(v)}
            y={H - 18}
            textAnchor="middle"
            fill={v === -3.5 ? p.accent : p.fgMuted}
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
          >
            {v}
          </text>
        ))}
        <text
          x={pad.left + plotW / 2}
          y={H - 4}
          textAnchor="middle"
          fill={p.fgMuted}
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          Hardware AGC delta from clear-sky baseline (dB)
        </text>
      </svg>
    </div>
  );
};

const InteractiveBlindspotDiagram: React.FC<{ mode: 'adsb' | 'jammap' }> = ({ mode }) => {
  const p = DATA_PALETTE;
  const showGround = mode === 'jammap';

  return (
    <div className="horizon-diagram-frame">
      <svg
        viewBox="0 0 760 290"
        className="horizon-svg"
        role="img"
        aria-label="Altitude cross-section comparing aircraft ADS-B coverage at 34,000 feet against Jammap ground-level sensor triangulation"
      >
        {/* Subtle altitude guide bands */}
        <line x1="28" y1="62" x2="732" y2="62" stroke={p.line} strokeDasharray="4 4" strokeWidth="1" />
        <line x1="28" y1="146" x2="732" y2="146" stroke={p.line} strokeDasharray="2 6" strokeWidth="1" />
        <line x1="28" y1="224" x2="732" y2="224" stroke={p.lineStrong} strokeWidth="1" />

        {/* Altitude scale labels */}
        <text x="32" y="48" fill={p.adsbStroke} fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
          FL340 · 34,000 ft · Commercial ADS-B corridor (live adsb.lol)
        </text>
        <text x="32" y="136" fill={p.fgMuted} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          10,000 ft · Radio horizon &amp; low-ERP attenuation boundary
        </text>

        {/* Earth / Baltic coastal terrain contour */}
        <path
          d="M 28 228 L 150 228 L 210 218 L 296 190 L 352 218 L 478 226 L 732 228 L 732 272 L 28 272 Z"
          fill={p.surface}
          stroke={p.lineStrong}
          strokeWidth="1.2"
        />

        {/* High-altitude commercial aircraft (always visible — Air Layer) */}
        <g transform="translate(552, 62)">
          <circle cx="0" cy="0" r="24" fill={p.adsbFill} fillOpacity="0.09" stroke={p.adsbStroke} strokeDasharray="4 4" strokeWidth="1.2" />
          <path d="M-12 0 L12 0 M2 -6 L7 0 L2 6" stroke={p.adsbStroke} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <text x="32" y="-4" fill={p.fg} fontSize="11" fontWeight="500" fontFamily="IBM Plex Mono, monospace">
            FIN1673 · FL340
          </text>
          <text x="32" y="11" fill={p.adsbStroke} fontSize="10" fontFamily="IBM Plex Mono, monospace">
            {showGround ? 'Air layer corroborated' : 'NIC = 8 (blind to surface)'}
          </text>
        </g>

        {/* Blocked line of sight from coastal jammer to aircraft */}
        <line
          x1="168"
          y1="216"
          x2="552"
          y2="62"
          stroke={p.fgMuted}
          strokeWidth="1.2"
          strokeDasharray="5 5"
          opacity="0.6"
        />
        <text x="324" y="180" textAnchor="middle" fill={p.fgMuted} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Coastal ridge / low ERP
        </text>

        {/* Coastal Surface Jammer (hidden/dimmed in ADS-B only, locked in Jammap mode) */}
        <g style={{ transition: 'opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)', opacity: showGround ? 1 : 0.22 }}>
          <circle
            cx="168"
            cy="214"
            r="46"
            fill={p.jamming}
            fillOpacity={showGround ? '0.11' : '0.03'}
            stroke={p.jamming}
            strokeDasharray="4 4"
            strokeWidth="1.25"
          />
          <circle cx="168" cy="214" r="16" fill="none" stroke={p.jamming} strokeWidth="1.5" />
          <circle cx="168" cy="214" r="4.5" fill={p.jamming} />
          <text x="168" y="264" textAnchor="middle" fill={p.jamming} fontSize="10.5" fontWeight="500" fontFamily="IBM Plex Mono, monospace">
            {showGround ? 'EMIT-01 · Coastal jammer (CEP ±1.2 km)' : 'Undetected coastal jammer (15 W)'}
          </text>
        </g>

        {/* Ground/maritime sensor mesh nodes + bearing vectors (only active in Jammap mode) */}
        <g style={{ transition: 'opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)', opacity: showGround ? 1 : 0 }}>
          {[
            { x: 96, y: 224, label: 'Ferry' },
            { x: 252, y: 214, label: 'Logistics' },
            { x: 422, y: 222, label: 'Border patrol' },
          ].map((node) => (
            <g key={node.label}>
              <line
                x1={node.x}
                y1={node.y}
                x2="168"
                y2="214"
                stroke={p.accent}
                strokeWidth="1.2"
                strokeDasharray="3 3"
                opacity="0.85"
              />
              <circle cx={node.x} cy={node.y} r="6.5" fill={p.chrome} stroke={p.accent} strokeWidth="1.6" />
              <circle cx={node.x} cy={node.y} r="2.6" fill={p.accent} />
              <text
                x={node.x}
                y={node.y + 20}
                textAnchor="middle"
                fill={p.fgSecondary}
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {node.label}
              </text>
            </g>
          ))}
        </g>

        {/* Status badge top-right inside diagram */}
        <g transform="translate(486, 174)">
          <rect
            x="0"
            y="0"
            width="244"
            height="36"
            rx="6"
            fill={p.chrome}
            stroke={showGround ? p.accent : p.lineStrong}
            strokeWidth="1"
          />
          <circle cx="16" cy="18" r="4" fill={showGround ? p.nominal : p.jamming} />
          <text
            x="28"
            y="22"
            fill={showGround ? p.fg : p.fgSecondary}
            fontSize="10.5"
            fontFamily="IBM Plex Mono, monospace"
          >
            {showGround ? 'Surface emitter localized <2s' : 'Surface blindspot: 0 alerts'}
          </text>
        </g>
      </svg>
    </div>
  );
};

export const OverviewPage: React.FC<OverviewPageProps> = ({
  state,
  onNavigate,
  onOpenSector,
  onOpenQr,
  onStartGuide,
}) => {
  const [cotExcerpt, setCotExcerpt] = useState<string>('');
  const [cotLoading, setCotLoading] = useState<boolean>(true);
  const [blindspotMode, setBlindspotMode] = useState<'adsb' | 'jammap'>('jammap');
  const [activeRegimeId, setActiveRegimeId] = useState<Classification>('jamming');

  useEffect(() => {
    let active = true;
    fetchAllCot()
      .then((xml) => {
        if (!active) return;
        const trimmed = xml.trim();
        const lines = trimmed.split('\n').slice(0, 12).join('\n');
        setCotExcerpt(lines || '<!-- No active emitters in current sector -->');
      })
      .catch(() => {
        if (active) {
          setCotExcerpt(
            `<event version="2.0" uid="JAMMAP-EMITTER-01" type="a-h-G-E-X-J" how="m-g">\n  <point lat="54.7104" lon="20.4522" hae="12.0" ce="1450.0" le="9999999"/>\n  <detail>\n    <contact callsign="EW-JAM-01"/>\n    <remarks>Ground barrage jammer, missed by high-altitude ADS-B</remarks>\n  </detail>\n</event>`,
          );
        }
      })
      .finally(() => {
        if (active) setCotLoading(false);
      });
    return () => {
      active = false;
    };
  }, [state.scenario, state.emitters.length]);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, target: AppRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(target);
  };

  const scenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.baltic_kaliningrad;
  const blindPct = Math.round(state.stats.aircraft_blindspot_pct);
  const liveFlights = state.stats.live_aircraft_total ?? 0;
  const degradedFlights = state.stats.live_aircraft_degraded ?? 0;
  const hasLiveAdsb = Boolean(state.adsb_source && state.adsb_source !== 'fallback' && liveFlights > 0);
  const activeRegime = REGIME_DEMOS.find((r) => r.id === activeRegimeId) || REGIME_DEMOS[0];

  return (
    <main id="main-content" className="page-shell">
      {/* Section 1: Asymmetric 5/7 Tactical Hero */}
      <section className="hero-section hero-grid-canvas">
        <div className="container">
          <div className="hero-grid">
            <div className="hero-copy-col hero-stagger">
              <div className="hero-live-pill">
                <span className="link-dot live" />
                <span>
                  {hasLiveAdsb
                    ? `Live ADS-B (${state.adsb_source}): ${liveFlights} flights · ${degradedFlights} NIC<7`
                    : 'Dual-layer GNSS EW network · EDTH Berlin 2026'}
                </span>
              </div>

              <h1 className="hero-title">
                Map GPS jamming and spoofing in real time
              </h1>

              <p className="hero-lede">
                Every fleet Android tablet and commercial aircraft already measures GNSS signal
                quality — and throws it away. Jammap fuses live aircraft ADS-B with raw Android RF
                telemetry (hardware AGC, C/N0, clock drift) to separate jamming, spoofing, and
                multipath, localize emitters in under two seconds, and stream straight to ATAK.
              </p>

              <div className="hero-actions">
                <a
                  href="/live"
                  className="btn btn-primary btn-lg"
                  onClick={(e) => handleLink(e, '/live')}
                >
                  <span>Open live 3D map</span>
                  <ArrowRight size={16} strokeWidth={1.5} />
                </a>
                <button type="button" className="btn btn-lg" onClick={onOpenQr}>
                  <QrCode size={16} strokeWidth={1.5} />
                  <span>Pair phone via QR</span>
                </button>
              </div>

              <div className="hero-proof-strip">
                <div className="hero-proof-item">
                  <span className="hero-proof-val mono">&lt; 2 s</span>
                  <span className="hero-proof-lbl">Detection to CoT</span>
                </div>
                <div className="hero-proof-item">
                  <span className="hero-proof-val mono">4 regimes</span>
                  <span className="hero-proof-lbl">RF physics engine</span>
                </div>
                <div className="hero-proof-item">
                  <span className="hero-proof-val mono">MIL-STD-2525</span>
                  <span className="hero-proof-lbl">ATAK CoT export</span>
                </div>
              </div>

              <div className="hero-guide-row">
                <button type="button" className="hero-guide-link" onClick={onStartGuide}>
                  <Compass size={16} strokeWidth={1.5} className="icon-muted" />
                  <span>Launch interactive guided walkthrough</span>
                  <ArrowRight size={16} strokeWidth={1.5} className="icon-muted" />
                </button>
              </div>
            </div>

            {/* Right (7 cols): Live Telemetry Console Card (Fixed Height — Zero Bounce) */}
            <div className="console-card" aria-label="Live telemetry console">
              <div className="console-topbar">
                <div className="console-topbar-left">
                  <span className="link-dot live" />
                  <span>Live feed · {scenarioMeta.sectorTitle}</span>
                </div>
                <span className="console-blindspot">
                  {hasLiveAdsb
                    ? `${degradedFlights}/${liveFlights} ADS-B NIC<7`
                    : `${blindPct}% missed by ADS-B`}
                </span>
              </div>

              <div className="console-stats-row">
                <div className="console-stat">
                  <span className="console-stat-label">Active ground nodes</span>
                  <span className="console-stat-value">{state.stats.total_nodes}</span>
                </div>
                <div className="console-stat">
                  <span className="console-stat-label">Localized emitters</span>
                  <span className="console-stat-value accent">{state.stats.active_emitters}</span>
                </div>
                <div className="console-stat">
                  <span className="console-stat-label">Multipath blocked</span>
                  <span className="console-stat-value">{state.stats.multipath_filtered}</span>
                </div>
              </div>

              <LiveRfMatrixPlot nodes={state.nodes} />

              <div className="console-emitters">
                <div className="console-emitters-head">
                  <span>Active emitters</span>
                  <span className="mono">{scenarioMeta.coordLabel}</span>
                </div>

                <div className="console-emitters-list">
                  {state.emitters.length === 0 ? (
                    <button
                      type="button"
                      className="console-emitter-row console-emitter-empty"
                      onClick={() => onNavigate('/live')}
                    >
                      <span className="console-emitter-region">
                        No active emitters in this sector — open live map to inspect or inject
                      </span>
                      <ArrowRight size={16} strokeWidth={1.5} className="icon-muted" />
                    </button>
                  ) : (
                    state.emitters.slice(0, 3).map((em) => (
                      <button
                        key={em.id}
                        type="button"
                        className="console-emitter-row"
                        onClick={() => onNavigate('/live')}
                      >
                        <div className="console-emitter-main">
                          {em.threat_type === 'jamming' ? (
                            <Radio size={16} strokeWidth={1.5} className="icon-muted" />
                          ) : (
                            <ShieldAlert size={16} strokeWidth={1.5} className="icon-muted" />
                          )}
                          <span className="mono console-emitter-id">{em.id}</span>
                          <span className={`tag tag-${em.threat_type}`}>
                            {THREAT_LABEL[em.threat_type]}
                          </span>
                          <span className="console-emitter-region">{em.region_label}</span>
                        </div>

                        <div className="console-emitter-meta">
                          <span className="mono">±{formatDistance(em.cep_radius_m)}</span>
                          {!em.aircraft_visible && (
                            <span className="blind-flag">Missed by ADS-B</span>
                          )}
                          <ArrowRight size={16} strokeWidth={1.5} className="icon-muted" />
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: 01 / THE BLINDSPOT — Interactive Radio Horizon Visual */}
      <section className="story-section">
        <div className="container">
          <div className="section-eyebrow-row">
            <span className="section-index mono">01 / The blindspot</span>
            <span className="section-meta mono">Why public aircraft maps are not enough</span>
          </div>

          <div className="story-split-head">
            <div>
              <h2 className="section-heading">
                Airliners spot wide-area jamming at 34,000 feet — and miss what happens on the ground
              </h2>
              <p className="section-sub">
                Public interference maps like GPSJam.org aggregate high-altitude aircraft ADS-B
                integrity flags hours after the fact. Coastal ridges, Earth curvature, and low-ERP
                tactical emitters leave ferries, logistics convoys, and drones flying blind at sea
                and road level.
              </p>
            </div>

            <div className="blindspot-switcher" role="group" aria-label="Compare air-only vs dual-layer visibility">
              <button
                type="button"
                className={`segmented-btn ${blindspotMode === 'adsb' ? 'active' : ''}`}
                onClick={() => setBlindspotMode('adsb')}
              >
                Aircraft ADS-B only
              </button>
              <button
                type="button"
                className={`segmented-btn ${blindspotMode === 'jammap' ? 'active' : ''}`}
                onClick={() => setBlindspotMode('jammap')}
              >
                Jammap dual-layer
              </button>
            </div>
          </div>

          <InteractiveBlindspotDiagram mode={blindspotMode} />

          <div className="insight-trio">
            <div className="insight-tile">
              <div className="insight-metric mono">34,000 ft</div>
              <div className="insight-title">Altitude horizon gap</div>
              <p className="insight-copy">
                Commercial flights only observe high-power regional jammers — missing 5–50 W
                coastal, port, and terrain-masked surface emitters completely.
              </p>
            </div>
            <div className="insight-tile">
              <div className="insight-metric mono">NIC / NACp</div>
              <div className="insight-title">No raw RF physics in ADS-B</div>
              <p className="insight-copy">
                Aircraft broadcasts expose a single integrity integer, not hardware AGC or C/N0,
                making real-time jamming vs. spoofing separation impossible from air alone.
              </p>
            </div>
            <div className="insight-tile">
              <div className="insight-metric mono">Air + Ground</div>
              <div className="insight-title">Zero cold-start architecture</div>
              <p className="insight-copy">
                Jammap streams live adsb.lol flights today for instant continent-wide visibility,
                then fuses raw Android ground telemetry for sub-2-second surface geolocation.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: 02 / SIGNAL PHYSICS LAB — Interactive 4-Regime RF Classifier */}
      <section className="story-section alt-band">
        <div className="container">
          <div className="section-eyebrow-row">
            <span className="section-index mono">02 / Signal physics lab</span>
            <span className="section-meta mono">Interactive 4-regime classifier · L1 / E1 / G1</span>
          </div>

          <div className="story-split-head">
            <div>
              <h2 className="section-heading">
                Distinguish hostile RF attacks from urban tunnels in real time
              </h2>
              <p className="section-sub">
                Weak GPS alone causes constant false alarms inside garages and street canyons.
                Select a regime below to see how Jammap pairs hardware AGC with C/N0, clock bias,
                and IMU cross-checks.
              </p>
            </div>
          </div>

          <div className="physics-lab-card">
            <div className="physics-tabs" role="tablist" aria-label="RF signal regimes">
              {REGIME_DEMOS.map((reg) => {
                const selected = reg.id === activeRegime.id;
                return (
                  <button
                    key={reg.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`physics-tab ${selected ? 'active' : ''}`}
                    onClick={() => setActiveRegimeId(reg.id)}
                  >
                    <span className="legend-dot" style={{ background: reg.dotColor }} />
                    <span>{reg.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="physics-lab-body" role="tabpanel">
              <div className="physics-gauges">
                <div className="gauge-row">
                  <div className="gauge-head">
                    <span className="gauge-label">Hardware AGC compression</span>
                    <span className="gauge-val mono" style={{ color: activeRegime.dotColor }}>
                      {activeRegime.agcValue}
                    </span>
                  </div>
                  <div className="gauge-track">
                    <div
                      className="gauge-fill"
                      style={{
                        width: `${activeRegime.agcPct}%`,
                        background: activeRegime.dotColor,
                      }}
                    />
                  </div>
                  <div className="gauge-hint mono">Jamming threshold: ≤ −3.5 dB from baseline</div>
                </div>

                <div className="gauge-row">
                  <div className="gauge-head">
                    <span className="gauge-label">Mean carrier-to-noise (C/N0)</span>
                    <span className="gauge-val mono">{activeRegime.cn0Value}</span>
                  </div>
                  <div className="gauge-track">
                    <div
                      className="gauge-fill"
                      style={{
                        width: `${activeRegime.cn0Pct}%`,
                        background: activeRegime.dotColor,
                      }}
                    />
                  </div>
                  <div className="gauge-hint mono">Nominal clear sky: 32–44 dB-Hz</div>
                </div>

                <div className="physics-crosscheck">
                  <div className="physics-kv-label">Cross-check evidence</div>
                  <div className="physics-kv-val mono">{activeRegime.crosscheck}</div>
                </div>
              </div>

              <div className="physics-verdict-col">
                <div className="physics-verdict-top">
                  <span className={`tag tag-${activeRegime.id}`}>{activeRegime.label}</span>
                  <span className="mono physics-cot-badge">{activeRegime.cotTag}</span>
                </div>
                <h3 className="physics-verdict-title">{activeRegime.verdict}</h3>
                <p className="physics-verdict-copy">{activeRegime.explanation}</p>
                <div className="physics-action-bar">
                  <div>
                    <div className="physics-kv-label">Automated C2 action</div>
                    <div className="physics-action-val">{activeRegime.action}</div>
                  </div>
                  <a
                    href="/method"
                    className="btn btn-sm"
                    onClick={(e) => handleLink(e, '/method')}
                  >
                    <span>Full RF method</span>
                    <ArrowRight size={14} strokeWidth={1.5} />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: 03 / HOW IT WORKS — 4-Stage Pipeline */}
      <section className="story-section">
        <div className="container">
          <div className="section-eyebrow-row">
            <span className="section-index mono">03 / How it works</span>
            <span className="section-meta mono">From raw receiver telemetry to NATO C2</span>
          </div>

          <h2 className="section-heading">Four stages from sensor packet to localized emitter</h2>

          <div className="pipeline-4-grid">
            {PIPELINE_CARDS.map((item) => {
              const Icon = item.icon;
              return (
                <article key={item.step} className="pipeline-step-card">
                  <div className="pipeline-step-top">
                    <span className="pipeline-step-num mono">{item.step}</span>
                    <span className="pipeline-step-tag mono">{item.tag}</span>
                  </div>
                  <div className="pipeline-step-icon">
                    <Icon size={18} strokeWidth={1.5} />
                  </div>
                  <h3 className="pipeline-step-title">{item.title}</h3>
                  <p className="pipeline-step-body">{item.body}</p>
                  <div className="pipeline-step-foot mono">{item.detail}</div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 5: 04 / DEPLOYMENT & COMPARISON — OPSEC-Safe Buyers + Honest Matrix */}
      <section className="story-section alt-band">
        <div className="container">
          <div className="section-eyebrow-row">
            <span className="section-index mono">04 / Deployment &amp; edge</span>
            <span className="section-meta mono">OPSEC-first commercial &amp; dual-use rollout</span>
          </div>

          <div className="deploy-compare-grid">
            {/* Left: Where it deploys */}
            <div className="deploy-col">
              <h2 className="section-heading">
                Embedded into fleets already crossing contested borders
              </h2>
              <p className="section-sub">
                Frontline soldiers carrying networked smartphones is an OPSEC non-starter. Jammap
                ships as an embedded Android SDK for commercial maritime, logistics, and border
                fleets — plus offline store-and-forward bursts for military vehicles and UAS ground
                stations.
              </p>

              <div className="sector-2x2">
                {DEPLOYMENT_SECTORS.map((sec) => {
                  const Icon = sec.icon;
                  return (
                    <div key={sec.title} className="sector-mini-card">
                      <div className="sector-mini-head">
                        <Icon size={16} strokeWidth={1.5} className="icon-accent" />
                        <span>{sec.title}</span>
                      </div>
                      <p className="sector-mini-copy">{sec.body}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Honest comparison table */}
            <div className="spec-card">
              <div className="spec-card-head">
                <div>
                  <h3 className="spec-card-title">Public ADS-B maps vs. Jammap</h3>
                  <p className="spec-card-sub">
                    How Jammap complements wide-area aviation tools like GPSJam.org and SKAI.
                  </p>
                </div>
                <span className="mono spec-card-meta">Capability delta</span>
              </div>

              <div className="spec-table-wrap">
                <table className="spec-table compare-table">
                  <thead>
                    <tr>
                      <th>Capability</th>
                      <th>GPSJam / ADS-B only</th>
                      <th>Jammap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMPARISON_ROWS.map((row) => (
                      <tr key={row.capability}>
                        <td className="compare-cap-cell">{row.capability}</td>
                        <td>
                          <span className="compare-cell-inner muted">
                            <Minus size={14} strokeWidth={1.5} />
                            <span>{row.publicAdsb}</span>
                          </span>
                        </td>
                        <td>
                          <span className="compare-cell-inner strong">
                            <Check size={14} strokeWidth={1.75} className="icon-nominal" />
                            <span>{row.jammap}</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 6: 05 / ACTIVE THEATRES & ATAK CoT INTEROPERABILITY */}
      <section className="story-section">
        <div className="container">
          <div className="section-eyebrow-row">
            <span className="section-index mono">05 / Live theatres &amp; C2 export</span>
            <span className="section-meta mono">Click any sector to open live 3D map</span>
          </div>

          <div className="engineering-grid">
            <div className="spec-card">
              <div className="spec-card-head compact">
                <div>
                  <h2 className="spec-card-title">Active operational theatres</h2>
                  <p className="spec-card-sub">
                    Live commercial ADS-B flights fused with coastal, maritime, and urban RF testbeds.
                  </p>
                </div>
                <span className="mono spec-card-meta">3 sectors</span>
              </div>

              <div className="theatre-list">
                {SCENARIO_LIST.map((sc) => {
                  const isCurrent = state.scenario === sc.id;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      className={`theatre-row ${isCurrent ? 'active' : ''}`}
                      onClick={() => onOpenSector(sc.id)}
                    >
                      <div className="theatre-row-info">
                        <div className="theatre-row-title">
                          <span>{sc.label}</span>
                          {isCurrent && <span className="tag tag-accent">Active</span>}
                        </div>
                        <div className="theatre-row-desc">{sc.summary}</div>
                        <div className="theatre-row-meta mono">
                          {isCurrent
                            ? `${state.stats.total_nodes} nodes · ${state.stats.active_emitters} emitters · ${sc.coordLabel}`
                            : `${sc.posture} · ${sc.coordLabel}`}
                        </div>
                      </div>
                      <ArrowRight size={16} strokeWidth={1.5} className="icon-muted" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="spec-card">
              <div className="spec-card-head compact">
                <div>
                  <h2 className="spec-card-title">MIL-STD-2525 ATAK CoT XML</h2>
                  <div className="mono spec-card-meta" style={{ marginTop: 2 }}>
                    GET /api/cot · {scenarioMeta.label}
                  </div>
                </div>
                <a
                  href={getAllCotUrl()}
                  download={`jammap-${state.scenario}.cot`}
                  className="btn btn-sm"
                >
                  <Download size={16} strokeWidth={1.5} />
                  <span>Download .cot</span>
                </a>
              </div>

              <pre className="specimen-pre">
                {cotLoading ? 'Loading live Cursor-on-Target feed...' : cotExcerpt}
              </pre>

              <div className="spec-card-foot">
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  Also available as RFC-7946 GeoJSON &amp; WebSocket JSON
                </span>
                <a
                  href="/api/geojson"
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  <span>Inspect GeoJSON</span>
                  <ArrowRight size={14} strokeWidth={1.5} />
                </a>
              </div>
            </div>
          </div>

          {/* Closing Pitch CTA Band */}
          <div className="closing-cta-band">
            <div>
              <div className="mono closing-cta-kicker">Live interactive demonstration</div>
              <h2 className="closing-cta-title">
                Inspect live Baltic flights or pair your own phone in three seconds
              </h2>
            </div>
            <div className="closing-cta-actions">
              <a
                href="/live"
                className="btn btn-primary btn-lg"
                onClick={(e) => handleLink(e, '/live')}
              >
                <span>Open live 3D map</span>
                <ArrowRight size={16} strokeWidth={1.5} />
              </a>
              <button type="button" className="btn btn-lg" onClick={onOpenQr}>
                <QrCode size={16} strokeWidth={1.5} />
                <span>Pair phone sensor</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Quiet 1-Row Instrument Footer */}
      <footer className="instrument-footer">
        <div className="container instrument-footer-inner">
          <span className="instrument-footer-id">
            Jammap · European Defense Tech Hackathon Berlin 2026
          </span>
          <nav className="instrument-footer-links" aria-label="Footer">
            <a href="/live" onClick={(e) => handleLink(e, '/live')}>
              Live map
            </a>
            <a href="/method" onClick={(e) => handleLink(e, '/method')}>
              Method
            </a>
            <a href="/sensor" onClick={(e) => handleLink(e, '/sensor')}>
              Field sensor
            </a>
            <a href="/api/cot" target="_blank" rel="noreferrer">
              ATAK CoT
            </a>
            <a href="/api/geojson" target="_blank" rel="noreferrer">
              GeoJSON
            </a>
            <a href="/docs" target="_blank" rel="noreferrer">
              API docs
            </a>
          </nav>
        </div>
      </footer>
    </main>
  );
};
