import React, { Suspense, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Layers, X } from 'lucide-react';
import type {
  AircraftZone,
  Emitter,
  LiveAircraft,
  LoraRelayLink,
  MapLayerVisibility,
  ScenarioName,
  SelectedEntity,
  SensorNode,
  ThreatType,
} from '../types';
import {
  CLASSIFICATION_LABEL,
  DATA_PALETTE,
  SCENARIOS,
  THREAT_LABEL,
  formatCoord,
  formatDeviceType,
  formatDistance,
  formatPercent,
  formatSigned,
  getClassificationColor,
  getThreatColor,
  isHardwareNode,
} from '../utils/tactical';
import { AircraftIcon, renderAircraftSvgHtml } from '../utils/aircraftSvg';

const TacticalMap3D = React.lazy(() =>
  import('./TacticalMap3D').then((m) => ({ default: m.TacticalMap3D })),
);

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
  liveAircraft?: LiveAircraft[];
  loraRelays?: LoraRelayLink[];
  adsbSource?: string;
  liveAircraftTotal?: number;
  liveAircraftDegraded?: number;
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

function projectForward(
  lat: number,
  lon: number,
  trackDeg: number,
  speedKt: number | null,
  minutesAhead = 1.6,
): [number, number] {
  const spd = speedKt != null && speedKt > 40 ? speedKt : 380;
  const distM = Math.min(35000, Math.max(5000, spd * 0.514444 * (minutesAhead * 60)));
  const rad = (trackDeg * Math.PI) / 180;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dLat = (distM * Math.cos(rad)) / 111320;
  const dLon = (distM * Math.sin(rad)) / (111320 * cosLat);
  return [lat + dLat, lon + dLon];
}

