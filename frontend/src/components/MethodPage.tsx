import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { getDataPalette, type ThemeMode } from '../utils/tactical';
import type { AppRoute } from './SiteHeader';

interface MethodPageProps {
  theme: ThemeMode;
  onNavigate: (route: AppRoute) => void;
}

const RadioHorizonSvg: React.FC<{ theme: ThemeMode }> = ({ theme }) => {
  const p = getDataPalette(theme);
  return (
    <div className="instrument-plate" style={{ marginTop: 24 }}>
      <svg
        viewBox="0 0 640 220"
        className="instrument-plate-svg"
        role="img"
        aria-label="Radio horizon cross-section showing why aircraft at 10,000 feet miss low-power ground jammers"
      >
        {/* Sky/atmosphere horizontal altitude lines */}
        <line x1="24" y1="48" x2="616" y2="48" stroke={p.line} strokeDasharray="4 4" strokeWidth="1" />
        <line x1="24" y1="162" x2="616" y2="162" stroke={p.line} strokeWidth="1" />

        {/* Subtle Earth curvature / terrain relief */}
        <path
          d="M 24 176 Q 220 156 380 166 T 616 184 L 616 204 L 24 204 Z"
          fill={p.fg}
          fillOpacity="0.06"
          stroke={p.lineStrong}
          strokeWidth="1"
        />

        {/* Terrain ridge blocking grazing path */}
        <path
          d="M 218 164 L 254 140 L 292 162"
          fill={p.bg}
          stroke={p.lineStrong}
          strokeWidth="1.2"
        />

        {/* Ground emitter */}
        <circle cx="132" cy="164" r="4" fill={p.jamming} />
        <circle cx="132" cy="164" r="14" fill="none" stroke={p.jamming} strokeWidth="1" />
        <circle cx="132" cy="164" r="44" fill={p.jamming} fillOpacity="0.08" stroke={p.jamming} strokeDasharray="3 3" strokeWidth="1" />

        {/* Ground sensor nodes inside footprint */}
        <circle cx="96" cy="168" r="3" fill={p.fg} />
        <circle cx="164" cy="164" r="3" fill={p.fg} />
        <circle cx="192" cy="165" r="3" fill={p.fg} />

        {/* Grazing ray from emitter to high-altitude aircraft blocked/attenuated */}
        <line
          x1="132"
          y1="164"
          x2="486"
          y2="48"
          stroke={p.fgMuted}
          strokeWidth="1.2"
          strokeDasharray="5 4"
        />

        {/* Aircraft marker at 10,000+ ft */}
        <g transform="translate(486, 48)">
          <line x1="-10" y1="0" x2="10" y2="0" stroke={p.fg} strokeWidth="1.5" />
          <line x1="0" y1="-6" x2="0" y2="6" stroke={p.fg} strokeWidth="1.5" />
          <circle cx="0" cy="0" r="18" fill="none" stroke={p.adsbStroke} strokeDasharray="3 3" strokeWidth="1" />
        </g>

        {/* Labels */}
        <text x="32" y="38" fill={p.fgMuted} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Aircraft ADS-B layer (&gt;10,000 ft · 6h NIC aggregation)
        </text>
        <text x="512" y="51" fill={p.fgSecondary} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Missed at altitude
        </text>
        <text x="254" y="132" textAnchor="middle" fill={p.fgMuted} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
          Terrain / low ERP horizon
        </text>
        <text x="132" y="196" textAnchor="middle" fill={p.jammingInk} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Ground emitter (5–50 W)
        </text>
        <text x="480" y="196" textAnchor="middle" fill={p.fgMuted} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Ground nodes detect immediately at sea/road level
        </text>
      </svg>
      <div className="instrument-plate-cap">
        <span>Figure 01 · Line-of-sight geometry vs. terrestrial mesh</span>
        <span>Not to scale</span>
      </div>
    </div>
  );
};

