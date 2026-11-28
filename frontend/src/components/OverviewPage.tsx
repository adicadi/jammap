import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Compass, Download, QrCode } from 'lucide-react';
import type { ScenarioName, TacticalState } from '../types';
import type { AppRoute } from './SiteHeader';
import {
  SCENARIO_LIST,
  SCENARIOS,
  formatCoord,
  formatDistance,
  getClassificationColor,
  getDataPalette,
  getThreatColor,
  type ThemeMode,
} from '../utils/tactical';
import { fetchAllCot, getAllCotUrl } from '../api/client';

interface OverviewPageProps {
  state: TacticalState;
  theme: ThemeMode;
  onNavigate: (route: AppRoute) => void;
  onOpenSector: (scenario: ScenarioName) => void;
  onOpenQr: () => void;
  onStartGuide: () => void;
}

const LiveCartographicPlate: React.FC<{
  state: TacticalState;
  theme: ThemeMode;
  onOpenLive: () => void;
}> = ({ state, theme, onOpenLive }) => {
  const palette = getDataPalette(theme);
  const scenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.baltic_kaliningrad;
  const [plateMode, setPlateMode] = useState<'jammap' | 'adsb'>('jammap');
  const [blinkPaused, setBlinkPaused] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  });

  useEffect(() => {
    if (blinkPaused || state.emitters.length === 0) return;
    const id = window.setInterval(() => {
      setPlateMode((prev) => (prev === 'jammap' ? 'adsb' : 'jammap'));
    }, 1850);
    return () => window.clearInterval(id);
  }, [blinkPaused, state.emitters.length]);

  const showGround = plateMode === 'jammap';
  const missedCount = state.emitters.filter((e) => !e.aircraft_visible).length;

  const W = 520;
  const H = 376;
  const pad = { top: 24, right: 24, bottom: 24, left: 24 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const projection = useMemo(() => {
    const lats: number[] = [];
    const lons: number[] = [];
    state.nodes.forEach((n) => {
      lats.push(n.lat);
      lons.push(n.lon);
    });
    state.emitters.forEach((e) => {
      lats.push(e.estimated_lat);
      lons.push(e.estimated_lon);
    });
    state.aircraft_layer.forEach((z) => {
      lats.push(z.lat);
      lons.push(z.lon);
    });

    const centerLat = scenarioMeta.center[0];
    const centerLon = scenarioMeta.center[1];

    if (lats.length === 0) {
      return {
        minLat: centerLat - 1.2,
        maxLat: centerLat + 1.2,
        minLon: centerLon - 2.0,
        maxLon: centerLon + 2.0,
      };
    }

    const rawMinLat = Math.min(...lats);
    const rawMaxLat = Math.max(...lats);
    const rawMinLon = Math.min(...lons);
    const rawMaxLon = Math.max(...lons);
    const spanLat = Math.max(rawMaxLat - rawMinLat, 0.08);
    const spanLon = Math.max(rawMaxLon - rawMinLon, 0.12);
    const marginLat = spanLat * 0.24;
    const marginLon = spanLon * 0.22;

    return {
      minLat: rawMinLat - marginLat,
      maxLat: rawMaxLat + marginLat,
      minLon: rawMinLon - marginLon,
      maxLon: rawMaxLon + marginLon,
    };
  }, [state.nodes, state.emitters, state.aircraft_layer, scenarioMeta]);

  const toX = (lon: number) =>
    pad.left +
    ((lon - projection.minLon) / Math.max(projection.maxLon - projection.minLon, 0.001)) * plotW;
  const toY = (lat: number) =>
    pad.top +
    ((projection.maxLat - lat) / Math.max(projection.maxLat - projection.minLat, 0.001)) * plotH;

  const metersToPx = (meters: number) => {
    const degLatSpan = Math.max(projection.maxLat - projection.minLat, 0.001);
    const metersSpan = degLatSpan * 111320;
    return Math.max(6, Math.min(96, (meters / metersSpan) * plotH));
  };

  const gridCols = [0, 0.25, 0.5, 0.75, 1];
  const gridRows = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="chart-plate-wrap">
      <button
        type="button"
        className="chart-plate"
        onClick={onOpenLive}
        aria-label={`Open live map for ${scenarioMeta.sectorTitle}`}
      >
        <div className="chart-plate-top">
          <span>
            {showGround
              ? 'Plate B · Jammap ground layer'
              : 'Plate A · Aircraft ADS-B only (>10k ft)'}
          </span>
          <span style={{ color: showGround ? palette.jammingInk : palette.fgMuted }}>
            {showGround
              ? `${state.nodes.length} nodes · ${state.emitters.length} emitters`
              : `${missedCount} ground ${missedCount === 1 ? 'emitter' : 'emitters'} invisible`}
          </span>
        </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart-plate-canvas"
        role="img"
        aria-label={`Live cartographic schematic for ${scenarioMeta.sectorTitle}`}
      >
        {/* Graticule grid */}
        {gridCols.map((f) => {
          const x = pad.left + f * plotW;
          const lonVal = projection.minLon + f * (projection.maxLon - projection.minLon);
          return (
            <g key={`c-${f}`}>
              <line
                x1={x}
                y1={pad.top}
                x2={x}
                y2={pad.top + plotH}
                stroke={palette.line}
                strokeWidth="1"
              />
              {f > 0 && f < 1 && (
                <text
                  x={x}
                  y={H - 8}
                  textAnchor="middle"
                  fill={palette.fgMuted}
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {formatCoord(lonVal, 'lon')}
                </text>
              )}
            </g>
          );
        })}

        {gridRows.map((f) => {
          const y = pad.top + f * plotH;
          const latVal = projection.maxLat - f * (projection.maxLat - projection.minLat);
          return (
            <g key={`r-${f}`}>
              <line
                x1={pad.left}
                y1={y}
                x2={pad.left + plotW}
                y2={y}
                stroke={palette.line}
                strokeWidth="1"
              />
              {f > 0 && f < 1 && (
                <text
                  x={pad.left + 4}
                  y={y - 4}
                  fill={palette.fgMuted}
                  fontSize="9.5"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {formatCoord(latVal, 'lat')}
                </text>
              )}
            </g>
          );
        })}

        {/* Plot border frame */}
        <rect
          x={pad.left}
          y={pad.top}
          width={plotW}
          height={plotH}
          fill="none"
          stroke={palette.lineStrong}
          strokeWidth="1"
        />

        {/* Aircraft ADS-B high-altitude zones */}
        {state.aircraft_layer.map((zone) => {
          const cx = toX(zone.lon);
          const cy = toY(zone.lat);
          const r = metersToPx(zone.radius_m);
          return (
            <g key={zone.id}>
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill={palette.adsbFill}
                fillOpacity="0.08"
                stroke={palette.adsbStroke}
                strokeWidth="1"
                strokeDasharray="5 4"
              />
              <text
                x={cx}
                y={cy - r - 5}
                textAnchor="middle"
                fill={palette.fgMuted}
                fontSize="9"
                fontFamily="IBM Plex Mono, monospace"
              >
                ADS-B &gt;10,000 ft (6h lag)
              </text>
            </g>
          );
        })}

        {/* Corroborating sensor nodes + triangulation bearings (Plate B: Jammap ground layer) */}
        {showGround &&
          state.emitters.map((em) => {
            const ex = toX(em.estimated_lon);
            const ey = toY(em.estimated_lat);
            const color = getThreatColor(em.threat_type, theme);
            return em.node_ids.slice(0, 6).map((nid) => {
              const targetNode = state.nodes.find((n) => n.device_id === nid);
              if (!targetNode) return null;
              return (
                <line
                  key={`vec-${em.id}-${nid}`}
                  x1={ex}
                  y1={ey}
                  x2={toX(targetNode.lon)}
                  y2={toY(targetNode.lat)}
                  stroke={color}
                  strokeWidth="0.9"
                  strokeDasharray="2 3"
                  strokeOpacity="0.45"
                />
              );
            });
          })}

        {showGround &&
          state.nodes.map((node) => {
            const cx = toX(node.lon);
            const cy = toY(node.lat);
            const color = getClassificationColor(node.classification, theme);
            const r = node.classification === 'normal' ? 3.2 : 4.2;
            return (
              <circle
                key={node.device_id}
                cx={cx}
                cy={cy}
                r={r}
                fill={color}
                stroke={palette.bg}
                strokeWidth="1"
              />
            );
          })}

        {/* Triangulated emitters + CEP */}
        {showGround &&
          state.emitters.map((em) => {
            const cx = toX(em.estimated_lon);
            const cy = toY(em.estimated_lat);
            const color = getThreatColor(em.threat_type, theme);
            const affectedR = metersToPx(em.affected_radius_m);
            const cepR = Math.max(10, Math.min(36, metersToPx(em.cep_radius_m)));
            return (
              <g key={em.id}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={affectedR}
                  fill={color}
                  fillOpacity="0.06"
                  stroke={color}
                  strokeWidth="1"
                  strokeDasharray="3 4"
                  strokeOpacity="0.65"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={cepR}
                  fill={color}
                  fillOpacity="0.14"
                  stroke={color}
                  strokeWidth="1.25"
                />
                <line x1={cx - 10} y1={cy} x2={cx - 4} y2={cy} stroke={color} strokeWidth="1.2" />
                <line x1={cx + 4} y1={cy} x2={cx + 10} y2={cy} stroke={color} strokeWidth="1.2" />
                <line x1={cx} y1={cy - 10} x2={cx} y2={cy - 4} stroke={color} strokeWidth="1.2" />
                <line x1={cx} y1={cy + 4} x2={cx} y2={cy + 10} stroke={color} strokeWidth="1.2" />
                <circle cx={cx} cy={cy} r="2.5" fill={color} />
                <text
                  x={cx + 12}
                  y={cy - 6}
                  fill={palette.fg}
                  fontSize="10"
                  fontWeight="500"
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {em.id} · ±{formatDistance(em.cep_radius_m)}
                </text>
                {!em.aircraft_visible && (
                  <text
                    x={cx + 12}
                    y={cy + 7}
                    fill={palette.jammingInk}
                    fontSize="9"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    Missed by ADS-B
                  </text>
                )}
              </g>
            );
          })}

        {/* Plate A blind-spot watermark when comparing aircraft-only view */}
        {!showGround && missedCount > 0 && (
          <g>
            <rect
              x={pad.left + 12}
              y={pad.top + plotH - 36}
              width={plotW - 24}
              height={24}
              fill={palette.surface}
              stroke={palette.lineStrong}
              strokeWidth="1"
            />
            <text
              x={pad.left + plotW / 2}
              y={pad.top + plotH - 20}
              textAnchor="middle"
              fill={palette.jammingInk}
              fontSize="10"
              fontWeight="500"
              fontFamily="IBM Plex Mono, monospace"
            >
              Aircraft ADS-B view: {missedCount} ground-level hostile{' '}
              {missedCount === 1 ? 'emitter' : 'emitters'} completely invisible
            </text>
          </g>
        )}
      </svg>

      <div className="chart-plate-caption">
        <span>
          {scenarioMeta.sectorTitle} · {scenarioMeta.coordLabel}
        </span>
        <span className="chart-plate-cta">
          <span>Open live map</span>
          <ArrowRight size={16} strokeWidth={1.5} />
        </span>
      </div>
    </button>

    <div className="plate-blink-bar">
      <div className="plate-blink-lamps">
        <span className={`plate-lamp ${!showGround ? 'active' : ''}`} />
        <span className={`plate-lamp ${showGround ? 'active' : ''}`} />
        <span className="mono" style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
          {showGround ? 'Showing Jammap ground layer' : 'Showing aircraft ADS-B blind spot'}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          type="button"
          className="plate-blink-btn"
          onClick={() => {
            setBlinkPaused(true);
            setPlateMode((prev) => (prev === 'jammap' ? 'adsb' : 'jammap'));
          }}
        >
          Swap plate
        </button>
        <button
          type="button"
          className="plate-blink-btn"
          onClick={() => setBlinkPaused((p) => !p)}
        >
          {blinkPaused ? 'Resume blink' : 'Pause'}
        </button>
      </div>
    </div>
  </div>
  );
};

