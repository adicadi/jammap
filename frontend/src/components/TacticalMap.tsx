import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Layers, X } from 'lucide-react';
import type {
  AircraftZone,
  Emitter,
  MapLayerVisibility,
  ScenarioName,
  SelectedEntity,
  SensorNode,
  ThreatType,
} from '../types';
import {
  CLASSIFICATION_COLOR,
  CLASSIFICATION_LABEL,
  SCENARIOS,
  THREAT_COLOR,
  formatCoord,
  formatDeviceType,
  formatDistance,
  formatPercent,
  formatSigned,
  isHardwareNode,
} from '../utils/tactical';

export interface FlyToRequest {
  lat: number;
  lon: number;
  zoom?: number;
  nonce: number;
}

interface TacticalMapProps {
  scenario: ScenarioName;
  nodes: SensorNode[];
  emitters: Emitter[];
  aircraftLayer: AircraftZone[];
  selected: SelectedEntity;
  injectMode: ThreatType | null;
  flyToRequest: FlyToRequest | null;
  onSelectNode: (nodeId: string) => void;
  onSelectEmitter: (emitterId: string) => void;
  onCancelInject: () => void;
  onMapInjectClick: (lat: number, lon: number) => void;
  onCenterChange: (center: { lat: number; lon: number; zoom: number }) => void;
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  scenario,
  nodes,
  emitters,
  aircraftLayer,
  selected,
  injectMode,
  flyToRequest,
  onSelectNode,
  onSelectEmitter,
  onCancelInject,
  onMapInjectClick,
  onCenterChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const darkTileRef = useRef<L.TileLayer | null>(null);
  const satTileRef = useRef<L.TileLayer | null>(null);
  const aircraftGroupRef = useRef<L.LayerGroup | null>(null);
  const emitterGroupRef = useRef<L.LayerGroup | null>(null);
  const nodeGroupRef = useRef<L.LayerGroup | null>(null);

  const injectModeRef = useRef<ThreatType | null>(injectMode);
  const onMapInjectClickRef = useRef(onMapInjectClick);
  const onCenterChangeRef = useRef(onCenterChange);
  const lastScenarioRef = useRef<ScenarioName | null>(null);

  injectModeRef.current = injectMode;
  onMapInjectClickRef.current = onMapInjectClick;
  onCenterChangeRef.current = onCenterChange;

  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [basemap, setBasemap] = useState<'dark' | 'satellite'>('dark');
  const [layers, setLayers] = useState<MapLayerVisibility>({
    nodes: true,
    emitters: true,
    aircraft: true,
  });

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initial = SCENARIOS[scenario] || SCENARIOS.baltic_kaliningrad;
    lastScenarioRef.current = scenario;

    const map = L.map(containerRef.current, {
      center: initial.center,
      zoom: initial.zoom,
      zoomControl: true,
      preferCanvas: true,
      worldCopyJump: true,
    });

