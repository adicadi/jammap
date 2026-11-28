import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { DATA_PALETTE } from '../utils/tactical';
import type { AppRoute } from './SiteHeader';

interface MethodPageProps {
  onNavigate: (route: AppRoute) => void;
}

const PIPELINE_STEPS = [
  {
    num: '01',
    title: 'Read raw GnssMeasurements',
    body: 'Android 7+ chipsets expose carrier-to-noise density (C/N0), automatic gain control level (AGC), receiver clock bias, and per-constellation tracking counts across GPS, Galileo, GLONASS, and BeiDou.',
  },
  {
    num: '02',
    title: 'Separate RF interference from urban clutter',
    body: 'Each node compares live AGC against its own clear-sky baseline. When C/N0 drops below 26 dB-Hz while AGC remains near 0 dB, the epoch is marked urban multipath (tunnels, garages, street canyons) and excluded from threat alerts.',
  },
  {
    num: '03',
    title: 'Classify jamming versus spoofing',
    body: 'AGC compression at or below −3.5 dB combined with multi-constellation C/N0 collapse scores as barrage jamming. Elevated uniform C/N0 paired with clock-bias jumps of 500 ns or more, IMU velocity disagreement, or GPS/Galileo divergence scores as spoofing.',
  },
  {
    num: '04',
    title: 'Cluster spatially corroborating nodes',
    body: 'Active threat reports within an operational radius are grouped by threat class. Multi-node corroboration raises confidence and suppresses isolated receiver glitches.',
  },
  {
    num: '05',
    title: 'Estimate centroid, ERP, and Haversine CEP',
    body: 'Emitter coordinates are weighted by each node’s RF severity score. Circular error probable (CEP) and effective radiated power (ERP) are derived from spatial spread and path-loss attenuation across the corroborating cluster.',
  },
];

const RadioHorizonSvg: React.FC = () => {
  const p = DATA_PALETTE;
  return (
    <div className="instrument-plate">
      <svg
        viewBox="0 0 640 224"
        className="instrument-plate-svg"
        role="img"
        aria-label="Radio horizon cross-section showing why aircraft at 10,000 feet miss low-power ground jammers"
      >
        {/* Sky/atmosphere horizontal altitude lines */}
        <line x1="24" y1="48" x2="616" y2="48" stroke={p.line} strokeDasharray="4 4" strokeWidth="1" />
        <line x1="24" y1="162" x2="616" y2="162" stroke={p.line} strokeWidth="1" />

        {/* Subtle Earth curvature / terrain relief */}
        <path
          d="M 24 176 Q 220 156 380 166 T 616 184 L 616 206 L 24 206 Z"
          fill={p.fg}
          fillOpacity="0.05"
          stroke={p.lineStrong}
          strokeWidth="1"
        />

        {/* Terrain ridge blocking grazing path */}
        <path
          d="M 218 164 L 254 140 L 292 162"
          fill={p.chrome}
          stroke={p.lineStrong}
          strokeWidth="1.2"
        />

        {/* Ground emitter */}
        <circle cx="132" cy="164" r="4" fill={p.jamming} />
        <circle cx="132" cy="164" r="14" fill="none" stroke={p.jamming} strokeWidth="1.2" />
        <circle
          cx="132"
          cy="164"
          r="44"
          fill={p.jamming}
          fillOpacity="0.08"
          stroke={p.jamming}
          strokeDasharray="3 3"
          strokeWidth="1"
        />

        {/* Ground sensor nodes inside footprint */}
        <circle cx="96" cy="168" r="3.2" fill={p.accent} />
        <circle cx="164" cy="164" r="3.2" fill={p.accent} />
        <circle cx="192" cy="165" r="3.2" fill={p.accent} />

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
        <text x="32" y="36" fill={p.fgMuted} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Aircraft ADS-B layer (&gt;10,000 ft · 6h NIC aggregation)
        </text>
        <text x="512" y="51" fill={p.fgSecondary} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Missed at altitude
        </text>
        <text x="254" y="131" textAnchor="middle" fill={p.fgMuted} fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
          Terrain / low ERP horizon
        </text>
        <text x="132" y="196" textAnchor="middle" fill={p.jamming} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Ground emitter (5–50 W)
        </text>
        <text x="456" y="196" textAnchor="middle" fill={p.accent} fontSize="10" fontFamily="IBM Plex Mono, monospace">
          Ground nodes detect immediately at sea and road level
        </text>
      </svg>
      <div className="instrument-plate-cap">
        <span>Figure 01 · Line-of-sight geometry vs. terrestrial mesh</span>
        <span>Not to scale</span>
      </div>
    </div>
  );
};