const PhysicsTraceSvg: React.FC<{
  kind: 'jamming' | 'spoofing' | 'multipath';
  theme: ThemeMode;
}> = ({ kind, theme }) => {
  const p = getDataPalette(theme);
  const W = 360;
  const H = 136;
  const pad = { top: 16, right: 16, bottom: 20, left: 16 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  if (kind === 'jamming') {
    return (
      <div className="instrument-plate">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="instrument-plate-svg"
          role="img"
          aria-label="Barrage jamming trace showing simultaneous C/N0 and AGC drop"
        >
          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={f}
              x1={pad.left}
              y1={pad.top + f * plotH}
              x2={W - pad.right}
              y2={pad.top + f * plotH}
              stroke={p.line}
              strokeWidth="1"
            />
          ))}
          <rect
            x={pad.left + plotW * 0.44}
            y={pad.top}
            width={plotW * 0.56}
            height={plotH}
            fill={p.jamming}
            fillOpacity="0.07"
          />
          <line
            x1={pad.left}
            y1={pad.top + plotH * 0.62}
            x2={W - pad.right}
            y2={pad.top + plotH * 0.62}
            stroke={p.jamming}
            strokeDasharray="3 3"
            strokeWidth="1"
            strokeOpacity="0.6"
          />
          {/* C/N0 trace */}
          <path
            d="M 16 36 L 138 38 L 160 44 L 182 88 L 236 96 L 344 94"
            fill="none"
            stroke={p.fg}
            strokeWidth="1.75"
          />
          {/* AGC delta trace */}
          <path
            d="M 16 48 L 140 49 L 162 56 L 184 102 L 242 108 L 344 106"
            fill="none"
            stroke={p.jamming}
            strokeWidth="1.75"
          />
          <text x="20" y="28" fill={p.fgSecondary} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
            C/N0 38 → 16 dB-Hz
          </text>
          <text x="20" y="110" fill={p.jammingInk} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
            AGC Δ −8.8 dB (threshold −3.5 dB)
          </text>
        </svg>
        <div className="instrument-plate-cap">
          <span>Simultaneous AGC + C/N0 collapse</span>
          <span>All bands</span>
        </div>
      </div>
    );
  }

  if (kind === 'spoofing') {
    return (
      <div className="instrument-plate">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="instrument-plate-svg"
          role="img"
          aria-label="Spoofing trace showing flat high C/N0 with sudden clock bias step"
        >
          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={f}
              x1={pad.left}
              y1={pad.top + f * plotH}
              x2={W - pad.right}
              y2={pad.top + f * plotH}
              stroke={p.line}
              strokeWidth="1"
            />
          ))}
          <line
            x1={pad.left + plotW * 0.48}
            y1={pad.top}
            x2={pad.left + plotW * 0.48}
            y2={pad.top + plotH}
            stroke={p.spoofing}
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          {/* High uniform C/N0 */}
          <path
            d="M 16 40 L 162 40 L 180 26 L 344 26"
            fill="none"
            stroke={p.fg}
            strokeWidth="1.75"
          />
          {/* Clock bias step */}
          <path
            d="M 16 96 L 168 96 L 174 52 L 344 52"
            fill="none"
            stroke={p.spoofing}
            strokeWidth="1.75"
          />
          <text x="20" y="34" fill={p.fgSecondary} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
            C/N0 44 dB-Hz (uniform)
          </text>
          <text x="184" y="68" fill={p.spoofing} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
            Clock jump +1,420 ns
          </text>
        </svg>
        <div className="instrument-plate-cap">
          <span>Steady C/N0 with clock and IMU split</span>
          <span>≥ 500 ns</span>
        </div>
      </div>
    );
  }

  return (
    <div className="instrument-plate">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="instrument-plate-svg"
        role="img"
        aria-label="Urban multipath trace showing localized C/N0 dip with flat AGC"
      >
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={pad.left}
            y1={pad.top + f * plotH}
            x2={W - pad.right}
            y2={pad.top + f * plotH}
            stroke={p.line}
            strokeWidth="1"
          />
        ))}
        {/* C/N0 localized dip */}
        <path
          d="M 16 38 L 106 40 L 146 92 L 210 90 L 250 42 L 344 38"
          fill="none"
          stroke={p.fg}
          strokeWidth="1.75"
        />
        {/* Flat AGC */}
        <path
          d="M 16 52 L 106 52 L 154 54 L 214 53 L 344 52"
          fill="none"
          stroke={p.multipath}
          strokeWidth="1.75"
          strokeDasharray="4 3"
        />
        <text x="20" y="30" fill={p.fgSecondary} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
          C/N0 21 dB-Hz (tunnel / garage)
        </text>
        <text x="20" y="108" fill={p.fgMuted} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
          AGC Δ −0.4 dB · Filtered locally
        </text>
      </svg>
      <div className="instrument-plate-cap">
        <span>C/N0 attenuation with flat AGC</span>
        <span>Blocked</span>
      </div>
    </div>
  );
};

