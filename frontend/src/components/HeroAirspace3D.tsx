import React, { Suspense, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { MapLayerVisibility, TacticalState } from '../types';
import { SCENARIOS } from '../utils/tactical';

const TacticalMap3D = React.lazy(() =>
  import('./TacticalMap3D').then((m) => ({ default: m.TacticalMap3D })),
);

interface HeroAirspace3DProps {
  state: TacticalState;
  onOpenLive: () => void;
}

const DEFAULT_LAYERS: MapLayerVisibility = {
  nodes: true,
  realOnly: false,
  emitters: true,
  aircraft: true,
};

/**
 * Real live MapLibre GL 3D map embedded directly in the Homepage Hero.
 * Zero fake/hardcoded planes or domes — renders 100% live backend state
 * (real adsb.lol flights, real paired phones, and active sector emitters).
 */
export const HeroAirspace3D: React.FC<HeroAirspace3DProps> = ({ state, onOpenLive }) => {
  const [adsbOnly, setAdsbOnly] = useState<boolean>(false);
  const trailsRef = useRef<Map<string, [number, number][]>>(new Map());

  const scenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.baltic_kaliningrad;
  const liveFlights = state.stats.live_aircraft_total ?? 0;
  const degradedFlights = state.stats.live_aircraft_degraded ?? 0;
  const hasLiveAdsb = Boolean(state.adsb_source && state.adsb_source !== 'fallback' && liveFlights > 0);

  return (
    <div className="hero-3d-shell" aria-label="Live interactive 3D tactical map preview">
      <div className="console-topbar">
        <div className="console-topbar-left">
          <span className="link-dot live" />
          <span>Live 3D map · {scenarioMeta.sectorTitle}</span>
        </div>
        <span className="console-blindspot">
          {hasLiveAdsb
            ? `${degradedFlights}/${liveFlights} live ADS-B NIC<7`
            : `${Math.round(state.stats.aircraft_blindspot_pct)}% missed by ADS-B`}
        </span>
      </div>

      <div className="hero-3d-stage">
        <Suspense
          fallback={
            <div
              className="map3d-webgl-root"
              style={{ display: 'grid', placeItems: 'center', color: 'var(--fg-muted)' }}
            >
              <span className="mono" style={{ fontSize: 12 }}>
                Loading live 3D map...
              </span>
            </div>
          }
        >
          <TacticalMap3D
            scenario={state.scenario}
            initialCenter={{
              lat: scenarioMeta.center[0],
              lon: scenarioMeta.center[1],
              zoom: Math.max(5, scenarioMeta.zoom - 0.5),
            }}
            basemap="chart"
            layers={DEFAULT_LAYERS}
            nodes={state.nodes}
            emitters={state.emitters}
            aircraftLayer={state.aircraft_layer}
            liveAircraft={state.live_aircraft ?? []}
            loraRelays={state.lora_relays ?? []}
            adsbSource={state.adsb_source ?? 'fallback'}
            selected={null}
            injectMode={null}
            adsbOnly={adsbOnly}
            realOnly={false}
            flyToRequest={null}
            flightTrailsRef={trailsRef}
            compact
            onSelectNode={() => onOpenLive()}
            onSelectEmitter={() => onOpenLive()}
            onMapInjectClick={() => {}}
            onCenterChange={() => {}}
            onCursorCoordsChange={() => {}}
          />
        </Suspense>

        <div className="hero-3d-overlay-top">
          <div className="hero-3d-switcher" role="group" aria-label="Compare ADS-B vs dual-layer">
            <button
              type="button"
              className={`segmented-btn ${adsbOnly ? 'active' : ''}`}
              onClick={() => setAdsbOnly(true)}
            >
              Aircraft ADS-B only
            </button>
            <button
              type="button"
              className={`segmented-btn ${!adsbOnly ? 'active' : ''}`}
              onClick={() => setAdsbOnly(false)}
            >
              Jammap dual-layer
            </button>
          </div>

          <button type="button" className="btn btn-sm hero-3d-reset" onClick={onOpenLive}>
            <span>Full screen</span>
            <ArrowRight size={13} strokeWidth={1.5} />
          </button>
        </div>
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
    </div>
  );
};
