import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Radio, Satellite, ShieldAlert, Wifi, WifiOff, X } from 'lucide-react';
import type { Emitter, NodeHistoryPoint, SensorNode } from '../types';
import { fetchEmitterCot } from '../api/client';
import {
  CLASSIFICATION_LABEL,
  DATA_PALETTE,
  THREAT_LABEL,
  downloadTextFile,
  formatCoord,
  formatDeviceType,
  formatDistance,
  formatPercent,
  formatSigned,
  formatUtcTime,
  getClassificationColor,
  isHardwareNode,
} from '../utils/tactical';

interface ForensicsDrawerProps {
  node: SensorNode | null;
  emitter: Emitter | null;
  allNodes: SensorNode[];
  onClose: () => void;
  onSelectNodeById: (nodeId: string) => void;
}

const Cn0AgcQuadrantPlot: React.FC<{ node: SensorNode }> = ({ node }) => {
  const p = DATA_PALETTE;
  const W = 384;
  const H = 196;
  const pad = { top: 16, right: 16, bottom: 28, left: 36 };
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

  const markerColor = getClassificationColor(node.classification);
  const agcAvailable = node.agc_delta_db != null && Number.isFinite(node.agc_delta_db);
  const px = xPos(agcAvailable ? (node.agc_delta_db as number) : 0);
  const py = yPos(node.mean_cn0_dbhz);

  const trail = (node.history || []).slice(-10);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{
        width: '100%',
        height: 'auto',
        display: 'block',
        background: p.chrome,
        borderRadius: 8,
        border: `1px solid ${p.line}`,
      }}
      role="img"
      aria-label="C/N0 versus AGC delta diagnostic quadrant plot"
    >
      {/* Subtle jamming region tint only */}
      <rect
        x={pad.left}
        y={yLow}
        width={xSplit - pad.left}
        height={pad.top + plotH - yLow}
        fill={p.jamming}
        fillOpacity="0.07"
      />

      {/* Horizontal and vertical graticule lines */}
      {[20, 30, 40].map((v) => (
        <line
          key={`gy-${v}`}
          x1={pad.left}
          y1={yPos(v)}
          x2={pad.left + plotW}
          y2={yPos(v)}
          stroke={p.line}
          strokeWidth="1"
        />
      ))}
      {[-8, 0].map((v) => (
        <line
          key={`gx-${v}`}
          x1={xPos(v)}
          y1={pad.top}
          x2={xPos(v)}
          y2={pad.top + plotH}
          stroke={p.line}
          strokeWidth="1"
        />
      ))}

      {/* Threshold rules */}
      <line
        x1={xSplit}
        y1={pad.top}
        x2={xSplit}
        y2={pad.top + plotH}
        stroke={p.fgMuted}
        strokeDasharray="4 3"
        strokeWidth="1"
      />
      <line
        x1={pad.left}
        y1={yLow}
        x2={pad.left + plotW}
        y2={yLow}
        stroke={p.fgMuted}
        strokeDasharray="4 3"
        strokeWidth="1"
      />
      <line
        x1={xSplit}
        y1={ySpoof}
        x2={pad.left + plotW}
        y2={ySpoof}
        stroke={p.spoofing}
        strokeOpacity="0.45"
        strokeDasharray="3 3"
        strokeWidth="1"
      />

      {/* Quiet quadrant labels */}
      <text
        x={pad.left + 8}
        y={pad.top + plotH - 8}
        fill={p.jamming}
        fontSize="10"
        fontWeight="500"
        fontFamily="IBM Plex Mono, monospace"
      >
        Jamming
      </text>
      <text
        x={pad.left + plotW - 8}
        y={pad.top + plotH - 8}
        textAnchor="end"
        fill={p.fgMuted}
        fontSize="10"
        fontFamily="IBM Plex Mono, monospace"
      >
        Multipath
      </text>
      <text
        x={pad.left + plotW - 8}
        y={yLow - 6}
        textAnchor="end"
        fill={p.nominal}
        fontSize="10"
        fontFamily="IBM Plex Mono, monospace"
      >
        Nominal
      </text>
      <text
        x={pad.left + plotW - 8}
        y={pad.top + 14}
        textAnchor="end"
        fill={p.spoofing}
        fontSize="10"
        fontFamily="IBM Plex Mono, monospace"
      >
        Spoofing
      </text>

      {/* Historical breadcrumb samples */}
      {trail.map((pt, i) => {
        if (pt.agc_delta_db == null || !Number.isFinite(pt.agc_delta_db)) return null;
        return (
          <circle
            key={`${pt.timestamp}-${i}`}
            cx={xPos(pt.agc_delta_db)}
            cy={yPos(pt.mean_cn0_dbhz)}
            r="2.2"
            fill={p.fgMuted}
            fillOpacity={0.25 + (i / Math.max(trail.length, 1)) * 0.45}
          />
        );
      })}

      {/* Selected node plotted reticle */}
      {agcAvailable ? (
        <>
          <line
            x1={px}
            y1={pad.top}
            x2={px}
            y2={pad.top + plotH}
            stroke={markerColor}
            strokeOpacity="0.35"
            strokeWidth="1"
          />
          <line
            x1={pad.left}
            y1={py}
            x2={pad.left + plotW}
            y2={py}
            stroke={markerColor}
            strokeOpacity="0.35"
            strokeWidth="1"
          />
          <circle cx={px} cy={py} r="7" fill="none" stroke={markerColor} strokeWidth="1.25" />
          <circle cx={px} cy={py} r="3" fill={markerColor} />
        </>
      ) : (
        <>
          <line
            x1={pad.left}
            y1={py}
            x2={pad.left + plotW}
            y2={py}
            stroke={markerColor}
            strokeDasharray="3 3"
            strokeWidth="1.2"
          />
          <text
            x={pad.left + 8}
            y={py - 5}
            fill={p.fgSecondary}
            fontSize="9.5"
            fontFamily="IBM Plex Mono, monospace"
          >
            AGC unavailable · C/N0 {node.mean_cn0_dbhz.toFixed(1)} dB-Hz
          </text>
        </>
      )}

      {/* Plot border frame */}
      <rect
        x={pad.left}
        y={pad.top}
        width={plotW}
        height={plotH}
        fill="none"
        stroke={p.lineStrong}
        strokeWidth="1"
      />

      {/* Y axis ticks */}
      {[10, 20, 30, 40, 50].map((v) => (
        <text
          key={v}
          x={pad.left - 6}
          y={yPos(v) + 3}
          textAnchor="end"
          fill={p.fgMuted}
          fontSize="9"
          fontFamily="IBM Plex Mono, monospace"
        >
          {v}
        </text>
      ))}

      {/* X axis ticks */}
      {[-12, -8, -3.5, 0, 2].map((v) => (
        <text
          key={v}
          x={xPos(v)}
          y={H - 13}
          textAnchor="middle"
          fill={v === -3.5 ? p.accent : p.fgMuted}
          fontSize="9"
          fontFamily="IBM Plex Mono, monospace"
        >
          {v}
        </text>
      ))}

      <text
        x={pad.left + plotW / 2}
        y={H - 2}
        textAnchor="middle"
        fill={p.fgMuted}
        fontSize="9"
        fontFamily="IBM Plex Mono, monospace"
      >
        AGC delta (dB)
      </text>
    </svg>
  );
};