export const OverviewPage: React.FC<OverviewPageProps> = ({
  state,
  theme,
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
        const lines = trimmed.split('\n').slice(0, 14).join('\n');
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

  const blindPct = Math.round(state.stats.aircraft_blindspot_pct);

  return (
    <main className="page-shell">
      {/* Asymmetric Split Hero */}
      <section className="hero-section">
        <div className="container">
          <div className="hero-grid">
            <div>
              <h1 className="display hero-title">Find the jammer aircraft maps miss</h1>
              <p className="hero-lede">
                Crowdsourced terrestrial GNSS interference mapping across the Baltic and Black Sea.
                Android raw front-end measurements localize low-altitude jammers and spoofers
                invisible to aircraft ADS-B layers.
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
                  <span>Pair a phone sensor</span>
                </button>
              </div>

              <div className="hero-guide-row">
                <button type="button" className="hero-guide-link" onClick={onStartGuide}>
                  <Compass size={16} strokeWidth={1.5} className="icon-muted" />
                  <span>Start guided walkthrough of the live map</span>
                  <ArrowRight size={16} strokeWidth={1.5} className="icon-muted" />
                </button>
              </div>

              <div className="hero-telemetry-line" aria-live="polite">
                <span>{state.stats.total_nodes} nodes reporting</span>
                <span>·</span>
                <span>
                  {state.stats.active_emitters}{' '}
                  {state.stats.active_emitters === 1 ? 'emitter' : 'emitters'} localized
                </span>
                <span>·</span>
                <span className="hero-telemetry-accent">
                  {blindPct}% missed by aircraft ADS-B
                </span>
              </div>
            </div>

            <div>
              <LiveCartographicPlate
                state={state}
                theme={theme}
                onOpenLive={() => onNavigate('/live')}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Ruled 3-Row Physics Lesson */}
      <section className="editorial-section">
        <div className="container">
          <div className="section-header">
            <h2 className="display section-title">How to read the signal</h2>
            <span className="section-meta">Raw Android GnssMeasurements · L1 / E1 / G1</span>
          </div>

          <div className="ruled-list">
            <div className="physics-row">
              <div className="physics-row-head">
                <span className="physics-index">01</span>
                <h3 className="physics-name">Barrage jamming</h3>
              </div>
              <p className="physics-copy">
                Broadband RF noise saturates the receiver front end, compressing automatic gain
                control by −3.5 dB or worse while collapsing C/N0 across GPS, Galileo, and GLONASS
                at once. Corroboration across nearby nodes separates transmitters from local faults.
              </p>
              <PhysicsTraceSvg kind="jamming" theme={theme} />
            </div>

            <div className="physics-row">
              <div className="physics-row-head">
                <span className="physics-index">02</span>
                <h3 className="physics-name">Spoofing and meaconing</h3>
              </div>
              <p className="physics-copy">
                Counterfeit signals hold C/N0 unusually high and uniform while injecting receiver
                clock-bias jumps of 500 ns or more. Cross-checks against phone IMU velocity and
                GPS-to-Galileo position divergence isolate synthetic fixes.
              </p>
              <PhysicsTraceSvg kind="spoofing" theme={theme} />
            </div>

            <div className="physics-row">
              <div className="physics-row-head">
                <span className="physics-index">03</span>
                <h3 className="physics-name">Urban multipath</h3>
              </div>
              <p className="physics-copy">
                Parking garages, tunnels, and narrow streets attenuate satellite C/N0 without
                compressing the AGC stage or affecting neighboring vehicles. Filtering flat-AGC
                drops removes false alerts before they reach the operational picture.
              </p>
              <PhysicsTraceSvg kind="multipath" theme={theme} />
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Ruled Live Sector Index */}
      <section className="editorial-section">
        <div className="container">
          <div className="section-header">
            <h2 className="display section-title">Three active sectors</h2>
            <span className="section-meta">Select a sector to load its live picture</span>
          </div>

          <div className="ruled-list">
            {SCENARIO_LIST.map((sc) => {
              const isCurrent = state.scenario === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  className={`sector-row ${isCurrent ? 'current' : ''}`}
                  onClick={() => onOpenSector(sc.id)}
                >
                  <div>
                    <div className="sector-name">
                      <span>{sc.sectorTitle}</span>
                      {isCurrent && <span className="tag">Active</span>}
                    </div>
                    <div className="sector-coord">{sc.coordLabel}</div>
                  </div>
                  <div className="sector-desc">{sc.summary}</div>
                  <div className="sector-posture">
                    {isCurrent
                      ? `${state.stats.total_nodes} nodes · ${state.stats.active_emitters} emitters`
                      : sc.posture}
                  </div>
                  <div className="sector-arrow">
                    <span>Inspect</span>
                    <ArrowRight size={16} strokeWidth={1.5} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 4: Split Output & Hardware Integration */}
      <section className="editorial-section">
        <div className="container">
          <div className="split-grid">
            <div>
              <h2 className="display section-title">Built for existing fleets and ATAK</h2>
              <p className="split-copy">
                Commercial vessels, road hauliers, and border patrols already carry dual-frequency
                Android receivers along Europe&apos;s contested corridors. Nodes buffer measurements
                offline when cellular links drop and flush batches on reconnection without dedicated
                RF hardware.
              </p>
              <p className="split-copy">
                Every localized emitter exports directly as MIL-STD-2525 Cursor-on-Target XML for
                ATAK and WinTAK, alongside RFC-7946 GeoJSON and raw Google GNSSLogger ingestion.
              </p>

              <div className="link-row">
                <a
                  href="/method"
                  className="btn"
                  onClick={(e) => handleLink(e, '/method')}
                >
                  <span>Read the method</span>
                </a>
                <a
                  href="/sensor"
                  className="btn"
                  onClick={(e) => handleLink(e, '/sensor')}
                >
                  <span>Open field sensor</span>
                </a>
                <a
                  href={getAllCotUrl()}
                  download={`jammap-${state.scenario}.cot`}
                  className="btn btn-primary"
                >
                  <Download size={16} strokeWidth={1.5} />
                  <span>Download live .cot</span>
                </a>
              </div>
            </div>

            <div className="specimen-card">
              <div className="specimen-header">
                <span>GET /api/cot · MIL-STD-2525 XML</span>
                <span>{SCENARIOS[state.scenario]?.sectorTitle}</span>
              </div>
              <pre className="specimen-pre">
                {cotLoading ? 'Loading live Cursor-on-Target feed...' : cotExcerpt}
              </pre>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="site-footer">
        <div className="container">
          <p className="display footer-wordmark" aria-hidden="true">
            Jammap
          </p>

          <div className="footer-columns">
            <div>
              <h3 className="footer-col-title">Instrument</h3>
              <ul className="footer-links">
                <li>
                  <a href="/live" onClick={(e) => handleLink(e, '/live')}>
                    Live map
                  </a>
                </li>
                <li>
                  <a href="/method" onClick={(e) => handleLink(e, '/method')}>
                    Method and physics
                  </a>
                </li>
                <li>
                  <a href="/sensor" onClick={(e) => handleLink(e, '/sensor')}>
                    Field sensor PWA
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="footer-col-title">Exports</h3>
              <ul className="footer-links">
                <li>
                  <a href="/api/cot" target="_blank" rel="noreferrer">
                    ATAK Cursor-on-Target XML
                  </a>
                </li>
                <li>
                  <a href="/api/geojson" target="_blank" rel="noreferrer">
                    RFC-7946 GeoJSON feed
                  </a>
                </li>
                <li>
                  <a href="/docs" target="_blank" rel="noreferrer">
                    OpenAPI schema
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="footer-col-title">Field collectors</h3>
              <ul className="footer-links">
                <li>Commercial maritime and ferries</li>
                <li>Cross-border road logistics</li>
                <li>Store-and-forward patrol nodes</li>
              </ul>
            </div>
          </div>

          <div className="footer-bottom">
            <span>European Defense Tech Hackathon Berlin 2026</span>
            <span>WGS84 · MIL-STD-2525 · Android GnssMeasurements</span>
          </div>
        </div>
      </footer>
    </main>
  );
};
