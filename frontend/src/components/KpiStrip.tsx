import React from 'react';
import type { SensorNode, TacticalStats } from '../types';
import { isHardwareNode } from '../utils/tactical';

interface KpiStripProps {
  stats: TacticalStats;
  nodes: SensorNode[];
}

export const KpiStrip: React.FC<KpiStripProps> = ({ stats, nodes }) => {
  const hardwareCount = nodes.filter((n) => isHardwareNode(n.device_type)).length;

  return (
    <section className="kpi-strip" aria-label="Tactical Telemetry Summary">
      <div className="kpi-cell">
        <div className="kpi-label">Total Nodes</div>
        <div className="kpi-value-row">
          <span className="kpi-value" style={{ color: 'var(--text-primary)' }}>
            {stats.total_nodes}
          </span>
          <span className="kpi-sub" style={{ color: hardwareCount > 0 ? 'var(--cyan)' : 'var(--text-muted)' }}>
            {hardwareCount > 0 ? `${hardwareCount} LIVE HW` : 'FLEET MESH'}
          </span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Jammed</div>
        <div className="kpi-value-row">
          <span
            className="kpi-value"
            style={{ color: stats.jammed_nodes > 0 ? 'var(--jamming)' : 'var(--text-secondary)' }}
          >
            {stats.jammed_nodes}
          </span>
          <span className="kpi-sub">AGC + C/N0 DROP</span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Spoofed</div>
        <div className="kpi-value-row">
          <span
            className="kpi-value"
            style={{ color: stats.spoofed_nodes > 0 ? 'var(--spoofing)' : 'var(--text-secondary)' }}
          >
            {stats.spoofed_nodes}
          </span>
          <span className="kpi-sub">IMU / CLK DIVERG.</span>
        </div>
      </div>

      <div className="kpi-cell" title="Urban canyons, garages, and tunnels filtered out via AGC physics">
        <div className="kpi-label">Multipath Filtered</div>
        <div className="kpi-value-row">
          <span className="kpi-value" style={{ color: 'var(--multipath)' }}>
            {stats.multipath_filtered}
          </span>
          <span className="kpi-sub" style={{ color: '#c78aff' }}>
            False Positives Blocked
          </span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Active Emitters</div>
        <div className="kpi-value-row">
          <span
            className="kpi-value"
            style={{ color: stats.active_emitters > 0 ? '#ff6b84' : 'var(--nominal)' }}
          >
            {stats.active_emitters}
          </span>
          <span className="kpi-sub">TRIANGULATED CEP</span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Store &amp; Forward</div>
        <div className="kpi-value-row">
          <span className="kpi-value" style={{ color: 'var(--cyan)' }}>
            {stats.store_forward_packets}
          </span>
          <span className="kpi-sub">COMMS-DENIED PKTS</span>
        </div>
      </div>

      <div
        className="kpi-cell"
        style={{
          background:
            stats.aircraft_blindspot_pct > 0
              ? 'linear-gradient(90deg, rgba(255,59,92,0.08), rgba(255,176,32,0.05))'
              : undefined,
        }}
        title="Percentage of terrestrial EW emitters invisible to high-altitude ADS-B / GPSJam.org coverage"
      >
        <div className="kpi-label">ADS-B Blind Spot</div>
        <div className="kpi-value-row">
          <span
            className="kpi-value"
            style={{
              color: stats.aircraft_blindspot_pct >= 40 ? 'var(--jamming)' : 'var(--spoofing)',
            }}
          >
            {Math.round(stats.aircraft_blindspot_pct)}%
          </span>
          <span className="kpi-sub" style={{ color: '#ff94a7' }}>
            MISSED BY AIRCRAFT
          </span>
        </div>
      </div>
    </section>
  );
};
