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
  CLASSIFICATION_LABEL,
  SCENARIOS,
  THREAT_LABEL,
  formatCoord,
  formatDeviceType,
  formatDistance,
  formatPercent,
  formatSigned,
  getClassificationColor,
  getDataPalette,
  getThreatColor,
  isHardwareNode,
  type ThemeMode,
} from '../utils/tactical';

export interface FlyToRequest {
  lat: number;
  lon: number;
  zoom?: number;
  nonce: number;
}

interface TacticalMapProps {
  theme: ThemeMode;
  scenario: ScenarioName;
  nodes: SensorNode[];
  emitters: Emitter[];
  aircraftLayer: AircraftZone[];
  selected: SelectedEntity;
  injectMode: ThreatType | null;
  adsbOnly: boolean;
  realOnly: boolean;
  flyToRequest: FlyToRequest | null;
  onToggleAdsbOnly: (adsbOnly: boolean) => void;
  onToggleRealOnly: (realOnly: boolean) => void;
  onSelectNode: (nodeId: string) => void;
  onSelectEmitter: (emitterId: string) => void;
  onCancelInject: () => void;
  onMapInjectClick: (lat: number, lon: number) => void;
  onCenterChange: (center: { lat: number; lon: number; zoom: number }) => void;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  theme,
  scenario,
  nodes,
  emitters,
  aircraftLayer,
  selected,
  injectMode,
  adsbOnly,
  realOnly,
  flyToRequest,
  onToggleAdsbOnly,
  onToggleRealOnly,
  onSelectNode,
  onSelectEmitter,
  onCancelInject,
  onMapInjectClick,
  onCenterChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const chartTileRef = useRef<L.TileLayer | null>(null);
  const satTileRef = useRef<L.TileLayer | null>(null);
  const aircraftGroupRef = useRef<L.LayerGroup | null>(null);
  const vectorGroupRef = useRef<L.LayerGroup | null>(null);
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
  const [basemap, setBasemap] = useState<'chart' | 'satellite'>('chart');
  const [layers, setLayers] = useState<MapLayerVisibility>({
    nodes: true,
    realOnly: false,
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

    const chartTiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      className: theme === 'night' ? 'map-tiles-night' : 'map-tiles-day',
    });