export const MethodPage: React.FC<MethodPageProps> = ({ onNavigate }) => {
  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, target: AppRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(target);
  };

  return (
    <main id="main-content" className="page-shell">
      <section className="method-header-band">
        <div className="container">
          <div className="method-header-grid">
            <div>
              <h1 className="method-title">Method and RF physics</h1>
              <p className="method-lede">
                How Jammap classifies interference from Android receiver telemetry, localizes
                emitters without dedicated EW hardware, and bounds what crowdsourced geometry can
                and cannot claim.
              </p>
            </div>
            <div className="method-meta-box">
              <div className="method-meta-row">
                <span>GNSS bands</span>
                <span className="mono">L1 / E1 / G1 / B1</span>
              </div>
              <div className="method-meta-row">
                <span>Jamming gate</span>
                <span className="mono">AGC Δ ≤ −3.5 dB · C/N0 &lt; 26 dB-Hz</span>
              </div>
              <div className="method-meta-row">
                <span>Spoofing gate</span>
                <span className="mono">Clock jump ≥ 500 ns · IMU split</span>
              </div>
              <div className="method-meta-row">
                <span>Tactical export</span>
                <span className="mono">MIL-STD-2525 CoT · RFC-7946</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="container method-content">
        {/* Card 1: 5-step pipeline */}
        <section className="spec-card">
          <div className="spec-card-head">
            <div>
              <h2 className="spec-card-title">How an emitter is localized</h2>
              <p className="spec-card-sub">
                Five stages from raw Android GNSS measurements to a geolocated Cursor-on-Target
                report.
              </p>
            </div>
            <span className="mono spec-card-meta">5-stage pipeline</span>
          </div>

          <ol className="pipeline-grid">
            {PIPELINE_STEPS.map((step) => (
              <li key={step.num} className="pipeline-step-card">
                <span className="pipeline-step-num mono">{step.num}</span>
                <h3 className="pipeline-step-title">{step.title}</h3>
                <p className="pipeline-step-body">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Card 2: Aircraft blind spot */}
        <section className="spec-card">
          <div className="spec-card-head">
            <div>
              <h2 className="spec-card-title">Why aircraft maps miss ground jammers</h2>
              <p className="spec-card-sub">
                High-altitude ADS-B maps see wide strategic emitters well, but leave a persistent
                surface blind spot.
              </p>
            </div>
            <span className="mono spec-card-meta">Radio horizon geometry</span>
          </div>

          <div className="method-horizon-body">
            <div className="method-horizon-copy">
              <p>
                Public interference maps such as GPSJam rely on commercial aircraft broadcasting
                ADS-B Navigation Integrity Category (NIC) degradation above 10,000 feet, aggregated
                over 6-hour windows. Because free-space path loss scales with distance squared and
                directional or coastal jammers often radiate along low elevation angles, a 5 to 50 W
                tactical transmitter can deny maritime vessels, ferries, and ground logistics while
                remaining below the noise floor of overflying airliners.
              </p>
              <p>
                Jammap places the sensor layer at sea and road level, updating within seconds of
                live ingestion or upon burst sync from comms-denied patrol nodes.
              </p>
            </div>
            <RadioHorizonSvg />
          </div>
        </section>

        {/* Card 3: Limits worth knowing + Android hardware collector note */}
        <section className="spec-card">
          <div className="spec-card-head">
            <div>
              <h2 className="spec-card-title">Hardware constraints and limits worth knowing</h2>
              <p className="spec-card-sub">
                Operational, platform, and geometric constraints accounted for in the Jammap
                architecture.
              </p>
            </div>
            <span className="mono spec-card-meta">Honest bounds</span>
          </div>

          <div className="limits-grid">
            <div className="limit-card">
              <h3 className="limit-title">Android raw AGC vs. iOS CoreLocation</h3>
              <p className="limit-body">
                Full front-end AGC compression requires an Android 7+ native collector APK or raw
                Google Play <code className="mono">GNSSLogger</code> CSV upload. Apple CoreLocation
                and mobile browsers do not expose raw AGC, so browser and iOS PWA clients fall back
                to position, IMU velocity, and uploaded GNSSLogger traces.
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

        {/* Card 4: Standards and exports */}
        <section className="spec-card">
          <div className="spec-card-head">
            <div>
              <h2 className="spec-card-title">Standards and machine-readable exports</h2>
              <p className="spec-card-sub">
                Direct live feeds served by the Jammap backend for tactical situational awareness
                and GIS ingestion.
              </p>
            </div>
            <span className="mono spec-card-meta">Live endpoints</span>
          </div>

          <div className="spec-table-wrap">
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
