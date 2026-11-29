import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

maplibregl.setWorkerUrl(maplibreWorkerUrl);
import { Compass, Orbit, RotateCcw, RotateCw } from 'lucide-react';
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
  formatDistance,
  formatPercent,
  formatSigned,
  getClassificationColor,
  getThreatColor,
  isHardwareNode,
} from '../utils/tactical';
import { renderAircraftSvgHtml } from '../utils/aircraftSvg';
import type { FlyToRequest } from './TacticalMap';

interface TacticalMap3DProps {
  scenario: ScenarioName;
  initialCenter: { lat: number; lon: number; zoom: number };
  basemap: 'chart' | 'satellite';
  layers: MapLayerVisibility;
  nodes: SensorNode[];
  emitters: Emitter[];
  aircraftLayer: AircraftZone[];
  liveAircraft: LiveAircraft[];
  loraRelays?: LoraRelayLink[];
  adsbSource: string;
  selected: SelectedEntity;
  injectMode: ThreatType | null;
  adsbOnly: boolean;
  realOnly: boolean;
  flyToRequest: FlyToRequest | null;
  flightTrailsRef: React.MutableRefObject<Map<string, [number, number][]>>;
  compact?: boolean;
  onSelectNode: (nodeId: string) => void;
  onSelectEmitter: (emitterId: string) => void;
  onMapInjectClick: (lat: number, lon: number) => void;
  onCenterChange: (center: { lat: number; lon: number; zoom: number }) => void;
  onCursorCoordsChange: (coords: { lat: number; lon: number } | null) => void;
}