    // Free, zero-API-key OpenStreetMap tiles styled with tactical obsidian CSS filter
    const darkTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      className: 'tactical-dark-tiles',
    });

    // Optional free Esri World Imagery satellite layer for coastal/tactical inspection
    const satTiles = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 18,
        className: 'tactical-sat-tiles',
      },
    );

    darkTiles.addTo(map);
    darkTileRef.current = darkTiles;
    satTileRef.current = satTiles;

    aircraftGroupRef.current = L.layerGroup().addTo(map);
    emitterGroupRef.current = L.layerGroup().addTo(map);
    nodeGroupRef.current = L.layerGroup().addTo(map);

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoords({ lat: e.latlng.lat, lon: e.latlng.lng });
    });

    map.on('mouseout', () => {
      setCursorCoords(null);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      onCenterChangeRef.current({ lat: c.lat, lon: c.lng, zoom: map.getZoom() });
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (injectModeRef.current) {
        onMapInjectClickRef.current(e.latlng.lat, e.latlng.lng);
      }
    });

    mapRef.current = map;
    onCenterChangeRef.current({
      lat: initial.center[0],
      lon: initial.center[1],
      zoom: initial.zoom,
    });

    return () => {
      map.remove();
      mapRef.current = null;
      darkTileRef.current = null;
      satTileRef.current = null;
      aircraftGroupRef.current = null;
      emitterGroupRef.current = null;
      nodeGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch basemap between Dark Tactical (OSM) and Satellite (Esri)
  useEffect(() => {
    const map = mapRef.current;
    const dark = darkTileRef.current;
    const sat = satTileRef.current;
    if (!map || !dark || !sat) return;
    if (basemap === 'dark') {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (!map.hasLayer(dark)) dark.addTo(map);
    } else {
      if (map.hasLayer(dark)) map.removeLayer(dark);
      if (!map.hasLayer(sat)) sat.addTo(map);
    }
  }, [basemap]);

  // Auto-flyTo when scenario changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lastScenarioRef.current === scenario) return;
    lastScenarioRef.current = scenario;
    const meta = SCENARIOS[scenario];
    if (meta) {
      map.flyTo(meta.center, meta.zoom, { duration: 1.1 });
    }
  }, [scenario]);

  // External flyTo request (e.g. clicking Emitter or Alert card)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest) return;
    const targetZoom = flyToRequest.zoom ?? Math.max(map.getZoom(), 10);
    map.flyTo([flyToRequest.lat, flyToRequest.lon], targetZoom, { duration: 0.9 });
  }, [flyToRequest]);

  // Render High-Altitude ADS-B Contrast Layer (GPSJam.org equivalent)
  useEffect(() => {
    const group = aircraftGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!layers.aircraft) return;

    aircraftLayer.forEach((zone) => {
      const circle = L.circle([zone.lat, zone.lon], {
        radius: zone.radius_m,
        color: '#b48a3e',
        weight: 1.5,
        dashArray: '8 6',
        opacity: 0.78,
        fillColor: '#64748b',
        fillOpacity: 0.12,
        interactive: true,
      });

      const nicPct = Math.round((zone.nic_degradation <= 1 ? zone.nic_degradation * 100 : zone.nic_degradation));
      circle.bindTooltip(
        `<div style="font-weight:700;color:#fcd34d;margin-bottom:2px;">Aircraft ADS-B Only (&gt;10,000 ft, 6h lag)</div>` +
          `<div style="color:#cbd5e1;">${zone.id} • NIC Degradation: ${nicPct}%</div>` +
          `<div style="color:#94a3b8;font-size:9.5px;margin-top:2px;">${zone.label}</div>`,
        {
          sticky: true,
          className: 'adsb-tooltip',
          direction: 'top',
        },
      );
      circle.addTo(group);

      // Subtle permanent center label marker
      const labelIcon = L.divIcon({
        className: '',
        html: `<div style="transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;font-family:var(--font-mono);font-size:9px;color:#cbd5e1;background:rgba(15,23,42,0.72);border:1px dashed rgba(180,138,62,0.7);padding:2px 6px;border-radius:3px;">ADS-B HIGH-ALT ONLY (&gt;10k ft, 6h lag)</div>`,
        iconSize: [0, 0],
      });
      L.marker([zone.lat, zone.lon], { icon: labelIcon, interactive: false }).addTo(group);
    });
  }, [aircraftLayer, layers.aircraft]);

  // Render Triangulated Emitters + CEP + Affected Zone
  useEffect(() => {
    const group = emitterGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!layers.emitters) return;

    emitters.forEach((em) => {
      const color = THREAT_COLOR[em.threat_type] || '#ff3b5c';
      const isSelected = selected?.kind === 'emitter' && selected.id === em.id;

      // Affected zone radius
      const affected = L.circle([em.estimated_lat, em.estimated_lon], {
        radius: Math.max(em.affected_radius_m, 250),
        color,
        weight: isSelected ? 1.8 : 1,
        dashArray: '4 6',
        opacity: isSelected ? 0.75 : 0.42,
        fillColor: color,
        fillOpacity: isSelected ? 0.13 : 0.07,
        interactive: false,
      });
      affected.addTo(group);

      // CEP uncertainty circle
      const cep = L.circle([em.estimated_lat, em.estimated_lon], {
        radius: Math.max(em.cep_radius_m, 120),
        color: isSelected ? '#00e5ff' : color,
        weight: isSelected ? 2.4 : 1.7,
        opacity: 0.9,
        fillColor: color,
        fillOpacity: 0.18,
      });
      cep.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (injectModeRef.current) {
          onMapInjectClickRef.current(e.latlng.lat, e.latlng.lng);
          return;
        }
        onSelectEmitter(em.id);
      });
      cep.addTo(group);

      // Pulsing target crosshair DivIcon
      const blindTag = !em.aircraft_visible
        ? `<span style="color:#ff94a7;margin-left:4px;">• ADS-B BLIND</span>`
        : '';
      const icon = L.divIcon({
        className: '',
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        html: `
          <div class="emitter-marker-wrap" style="color:${color};">
            <div class="emitter-pulse-ring"></div>
            <div class="emitter-core" style="${isSelected ? 'box-shadow:0 0 14px #00e5ff;border-color:#00e5ff;' : ''}">
              <div class="emitter-dot"></div>
            </div>
            <div class="emitter-tag">${em.id}${blindTag}</div>
          </div>
        `,
      });

      const marker = L.marker([em.estimated_lat, em.estimated_lon], {
        icon,
        zIndexOffset: 600,
      });

      marker.bindTooltip(
        `<div style="font-weight:700;color:${color};">${em.id} • ${em.threat_type.toUpperCase()}</div>` +
          `<div>${em.region_label}</div>` +
          `<div>CEP ±${formatDistance(em.cep_radius_m)} • ERP ${Math.round(em.estimated_erp_w)}W • ${em.corroborating_nodes} nodes</div>` +
          (!em.aircraft_visible
            ? `<div style="color:#ff94a7;font-weight:600;margin-top:2px;">GROUND EMITTER — INVISIBLE TO ADS-B</div>`
            : ''),
        {
          className: 'tactical-tooltip',
          direction: 'top',
          offset: [0, -18],
        },
      );

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (injectModeRef.current) {
          onMapInjectClickRef.current(e.latlng.lat, e.latlng.lng);
          return;
        }
        onSelectEmitter(em.id);
      });

      marker.addTo(group);
    });
  }, [emitters, layers.emitters, selected, onSelectEmitter]);

  // Render Sensor Nodes (Hardware vs Simulated)
  useEffect(() => {
    const group = nodeGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!layers.nodes) return;

    nodes.forEach((node) => {
      const color = CLASSIFICATION_COLOR[node.classification] || '#10b981';
      const isHw = isHardwareNode(node.device_type);
      const isSelected = selected?.kind === 'node' && selected.id === node.device_id;

      const agcLabel =
        node.agc_delta_db != null ? `${formatSigned(node.agc_delta_db)} dB` : 'N/A';
      const tooltipHtml =
        `<div style="display:flex;align-items:center;gap:6px;font-weight:700;">` +
        `<span style="color:${color};">${CLASSIFICATION_LABEL[node.classification]}</span>` +
        `<span>${node.device_id}</span>` +
        (isHw ? `<span style="color:#00e5ff;">[LIVE HW]</span>` : '') +
        `</div>` +
        `<div style="color:#94a3b8;font-size:10px;">${formatDeviceType(node.device_type)} • ${node.delivery_mode === 'store_forward' ? 'STORE-FWD' : 'LIVE'}</div>` +
        `<div style="margin-top:2px;">C/N0 ${node.mean_cn0_dbhz.toFixed(1)} dB-Hz • AGC ${agcLabel} • ${node.satellites_used} sats • ${formatPercent(node.confidence)}</div>`;

      if (isHw) {
        const icon = L.divIcon({
          className: '',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
          html: `
            <div class="hw-node-marker">
              <div class="hw-node-ring" style="${isSelected ? 'border-width:3px;box-shadow:0 0 14px #00e5ff;' : ''}"></div>
              <div class="hw-node-dot" style="background:${color};"></div>
            </div>
          `,
        });
        const marker = L.marker([node.lat, node.lon], {
          icon,
          zIndexOffset: 500,
        });
        marker.bindTooltip(tooltipHtml, {
          className: 'tactical-tooltip',
          direction: 'top',
          offset: [0, -12],
        });
        marker.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (injectModeRef.current) {
            onMapInjectClickRef.current(e.latlng.lat, e.latlng.lng);
            return;
          }
          onSelectNode(node.device_id);
        });
        marker.addTo(group);
      } else {
        const marker = L.circleMarker([node.lat, node.lon], {
          radius: isSelected ? 8 : node.classification === 'normal' ? 5 : 6.5,
          color: isSelected ? '#00e5ff' : '#070b12',
          weight: isSelected ? 2.5 : 1.4,
          fillColor: color,
          fillOpacity: node.classification === 'normal' ? 0.8 : 0.95,
        });
        marker.bindTooltip(tooltipHtml, {
          className: 'tactical-tooltip',
          direction: 'top',
          offset: [0, -6],
        });
        marker.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (injectModeRef.current) {
            onMapInjectClickRef.current(e.latlng.lat, e.latlng.lng);
            return;
          }
          onSelectNode(node.device_id);
        });
        marker.addTo(group);
      }
    });
  }, [nodes, layers.nodes, selected, onSelectNode]);

  return (
    <div className={`map-stage ${injectMode ? 'inject-crosshair' : ''}`}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

      {/* Top-Left Coordinate HUD & Active Map Injection Banner */}
      <div className="map-hud-topleft">
        <div className="coord-readout">
          <span style={{ color: 'var(--cyan)', fontWeight: 600 }}>
            {SCENARIOS[scenario]?.shortLabel || scenario.toUpperCase()}
          </span>
          <span style={{ color: 'var(--border-strong)' }}>|</span>
          <span>
            {cursorCoords
              ? `${formatCoord(cursorCoords.lat, 'lat')}  ${formatCoord(cursorCoords.lon, 'lon')}`
              : 'HOVER MAP FOR WGS84'}
          </span>
        </div>

        {injectMode && (
          <div className={`inject-banner ${injectMode}`}>
            <Crosshair size={14} />
            <span>
              CLICK ANYWHERE ON MAP TO DEPLOY {injectMode.toUpperCase()} WAVE
            </span>
            <button
              type="button"
              onClick={onCancelInject}
              style={{
                background: 'transparent',
                border: '1px solid currentColor',
                color: 'inherit',
                borderRadius: 3,
                padding: '2px 5px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                fontSize: 10,
                fontFamily: 'var(--font-mono)',
              }}
            >
              <X size={11} />
              ESC
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Tactical Layer Controls */}
      <div className="map-hud-topright">
        <div className="map-layer-panel">
          <div className="map-panel-title">
            <Layers size={11} color="#00e5ff" />
            <span>TACTICAL COP LAYERS</span>
          </div>

          <label className="layer-toggle-row">
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={layers.nodes}
                onChange={(e) => setLayers((prev) => ({ ...prev, nodes: e.target.checked }))}
              />
              <span>Sensor Nodes</span>
            </span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              {nodes.length}
            </span>
          </label>

          <label className="layer-toggle-row">
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={layers.emitters}
                onChange={(e) => setLayers((prev) => ({ ...prev, emitters: e.target.checked }))}
              />
              <span>Triangulated Emitters + CEP</span>
            </span>
            <span className="mono" style={{ fontSize: 10, color: '#ff6b84' }}>
              {emitters.length}
            </span>
          </label>

          <label
            className="layer-toggle-row"
            title="Shows high-altitude aircraft ADS-B zones (>10,000 ft, 6h lag) so ground-level emitters missed by GPSJam.org stand out"
          >
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={layers.aircraft}
                onChange={(e) => setLayers((prev) => ({ ...prev, aircraft: e.target.checked }))}
              />
              <span>GPSJam.org (High-Alt ADS-B)</span>
            </span>
            <span className="mono" style={{ fontSize: 10, color: '#fcd34d' }}>
              {aircraftLayer.length}
            </span>
          </label>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 4,
              marginTop: 7,
              paddingTop: 7,
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <button
              type="button"
              className={`scenario-pill ${basemap === 'dark' ? 'active' : ''}`}
              style={{ padding: '4px 6px', fontSize: 10, textAlign: 'center' }}
              onClick={() => setBasemap('dark')}
            >
              DARK MAP
            </button>
            <button
              type="button"
              className={`scenario-pill ${basemap === 'satellite' ? 'active' : ''}`}
              style={{ padding: '4px 6px', fontSize: 10, textAlign: 'center' }}
              onClick={() => setBasemap('satellite')}
            >
              SATELLITE
            </button>
          </div>
        </div>
      </div>

      {/* Bottom-Left Tactical Legend */}
      <div className="map-hud-bottomleft">
        <span className="legend-item">
          <span className="legend-dot" style={{ background: '#10b981' }} />
          NOMINAL
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: '#a855f7' }} />
          MULTIPATH (FILTERED)
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: '#ff3b5c' }} />
          JAMMING
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: '#ffb020' }} />
          SPOOFING
        </span>
        <span className="legend-item">
          <span
            className="legend-dot"
            style={{
              background: '#0e1522',
              border: '2px solid #00e5ff',
              width: 10,
              height: 10,
            }}
          />
          LIVE HARDWARE NODE
        </span>
        <span className="legend-item">
          <span
            style={{
              width: 14,
              height: 0,
              borderTop: '2px dashed #b48a3e',
              display: 'inline-block',
            }}
          />
          ADS-B HIGH-ALT
        </span>
      </div>
    </div>
  );
};