const SignalTimelineChart: React.FC<{ node: SensorNode }> = ({ node }) => {
  const p = DATA_PALETTE;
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

  const W = 384;
  const H = 148;
  const pad = { top: 20, right: 36, bottom: 22, left: 32 };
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
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yCn0(pt.mean_cn0_dbhz).toFixed(1)}`)
    .join(' ');

  const agcSegments: string[] = [];
  let inAgc = false;
  points.forEach((pt, i) => {
    if (pt.agc_delta_db != null && Number.isFinite(pt.agc_delta_db)) {
      agcSegments.push(
        `${inAgc ? 'L' : 'M'} ${xAt(i).toFixed(1)} ${yAgc(pt.agc_delta_db).toFixed(1)}`,
      );
      inAgc = true;
    } else {
      inAgc = false;
    }
  });
  const agcPath = agcSegments.join(' ');
  const hasAgc = agcSegments.length > 0;
  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{
        width: '100%',
        height: 'auto',
        display: 'block',
        background: p.chrome,
        borderRadius: 8,
        border: `1px solid ${p.line}`,
      }}
      role="img"
      aria-label="Dual-trace C/N0 and AGC delta signal timeline"
    >
      {/* Horizontal gridlines */}
      {[10, 20, 30, 40].map((v) => {
        const y = yCn0(v);
        return (
          <g key={v}>
            <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke={p.line} strokeWidth="1" />
            <text
              x={pad.left - 6}
              y={y + 3}
              textAnchor="end"
              fill={p.fgMuted}
              fontSize="9"
              fontFamily="IBM Plex Mono, monospace"
            >
              {v}
            </text>
          </g>
        );
      })}

      {/* Right Y axis ticks for AGC delta */}
      {[0, -4, -8, -12].map((v) => (
        <text
          key={v}
          x={W - pad.right + 6}
          y={yAgc(v) + 3}
          textAnchor="start"
          fill={p.accent}
          fontSize="9"
          fontFamily="IBM Plex Mono, monospace"
        >
          {v}
        </text>
      ))}

      {/* -3.5 dB jamming threshold */}
      <line
        x1={pad.left}
        y1={yAgc(-3.5)}
        x2={W - pad.right}
        y2={yAgc(-3.5)}
        stroke={p.jamming}
        strokeOpacity="0.45"
        strokeDasharray="3 3"
        strokeWidth="1"
      />

      {/* C/N0 trace */}
      <path d={cn0Path} fill="none" stroke={p.fg} strokeWidth="1.75" strokeLinejoin="round" />

      {/* AGC delta trace */}
      {hasAgc && (
        <path
          d={agcPath}
          fill="none"
          stroke={p.accent}
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
      )}

      {/* Latest sample markers */}
      <circle
        cx={xAt(points.length - 1)}
        cy={yCn0(last.mean_cn0_dbhz)}
        r="3"
        fill={p.fg}
        stroke={p.chrome}
        strokeWidth="1.2"
      />
      {last.agc_delta_db != null && Number.isFinite(last.agc_delta_db) && (
        <circle
          cx={xAt(points.length - 1)}
          cy={yAgc(last.agc_delta_db)}
          r="3"
          fill={p.accent}
          stroke={p.chrome}
          strokeWidth="1.2"
        />
      )}

      {/* Legend headers */}
      <text x={pad.left} y={12} fill={p.fg} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
        C/N0 (dB-Hz)
      </text>
      <text
        x={W - pad.right}
        y={12}
        textAnchor="end"
        fill={hasAgc ? p.accent : p.fgMuted}
        fontSize="9.5"
        fontFamily="IBM Plex Mono, monospace"
      >
        {hasAgc ? 'AGC delta (dB)' : 'AGC delta (N/A)'}
      </text>

      {/* X axis timestamps */}
      <text
        x={pad.left}
        y={H - 5}
        fill={p.fgMuted}
        fontSize="9"
        fontFamily="IBM Plex Mono, monospace"
      >
        {formatUtcTime(points[0].timestamp)}
      </text>
      <text
        x={W - pad.right}
        y={H - 5}
        textAnchor="end"
        fill={p.fgSecondary}
        fontSize="9"
        fontFamily="IBM Plex Mono, monospace"
      >
        {formatUtcTime(last.timestamp)}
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
      // ignore clipboard errors
    }
  };

  const handleDownloadCot = () => {
    if (!emitter || !cotXml) return;
    downloadTextFile(`${emitter.id.toLowerCase()}.cot`, cotXml, 'application/xml');
  };

  return (
    <section className="forensics-drawer" aria-label="Signal forensics inspector">
      {node && (
        <>
          <div className="drawer-header">
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className={`tag tag-${node.classification}`}>
                  {CLASSIFICATION_LABEL[node.classification]}
                </span>
                <span className="mono" style={{ fontSize: 14, fontWeight: 500 }}>
                  {node.device_id}
                </span>
                {isHardwareNode(node) ? (
                  <span className="tag tag-normal">Real hardware</span>
                ) : (
                  <span className="tag">Simulated</span>
                )}
              </div>
              <div
                className="mono"
                style={{
                  fontSize: 12,
                  color: 'var(--fg-secondary)',
                  marginTop: 8,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>{formatDeviceType(node.device_type)}</span>
                <span>·</span>
                <span>
                  {formatCoord(node.lat, 'lat')} {formatCoord(node.lon, 'lon')}
                </span>
                <span>·</span>
                <span>{formatUtcTime(node.last_seen)}</span>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-icon-only btn-sm"
              onClick={onClose}
              aria-label="Close forensics drawer"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          <div className="drawer-body">
            <div className="telemetry-mini-grid">
              <div className="mini-stat">
                <div className="mini-stat-label">Mean C/N0</div>
                <div className="mini-stat-val">
                  {node.mean_cn0_dbhz.toFixed(1)}{' '}
                  <span style={{ fontSize: 11, color: 'var(--fg-muted)' }}>dB-Hz</span>
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">AGC delta</div>
                <div
                  className="mini-stat-val"
                  style={{
                    color:
                      node.agc_delta_db != null && node.agc_delta_db <= -3.5
                        ? 'var(--jamming)'
                        : 'var(--fg)',
                  }}
                >
                  {node.agc_delta_db != null ? (
                    <>
                      {formatSigned(node.agc_delta_db)}{' '}
                      <span style={{ fontSize: 11, color: 'var(--fg-muted)' }}>dB</span>
                    </>
                  ) : (
                    'N/A'
                  )}
                </div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">Satellites</div>
                <div className="mini-stat-val">
                  {node.satellites_used}{' '}
                  <span style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                    ({formatPercent(node.confidence)})
                  </span>
                </div>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg)',
                border: '1px solid var(--line)',
                fontSize: 13,
              }}
            >
              <span style={{ color: 'var(--fg-muted)' }}>Delivery channel</span>
              {node.delivery_mode === 'lora_mesh' ? (
                <span className="tag" style={{ color: '#2dd4bf', borderColor: 'rgba(45, 212, 191, 0.45)' }}>
                  <Radio size={15} strokeWidth={1.5} />
                  <span>LoRa 868 MHz mesh</span>
                </span>
              ) : node.delivery_mode === 'store_forward' ? (
                <span className="tag tag-spoofing">
                  <WifiOff size={16} strokeWidth={1.5} />
                  <span>Store-and-forward burst</span>
                </span>
              ) : (
                <span className="tag tag-normal">
                  <Wifi size={16} strokeWidth={1.5} />
                  <span>Live stream</span>
                </span>
              )}
            </div>

            {/* Chart 1: Quadrant Plot */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>C/N0 vs. AGC diagnostic</span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  {node.agc_delta_db != null ? `${formatSigned(node.agc_delta_db)} dB` : 'AGC N/A'}{' '}
                  · {node.mean_cn0_dbhz.toFixed(1)} dB-Hz
                </span>
              </div>
              <Cn0AgcQuadrantPlot node={node} />
            </div>

            {/* Chart 2: Dual-Trace Signal Timeline */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>Signal timeline</span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  {node.history?.length || 1} epochs
                </span>
              </div>
              <SignalTimelineChart node={node} />
            </div>

            {/* Per-Constellation C/N0 Bars */}
            {node.constellations && Object.keys(node.constellations).length > 0 && (
              <div className="drawer-section">
                <div className="drawer-section-title">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Satellite size={16} strokeWidth={1.5} className="icon-muted" />
                    <span>Constellation C/N0</span>
                  </span>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                    dB-Hz
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {Object.entries(node.constellations).map(([name, stat]) => {
                    const pct = Math.max(4, Math.min(100, (stat.mean_cn0 / 50) * 100));
                    const isLow = stat.mean_cn0 < 24;
                    return (
                      <div key={name}>
                        <div
                          className="mono"
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: 12,
                            marginBottom: 4,
                          }}
                        >
                          <span style={{ color: 'var(--fg)' }}>
                            {name}{' '}
                            <span style={{ color: 'var(--fg-muted)' }}>({stat.count} sv)</span>
                          </span>
                          <span style={{ color: isLow ? 'var(--jamming)' : 'var(--fg-secondary)' }}>
                            {stat.mean_cn0.toFixed(1)} dB-Hz
                          </span>
                        </div>
                        <div
                          style={{
                            height: 6,
                            background: 'var(--raised)',
                            borderRadius: 4,
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${pct}%`,
                              height: '100%',
                              background: isLow ? 'var(--jamming)' : 'var(--fg-secondary)',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Classification Reasons */}
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>Classification reasons</span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  Severity {formatPercent(node.severity)}
                </span>
              </div>
              {node.reasons && node.reasons.length > 0 ? (
                <ul className="reason-list">
                  {node.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--fg-muted)' }}>
                  Carrier-to-noise and AGC baseline are within expected tolerances.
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {emitter.threat_type === 'jamming' ? (
                  <Radio size={16} strokeWidth={1.5} className="icon-muted" />
                ) : (
                  <ShieldAlert size={16} strokeWidth={1.5} className="icon-muted" />
                )}
                <span className="mono" style={{ fontSize: 14, fontWeight: 500 }}>
                  {emitter.id}
                </span>
                <span className={`tag tag-${emitter.threat_type}`}>
                  {THREAT_LABEL[emitter.threat_type]}
                </span>
                {!emitter.aircraft_visible && (
                  <span className="blind-flag">Missed by ADS-B</span>
                )}
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--fg-secondary)', marginTop: 8 }}>
                {emitter.region_label} · Updated {formatUtcTime(emitter.last_updated)}
              </div>
            </div>

            <button
              type="button"
              className="btn btn-icon-only btn-sm"
              onClick={onClose}
              aria-label="Close emitter inspector"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          <div className="drawer-body">
            <div className="telemetry-mini-grid">
              <div className="mini-stat">
                <div className="mini-stat-label">CEP radius</div>
                <div className="mini-stat-val">±{formatDistance(emitter.cep_radius_m)}</div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">Estimated ERP</div>
                <div className="mini-stat-val">{Math.round(emitter.estimated_erp_w)} W</div>
              </div>
              <div className="mini-stat">
                <div className="mini-stat-label">Confidence</div>
                <div className="mini-stat-val">{formatPercent(emitter.confidence)}</div>
              </div>
            </div>

            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>Geolocation and coverage</span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  {emitter.corroborating_nodes} nodes
                </span>
              </div>
              <div className="emitter-grid" style={{ paddingTop: 0, borderTop: 'none' }}>
                <div>
                  <span className="emitter-kv-label">Estimated coordinates</span>
                  <span className="emitter-kv-val">
                    {formatCoord(emitter.estimated_lat, 'lat')}{' '}
                    {formatCoord(emitter.estimated_lon, 'lon')}
                  </span>
                </div>
                <div>
                  <span className="emitter-kv-label">Affected radius</span>
                  <span className="emitter-kv-val">
                    {formatDistance(emitter.affected_radius_m)}
                  </span>
                </div>
                <div>
                  <span className="emitter-kv-label">First detected</span>
                  <span className="emitter-kv-val">{formatUtcTime(emitter.first_detected)}</span>
                </div>
                <div>
                  <span className="emitter-kv-label">Aircraft visibility</span>
                  <span
                    className="emitter-kv-val"
                    style={{
                      color: emitter.aircraft_visible ? 'var(--nominal)' : 'var(--accent)',
                    }}
                  >
                    {emitter.aircraft_visible ? 'High-altitude visible' : 'Missed by ADS-B'}
                  </span>
                </div>
              </div>
            </div>

            {emitter.node_ids && emitter.node_ids.length > 0 && (
              <div className="drawer-section">
                <div className="drawer-section-title">
                  <span>Corroborating nodes</span>
                  <span style={{ fontSize: 12, color: 'var(--fg-muted)' }}>Select for RF plot</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {emitter.node_ids.map((nid) => {
                    const matched = allNodes.find((n) => n.device_id === nid);
                    const dotColor = matched
                      ? getClassificationColor(matched.classification)
                      : 'var(--fg-muted)';
                    return (
                      <button
                        key={nid}
                        type="button"
                        className="node-chip"
                        onClick={() => onSelectNodeById(nid)}
                      >
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: dotColor,
                            flexShrink: 0,
                          }}
                        />
                        <span>{nid}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {emitter.reasons && emitter.reasons.length > 0 && (
              <div className="drawer-section">
                <div className="drawer-section-title">
                  <span>Localization evidence</span>
                </div>
                <ul className="reason-list">
                  {emitter.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>ATAK Cursor-on-Target XML</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!cotXml}
                    onClick={handleCopyCot}
                  >
                    {copiedCot ? (
                      <Check size={16} strokeWidth={1.5} />
                    ) : (
                      <Copy size={16} strokeWidth={1.5} />
                    )}
                    <span>{copiedCot ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!cotXml}
                    onClick={handleDownloadCot}
                  >
                    <Download size={16} strokeWidth={1.5} />
                    <span>Download .cot</span>
                  </button>
                </div>
              </div>

              {cotLoading ? (
                <div className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  Loading Cursor-on-Target payload...
                </div>
              ) : cotError ? (
                <div className="mono" style={{ fontSize: 12, color: 'var(--jamming)' }}>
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
