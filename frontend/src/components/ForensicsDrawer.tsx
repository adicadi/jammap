import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  EyeOff,
  Radio,
  Satellite,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { Emitter, NodeHistoryPoint, SensorNode } from '../types';
import { fetchEmitterCot } from '../api/client';
import {
  CLASSIFICATION_COLOR,
  CLASSIFICATION_LABEL,
  downloadTextFile,
  formatCoord,
  formatDeviceType,
  formatDistance,
  formatPercent,
  formatSigned,
  formatUtcTime,
  isHardwareNode,
} from '../utils/tactical';

interface ForensicsDrawerProps {
  node: SensorNode | null;
  emitter: Emitter | null;
  allNodes: SensorNode[];
  onClose: () => void;
  onSelectNodeById: (nodeId: string) => void;
}

const SignalTimelineChart: React.FC<{ node: SensorNode }> = ({ node }) => {
  const points: NodeHistoryPoint[] =
    node.history && node.history.length >= 2
      ? node.history
      : [
          {
            timestamp: node.last_seen,
            mean_cn0_dbhz: node.mean_cn0_dbhz,
            agc_delta_db: node.agc_delta_db,
            classification: node.classification,
            satellites_used: node.satellites_used,
          },
          {
            timestamp: node.last_seen,
            mean_cn0_dbhz: node.mean_cn0_dbhz,
            agc_delta_db: node.agc_delta_db,
            classification: node.classification,
            satellites_used: node.satellites_used,
          },
        ];

  const W = 396;
  const H = 148;
  const pad = { top: 14, right: 38, bottom: 22, left: 34 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const cn0Min = 0;
  const cn0Max = 50;
  const agcMin = -14;
  const agcMax = 4;

  const xAt = (idx: number) =>
    pad.left + (points.length <= 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
  const yCn0 = (v: number) => {
    const clamped = Math.max(cn0Min, Math.min(cn0Max, v));
    return pad.top + ((cn0Max - clamped) / (cn0Max - cn0Min)) * plotH;
  };
  const yAgc = (v: number) => {
    const clamped = Math.max(agcMin, Math.min(agcMax, v));
    return pad.top + ((agcMax - clamped) / (agcMax - agcMin)) * plotH;
  };

  const cn0Path = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yCn0(p.mean_cn0_dbhz).toFixed(1)}`)
    .join(' ');
  const agcSegments: string[] = [];
  let inAgcSegment = false;
  points.forEach((p, i) => {
    if (p.agc_delta_db != null && Number.isFinite(p.agc_delta_db)) {
      agcSegments.push(
        `${inAgcSegment ? 'L' : 'M'} ${xAt(i).toFixed(1)} ${yAgc(p.agc_delta_db).toFixed(1)}`,
      );
      inAgcSegment = true;
    } else {
      inAgcSegment = false;
    }
  });
  const agcPath = agcSegments.join(' ');
  const hasAgcData = agcSegments.length > 0;

  const agcColor =
    node.agc_delta_db != null && node.agc_delta_db <= -3.5 ? '#ff3b5c' : '#ffb020';
  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', height: 'auto', display: 'block', background: '#070b12', borderRadius: 4, border: '1px solid #1b263b' }}
      role="img"
      aria-label="Dual-axis C/N0 and AGC delta signal timeline"
    >
      {/* Horizontal gridlines */}
      {[10, 20, 30, 40].map((v) => {
        const y = yCn0(v);
        return (
          <g key={v}>
            <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke="#162134" strokeWidth="1" />
            <text
              x={pad.left - 5}
              y={y + 3}
              textAnchor="end"
              fill="#00e5ff"
              fillOpacity="0.7"
              fontSize="8.5"
              fontFamily="JetBrains Mono, monospace"
            >
              {v}
            </text>
          </g>
        );
      })}

      {/* Right Y axis labels for AGC Delta */}
      {[0, -4, -8, -12].map((v) => {
        const y = yAgc(v);
        return (
          <text
            key={v}
            x={W - pad.right + 5}
            y={y + 3}
            textAnchor="start"
            fill="#ffb020"
            fillOpacity="0.8"
            fontSize="8.5"
            fontFamily="JetBrains Mono, monospace"
          >
            {v > 0 ? `+${v}` : v}
          </text>
        );
      })}

      {/* Jamming AGC threshold (-3.5 dB) */}
      <line
        x1={pad.left}
        y1={yAgc(-3.5)}
        x2={W - pad.right}
        y2={yAgc(-3.5)}
        stroke="#ff3b5c"
        strokeOpacity="0.45"
        strokeDasharray="3 3"
        strokeWidth="1"
      />

      {/* C/N0 line */}
      <path d={cn0Path} fill="none" stroke="#00e5ff" strokeWidth="2" strokeLinejoin="round" />

      {/* AGC delta line (omitted when chipset lacks AGC telemetry) */}
      {hasAgcData && (
        <path d={agcPath} fill="none" stroke={agcColor} strokeWidth="1.8" strokeLinejoin="round" />
      )}

      {/* Latest sample markers */}
      <circle
        cx={xAt(points.length - 1)}
        cy={yCn0(last.mean_cn0_dbhz)}
        r="3.5"
        fill="#00e5ff"
        stroke="#070b12"
        strokeWidth="1.2"
      />
      {last.agc_delta_db != null && Number.isFinite(last.agc_delta_db) && (
        <circle
          cx={xAt(points.length - 1)}
          cy={yAgc(last.agc_delta_db)}
          r="3.5"
          fill={agcColor}
          stroke="#070b12"
          strokeWidth="1.2"
        />
      )}

      {/* Axis headers */}
      <text x={pad.left} y={10} fill="#00e5ff" fontSize="8" fontFamily="JetBrains Mono, monospace">
        C/N0 (dB-Hz)
      </text>
      <text
        x={W - pad.right}
        y={10}
        textAnchor="end"
        fill={hasAgcData ? agcColor : '#64748b'}
        fontSize="8"
        fontFamily="JetBrains Mono, monospace"
      >
        {hasAgcData ? 'AGC Δ (dB)' : 'AGC Δ (N/A)'}
      </text>

      {/* X axis timestamps */}
      <text
        x={pad.left}
        y={H - 5}
        fill="#586d8a"
        fontSize="8.5"
        fontFamily="JetBrains Mono, monospace"
      >
        {formatUtcTime(points[0].timestamp)}
      </text>
      <text
        x={W - pad.right}
        y={H - 5}
        textAnchor="end"
        fill="#8ea3c1"
        fontSize="8.5"
        fontFamily="JetBrains Mono, monospace"
      >
        {formatUtcTime(last.timestamp)}
      </text>
    </svg>
  );
};

const Cn0AgcQuadrantPlot: React.FC<{ node: SensorNode }> = ({ node }) => {
  const W = 396;
  const H = 186;
  const pad = { top: 14, right: 16, bottom: 26, left: 36 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  // X: AGC Delta (-12 to +2 dB), vertical split at -3.5 dB
  const xMin = -12;
  const xMax = 2;
  // Y: Mean C/N0 (10 to 50 dB-Hz), horizontal splits at 26 dB-Hz and 34 dB-Hz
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

  const markerColor = CLASSIFICATION_COLOR[node.classification] || '#00e5ff';
  const agcAvailable = node.agc_delta_db != null && Number.isFinite(node.agc_delta_db);
  const px = xPos(agcAvailable ? (node.agc_delta_db as number) : 0);
  const py = yPos(node.mean_cn0_dbhz);

  const trail = (node.history || []).slice(-10);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', height: 'auto', display: 'block', background: '#070b12', borderRadius: 4, border: '1px solid #1b263b' }}
      role="img"
      aria-label="C/N0 versus AGC Delta RF diagnostic quadrant plot"
    >
      {/* Quadrant fills */}
      {/* Top band / Spoofing zone (C/N0 >= 34, AGC > -3.5) */}
      <rect
        x={xSplit}
        y={pad.top}
        width={pad.left + plotW - xSplit}
        height={ySpoof - pad.top}
        fill="#ffb020"
        fillOpacity="0.11"
      />
      {/* Nominal zone (26 <= C/N0 < 34, AGC > -3.5) */}
      <rect
        x={xSplit}
        y={ySpoof}
        width={pad.left + plotW - xSplit}
        height={yLow - ySpoof}
        fill="#10b981"
        fillOpacity="0.12"
      />
      {/* Tunnel / Multipath zone (C/N0 < 26, AGC > -3.5) */}
      <rect
        x={xSplit}
        y={yLow}
        width={pad.left + plotW - xSplit}
        height={pad.top + plotH - yLow}
        fill="#a855f7"
        fillOpacity="0.14"
      />
      {/* Barrage Jamming zone (C/N0 < 26, AGC <= -3.5) */}
      <rect
        x={pad.left}
        y={yLow}
        width={xSplit - pad.left}
        height={pad.top + plotH - yLow}
        fill="#ff3b5c"
        fillOpacity="0.16"
      />
      {/* High-power broadband / compressed front-end upper left */}
      <rect
        x={pad.left}
        y={pad.top}
        width={xSplit - pad.left}
        height={yLow - pad.top}
        fill="#ff3b5c"
        fillOpacity="0.06"
      />

      {/* Threshold divider lines */}
      <line
        x1={xSplit}
        y1={pad.top}
        x2={xSplit}
        y2={pad.top + plotH}
        stroke="#475569"
        strokeDasharray="4 3"
        strokeWidth="1"
      />
      <line
        x1={pad.left}
        y1={yLow}
        x2={pad.left + plotW}
        y2={yLow}
        stroke="#475569"
        strokeDasharray="4 3"
        strokeWidth="1"
      />
      <line
        x1={xSplit}
        y1={ySpoof}
        x2={pad.left + plotW}
        y2={ySpoof}
        stroke="#ffb020"
        strokeOpacity="0.45"
        strokeDasharray="3 3"
        strokeWidth="1"
      />

      {/* Quadrant Labels */}
      <text
        x={pad.left + 6}
        y={pad.top + plotH - 8}
        fill="#ff6b84"
        fontSize="8.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        BARRAGE JAMMING
      </text>
      <text
        x={pad.left + plotW - 6}
        y={pad.top + plotH - 8}
        textAnchor="end"
        fill="#c78aff"
        fontSize="8.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        TUNNEL / MULTIPATH
      </text>
      <text
        x={pad.left + plotW - 6}
        y={yLow - 6}
        textAnchor="end"
        fill="#34d399"
        fontSize="8.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        NOMINAL
      </text>
      <text
        x={pad.left + plotW - 6}
        y={pad.top + 12}
        textAnchor="end"
        fill="#ffc554"
        fontSize="8.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        SPOOFING ZONE (+CLK/IMU)
      </text>

      {/* Historical breadcrumb dots */}
      {trail.map((pt, i) => {
        const ptAgc =
          pt.agc_delta_db != null && Number.isFinite(pt.agc_delta_db) ? pt.agc_delta_db : 0;
        return (
          <circle
            key={`${pt.timestamp}-${i}`}
            cx={xPos(ptAgc)}
            cy={yPos(pt.mean_cn0_dbhz)}
            r="2.4"
            fill={CLASSIFICATION_COLOR[pt.classification] || '#94a3b8'}
            fillOpacity={0.22 + (i / Math.max(trail.length, 1)) * 0.45}
          />
        );
      })}

      {/* Live node crosshair & glowing dot */}
      <line x1={px} y1={pad.top} x2={px} y2={pad.top + plotH} stroke={markerColor} strokeOpacity="0.35" strokeWidth="1" />
      <line x1={pad.left} y1={py} x2={pad.left + plotW} y2={py} stroke={markerColor} strokeOpacity="0.35" strokeWidth="1" />
      <circle cx={px} cy={py} r="8" fill={markerColor} fillOpacity="0.22" />
      <circle cx={px} cy={py} r="4.5" fill={markerColor} stroke="#070b12" strokeWidth="1.5" />

      {/* Axes border & ticks */}
      <rect
        x={pad.left}
        y={pad.top}
        width={plotW}
        height={plotH}
        fill="none"
        stroke="#24324a"
        strokeWidth="1"
      />

      {[10, 20, 30, 40, 50].map((v) => (
        <text
          key={v}
          x={pad.left - 5}
          y={yPos(v) + 3}
          textAnchor="end"
          fill="#64748b"
          fontSize="8.5"
          fontFamily="JetBrains Mono, monospace"
        >
          {v}
        </text>
      ))}
      {[-12, -8, -3.5, 0, 2].map((v) => (
        <text
          key={v}
          x={xPos(v)}
          y={H - 12}
          textAnchor="middle"
          fill={v === -3.5 ? '#ff6b84' : '#64748b'}
          fontSize="8"
          fontFamily="JetBrains Mono, monospace"
        >
          {v}
        </text>
      ))}
      <text
        x={pad.left + plotW / 2}
        y={H - 2}
        textAnchor="middle"
        fill="#8ea3c1"
        fontSize="8"
        fontFamily="JetBrains Mono, monospace"
      >
        AGC DELTA (dB) — FRONT-END COMPRESSION ← → NOMINAL
      </text>
    </svg>
  );
};

export const ForensicsDrawer: React.FC<ForensicsDrawerProps> = ({
  node,
  emitter,
  allNodes,
  onClose,
  onSelectNodeById,
}) => {
  const [cotXml, setCotXml] = useState<string>('');
  const [cotLoading, setCotLoading] = useState(false);
  const [cotError, setCotError] = useState<string | null>(null);
  const [copiedCot, setCopiedCot] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!emitter) {
      setCotXml('');
      setCotError(null);
      return;
    }
    let active = true;
    setCotLoading(true);
    setCotError(null);
    fetchEmitterCot(emitter.id)
      .then((xml) => {
        if (active) setCotXml(xml);
      })
      .catch((err: unknown) => {
        if (active) setCotError(err instanceof Error ? err.message : 'Unable to fetch CoT XML');
      })
      .finally(() => {
        if (active) setCotLoading(false);
      });

    return () => {
      active = false;
    };
  }, [emitter?.id]);

  if (!node && !emitter) return null;

  const handleCopyCot = async () => {
    if (!cotXml) return;
    try {
      await navigator.clipboard.writeText(cotXml);
      setCopiedCot(true);
      window.setTimeout(() => setCopiedCot(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownloadCot = () => {
    if (!emitter || !cotXml) return;
    downloadTextFile(`${emitter.id.toLowerCase()}.cot`, cotXml, 'application/xml');
  };

  return (
    <section className="forensics-drawer" aria-label="RF Signal Forensics Inspector">
      {node && (
        <>
          <div className="drawer-header">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                <span className={`badge ${node.classification}`}>
                  {CLASSIFICATION_LABEL[node.classification]}
                </span>
                <span className="mono" style={{ fontSize: 13.5, fontWeight: 700 }}>
                  {node.device_id}
                </span>
                {isHardwareNode(node.device_type) && (
                  <span className="badge cyan">LIVE HARDWARE</span>
                )}
              </div>
              <div
                className="mono"
                style={{
                  fontSize: 10.5,
                  color: 'var(--text-secondary)',
                  marginTop: 4,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>{formatDeviceType(node.device_type)}</span>
                <span>•</span>
                <span>
                  {formatCoord(node.lat, 'lat')} {formatCoord(node.lon, 'lon')}
                </span>
                <span>•</span>
                <span>{formatUtcTime(node.last_seen)}</span>
              </div>
            </div>
            <button
              type="button"
              className="tac-btn"
              style={{ padding: '0 7px', height: 26 }}
              onClick={onClose}
              aria-label="Close forensics drawer"
            >
              <X size={14} />
            </button>
          </div>

          <div className="drawer-body">
            {/* Delivery Mode + Key Telemetry Metrics */}
            <div className="telemetry-mini-grid">
              <div className="mini-stat">
                <div className="mini-stat-label">MEAN C/N0</div>
                <div className="mini-stat-val" style={{ color: 'var(--cyan)' }}>
                  {node.mean_cn0_dbhz.toFixed(1)} <span style={{ fontSize: 9.5 }}>dB-Hz</span>
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">AGC DELTA</div>
                <div
                  className="mini-stat-val"
                  style={{
                    color:
                      node.agc_delta_db == null
                        ? 'var(--text-muted)'
                        : node.agc_delta_db <= -3.5
                          ? 'var(--jamming)'
                          : 'var(--nominal)',
                  }}
                >
                  {node.agc_delta_db != null ? (
                    <>
                      {formatSigned(node.agc_delta_db)} <span style={{ fontSize: 9.5 }}>dB</span>
                    </>
                  ) : (
                    'N/A'
                  )}
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">SATS / CONF</div>
                <div className="mini-stat-val">
                  {node.satellites_used} <span style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>({formatPercent(node.confidence)})</span>
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 10px',
                borderRadius: 4,
                background: 'var(--bg-void)',
                border: '1px solid var(--border-hairline)',
                fontFamily: 'var(--font-mono)',
                fontSize: 10.5,
              }}
            >
              <span style={{ color: 'var(--text-muted)' }}>DELIVERY CHANNEL</span>
              {node.delivery_mode === 'store_forward' ? (
                <span className="badge spoofing">
                  <WifiOff size={10} />
                  STORE-AND-FORWARD BURST
                </span>
              ) : (
                <span className="badge normal">
                  <Wifi size={10} />
                  LIVE TELEMETRY STREAM
                </span>
              )}
            </div>

            {/* RF Diagnostic Quadrant Plot */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>C/N0 vs. AGC RF PHYSICS DIAGNOSTIC</span>
                <span style={{ color: CLASSIFICATION_COLOR[node.classification] }}>
                  (
                  {node.agc_delta_db != null ? `${formatSigned(node.agc_delta_db)} dB` : 'AGC N/A'},{' '}
                  {node.mean_cn0_dbhz.toFixed(1)} dB-Hz)
                </span>
              </div>
              <Cn0AgcQuadrantPlot node={node} />
            </div>

            {/* Dual-Axis Signal Timeline */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>ROLLING RF SIGNAL TIMELINE</span>
                <span>{node.history?.length || 1} EPOCHS</span>
              </div>
              <SignalTimelineChart node={node} />
            </div>

            {/* Per-Constellation C/N0 Bars (when available) */}
            {node.constellations && Object.keys(node.constellations).length > 0 && (
              <div className="drawer-section">
                <div className="drawer-section-title">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Satellite size={11} color="#00e5ff" />
                    PER-CONSTELLATION C/N0
                  </span>
                  <span>MULTI-BAND CHECK</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {Object.entries(node.constellations).map(([name, stat]) => {
                    const pct = Math.max(4, Math.min(100, (stat.mean_cn0 / 50) * 100));
                    const barColor =
                      stat.mean_cn0 < 24
                        ? '#ff3b5c'
                        : stat.mean_cn0 >= 38 && node.classification === 'spoofing'
                          ? '#ffb020'
                          : '#00e5ff';
                    return (
                      <div key={name}>
                        <div
                          className="mono"
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 10.5,
                            marginBottom: 3,
                          }}
                        >
                          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                            {name}{' '}
                            <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                              ({stat.count} sv)
                            </span>
                          </span>
                          <span style={{ color: barColor }}>{stat.mean_cn0.toFixed(1)} dB-Hz</span>
                        </div>
                        <div
                          style={{
                            height: 6,
                            background: '#070b12',
                            borderRadius: 3,
                            overflow: 'hidden',
                            border: '1px solid #1b263b',
                          }}
                        >
                          <div
                            style={{
                              width: `${pct}%`,
                              height: '100%',
                              background: barColor,
                              transition: 'width 0.3s ease',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Classification Reasoning */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>CLASSIFICATION REASONING</span>
                <span>SEV {formatPercent(node.severity)}</span>
              </div>
              {node.reasons && node.reasons.length > 0 ? (
                <ul className="reason-list">
                  {node.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              ) : (
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Nominal GNSS carrier-to-noise and AGC baseline within expected tolerances.
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {!node && emitter && (
        <>
          <div className="drawer-header">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                {emitter.threat_type === 'jamming' ? (
                  <Radio size={15} color="#ff3b5c" />
                ) : (
                  <ShieldAlert size={15} color="#ffb020" />
                )}
                <span className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                  {emitter.id}
                </span>
                <span className={`badge ${emitter.threat_type}`}>
                  {emitter.threat_type.toUpperCase()} EMITTER
                </span>
                {!emitter.aircraft_visible && (
                  <span className="badge blind">
                    <EyeOff size={10} />
                    BLIND TO ADS-B
                  </span>
                )}
              </div>
              <div
                className="mono"
                style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 4 }}
              >
                {emitter.region_label} • UPDATED {formatUtcTime(emitter.last_updated)}
              </div>
            </div>
            <button
              type="button"
              className="tac-btn"
              style={{ padding: '0 7px', height: 26 }}
              onClick={onClose}
              aria-label="Close emitter inspector"
            >
              <X size={14} />
            </button>
          </div>

          <div className="drawer-body">
            <div className="telemetry-mini-grid">
              <div className="mini-stat">
                <div className="mini-stat-label">CEP RADIUS</div>
                <div className="mini-stat-val" style={{ color: 'var(--cyan)' }}>
                  ±{formatDistance(emitter.cep_radius_m)}
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">EST. ERP</div>
                <div className="mini-stat-val" style={{ color: 'var(--spoofing)' }}>
                  {Math.round(emitter.estimated_erp_w)} W
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">CONFIDENCE</div>
                <div className="mini-stat-val" style={{ color: 'var(--nominal)' }}>
                  {formatPercent(emitter.confidence)}
                </div>
              </div>
            </div>

            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>GEOLOCATION &amp; COVERAGE</span>
                <span>{emitter.corroborating_nodes} CORROBORATING NODES</span>
              </div>
              <div className="emitter-grid">
                <div>
                  <span className="emitter-kv-label">ESTIMATED COORDINATES</span>
                  <span className="emitter-kv-val">
                    {formatCoord(emitter.estimated_lat, 'lat')}{' '}
                    {formatCoord(emitter.estimated_lon, 'lon')}
                  </span>
                </div>
                <div>
                  <span className="emitter-kv-label">AFFECTED RADIUS</span>
                  <span className="emitter-kv-val">
                    {formatDistance(emitter.affected_radius_m)}
                  </span>
                </div>
                <div>
                  <span className="emitter-kv-label">FIRST DETECTED</span>
                  <span className="emitter-kv-val">{formatUtcTime(emitter.first_detected)}</span>
                </div>
                <div>
                  <span className="emitter-kv-label">ADS-B VISIBILITY</span>
                  <span
                    className="emitter-kv-val"
                    style={{ color: emitter.aircraft_visible ? 'var(--nominal)' : '#ff6b84' }}
                  >
                    {emitter.aircraft_visible ? 'HIGH-ALT VISIBLE' : 'GROUND BLIND SPOT'}
                  </span>
                </div>
              </div>
            </div>

            {/* Corroborating Sensor Nodes (clickable to jump to RF charts!) */}
            {emitter.node_ids && emitter.node_ids.length > 0 && (
              <div className="drawer-section">
                <div className="drawer-section-title">
                  <span>CORROBORATING SENSOR NODES</span>
                  <span>CLICK FOR RF CHARTS</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {emitter.node_ids.map((nid) => {
                    const matched = allNodes.find((n) => n.device_id === nid);
                    const dotColor = matched
                      ? CLASSIFICATION_COLOR[matched.classification]
                      : '#00e5ff';
                    return (
                      <button
                        key={nid}
                        type="button"
                        className="node-chip"
                        onClick={() => onSelectNodeById(nid)}
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: dotColor,
                          }}
                        />
                        <span>{nid}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Emitter Reasons */}
            {emitter.reasons && emitter.reasons.length > 0 && (
              <div className="drawer-section">
                <div className="drawer-section-title">
                  <span>TRIANGULATION EVIDENCE</span>
                </div>
                <ul className="reason-list">
                  {emitter.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Live ATAK CoT XML Preview */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>ATAK CURSOR-ON-TARGET (CoT) XML</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="tac-btn"
                    style={{ height: 24, padding: '0 8px', fontSize: 10 }}
                    disabled={!cotXml}
                    onClick={handleCopyCot}
                  >
                    {copiedCot ? <Check size={11} color="#10b981" /> : <Copy size={11} />}
                    <span>{copiedCot ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    className="tac-btn primary"
                    style={{ height: 24, padding: '0 8px', fontSize: 10 }}
                    disabled={!cotXml}
                    onClick={handleDownloadCot}
                  >
                    <Download size={11} />
                    <span>.cot</span>
                  </button>
                </div>
              </div>

              {cotLoading ? (
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', padding: 8 }}>
                  FETCHING MIL-STD-2525 CoT PAYLOAD...
                </div>
              ) : cotError ? (
                <div className="mono" style={{ fontSize: 11, color: '#ff6b84', padding: 8 }}>
                  {cotError}
                </div>
              ) : (
                <pre className="cot-pre">{cotXml || '<!-- No CoT XML returned -->'}</pre>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
};