export const MethodPage: React.FC<MethodPageProps> = ({ theme, onNavigate }) => {
  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, target: AppRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(target);
  };

  return (
    <main className="page-shell">
      <section className="method-hero">
        <div className="container">
          <h1 className="display method-title">Method and RF physics</h1>
          <p className="method-lede">
            How Jammap classifies interference from Android receiver telemetry, localizes emitters
            without dedicated EW hardware, and bounds what crowdsourced geometry can and cannot
            claim.
          </p>
        </div>
      </section>

      <div className="container">
        {/* Block 1: 5-step pipeline */}
        <section className="method-block">
          <div>
            <h2 className="method-block-title">How an emitter is localized</h2>
            <p className="method-block-note">
              Five steps from raw GNSS receiver output to a geolocated Cursor-on-Target report.
            </p>
          </div>

          <ol className="step-list">
            <li className="step-item">
              <span className="step-num">01</span>
              <div>
                <h3 className="step-heading">Read raw GnssMeasurements</h3>
                <p className="step-body">
                  Android 7+ chipsets expose carrier-to-noise density (C/N0), automatic gain
                  control level (AGC), receiver clock bias, and per-constellation tracking counts
                  across GPS, Galileo, GLONASS, and BeiDou.
                </p>
              </div>
            </li>

            <li className="step-item">
              <span className="step-num">02</span>
              <div>
                <h3 className="step-heading">Separate RF interference from urban clutter</h3>
                <p className="step-body">
                  Each node compares live AGC against its own clear-sky baseline. When C/N0 drops
                  below 26 dB-Hz while AGC remains near 0 dB, the epoch is marked urban multipath
                  (tunnels, garages, street canyons) and excluded from threat alerts.
                </p>
              </div>
            </li>

            <li className="step-item">
              <span className="step-num">03</span>
              <div>
                <h3 className="step-heading">Classify jamming versus spoofing</h3>
                <p className="step-body">
                  AGC compression at or below −3.5 dB combined with multi-constellation C/N0
                  collapse scores as barrage jamming. Elevated uniform C/N0 paired with clock-bias
                  jumps of 500 ns or more, IMU velocity disagreement, or GPS/Galileo divergence
                  scores as spoofing.
                </p>
              </div>
            </li>

            <li className="step-item">
              <span className="step-num">04</span>
              <div>
                <h3 className="step-heading">Cluster spatially corroborating nodes</h3>
                <p className="step-body">
                  Active threat reports within an operational radius are grouped by threat class.
                  Multi-node corroboration raises confidence and suppresses isolated receiver
                  glitches.
                </p>
              </div>
            </li>

            <li className="step-item">
              <span className="step-num">05</span>
              <div>
                <h3 className="step-heading">Estimate centroid, ERP, and Haversine CEP</h3>
                <p className="step-body">
                  Emitter coordinates are weighted by each node&apos;s RF severity score. Circular
                  error probable (CEP) and effective radiated power (ERP) are derived from spatial
                  spread and path-loss attenuation across the corroborating cluster.
                </p>
              </div>
            </li>
          </ol>
        </section>

        {/* Block 2: Aircraft blind spot */}
        <section className="method-block">
          <div>
            <h2 className="method-block-title">Why aircraft maps miss ground jammers</h2>
            <p className="method-block-note">
              High-altitude ADS-B maps see wide strategic emitters well, but leave a persistent
              surface blind spot.
            </p>
          </div>

          <div>
            <p className="step-body" style={{ fontSize: 15 }}>
              Public interference maps such as GPSJam rely on commercial aircraft broadcasting
              ADS-B Navigation Integrity Category (NIC) degradation above 10,000 feet, aggregated
              over 6-hour windows. Because free-space path loss scales with distance squared and
              directional or coastal jammers often radiate along low elevation angles, a 5 to 50 W
              tactical transmitter can deny maritime vessels, ferries, and ground logistics while
              remaining below the noise floor of overflying airliners.
            </p>
            <p className="step-body" style={{ fontSize: 15, marginTop: 12 }}>
              Jammap places the sensor layer at sea and road level, updating within seconds of live
              ingestion or upon burst sync from comms-denied patrol nodes.
            </p>
            <RadioHorizonSvg theme={theme} />
          </div>
        </section>

        {/* Block 3: Limits worth knowing */}
        <section className="method-block">
          <div>
            <h2 className="method-block-title">Limits worth knowing</h2>
            <p className="method-block-note">
              Operational and hardware constraints accounted for in the architecture.
            </p>
          </div>

          <div className="limits-grid">
            <div className="limit-card">
              <h3 className="limit-title">iOS does not expose raw AGC</h3>
              <p className="limit-body">
                Apple CoreLocation restricts raw GNSS measurements and front-end AGC access. Browser
                and iOS PWA clients fall back to position, IMU velocity, and GNSSLogger CSV upload
                rather than live AGC compression.
              </p>
            </div>

            <div className="limit-card">
              <h3 className="limit-title">Single-node fallback precision</h3>
              <p className="limit-body">
                When only one collector reports jamming, triangulation cannot narrow bearing. The
                engine marks an enlarged uncertainty radius around the reporting node until a second
                receiver corroborates the signal.
              </p>
            </div>

            <div className="limit-card">
              <h3 className="limit-title">OPSEC and collector sourcing</h3>
              <p className="limit-body">
                Frontline personnel should never transmit from personal phones. Jammap is built for
                civilian maritime vessels, logistics fleets, border patrols, and military nodes
                operating in offline store-and-forward mode until safe egress.
              </p>
            </div>

            <div className="limit-card">
              <h3 className="limit-title">Geometry and GDOP</h3>
              <p className="limit-body">
                CEP tightens when collectors surround an emitter on multiple bearings. Linear
                corridors such as a single highway or coastline produce elongated uncertainty across
                the perpendicular axis.
              </p>
            </div>
          </div>
        </section>

        {/* Block 4: Standards and exports */}
        <section className="method-block" style={{ borderBottom: 'none' }}>
          <div>
            <h2 className="method-block-title">Standards and exports</h2>
            <p className="method-block-note">
              Direct machine-readable feeds served by the live backend.
            </p>
          </div>

          <div>
            <table className="standards-table">
              <tbody>
                <tr>
                  <td>ATAK Cursor-on-Target</td>
                  <td>
                    MIL-STD-2525 XML events using <code className="mono">a-h-G-E-X-J</code> for
                    jamming emitters and <code className="mono">a-h-G-E-X-S</code> for spoofing
                    emitters, including CEP and corroborating node metadata.
                  </td>
                  <td>
                    <a
                      href="/api/cot"
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm"
                    >
                      <span>/api/cot</span>
                      <ArrowUpRight size={16} strokeWidth={1.5} />
                    </a>
                  </td>
                </tr>

                <tr>
                  <td>RFC-7946 GeoJSON</td>
                  <td>
                    Combined FeatureCollection of sensor nodes, localized emitter centroids, and
                    high-altitude ADS-B contrast zones for QGIS or GIS pipelines.
                  </td>
                  <td>
                    <a
                      href="/api/geojson"
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm"
                    >
                      <span>/api/geojson</span>
                      <ArrowUpRight size={16} strokeWidth={1.5} />
                    </a>
                  </td>
                </tr>

                <tr>
                  <td>Android GNSSLogger CSV</td>
                  <td>
                    Direct upload and parsing of Google Android <code className="mono">GNSSLogger</code>{' '}
                    v2 and v3 raw logs extracting per-epoch C/N0, AGC, constellation counts, and
                    clock bias.
                  </td>
                  <td>
                    <a
                      href="/live"
                      className="btn btn-sm"
                      onClick={(e) => handleLink(e, '/live')}
                    >
                      <span>Upload in live map</span>
                    </a>
                  </td>
                </tr>

                <tr>
                  <td>REST and WebSocket API</td>
                  <td>
                    Interactive OpenAPI documentation covering telemetry ingest, offline batch sync,
                    and scenario control.
                  </td>
                  <td>
                    <a
                      href="/docs"
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-sm"
                    >
                      <span>/docs</span>
                      <ArrowUpRight size={16} strokeWidth={1.5} />
                    </a>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
};