function makeCircleCoords(lat: number, lon: number, radiusM: number, steps = 40): number[][] {
  const coords: number[][] = [];
  const dLat = radiusM / 111320;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dLon = radiusM / (111320 * cosLat);
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    coords.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return coords;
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

function projectForwardLonLat(
  lat: number,
  lon: number,
  trackDeg: number,
  speedKt: number | null,
  minutesAhead = 1.8,
): [number, number] {
  const spd = speedKt != null && speedKt > 40 ? speedKt : 380;
  const distM = Math.min(35000, Math.max(5000, spd * 0.514444 * (minutesAhead * 60)));
  const rad = (trackDeg * Math.PI) / 180;
  const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
  const dLat = (distM * Math.cos(rad)) / 111320;
  const dLon = (distM * Math.sin(rad)) / (111320 * cosLat);
  return [lon + dLon, lat + dLat];
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export const TacticalMap3D: React.FC<TacticalMap3DProps> = ({
  scenario,
  initialCenter,
  basemap,
  layers,
  nodes,
  emitters,
  aircraftLayer,
  liveAircraft,
  loraRelays = [],
  selected,
  injectMode,
  adsbOnly,
  realOnly,
  flyToRequest,
  flightTrailsRef,
  compact = false,
  onSelectNode,
  onSelectEmitter,
  onMapInjectClick,
  onCenterChange,
  onCursorCoordsChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef<boolean>(false);
  const [mapReady, setMapReady] = useState<boolean>(false);
  const [autoOrbit, setAutoOrbit] = useState<boolean>(false);
  const [pitchState, setPitchState] = useState<number>(58);

  const aircraftMarkersRef = useRef<Array<{ marker: maplibregl.Marker; heading: number; svgWrap: HTMLElement }>>([]);
  const nodeMarkersRef = useRef<maplibregl.Marker[]>([]);
  const emitterMarkersRef = useRef<maplibregl.Marker[]>([]);
  const loraMarkersRef = useRef<maplibregl.Marker[]>([]);

  const injectModeRef = useRef(injectMode);
  const onMapInjectClickRef = useRef(onMapInjectClick);
  const onCenterChangeRef = useRef(onCenterChange);
  const onCursorCoordsChangeRef = useRef(onCursorCoordsChange);
  const onSelectEmitterRef = useRef(onSelectEmitter);
  const onSelectNodeRef = useRef(onSelectNode);
  const lastScenarioRef = useRef<ScenarioName>(scenario);

  injectModeRef.current = injectMode;
  onMapInjectClickRef.current = onMapInjectClick;
  onCenterChangeRef.current = onCenterChange;
  onCursorCoordsChangeRef.current = onCursorCoordsChange;
  onSelectEmitterRef.current = onSelectEmitter;
  onSelectNodeRef.current = onSelectNode;

  // Initialize MapLibre GL WebGL 3D map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: [initialCenter.lon, initialCenter.lat],
      // MapLibre zoom aligns ~1 zoom level below Leaflet for equivalent scale
      zoom: Math.max(3, initialCenter.zoom - 0.6),
      pitch: 58,
      bearing: -16,
      maxPitch: 75,
      scrollZoom: !compact,
      canvasContextAttributes: { antialias: true },
      attributionControl: false,
      style: {
        version: 8,
        sources: {
          'esri-dark-base': {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 16,
          },
          'esri-dark-labels': {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 16,
          },
          'esri-sat': {
            type: 'raster',
            tiles: [
              'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            ],
            tileSize: 256,
            maxzoom: 18,
          },
          'openfreemap-buildings': {
            type: 'vector',
            url: 'https://tiles.openfreemap.org/planet',
          },
          'adsb-zones': { type: 'geojson', data: EMPTY_FC },
          'flight-trails': { type: 'geojson', data: EMPTY_FC },
          'flight-ahead': { type: 'geojson', data: EMPTY_FC },
          'emitter-domes': { type: 'geojson', data: EMPTY_FC },
          'bearing-lines': { type: 'geojson', data: EMPTY_FC },
          'lora-relays': { type: 'geojson', data: EMPTY_FC },
        },
        layers: [
          {
            id: 'bg-obsidian',
            type: 'background',
            paint: { 'background-color': '#090b0e' },
          },
          {
            id: 'basemap-chart',
            type: 'raster',
            source: 'esri-dark-base',
            layout: { visibility: basemap === 'chart' ? 'visible' : 'none' },
            paint: {
              'raster-brightness-max': 0.85,
              'raster-contrast': 0.14,
            },
          },
          {
            id: 'basemap-chart-labels',
            type: 'raster',
            source: 'esri-dark-labels',
            layout: { visibility: basemap === 'chart' ? 'visible' : 'none' },
            paint: {
              'raster-opacity': 0.82,
            },
          },
          {
            id: 'basemap-sat',
            type: 'raster',
            source: 'esri-sat',
            layout: { visibility: basemap === 'satellite' ? 'visible' : 'none' },
            paint: {
              'raster-saturation': -0.35,
              'raster-brightness-max': 0.82,
            },
          },
          // Real 3D extruded city buildings (Berlin, Kaliningrad, Gdansk) via OpenFreeMap (zero API key)
          {
            id: 'city-3d-buildings',
            type: 'fill-extrusion',
            source: 'openfreemap-buildings',
            'source-layer': 'building',
            minzoom: 12,
            paint: {
              'fill-extrusion-color': '#1b232e',
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 14],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': 0.78,
            },
          },
          // High-altitude ADS-B corridor polygons
          {
            id: 'adsb-zones-fill',
            type: 'fill',
            source: 'adsb-zones',
            paint: {
              'fill-color': ['get', 'color'],
              'fill-opacity': 0.09,
            },
          },
          {
            id: 'adsb-zones-line',
            type: 'line',
            source: 'adsb-zones',
            paint: {
              'line-color': ['get', 'color'],
              'line-width': 1.5,
              'line-dasharray': [4, 4],
              'line-opacity': 0.78,
            },
          },
          // Live airline flight trails + forward vectors
          {
            id: 'flight-trails-line',
            type: 'line',
            source: 'flight-trails',
            paint: {
              'line-color': ['get', 'color'],
              'line-width': ['get', 'width'],
              'line-opacity': ['get', 'opacity'],
            },
          },
          {
            id: 'flight-ahead-line',
            type: 'line',
            source: 'flight-ahead',
            paint: {
              'line-color': ['get', 'color'],
              'line-width': 1.1,
              'line-dasharray': [2.5, 3.5],
              'line-opacity': 0.45,
            },
          },
          // True 3D Volumetric RF Jamming & Spoofing Domes (stacked fill-extrusion!)
          {
            id: 'emitter-domes-extrusion',
            type: 'fill-extrusion',
            source: 'emitter-domes',
            paint: {
              'fill-extrusion-color': ['get', 'color'],
              'fill-extrusion-height': ['get', 'height'],
              'fill-extrusion-base': ['get', 'base'],
              'fill-extrusion-opacity': ['get', 'opacity'],
            },
          },
          {
            id: 'emitter-domes-outline',
            type: 'line',
            source: 'emitter-domes',
            filter: ['==', ['get', 'tier'], 0],
            paint: {
              'line-color': ['get', 'color'],
              'line-width': 1.5,
              'line-dasharray': [4, 4],
              'line-opacity': 0.75,
            },
          },
          // Triangulation bearing vectors
          {
            id: 'bearing-lines-layer',
            type: 'line',
            source: 'bearing-lines',
            paint: {
              'line-color': ['get', 'color'],
              'line-width': 2.0,
              'line-dasharray': [3, 3],
              'line-opacity': 0.9,
            },
          },
          // EU868 LoRa Mesh Multi-Hop Relay Paths
          {
            id: 'lora-relays-layer',
            type: 'line',
            source: 'lora-relays',
            paint: {
              'line-color': '#2dd4bf',
              'line-width': 2.2,
              'line-dasharray': [4, 3],
              'line-opacity': 0.9,
            },
          },
        ],
      },
    });

    if (!compact) {
      map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-left');
    }

    map.on('load', () => {
      loadedRef.current = true;
      setMapReady(true);
    });

    map.on('mousemove', (e: maplibregl.MapMouseEvent) => {
      onCursorCoordsChangeRef.current({ lat: e.lngLat.lat, lon: e.lngLat.lng });
    });

    map.on('mouseout', () => {
      onCursorCoordsChangeRef.current(null);
    });

    map.on('moveend', () => {
      const c = map.getCenter();
      onCenterChangeRef.current({
        lat: c.lat,
        lon: c.lng,
        zoom: Math.round(map.getZoom() + 0.6),
      });
    });

    // Keep commercial airliners nose-aligned to true ground track as the user orbits in 3D!
    map.on('rotate', () => {
      const bearing = map.getBearing();
      aircraftMarkersRef.current.forEach(({ heading, svgWrap }) => {
        const svg = svgWrap.querySelector('svg');
        if (svg) {
          svg.style.transform = `rotate(${(heading - bearing).toFixed(0)}deg)`;
        }
      });
    });

    map.on('pitch', () => {
      setPitchState(Math.round(map.getPitch()));
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (injectModeRef.current) {
        onMapInjectClickRef.current(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      const hits = map.queryRenderedFeatures(e.point, { layers: ['emitter-domes-extrusion'] });
      if (hits.length > 0 && hits[0].properties?.emitterId) {
        onSelectEmitterRef.current(String(hits[0].properties.emitterId));
      }
    });

    mapRef.current = map;

    return () => {
      aircraftMarkersRef.current.forEach(({ marker }) => marker.remove());
      aircraftMarkersRef.current = [];
      nodeMarkersRef.current.forEach((m) => m.remove());
      nodeMarkersRef.current = [];
      emitterMarkersRef.current.forEach((m) => m.remove());
      emitterMarkersRef.current = [];
      loraMarkersRef.current.forEach((m) => m.remove());
      loraMarkersRef.current = [];
      loadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Optional smooth 3D auto-orbit for live demo presentation
  useEffect(() => {
    if (!autoOrbit || !mapReady) return;
    let rafId = 0;
    const step = () => {
      const map = mapRef.current;
      if (!map) return;
      map.setBearing((map.getBearing() + 0.18) % 360);
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [autoOrbit, mapReady]);

  // Sync basemap toggle
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.setLayoutProperty('basemap-chart', 'visibility', basemap === 'chart' ? 'visible' : 'none');
    map.setLayoutProperty('basemap-chart-labels', 'visibility', basemap === 'chart' ? 'visible' : 'none');
    map.setLayoutProperty('basemap-sat', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
  }, [basemap, mapReady]);

  // Smooth 3D flyTo on scenario change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (lastScenarioRef.current === scenario) return;
    lastScenarioRef.current = scenario;
    const meta = SCENARIOS[scenario];
    if (meta) {
      map.flyTo({
        center: [meta.center[1], meta.center[0]],
        zoom: Math.max(3, meta.zoom - 0.6),
        pitch: 58,
        bearing: -16,
        duration: 950,
      });
    }
  }, [scenario, mapReady]);

  // External flyTo request (from feed selection, CSV load, or Locate phones)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !flyToRequest) return;
    const targetZoom = flyToRequest.zoom != null ? Math.max(3, flyToRequest.zoom - 0.6) : Math.max(map.getZoom(), 9.5);
    map.flyTo({
      center: [flyToRequest.lon, flyToRequest.lat],
      zoom: targetZoom,
      pitch: 58,
      duration: 850,
    });
  }, [flyToRequest, mapReady]);

  // Update 3D Volumetric RF Domes + Emitter Reticle Beacons
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('emitter-domes') as maplibregl.GeoJSONSource | undefined;

    emitterMarkersRef.current.forEach((m) => m.remove());
    emitterMarkersRef.current = [];

    if (!src) return;
    if (adsbOnly || !layers.emitters) {
      src.setData(EMPTY_FC);
      return;
    }

    const features: GeoJSON.Feature[] = [];
    const palette = DATA_PALETTE;

    emitters.forEach((em) => {
      const color = getThreatColor(em.threat_type);
      const isSelected = selected?.kind === 'emitter' && selected.id === em.id;
      const outerR = Math.max(em.affected_radius_m, 350);
      const cepR = Math.max(Math.min(em.cep_radius_m, outerR * 0.55), 160);

      // Scale vertical 3D dome height proportionally so both urban Berlin (1 km) and Baltic (45 km) domes read vividly in 3D
      const maxDomeH = Math.min(24000, Math.max(480, outerR * 0.34));
      const tiers = [
        { r: outerR, base: 0, height: maxDomeH * 0.32, opacity: isSelected ? 0.24 : 0.16, tier: 0 },
        { r: outerR * 0.7, base: maxDomeH * 0.26, height: maxDomeH * 0.62, opacity: isSelected ? 0.28 : 0.20, tier: 1 },
        { r: cepR, base: maxDomeH * 0.52, height: maxDomeH, opacity: isSelected ? 0.42 : 0.30, tier: 2 },
      ];

      tiers.forEach((t) => {
        features.push({
          type: 'Feature',
          properties: {
            emitterId: em.id,
            color: isSelected && t.tier === 2 ? palette.accent : color,
            base: Math.round(t.base),
            height: Math.round(t.height),
            opacity: t.opacity,
            tier: t.tier,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [makeCircleCoords(em.estimated_lat, em.estimated_lon, t.r, 40)],
          },
        });
      });

      // Crisp surface target reticle marker + floating emitter callout
      const el = document.createElement('div');
      el.className = 'emitter-reticle-wrap map3d-clickable';
      el.style.color = color;
      const blindTag = !em.aircraft_visible
        ? `<span style="color:${palette.accent};margin-left:6px;">Missed by ADS-B</span>`
        : '';
      el.innerHTML =
        `<div class="emitter-reticle-outer" style="${isSelected ? `border-width:2px;border-color:${palette.accent};` : ''}">` +
        `<div class="emitter-reticle-inner"><div class="emitter-reticle-core"></div></div>` +
        `</div>` +
        `<div class="emitter-reticle-tag">${em.id}${blindTag}</div>`;
      el.title = `${THREAT_LABEL[em.threat_type]} · ${em.id} · ${em.region_label} · CEP ±${formatDistance(em.cep_radius_m)} · ERP ${Math.round(em.estimated_erp_w)} W`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (injectModeRef.current) {
          onMapInjectClickRef.current(em.estimated_lat, em.estimated_lon);
          return;
        }
        onSelectEmitterRef.current(em.id);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([em.estimated_lon, em.estimated_lat])
        .addTo(map);
      emitterMarkersRef.current.push(marker);
    });

    src.setData({ type: 'FeatureCollection', features });
  }, [emitters, layers.emitters, adsbOnly, selected, mapReady]);

  // Update 3D Bearing Lines for Selected Emitter
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('bearing-lines') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (adsbOnly || !layers.emitters || selected?.kind !== 'emitter') {
      src.setData(EMPTY_FC);
      return;
    }

    const em = emitters.find((e) => e.id === selected.id);
    if (!em) {
      src.setData(EMPTY_FC);
      return;
    }

    const color = getThreatColor(em.threat_type);
    const features: GeoJSON.Feature[] = [];
    em.node_ids.forEach((nodeId) => {
      const node = nodes.find((n) => n.device_id === nodeId);
      if (!node) return;
      features.push({
        type: 'Feature',
        properties: { color },
        geometry: {
          type: 'LineString',
          coordinates: [
            [em.estimated_lon, em.estimated_lat],
            [node.lon, node.lat],
          ],
        },
      });
    });

    src.setData({ type: 'FeatureCollection', features });
  }, [emitters, nodes, selected, layers.emitters, adsbOnly, mapReady]);

  // Update ADS-B Zones + Live Airline Trails + Proper 3D Commercial Jetliner Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const zoneSrc = map.getSource('adsb-zones') as maplibregl.GeoJSONSource | undefined;
    const trailSrc = map.getSource('flight-trails') as maplibregl.GeoJSONSource | undefined;
    const aheadSrc = map.getSource('flight-ahead') as maplibregl.GeoJSONSource | undefined;

    aircraftMarkersRef.current.forEach(({ marker }) => marker.remove());
    aircraftMarkersRef.current = [];

    if (!layers.aircraft && !adsbOnly) {
      zoneSrc?.setData(EMPTY_FC);
      trailSrc?.setData(EMPTY_FC);
      aheadSrc?.setData(EMPTY_FC);
      return;
    }

    const palette = DATA_PALETTE;
    const bearing = map.getBearing();

    // 1) ADS-B degradation rings
    if (zoneSrc) {
      zoneSrc.setData({
        type: 'FeatureCollection',
        features: aircraftLayer.map((z) => ({
          type: 'Feature',
          properties: {
            color: z.id.startsWith('LIVE-ADSB-') ? palette.accent : palette.adsbStroke,
          },
          geometry: {
            type: 'Polygon',
            coordinates: [makeCircleCoords(z.lat, z.lon, z.radius_m, 44)],
          },
        })),
      });
    }

    // 2) Live aircraft trails + elevated jetliner markers
    const trailFeatures: GeoJSON.Feature[] = [];
    const aheadFeatures: GeoJSON.Feature[] = [];
    const trailsMap = flightTrailsRef.current;

    liveAircraft.forEach((ac) => {
      const heading = ac.track_deg != null && Number.isFinite(ac.track_deg) ? ac.track_deg : 0;
      const color = ac.gps_degraded ? palette.accent : '#38bdf8';
      const trailColor = ac.gps_degraded ? palette.accent : '#5ea9cf';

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

      if (pts.length >= 2) {
        trailFeatures.push({
          type: 'Feature',
          properties: {
            color: trailColor,
            width: ac.gps_degraded ? 2.2 : 1.35,
            opacity: ac.gps_degraded ? 0.85 : 0.45,
          },
          geometry: {
            type: 'LineString',
            coordinates: pts.map((p) => [p[1], p[0]]),
          },
        });
      }

      if (ac.track_deg != null && Number.isFinite(ac.track_deg)) {
        const ahead = projectForwardLonLat(ac.lat, ac.lon, ac.track_deg, ac.ground_speed_kt, 1.8);
        aheadFeatures.push({
          type: 'Feature',
          properties: { color: trailColor },
          geometry: {
            type: 'LineString',
            coordinates: [
              [ac.lon, ac.lat],
              ahead,
            ],
          },
        });
      }

      // Elevated 3D commercial airliner on altitude stem
      const altFt = ac.altitude_ft ?? 28000;
      const flLabel = altFt >= 1000 ? `FL${Math.round(altFt / 100)}` : `${altFt}ft`;
      const stemH = Math.max(18, Math.min(58, Math.round((altFt / 40000) * 54)));
      const size = ac.gps_degraded ? 24 : 20;

      const el = document.createElement('div');
      el.className = 'ac3d-wrap';
      el.style.height = `${stemH + 30}px`;
      const tagHtml = ac.gps_degraded
        ? `<span class="ac3d-tag degraded">${ac.callsign} · ${flLabel} · NIC&lt;7</span>`
        : `<span class="ac3d-tag">${ac.callsign} · ${flLabel}</span>`;
      const planeSvg = renderAircraftSvgHtml({
        size,
        headingDeg: heading - bearing,
        color,
        opacity: ac.gps_degraded ? 1 : 0.9,
      });

      el.innerHTML =
        `${tagHtml}` +
        `<div class="ac3d-plane" style="bottom:${stemH}px;">${planeSvg}</div>` +
        `<div class="ac3d-stem" style="height:${stemH}px;background:linear-gradient(to bottom, ${color}, rgba(255,255,255,0.06));"></div>` +
        `<div class="ac3d-shadow" style="background:${color};"></div>`;

      const nicStr = ac.nic != null ? `NIC ${ac.nic}` : 'NIC N/A';
      const spdStr = ac.ground_speed_kt != null ? ` · ${Math.round(ac.ground_speed_kt)} kt` : '';
      el.title = `${ac.callsign} (${ac.gps_degraded ? 'GPS DEGRADED' : 'Nominal GNSS'}) · ${nicStr} · ${altFt.toLocaleString()} ft${spdStr} · ICAO ${ac.hex}`;

      const svgWrap = el.querySelector('.ac3d-plane') as HTMLElement;
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([ac.lon, ac.lat])
        .addTo(map);
      aircraftMarkersRef.current.push({ marker, heading, svgWrap });
    });

    trailSrc?.setData({ type: 'FeatureCollection', features: trailFeatures });
    aheadSrc?.setData({ type: 'FeatureCollection', features: aheadFeatures });
  }, [aircraftLayer, liveAircraft, layers.aircraft, adsbOnly, flightTrailsRef, mapReady]);

  // Update 3D EU868 LoRa Mesh Multi-Hop Relays
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('lora-relays') as maplibregl.GeoJSONSource | undefined;
    loraMarkersRef.current.forEach((m) => m.remove());
    loraMarkersRef.current = [];
    if (!src) return;
    if (adsbOnly || loraRelays.length === 0) {
      src.setData(EMPTY_FC);
      return;
    }

    const features: GeoJSON.Feature[] = [];
    loraRelays.forEach((relay) => {
      if (!relay.path || relay.path.length < 2) return;
      features.push({
        type: 'Feature',
        properties: { id: relay.id },
        geometry: {
          type: 'LineString',
          coordinates: relay.path.map((pt) => [pt[1], pt[0]]),
        },
      });
      const gw = relay.path[relay.path.length - 1];
      const el = document.createElement('div');
      el.innerHTML =
        `<div style="position:relative;">` +
        `<div style="width:12px;height:12px;background:#090b0e;border:2px solid #2dd4bf;transform:rotate(45deg);"></div>` +
        `<div style="position:absolute;left:16px;top:-4px;white-space:nowrap;font-family:var(--font-mono);font-size:10px;color:#2dd4bf;background:rgba(9,11,14,0.9);border:1px solid rgba(45,212,191,0.45);padding:1px 5px;border-radius:4px;">${relay.gateway_id} · ${relay.payload_bytes}B</div>` +
        `</div>`;
      el.title = `LoRa EU868 ${relay.frequency_mhz} MHz SF${relay.spreading_factor} · ${relay.device_id} → ${relay.gateway_id} (${relay.hop_count} hops, ${relay.payload_bytes} B, RSSI ${relay.rssi_dbm} dBm)`;
      const m = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([gw[1], gw[0]])
        .addTo(map);
      loraMarkersRef.current.push(m);
    });
    src.setData({ type: 'FeatureCollection', features });
  }, [loraRelays, adsbOnly, mapReady]);

  // Update 3D Surface Sensor Nodes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    nodeMarkersRef.current.forEach((m) => m.remove());
    nodeMarkersRef.current = [];

    if (adsbOnly || (!layers.nodes && !realOnly)) return;

    const palette = DATA_PALETTE;
    const visibleNodes = realOnly ? nodes.filter((n) => isHardwareNode(n)) : nodes;

    visibleNodes.forEach((node) => {
      const color = getClassificationColor(node.classification);
      const isHw = isHardwareNode(node);
      const isSelected = selected?.kind === 'node' && selected.id === node.device_id;

      const el = document.createElement('div');
      el.className = 'map3d-clickable';

      if (isHw) {
        el.innerHTML =
          `<div class="hw-node-marker">` +
          `<div class="hw-node-ring" style="${isSelected ? `border-width:2px;border-color:${palette.accent};` : ''}">` +
          `<div class="hw-node-dot" style="background:${color};"></div>` +
          `</div></div>`;
      } else {
        const d = isSelected ? 14 : node.classification === 'normal' ? 10 : 12;
        el.style.width = `${d}px`;
        el.style.height = `${d}px`;
        el.style.borderRadius = '50%';
        el.style.background = color;
        el.style.border = isSelected ? `2px solid ${palette.accent}` : `1.5px solid #090b0e`;
        el.style.boxShadow = '0 1px 4px rgba(0,0,0,0.75)';
      }

      const agcLabel = node.agc_delta_db != null ? `${formatSigned(node.agc_delta_db)} dB` : 'N/A';
      el.title = `${CLASSIFICATION_LABEL[node.classification]} · ${node.device_id} (${isHw ? 'Real hardware' : 'Simulated'}) · C/N0 ${node.mean_cn0_dbhz.toFixed(1)} dB-Hz · AGC ${agcLabel} · ${formatPercent(node.confidence)}`;

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (injectModeRef.current) {
          onMapInjectClickRef.current(node.lat, node.lon);
          return;
        }
        onSelectNodeRef.current(node.device_id);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([node.lon, node.lat])
        .addTo(map);
      nodeMarkersRef.current.push(marker);
    });
  }, [nodes, layers.nodes, realOnly, adsbOnly, selected, mapReady]);

  const rotateBy = (deltaDeg: number) => {
    const map = mapRef.current;
    if (!map) return;
    setAutoOrbit(false);
    map.easeTo({ bearing: map.getBearing() + deltaDeg, duration: 450 });
  };

  const togglePitchPreset = () => {
    const map = mapRef.current;
    if (!map) return;
    const nextPitch = pitchState > 48 ? 34 : 62;
    map.easeTo({ pitch: nextPitch, duration: 450 });
  };

  const resetNorth = () => {
    const map = mapRef.current;
    if (!map) return;
    setAutoOrbit(false);
    map.easeTo({ bearing: 0, pitch: 56, duration: 500 });
  };

  return (
    <div className="map3d-webgl-root">
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />

      {/* Interactive 3D Camera Controls Pill (Trackpad-friendly orbit & tilt) */}
      <div
        className="map3d-controls-pill"
        style={compact ? { bottom: 12 } : undefined}
        role="toolbar"
        aria-label="3D camera controls"
      >
        <button
          type="button"
          className="map3d-ctrl-btn"
          onClick={() => rotateBy(-45)}
          title="Rotate 3D view left 45° (or right-drag map)"
        >
          <RotateCcw size={14} strokeWidth={1.5} />
          <span>−45°</span>
        </button>
        <button
          type="button"
          className="map3d-ctrl-btn"
          onClick={() => rotateBy(45)}
          title="Rotate 3D view right 45° (or right-drag map)"
        >
          <RotateCw size={14} strokeWidth={1.5} />
          <span>+45°</span>
        </button>
        <button
          type="button"
          className="map3d-ctrl-btn"
          onClick={togglePitchPreset}
          title="Switch 3D camera pitch angle"
        >
          <span className="mono">{pitchState}° tilt</span>
        </button>
        <button
          type="button"
          className={`map3d-ctrl-btn ${autoOrbit ? 'active' : ''}`}
          onClick={() => setAutoOrbit((v) => !v)}
          title="Slowly orbit 3D tactical airspace"
        >
          <Orbit size={14} strokeWidth={1.5} />
          <span>Orbit</span>
        </button>
        <button
          type="button"
          className="map3d-ctrl-btn"
          onClick={resetNorth}
          title="Reset bearing to North"
        >
          <Compass size={14} strokeWidth={1.5} />
          <span>North</span>
        </button>
      </div>
    </div>
  );
};