export const TacticalMap: React.FC<TacticalMapProps> = ({
  scenario,
  nodes,
  emitters,
  aircraftLayer,
  liveAircraft = [],
  loraRelays = [],
  adsbSource = 'fallback',
  liveAircraftTotal = 0,
  liveAircraftDegraded = 0,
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
  const loraGroupRef = useRef<L.LayerGroup | null>(null);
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
  const [view3d, setView3d] = useState<boolean>(false);
  const [localFlyTo, setLocalFlyTo] = useState<FlyToRequest | null>(null);
  const initScenarioMeta = SCENARIOS[scenario] || SCENARIOS.baltic_kaliningrad;
  const lastCenterRef = useRef<{ lat: number; lon: number; zoom: number }>({
    lat: initScenarioMeta.center[0],
    lon: initScenarioMeta.center[1],
    zoom: initScenarioMeta.zoom,
  });
  const [layersOpen, setLayersOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 840 : true,
  );
  const [layers, setLayers] = useState<MapLayerVisibility>({
    nodes: true,
    realOnly: false,
    emitters: true,
    aircraft: true,
  });
  // Client-side rolling aircraft trail history so flight paths grow smoothly across polls
  const flightTrailsRef = useRef<Map<string, [number, number][]>>(new Map());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 't') {
        setView3d((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 840) {
        setLayersOpen(true);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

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
      className: 'map-tiles-dark',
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
    loraGroupRef.current = L.layerGroup().addTo(map);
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
      const nextCenter = { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
      lastCenterRef.current = nextCenter;
      onCenterChangeRef.current(nextCenter);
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
      loraGroupRef.current = null;
      vectorGroupRef.current = null;
      emitterGroupRef.current = null;
      nodeGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch basemap between dark monochrome OSM Chart and muted Satellite (Esri)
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

  // Render High-Altitude ADS-B Contrast Zones + Live Real-Time Aircraft (NIC / NACp)
  useEffect(() => {
    const group = aircraftGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!layers.aircraft && !adsbOnly) return;

    const palette = DATA_PALETTE;

    aircraftLayer.forEach((zone) => {
      const isLiveZone = zone.id.startsWith('LIVE-ADSB-');
      const circle = L.circle([zone.lat, zone.lon], {
        radius: zone.radius_m,
        color: isLiveZone ? palette.accent : palette.adsbStroke,
        weight: isLiveZone ? 1.5 : 1.25,
        dashArray: '6 5',
        opacity: isLiveZone ? 0.78 : 0.72,
        fillColor: isLiveZone ? palette.accent : palette.adsbFill,
        fillOpacity: isLiveZone ? 0.06 : 0.08,
        interactive: true,
      });

      const nicPct = Math.round(
        zone.nic_degradation <= 1 ? zone.nic_degradation * 100 : zone.nic_degradation,
      );
      const badgeTitle = isLiveZone
        ? `Live ADS-B NIC&lt;7 cluster (${adsbSource})`
        : 'Aircraft ADS-B (&gt;10,000 ft, 6h lag)';
      circle.bindTooltip(
        `<div style="font-weight:500;margin-bottom:2px;">${badgeTitle}</div>` +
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
        html: `<div style="transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;font-family:var(--font-mono);font-size:10px;color:${isLiveZone ? palette.accent : 'var(--fg-secondary)'};background:var(--chrome);border:1px dashed ${isLiveZone ? palette.accent : 'var(--line-strong)'};padding:2px 6px;border-radius:4px;">${badgeTitle}</div>`,
        iconSize: [0, 0],
      });
      L.marker([zone.lat, zone.lon], { icon: labelIcon, interactive: false }).addTo(group);
    });

    // Plot real-time commercial flights + live flight paths from adsb.lol / adsb.fi
    const trailsMap = flightTrailsRef.current;
    const seenHex = new Set<string>();

    liveAircraft.forEach((ac) => {
      seenHex.add(ac.hex);
      const heading = ac.track_deg != null && Number.isFinite(ac.track_deg) ? ac.track_deg : 0;
      const trailColor = ac.gps_degraded ? palette.accent : '#5ea9cf';

      // Merge backend wake/trail with client-accumulated real breadcrumbs
      let pts = trailsMap.get(ac.hex);
      if (!pts || pts.length === 0) {
        pts =
          ac.trail && ac.trail.length >= 2
            ? ac.trail.map((p) => [p[0], p[1]] as [number, number])
            : [[ac.lat, ac.lon]];
      } else {
        const last = pts[pts.length - 1];
        if (haversineMeters(last[0], last[1], ac.lat, ac.lon) >= 200) {
          pts = [...pts, [ac.lat, ac.lon] as [number, number]].slice(-24);
        }
      }
      trailsMap.set(ac.hex, pts);

      // 1) Solid trailing live airline flight path
      if (pts.length >= 2) {
        L.polyline(pts, {
          color: trailColor,
          weight: ac.gps_degraded ? 1.85 : 1.15,
          opacity: ac.gps_degraded ? 0.85 : 0.44,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
      }

      // 2) Short dashed projected forward heading vector
      if (ac.track_deg != null && Number.isFinite(ac.track_deg)) {
        const ahead = projectForward(ac.lat, ac.lon, ac.track_deg, ac.ground_speed_kt, 1.8);
        L.polyline(
          [
            [ac.lat, ac.lon],
            ahead,
          ],
          {
            color: trailColor,
            weight: ac.gps_degraded ? 1.25 : 0.9,
            dashArray: '3 4',
            opacity: ac.gps_degraded ? 0.58 : 0.28,
            interactive: false,
          },
        ).addTo(group);
      }

      // 3) Proper commercial airliner SVG silhouette oriented along true heading
      const planeColor = ac.gps_degraded ? palette.accent : '#38bdf8';
      const size = ac.gps_degraded ? 22 : 18;
      const icon = L.divIcon({
        className: '',
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        html: renderAircraftSvgHtml({
          size,
          headingDeg: heading,
          color: planeColor,
          opacity: ac.gps_degraded ? 0.98 : 0.86,
        }),
      });

      const marker = L.marker([ac.lat, ac.lon], {
        icon,
        zIndexOffset: ac.gps_degraded ? 420 : 180,
      });

      const altStr = ac.altitude_ft != null ? `${ac.altitude_ft.toLocaleString()} ft` : 'Alt N/A';
      const spdStr = ac.ground_speed_kt != null ? `${Math.round(ac.ground_speed_kt)} kt` : '';
      const nicStr = ac.nic != null ? `NIC ${ac.nic}` : 'NIC N/A';
      const nacStr = ac.nac_p != null ? `NACp ${ac.nac_p}` : '';
      const statusHtml = ac.gps_degraded
        ? `<span style="color:${palette.accent};font-weight:500;">GPS DEGRADED</span>`
        : `<span style="color:${palette.nominal};">Nominal GNSS</span>`;

      marker.bindTooltip(
        `<div style="display:flex;align-items:center;gap:8px;font-weight:500;">` +
          `<span class="mono">${ac.callsign}</span>` +
          `<span class="mono" style="font-size:10px;color:${palette.fgMuted};">LIVE ADS-B · ${ac.source}</span>` +
          `</div>` +
          `<div class="mono" style="font-size:11px;margin-top:3px;">${statusHtml} · ${nicStr}${nacStr ? ` · ${nacStr}` : ''}</div>` +
          `<div class="mono" style="font-size:11px;color:${palette.fgSecondary};margin-top:2px;">${altStr}${spdStr ? ` · ${spdStr}` : ''} · ICAO ${ac.hex}</div>`,
        {
          className: 'chart-tooltip',
          direction: 'top',
          offset: [0, -10],
        },
      );
      marker.addTo(group);
    });

    // Prune trails for aircraft that left the sector
    if (trailsMap.size > 150) {
      for (const k of trailsMap.keys()) {
        if (!seenHex.has(k)) trailsMap.delete(k);
      }
    }
  }, [aircraftLayer, liveAircraft, adsbSource, layers.aircraft, adsbOnly, view3d]);

  // Render EU868 LoRa Mesh Multi-Hop Relay Paths
  useEffect(() => {
    const group = loraGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || loraRelays.length === 0) return;

    const palette = DATA_PALETTE;
    loraRelays.forEach((relay) => {
      if (!relay.path || relay.path.length < 2) return;
      const line = L.polyline(relay.path, {
        color: '#2dd4bf',
        weight: 2.0,
        opacity: 0.88,
        dashArray: '6 4',
      });
      line.bindTooltip(
        `<div style="font-weight:500;color:#2dd4bf;">LoRa EU868 Mesh · ${relay.frequency_mhz} MHz SF${relay.spreading_factor}</div>` +
          `<div class="mono" style="font-size:11px;margin-top:2px;">${relay.device_id} → ${relay.gateway_id} (${relay.hop_count} hops · ${relay.payload_bytes} B)</div>` +
          `<div class="mono" style="font-size:10px;color:${palette.fgSecondary};margin-top:2px;">RSSI ${relay.rssi_dbm} dBm · SNR ${relay.snr_db} dB · CRC16 OK</div>` +
          `<div class="mono" style="font-size:10px;color:${palette.fgMuted};margin-top:2px;">HEX ${relay.payload_hex.slice(0, 24)}…</div>`,
        { sticky: true, className: 'chart-tooltip', direction: 'top' },
      );
      line.addTo(group);

      // Intermediate relay hop markers + gateway marker
      relay.path.slice(1).forEach((pt, idx) => {
        const isGateway = idx === relay.path.length - 2;
        const icon = L.divIcon({
          className: '',
          iconSize: [14, 14],
          iconAnchor: [7, 7],
          html: isGateway
            ? `<div style="position:relative;"><div style="width:12px;height:12px;background:#090b0e;border:2px solid #2dd4bf;transform:rotate(45deg);"></div><div style="position:absolute;left:16px;top:-4px;white-space:nowrap;font-family:var(--font-mono);font-size:10px;color:#2dd4bf;background:rgba(9,11,14,0.9);border:1px solid rgba(45,212,191,0.45);padding:1px 5px;border-radius:4px;">${relay.gateway_id} · ${relay.payload_bytes}B</div></div>`
            : `<div style="width:9px;height:9px;background:#090b0e;border:1.5px solid #2dd4bf;border-radius:50%;"></div>`,
        });
        L.marker(pt, { icon, interactive: false, zIndexOffset: 460 }).addTo(group);
      });
    });
  }, [loraRelays, adsbOnly]);

  // Render Triangulation Bearing Vectors for selected emitter
  useEffect(() => {
    const group = vectorGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || !layers.emitters || selected?.kind !== 'emitter') return;

    const em = emitters.find((e) => e.id === selected.id);
    if (!em) return;

    const palette = DATA_PALETTE;
    const color = getThreatColor(em.threat_type);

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
          opacity: 0.8,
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
  }, [emitters, nodes, selected, layers.emitters, adsbOnly]);

  // Render Triangulated Emitters + CEP + Affected Radius
  useEffect(() => {
    const group = emitterGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || !layers.emitters) return;

    const palette = DATA_PALETTE;

    emitters.forEach((em) => {
      const color = getThreatColor(em.threat_type);
      const isSelected = selected?.kind === 'emitter' && selected.id === em.id;

      // Dashed affected area
      const affected = L.circle([em.estimated_lat, em.estimated_lon], {
        radius: Math.max(em.affected_radius_m, 250),
        color,
        weight: isSelected ? 1.5 : 1,
        dashArray: '4 5',
        opacity: isSelected ? 0.8 : 0.5,
        fillColor: color,
        fillOpacity: isSelected ? 0.1 : 0.05,
        interactive: false,
      });
      affected.addTo(group);

      // Solid CEP circle
      const cep = L.circle([em.estimated_lat, em.estimated_lon], {
        radius: Math.max(em.cep_radius_m, 120),
        color: isSelected ? palette.accent : color,
        weight: isSelected ? 2 : 1.5,
        opacity: 0.92,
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
        ? `<span style="color:${palette.accent};margin-left:6px;">Missed by ADS-B</span>`
        : '';
      const icon = L.divIcon({
        className: '',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
        html: `
          <div class="emitter-reticle-wrap" style="color:${color};">
            <div class="emitter-reticle-outer" style="${isSelected ? `border-width:2px;border-color:${palette.accent};` : ''}">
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
            ? `<div style="color:${palette.accent};font-size:11px;margin-top:2px;">Missed by aircraft ADS-B</div>`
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
  }, [emitters, layers.emitters, adsbOnly, selected, onSelectEmitter]);

  // Render Sensor Nodes
  useEffect(() => {
    const group = nodeGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (adsbOnly || (!layers.nodes && !realOnly)) return;

    const palette = DATA_PALETTE;
    const activeEmitterNodeIds = new Set(
      selected?.kind === 'emitter'
        ? emitters.find((e) => e.id === selected.id)?.node_ids ?? []
        : [],
    );
    const visibleNodes = realOnly ? nodes.filter((n) => isHardwareNode(n)) : nodes;

    visibleNodes.forEach((node) => {
      const color = getClassificationColor(node.classification);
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
        `<div style="color:${palette.fgMuted};font-size:11px;margin-top:2px;">${formatDeviceType(node.device_type)} · ${node.delivery_mode === 'lora_mesh' ? 'LoRa 868 MHz mesh' : node.delivery_mode === 'store_forward' ? 'Store-and-forward' : 'Live'}</div>` +
        `<div class="mono" style="font-size:11px;margin-top:4px;">C/N0 ${node.mean_cn0_dbhz.toFixed(1)} dB-Hz · AGC ${agcLabel} · ${node.satellites_used} sats · ${formatPercent(node.confidence)}</div>`;

      if (isHw) {
        const icon = L.divIcon({
          className: '',
          iconSize: [20, 20],
          iconAnchor: [10, 10],
          html: `
            <div class="hw-node-marker">
              <div class="hw-node-ring" style="${isSelected ? `border-width:2px;border-color:${palette.accent};` : ''}">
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
          color: isSelected ? palette.accent : isCorroborating ? palette.fg : palette.chrome,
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
  }, [nodes, emitters, layers.nodes, realOnly, adsbOnly, selected, onSelectNode]);

  const realHardwareNodes = nodes.filter((n) => isHardwareNode(n));
  const realHardwareCount = realHardwareNodes.length;
  const hiddenByAdsbCount = emitters.filter((e) => !e.aircraft_visible).length;
  const palette = DATA_PALETTE;

  // When switching back from 3D WebGL to 2D Leaflet, sync view and invalidate tile layout
  useEffect(() => {
    if (view3d) return;
    const map = mapRef.current;
    if (!map) return;
    const c = lastCenterRef.current;
    map.invalidateSize();
    map.setView([c.lat, c.lon], c.zoom, { animate: false });
  }, [view3d]);

  const effectiveFlyTo =
    localFlyTo && (!flyToRequest || localFlyTo.nonce >= flyToRequest.nonce)
      ? localFlyTo
      : flyToRequest;

  const flyToRealHardware = () => {
    if (realHardwareNodes.length === 0) return;
    if (view3d) {
      const target = realHardwareNodes[0];
      setLocalFlyTo({ lat: target.lat, lon: target.lon, zoom: 14, nonce: Date.now() });
      return;
    }
    const map = mapRef.current;
    if (!map) return;
    if (realHardwareNodes.length === 1) {
      map.flyTo([realHardwareNodes[0].lat, realHardwareNodes[0].lon], 14, { duration: 0.7 });
      return;
    }
    const bounds = L.latLngBounds(realHardwareNodes.map((n) => [n.lat, n.lon] as [number, number]));
    map.fitBounds(bounds.pad(0.35), { maxZoom: 15, animate: true });
  };

  return (
    <div className={`map-stage ${injectMode ? 'inject-crosshair' : ''} ${view3d ? 'stage-3d' : ''}`}>
      {/* 2D Tactical Map (Leaflet) */}
      <div
        className="map-viewport-2d"
        style={{ width: '100%', height: '100%', display: view3d ? 'none' : 'block' }}
      >
        <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* True GPU WebGL 3D Tactical Map (MapLibre GL: 3D domes, pitch/orbit, elevated airliners) */}
      {view3d && (
        <Suspense
          fallback={
            <div className="map3d-webgl-root" style={{ display: 'grid', placeItems: 'center', color: 'var(--fg-muted)' }}>
              <span className="mono" style={{ fontSize: 12 }}>Initializing 3D WebGL airspace...</span>
            </div>
          }
        >
          <TacticalMap3D
            scenario={scenario}
            initialCenter={lastCenterRef.current}
            basemap={basemap}
            layers={layers}
            nodes={nodes}
            emitters={emitters}
            aircraftLayer={aircraftLayer}
            liveAircraft={liveAircraft}
            loraRelays={loraRelays}
            adsbSource={adsbSource}
            selected={selected}
            injectMode={injectMode}
            adsbOnly={adsbOnly}
            realOnly={realOnly}
            flyToRequest={effectiveFlyTo}
            flightTrailsRef={flightTrailsRef}
            onSelectNode={onSelectNode}
            onSelectEmitter={onSelectEmitter}
            onMapInjectClick={onMapInjectClick}
            onCenterChange={(c) => {
              lastCenterRef.current = c;
              onCenterChangeRef.current(c);
            }}
            onCursorCoordsChange={setCursorCoords}
          />
        </Suspense>
      )}

      {/* Top-Left Coordinate Readout, ADS-B Comparator & Placement Banner */}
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

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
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
              <span className="cmp-desktop">Aircraft ADS-B only</span>
              <span className="cmp-mobile">ADS-B</span>
            </button>
            <button
              type="button"
              className={`comparator-btn ${!adsbOnly ? 'active' : ''}`}
              onClick={() => onToggleAdsbOnly(false)}
            >
              <span className="cmp-desktop">Jammap ground layer</span>
              <span className="cmp-mobile">Jammap</span>
            </button>
            <span className="keycap" title="Press B to flip views">
              B
            </span>
          </div>

          <div
            className="comparator-pill"
            role="group"
            aria-label="Switch between 2D Flat and WebGL 3D airspace view"
          >
            <button
              type="button"
              className={`comparator-btn ${!view3d ? 'active' : ''}`}
              onClick={() => setView3d(false)}
            >
              <span>2D</span>
            </button>
            <button
              type="button"
              className={`comparator-btn ${view3d ? 'active' : ''}`}
              onClick={() => setView3d(true)}
            >
              <span>3D</span>
            </button>
            <span className="keycap" title="Press T to toggle 3D WebGL view">
              T
            </span>
          </div>
        </div>

        {adsbOnly && (
          <div className="blindspot-banner">
            <span>
              {adsbSource !== 'fallback' && liveAircraftTotal > 0
                ? `Live ADS-B (${adsbSource}): ${liveAircraftTotal} flights (${liveAircraftDegraded} NIC<7)` +
                  (hiddenByAdsbCount > 0 ? ` · ${hiddenByAdsbCount} surface emitters hidden` : '')
                : hiddenByAdsbCount > 0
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
            <span>Click map to place {injectMode} wave</span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 28, padding: '0 8px' }}
              onClick={onCancelInject}
            >
              <X size={16} strokeWidth={1.5} />
              <span className="keycap">Esc</span>
            </button>
          </div>
        )}
      </div>

      {/* Top-Right Map Layer Panel (collapsible trigger on mobile) */}
      <div className="map-hud-topright" data-tour="layers">
        <button
          type="button"
          className={`btn layers-mobile-toggle ${layersOpen ? 'active' : ''}`}
          onClick={() => setLayersOpen((v) => !v)}
          aria-expanded={layersOpen}
          aria-label={layersOpen ? 'Close map layers' : 'Open map layers'}
        >
          <Layers size={16} strokeWidth={1.5} />
          <span>Layers</span>
        </button>

        {layersOpen && (
          <div className="map-layer-panel">
            <div className="map-panel-title">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Layers size={16} strokeWidth={1.5} className="icon-muted" />
                <span>Map layers</span>
              </span>
              <button
                type="button"
                className="btn btn-icon-only btn-sm layers-close-mobile"
                onClick={() => setLayersOpen(false)}
                aria-label="Close map layers"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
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
                onChange={(e) => {
                  const next = e.target.checked;
                  onToggleRealOnly(next);
                  if (next) {
                    setLayers((prev) => ({ ...prev, nodes: true, emitters: true }));
                    window.setTimeout(flyToRealHardware, 50);
                  }
                }}
              />
              <span>Real phones only</span>
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {realHardwareCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setLayers((prev) => ({ ...prev, nodes: true, emitters: true }));
                    flyToRealHardware();
                  }}
                  title="Center map on connected real phones"
                >
                  Locate
                </button>
              )}
              <span
                className="mono"
                style={{
                  fontSize: 12,
                  color: realHardwareCount > 0 ? 'var(--nominal)' : 'var(--fg-muted)',
                }}
              >
                {realHardwareCount}
              </span>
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
            <span className="mono" style={{ fontSize: 12, color: 'var(--accent)' }}>
              {emitters.length}
            </span>
          </label>

          <label
            className="layer-toggle-row"
            title={
              adsbSource !== 'fallback'
                ? `Real-time commercial flights from ${adsbSource} with live NIC/NACp GPS integrity`
                : 'High-altitude aircraft ADS-B zones (>10,000 ft) shown for comparison'
            }
          >
            <span className="layer-toggle-left">
              <input
                type="checkbox"
                className="layer-toggle-checkbox"
                checked={layers.aircraft}
                onChange={(e) => setLayers((prev) => ({ ...prev, aircraft: e.target.checked }))}
              />
              <span>{adsbSource !== 'fallback' ? 'Live ADS-B flights' : 'Aircraft ADS-B (>10k ft)'}</span>
            </span>
            <span
              className="mono"
              style={{
                fontSize: 12,
                color: liveAircraftDegraded > 0 ? 'var(--accent)' : 'var(--fg-muted)',
              }}
            >
              {adsbSource !== 'fallback' && liveAircraftTotal > 0
                ? `${liveAircraftTotal} (${liveAircraftDegraded}!)`
                : aircraftLayer.length}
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

          <div className="basemap-toggle" style={{ marginTop: 8 }} role="group" aria-label="Map projection view">
            <button
              type="button"
              className={`segmented-btn ${!view3d ? 'active' : ''}`}
              onClick={() => setView3d(false)}
              title="Top-down 2D tactical map (Shortcut: T)"
            >
              2D Flat
            </button>
            <button
              type="button"
              className={`segmented-btn ${view3d ? 'active' : ''}`}
              onClick={() => setView3d(true)}
              title="Interactive WebGL 3D airspace with volumetric RF domes and 3D airliners (Shortcut: T)"
            >
              3D View
            </button>
          </div>
        </div>
        )}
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
              background: 'var(--chrome)',
              border: '1.5px solid var(--fg)',
              width: 10,
              height: 10,
            }}
          />
          <span>Real hardware</span>
        </span>
        <span className="legend-item">
          <AircraftIcon size={14} color={palette.adsbStroke} headingDeg={45} />
          <span>Commercial ADS-B</span>
        </span>
        {loraRelays.length > 0 && (
          <span className="legend-item">
            <span
              style={{
                width: 14,
                height: 0,
                borderTop: '2px dashed #2dd4bf',
                display: 'inline-block',
              }}
            />
            <span>LoRa 868 MHz</span>
          </span>
        )}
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
          <span className="keycap">R</span>
          <span>Real only</span>
        </span>
        <span className="kbd-legend-item">
          <span className="keycap">T</span>
          <span>2D / 3D</span>
        </span>
        <span className="kbd-legend-item">
          <span className="keycap">G</span>
          <span>Guide</span>
        </span>
      </div>
    </div>
  );
};