    const satTiles = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 18,
        className: 'map-tiles-sat',
      },
    );

    chartTiles.addTo(map);
    chartTileRef.current = chartTiles;
    satTileRef.current = satTiles;

    aircraftGroupRef.current = L.layerGroup().addTo(map);
    vectorGroupRef.current = L.layerGroup().addTo(map);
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
      chartTileRef.current = null;
      satTileRef.current = null;
      aircraftGroupRef.current = null;
      vectorGroupRef.current = null;
      emitterGroupRef.current = null;
      nodeGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update OSM tile filter class cleanly when Day/Night theme changes
  useEffect(() => {
    const chartLayer = chartTileRef.current;
    if (!chartLayer) return;
    const container = chartLayer.getContainer();
    if (!container) return;
    container.classList.remove('map-tiles-day', 'map-tiles-night');
    container.classList.add(theme === 'night' ? 'map-tiles-night' : 'map-tiles-day');
  }, [theme, basemap]);

  // Switch basemap between Chart (OSM) and Satellite (Esri)
  useEffect(() => {
    const map = mapRef.current;
    const chart = chartTileRef.current;
    const sat = satTileRef.current;
    if (!map || !chart || !sat) return;
    if (basemap === 'chart') {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (!map.hasLayer(chart)) chart.addTo(map);
    } else {
      if (map.hasLayer(chart)) map.removeLayer(chart);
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
      map.flyTo(meta.center, meta.zoom, { duration: 0.9 });
    }
  }, [scenario]);

  // External flyTo request
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToRequest) return;
    const targetZoom = flyToRequest.zoom ?? Math.max(map.getZoom(), 10);
    map.flyTo([flyToRequest.lat, flyToRequest.lon], targetZoom, { duration: 0.8 });
  }, [flyToRequest]);

  // Render High-Altitude ADS-B Contrast Zones
  useEffect(() => {
    const group = aircraftGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!layers.aircraft && !adsbOnly) return;

    const palette = getDataPalette(theme);

    aircraftLayer.forEach((zone) => {
      const circle = L.circle([zone.lat, zone.lon], {
        radius: zone.radius_m,
        color: palette.adsbStroke,
        weight: 1.25,
        dashArray: '6 5',
        opacity: 0.72,
        fillColor: palette.adsbFill,
        fillOpacity: 0.08,
        interactive: true,
      });

      const nicPct = Math.round(
        zone.nic_degradation <= 1 ? zone.nic_degradation * 100 : zone.nic_degradation,
      );
      circle.bindTooltip(
        `<div style="font-weight:500;margin-bottom:2px;">Aircraft ADS-B (&gt;10,000 ft, 6h lag)</div>` +
          `<div class="mono" style="font-size:11px;color:${palette.fgSecondary};">${zone.id} · NIC degradation ${nicPct}%</div>` +
          `<div style="font-size:11px;color:${palette.fgMuted};margin-top:2px;">${zone.label}</div>`,
        {
          sticky: true,
          className: 'chart-tooltip',
          direction: 'top',
        },
      );
      circle.addTo(group);

      const labelIcon = L.divIcon({
        className: '',
        html: `<div style="transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;font-family:var(--font-mono);font-size:10px;color:var(--fg-secondary);background:var(--surface);border:1px dashed var(--line-strong);padding:2px 6px;border-radius:4px;">Aircraft ADS-B (&gt;10,000 ft, 6h lag)</div>`,
        iconSize: [0, 0],
      });
      L.marker([zone.lat, zone.lon], { icon: labelIcon, interactive: false }).addTo(group);
    });
  }, [aircraftLayer, layers.aircraft, adsbOnly, theme]);

  // Render Triangulation Bearing Vectors for selected emitter
  useEffect(() => {
    const group = vectorGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || !layers.emitters || selected?.kind !== 'emitter') return;

    const em = emitters.find((e) => e.id === selected.id);
    if (!em) return;

    const palette = getDataPalette(theme);
    const color = getThreatColor(em.threat_type, theme);

    em.node_ids.forEach((nodeId) => {
      const node = nodes.find((n) => n.device_id === nodeId);
      if (!node) return;
      const distM = haversineMeters(em.estimated_lat, em.estimated_lon, node.lat, node.lon);
      const line = L.polyline(
        [
          [em.estimated_lat, em.estimated_lon],
          [node.lat, node.lon],
        ],
        {
          color,
          weight: 1.35,
          opacity: 0.78,
          dashArray: '4 4',
        },
      );
      line.bindTooltip(
        `<div style="font-weight:500;">Triangulation bearing · ${em.id} → ${node.device_id}</div>` +
          `<div class="mono" style="font-size:11px;color:${palette.fgSecondary};margin-top:2px;">Range ${formatDistance(distM)} · C/N0 ${node.mean_cn0_dbhz.toFixed(1)} dB-Hz${node.agc_delta_db != null ? ` · AGC ${formatSigned(node.agc_delta_db)} dB` : ''}</div>`,
        {
          sticky: true,
          className: 'chart-tooltip',
          direction: 'top',
        },
      );
      line.addTo(group);
    });
  }, [emitters, nodes, selected, layers.emitters, adsbOnly, theme]);

  // Render Triangulated Emitters + CEP + Affected Radius
  useEffect(() => {
    const group = emitterGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || !layers.emitters) return;

    const palette = getDataPalette(theme);

    emitters.forEach((em) => {
      const color = getThreatColor(em.threat_type, theme);
      const isSelected = selected?.kind === 'emitter' && selected.id === em.id;

      // Dashed affected area
      const affected = L.circle([em.estimated_lat, em.estimated_lon], {
        radius: Math.max(em.affected_radius_m, 250),
        color,
        weight: isSelected ? 1.5 : 1,
        dashArray: '4 5',
        opacity: isSelected ? 0.78 : 0.48,
        fillColor: color,
        fillOpacity: isSelected ? 0.1 : 0.05,
        interactive: false,
      });
      affected.addTo(group);

      // Solid CEP circle
      const cep = L.circle([em.estimated_lat, em.estimated_lon], {
        radius: Math.max(em.cep_radius_m, 120),
        color: isSelected ? palette.fg : color,
        weight: isSelected ? 2 : 1.5,
        opacity: 0.9,
        fillColor: color,
        fillOpacity: 0.14,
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

      // Crisp double-ring target reticle (no glow, no pulse)
      const blindTag = !em.aircraft_visible
        ? `<span style="color:${palette.jammingInk};margin-left:6px;">Missed by ADS-B</span>`
        : '';
      const icon = L.divIcon({
        className: '',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
        html: `
          <div class="emitter-reticle-wrap" style="color:${color};">
            <div class="emitter-reticle-outer" style="${isSelected ? `border-width:2px;border-color:${palette.fg};` : ''}">
              <div class="emitter-reticle-inner">
                <div class="emitter-reticle-core"></div>
              </div>
            </div>
            <div class="emitter-reticle-tag">${em.id}${blindTag}</div>
          </div>
        `,
      });

      const marker = L.marker([em.estimated_lat, em.estimated_lon], {
        icon,
        zIndexOffset: 600,
      });

      marker.bindTooltip(
        `<div style="font-weight:500;"><span style="color:${color};">${THREAT_LABEL[em.threat_type]}</span> · ${em.id}</div>` +
          `<div style="color:${palette.fgSecondary};margin-top:2px;">${em.region_label}</div>` +
          `<div class="mono" style="font-size:11px;margin-top:4px;">CEP ±${formatDistance(em.cep_radius_m)} · ERP ${Math.round(em.estimated_erp_w)} W · ${em.corroborating_nodes} nodes</div>` +
          (!em.aircraft_visible
            ? `<div style="color:${palette.jammingInk};font-size:11px;margin-top:2px;">Missed by aircraft ADS-B</div>`
            : ''),
        {
          className: 'chart-tooltip',
          direction: 'top',
          offset: [0, -16],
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
  }, [emitters, layers.emitters, adsbOnly, selected, onSelectEmitter, theme]);

  // Render Sensor Nodes
  useEffect(() => {
    const group = nodeGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || !layers.nodes) return;

    const palette = getDataPalette(theme);
    const activeEmitterNodeIds = new Set(
      selected?.kind === 'emitter'
        ? emitters.find((e) => e.id === selected.id)?.node_ids ?? []
        : [],
    );
    const visibleNodes = realOnly ? nodes.filter((n) => isHardwareNode(n)) : nodes;

    visibleNodes.forEach((node) => {
      const color = getClassificationColor(node.classification, theme);
      const isHw = isHardwareNode(node);
      const isSelected = selected?.kind === 'node' && selected.id === node.device_id;
      const isCorroborating = activeEmitterNodeIds.has(node.device_id);

      const agcLabel =
        node.agc_delta_db != null ? `${formatSigned(node.agc_delta_db)} dB` : 'N/A';
      const tooltipHtml =
        `<div style="display:flex;align-items:center;gap:8px;font-weight:500;">` +
        `<span style="color:${color};">${CLASSIFICATION_LABEL[node.classification]}</span>` +
        `<span class="mono" style="font-size:11px;">${node.device_id}</span>` +
        `<span class="mono" style="font-size:10px;color:${isHw ? palette.nominal : palette.fgMuted};">${isHw ? 'Real hardware' : 'Simulated'}</span>` +
        `</div>` +
        `<div style="color:${palette.fgMuted};font-size:11px;margin-top:2px;">${formatDeviceType(node.device_type)} · ${node.delivery_mode === 'store_forward' ? 'Store-and-forward' : 'Live'}</div>` +
        `<div class="mono" style="font-size:11px;margin-top:4px;">C/N0 ${node.mean_cn0_dbhz.toFixed(1)} dB-Hz · AGC ${agcLabel} · ${node.satellites_used} sats · ${formatPercent(node.confidence)}</div>`;

      if (isHw) {
        const icon = L.divIcon({
          className: '',
          iconSize: [20, 20],
          iconAnchor: [10, 10],
          html: `
            <div class="hw-node-marker">
              <div class="hw-node-ring" style="${isSelected ? `border-width:2px;border-color:${palette.jamming};` : ''}">
                <div class="hw-node-dot" style="background:${color};"></div>
              </div>
            </div>
          `,
        });
        const marker = L.marker([node.lat, node.lon], {
          icon,
          zIndexOffset: 500,
        });
        marker.bindTooltip(tooltipHtml, {
          className: 'chart-tooltip',
          direction: 'top',
          offset: [0, -10],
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
          radius: isSelected ? 7.5 : isCorroborating ? 6.5 : node.classification === 'normal' ? 4.5 : 5.5,
          color: isSelected || isCorroborating ? palette.fg : palette.surface,
          weight: isSelected ? 2 : isCorroborating ? 1.8 : 1.25,
          fillColor: color,
          fillOpacity: node.classification === 'normal' ? 0.85 : 0.96,
        });
        marker.bindTooltip(tooltipHtml, {
          className: 'chart-tooltip',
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
  }, [nodes, emitters, layers.nodes, realOnly, adsbOnly, selected, onSelectNode, theme]);

  const realHardwareCount = nodes.filter((n) => isHardwareNode(n)).length;
  const hiddenByAdsbCount = emitters.filter((e) => !e.aircraft_visible).length;
  const palette = getDataPalette(theme);

  return (
    <div className={`map-stage ${injectMode ? 'inject-crosshair' : ''}`}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

      {/* Top-Left Coordinate Readout, ADS-B Blink Comparator & Placement Banner */}
      <div className="map-hud-topleft">
        <div className="coord-readout">
          <span style={{ color: 'var(--fg)', fontWeight: 500 }}>
            {SCENARIOS[scenario]?.label || scenario}
          </span>
          <span style={{ color: 'var(--line-strong)' }}>·</span>
          <span>
            {cursorCoords
              ? `${formatCoord(cursorCoords.lat, 'lat')}  ${formatCoord(cursorCoords.lon, 'lon')}`
              : 'Move pointer for WGS84'}
          </span>
        </div>

        <div
          className="comparator-pill"
          role="group"
          aria-label="Compare Aircraft ADS-B against Jammap ground layer"
        >
          <button
            type="button"
            className={`comparator-btn ${adsbOnly ? 'active' : ''}`}
            onClick={() => onToggleAdsbOnly(true)}
          >
            Aircraft ADS-B only
          </button>
          <button
            type="button"
            className={`comparator-btn ${!adsbOnly ? 'active' : ''}`}
            onClick={() => onToggleAdsbOnly(false)}
          >
            Jammap ground layer
          </button>
          <span className="keycap" title="Press B to flip views">
            B
          </span>
        </div>

        {adsbOnly && (
          <div className="blindspot-banner">
            <span>
              {hiddenByAdsbCount > 0
                ? `${hiddenByAdsbCount} ground ${hiddenByAdsbCount === 1 ? 'emitter' : 'emitters'} invisible in ADS-B view`
                : 'Showing high-altitude aircraft ADS-B layer only (>10,000 ft)'}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ height: 24, padding: '0 8px' }}
              onClick={() => onToggleAdsbOnly(false)}
            >
              Reveal Jammap
            </button>
          </div>
        )}

        {injectMode && (
          <div className="inject-banner">
            <Crosshair size={16} strokeWidth={1.5} />
            <span>Click chart to place {injectMode} wave</span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 26, padding: '0 8px' }}
              onClick={onCancelInject}
            >
              <X size={14} strokeWidth={1.5} />
              <span className="keycap">Esc</span>
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Map Layer Panel */}
      <div className="map-hud-topright">
        <div className="map-layer-panel" data-tour="layers">
          <div className="map-panel-title">
            <Layers size={16} strokeWidth={1.5} className="icon-muted" />
            <span>Map layers</span>
          </div>

          <label className="layer-toggle-row">
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={layers.nodes}
                onChange={(e) => setLayers((prev) => ({ ...prev, nodes: e.target.checked }))}
              />
              <span>Sensor nodes</span>
            </span>
            <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
              {nodes.length}
            </span>
          </label>

          <label
            className="layer-toggle-row"
            title="Hide simulated fleet traffic and show only real paired phones or uploaded Android GNSSLogger traces (Shortcut: R)"
          >
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={realOnly}
                onChange={(e) => onToggleRealOnly(e.target.checked)}
              />
              <span>Real phones only</span>
            </span>
            <span
              className="mono"
              style={{
                fontSize: 12,
                color: realHardwareCount > 0 ? 'var(--nominal)' : 'var(--fg-muted)',
              }}
            >
              {realHardwareCount}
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
              <span>Emitters and CEP</span>
            </span>
            <span className="mono" style={{ fontSize: 12, color: 'var(--accent-ink)' }}>
              {emitters.length}
            </span>
          </label>

          <label
            className="layer-toggle-row"
            title="High-altitude aircraft ADS-B zones (>10,000 ft, 6h lag) shown for comparison"
          >
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={layers.aircraft}
                onChange={(e) => setLayers((prev) => ({ ...prev, aircraft: e.target.checked }))}
              />
              <span>Aircraft ADS-B (&gt;10k ft)</span>
            </span>
            <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
              {aircraftLayer.length}
            </span>
          </label>

          <div className="basemap-toggle">
            <button
              type="button"
              className={`segmented-btn ${basemap === 'chart' ? 'active' : ''}`}
              onClick={() => setBasemap('chart')}
            >
              Chart
            </button>
            <button
              type="button"
              className={`segmented-btn ${basemap === 'satellite' ? 'active' : ''}`}
              onClick={() => setBasemap('satellite')}
            >
              Satellite
            </button>
          </div>
        </div>
      </div>

      {/* Bottom-Left Chart Legend */}
      <div className="map-hud-bottomleft">
        <span className="legend-item">
          <span className="legend-dot" style={{ background: palette.nominal }} />
          <span>Nominal</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: palette.multipath }} />
          <span>Multipath</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: palette.jamming }} />
          <span>Jamming</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: palette.spoofing }} />
          <span>Spoofing</span>
        </span>
        <span className="legend-item">
          <span
            className="legend-dot"
            style={{
              background: 'var(--surface)',
              border: '1.5px solid var(--fg)',
              width: 10,
              height: 10,
            }}
          />
          <span>Real hardware</span>
        </span>
        <span className="legend-item">
          <span
            style={{
              width: 14,
              height: 0,
              borderTop: `1.5px dashed ${palette.adsbStroke}`,
              display: 'inline-block',
            }}
          />
          <span>Aircraft ADS-B</span>
        </span>
      </div>

      {/* Bottom-Right Instrument Keyboard Shortcuts */}
      <div className="map-hud-bottomright" aria-label="Keyboard shortcuts">
        <span className="kbd-legend-item">
          <span className="keycap">1–3</span>
          <span>Sector</span>
        </span>
        <span className="kbd-legend-item">
          <span className="keycap">B</span>
          <span>ADS-B flip</span>
        </span>
        <span className="kbd-legend-item">
          <span className="keycap">D</span>
          <span>Day/Night</span>
        </span>
        <span className="kbd-legend-item">
          <span className="keycap">R</span>
          <span>Real only</span>
        </span>
        <span className="kbd-legend-item">
          <span className="keycap">G</span>
          <span>Guide</span>
        </span>
      </div>
    </div>
  );
};
