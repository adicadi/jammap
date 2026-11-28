import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Compass, Download, QrCode, Radio, ShieldAlert } from 'lucide-react';
import type { ScenarioName, SensorNode, TacticalState } from '../types';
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

const RF_SPEC_ROWS: Array<{
  regime: string;
  dotColor: string;
  agc: string;
  cn0: string;
  crosscheck: string;
  action: string;
}> = [
  {
    regime: 'Nominal',
    dotColor: DATA_PALETTE.nominal,
    agc: '0.0 to −1.5 dB',
    cn0: '32 to 44 dB-Hz',
    crosscheck: 'Multi-constellation lock',
    action: 'Baseline update',
  },
  {
    regime: 'Urban multipath',
    dotColor: DATA_PALETTE.multipath,
    agc: 'Flat (> −2.0 dB)',
    cn0: '< 26 dB-Hz',
    crosscheck: 'Single receiver only',
    action: 'Filtered locally',
  },
  {
    regime: 'Barrage jamming',
    dotColor: DATA_PALETTE.jamming,
    agc: '≤ −3.5 dB',
    cn0: '< 26 dB-Hz',
    crosscheck: 'All bands + cluster',
    action: 'Triangulate CEP',
  },
  {
    regime: 'Spoofing',
    dotColor: DATA_PALETTE.spoofing,
    agc: 'Flat or elevated',
    cn0: '> 34 dB-Hz uniform',
    crosscheck: 'Clock ≥ 500 ns or IMU',
    action: 'Flag + CoT alert',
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
        <div className="rf-matrix-title">RF signal diagnostic matrix (C/N0 vs. AGC)</div>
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
        {/* Subtle physical regime zone fills */}
        <rect
          x={pad.left}
          y={yLow}
          width={xSplit - pad.left}
          height={pad.top + plotH - yLow}
          fill={p.jamming}
          fillOpacity="0.06"
        />
        <rect
          x={xSplit}
          y={pad.top}
          width={pad.left + plotW - xSplit}
          height={ySpoof - pad.top}
          fill={p.spoofing}
          fillOpacity="0.05"
        />

        {/* Horizontal graticule lines */}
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

        {/* Vertical graticule lines */}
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

        {/* Physical classification thresholds */}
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

        {/* Regime quadrant annotations */}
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

        {/* Live reporting nodes from /api/state */}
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

        {/* Plot border */}
        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="none"
          stroke={p.lineStrong}
          strokeWidth="1"
        />

        {/* Y-axis ticks & label */}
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

        {/* X-axis ticks & label */}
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

export const OverviewPage: React.FC<OverviewPageProps> = ({
  state,
  onNavigate,
  onOpenSector,
  onOpenQr,
  onStartGuide,
}) => {
  const [cotExcerpt, setCotExcerpt] = useState<string>('');
  const [cotLoading, setCotLoading] = useState<boolean>(true);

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

  return (
    <main className="page-shell">
      {/* Section 1: Asymmetric 5/7 Instrument Hero */}
      <section className="hero-section">
        <div className="container">
          <div className="hero-grid">
            <div className="hero-copy-col">
              <h1 className="hero-title">
                Ground-level GNSS jamming and spoofing intelligence
              </h1>
              <p className="hero-lede">
                Aircraft ADS-B interference maps observe cruising altitudes above 10,000 feet on
                multi-hour lags, missing low-altitude coastal and maritime emitters. Jammap reads
                raw Android front-end telemetry to localize surface jammers and spoofers within
                seconds.
              </p>

              <div className="hero-actions">
                <a
                  href="/live"
                  className="btn btn-primary btn-lg"
                  onClick={(e) => handleLink(e, '/live')}
                >
                  <span>Open live map</span>
                  <ArrowRight size={16} strokeWidth={1.5} />
                </a>
                <button type="button" className="btn btn-lg" onClick={onOpenQr}>
                  <QrCode size={16} strokeWidth={1.5} />
                  <span>Pair phone sensor</span>
                </button>
              </div>

              <div className="hero-guide-row">
                <button type="button" className="hero-guide-link" onClick={onStartGuide}>
                  <Compass size={16} strokeWidth={1.5} className="icon-muted" />
                  <span>Guided walkthrough of live map</span>
                  <ArrowRight size={16} strokeWidth={1.5} className="icon-muted" />
                </button>
              </div>
            </div>

            {/* Right (7 cols): Live Telemetry Console Card */}
            <div className="console-card" aria-label="Live telemetry console">
              <div className="console-topbar">
                <div className="console-topbar-left">
                  <span className="link-dot live" />
                  <span>Live feed · {scenarioMeta.sectorTitle}</span>
                </div>
                <span className="console-blindspot">
                  {blindPct}% missed by ADS-B
                </span>
              </div>

              <div className="console-stats-row">
                <div className="console-stat">
                  <span className="console-stat-label">Active nodes</span>
                  <span className="console-stat-value">{state.stats.total_nodes}</span>
                </div>
                <div className="console-stat">
                  <span className="console-stat-label">Localized emitters</span>
                  <span className="console-stat-value accent">{state.stats.active_emitters}</span>
                </div>
                <div className="console-stat">
                  <span className="console-stat-label">False positives blocked</span>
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

      {/* Section 2: Asymmetric Engineering Grid (7 cols / 5 cols) */}
      <section className="engineering-section">
        <div className="container">
          <div className="engineering-grid">
            {/* Left (7 cols): 4-Regime RF Classification Spec Table */}
            <div className="spec-card">
              <div className="spec-card-head">
                <div>
                  <h2 className="spec-card-title">RF classification specification</h2>
                  <p className="spec-card-sub">
                    Separates intentional jamming and spoofing from urban street canyons using
                    per-device front-end AGC baselines.
                  </p>
                </div>
                <span className="mono spec-card-meta">L1 / E1 / G1</span>
              </div>

              <div className="spec-table-wrap">
                <table className="spec-table">
                  <thead>
                    <tr>
                      <th>Regime</th>
                      <th>Hardware AGC</th>
                      <th>Mean C/N0</th>
                      <th>Cross-check</th>
                      <th>System action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {RF_SPEC_ROWS.map((row) => (
                      <tr key={row.regime}>
                        <td>
                          <span className="spec-regime-cell">
                            <span
                              className="legend-dot"
                              style={{ background: row.dotColor }}
                            />
                            <span>{row.regime}</span>
                          </span>
                        </td>
                        <td className="mono">{row.agc}</td>
                        <td className="mono">{row.cn0}</td>
                        <td>{row.crosscheck}</td>
                        <td className="spec-action-cell">{row.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="spec-card-foot">
                <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                  Android 7+ GnssMeasurements API · Offline store-and-forward supported
                </span>
                <a
                  href="/method"
                  className="text-link"
                  onClick={(e) => handleLink(e, '/method')}
                >
                  <span>Method and limits</span>
                  <ArrowRight size={16} strokeWidth={1.5} />
                </a>
              </div>
            </div>

            {/* Right (5 cols): Active Theatres + MIL-STD-2525 ATAK CoT XML */}
            <div className="engineering-side">
              <div className="spec-card">
                <div className="spec-card-head compact">
                  <h2 className="spec-card-title">Active theatres</h2>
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
              </div>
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
