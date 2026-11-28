import React from 'react';
import type { SensorNode, TacticalStats } from '../types';
import { isHardwareNode } from '../utils/tactical';

interface KpiStripProps {
  stats: TacticalStats;
  nodes: SensorNode[];
  adsbSource?: string;
}

export const KpiStrip: React.FC<KpiStripProps> = ({ stats, nodes, adsbSource }) => {
  const hardwareCount = nodes.filter((n) => isHardwareNode(n)).length;
  const blindPct = Math.round(stats.aircraft_blindspot_pct);
  const liveFlights = stats.live_aircraft_total ?? 0;
  const degradedFlights = stats.live_aircraft_degraded ?? 0;
  const hasLiveAdsb = Boolean(adsbSource && adsbSource !== 'fallback' && liveFlights > 0);

  return (
    <section className="kpi-strip" aria-label="Sector telemetry summary" data-tour="kpi">
      <div className="kpi-cell">
        <div className="kpi-label">Active nodes</div>
        <div className="kpi-value-row">
          <span className="kpi-value">{stats.total_nodes}</span>
          <span className="kpi-sub">
            {hardwareCount > 0 ? `${hardwareCount} real hardware` : 'Simulated fleet'}
          </span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Jammed</div>
        <div className="kpi-value-row">
          <span className={`kpi-value ${stats.jammed_nodes > 0 ? 'jamming' : ''}`}>
            {stats.jammed_nodes}
          </span>
          <span className="kpi-sub">AGC and C/N0 drop</span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Spoofed</div>
        <div className="kpi-value-row">
          <span className={`kpi-value ${stats.spoofed_nodes > 0 ? 'accent' : ''}`}>
            {stats.spoofed_nodes}
          </span>
          <span className="kpi-sub">Clock or IMU split</span>
        </div>
      </div>

      <div
        className="kpi-cell"
        title="Urban canyons, garages, and tunnels filtered out via flat AGC baseline"
      >
        <div className="kpi-label">Multipath filtered</div>
        <div className="kpi-value-row">
          <span className="kpi-value">{stats.multipath_filtered}</span>
          <span className="kpi-sub">False positives blocked</span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Active emitters</div>
        <div className="kpi-value-row">
          <span className={`kpi-value ${stats.active_emitters > 0 ? 'accent' : ''}`}>
            {stats.active_emitters}
          </span>
          <span className="kpi-sub">Localized with CEP</span>
        </div>
      </div>

      <div className="kpi-cell">
        <div className="kpi-label">Store-and-forward</div>
        <div className="kpi-value-row">
          <span className="kpi-value">{stats.store_forward_packets}</span>
          <span className="kpi-sub">Offline burst packets</span>
        </div>
      </div>

      <div
        className="kpi-cell"
        title={
          hasLiveAdsb
            ? `Live ADS-B (${adsbSource}): ${degradedFlights} of ${liveFlights} flights reporting NIC < 7 or NACp < 8. Ground blindspot share: ${blindPct}%`
            : 'Share of localized ground emitters absent from high-altitude aircraft ADS-B coverage'
        }
      >
        <div className="kpi-label">
          {hasLiveAdsb ? `Live ADS-B (${adsbSource})` : 'Missed by ADS-B'}
        </div>
        <div className="kpi-value-row">
          <span className={`kpi-value ${degradedFlights > 0 || blindPct > 0 ? 'accent' : ''}`}>
            {hasLiveAdsb ? `${degradedFlights}/${liveFlights}` : `${blindPct}%`}
          </span>
          <span className="kpi-sub">
            {hasLiveAdsb ? `NIC<7 · ${blindPct}% surface blind` : 'Outside aircraft layer'}
          </span>
        </div>
      </div>
    </section>
  );
};
