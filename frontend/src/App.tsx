import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  extractTacticalState,
  fetchState,
  getLiveWsUrl,
  injectThreat,
  switchScenario,
  uploadGnssLogger,
} from './api/client';
import type {
  AlertItem,
  ConnectionMode,
  Emitter,
  ScenarioName,
  SelectedEntity,
  TacticalState,
  ThreatType,
} from './types';
import { SCENARIOS } from './utils/tactical';
import { TopBar } from './components/TopBar';
import { KpiStrip } from './components/KpiStrip';
import { TacticalMap, type FlyToRequest } from './components/TacticalMap';
import { ThreatFeed } from './components/ThreatFeed';
import { ForensicsDrawer } from './components/ForensicsDrawer';
import { QrModal } from './components/QrModal';
import { SensorPwa } from './components/SensorPwa';

interface ToastMessage {
  id: number;
  text: string;
  isError?: boolean;
}

const EMPTY_STATE: TacticalState = {
  scenario: 'baltic_kaliningrad',
  stats: {
    total_nodes: 0,
    jammed_nodes: 0,
    spoofed_nodes: 0,
    multipath_filtered: 0,
    active_emitters: 0,
    store_forward_packets: 0,
    aircraft_blindspot_pct: 0,
  },
  nodes: [],
  emitters: [],
  aircraft_layer: [],
  recent_alerts: [],
};

function isSensorRoute(): boolean {
  return (
    window.location.pathname.startsWith('/sensor') ||
    window.location.hash.startsWith('#/sensor')
  );
}

const TacticalDashboard: React.FC = () => {
  const [state, setState] = useState<TacticalState>(EMPTY_STATE);
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('connecting');
  const [selected, setSelected] = useState<SelectedEntity>(null);
  const [injectMode, setInjectMode] = useState<ThreatType | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [switchingScenario, setSwitchingScenario] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [flyToRequest, setFlyToRequest] = useState<FlyToRequest | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const mapCenterRef = useRef<{ lat: number; lon: number; zoom: number }>({
    lat: SCENARIOS.baltic_kaliningrad.center[0],
    lon: SCENARIOS.baltic_kaliningrad.center[1],
    zoom: SCENARIOS.baltic_kaliningrad.zoom,
  });
  const toastCounterRef = useRef(1);

  const pushToast = useCallback((text: string, isError = false) => {
    const id = toastCounterRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, text, isError }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const next = await fetchState();
      setState(next);
    } catch {
      // keep existing snapshot during transient outages
    }
  }, []);

  // Initial fetch + WebSocket live feed with automatic polling fallback
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let reconnectAttempt = 0;

    const startPolling = () => {
      if (pollTimer !== null) return;
      pollTimer = window.setInterval(() => {
        void refreshState();
      }, 2500);
    };

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connectWs = () => {
      if (closed) return;
      try {
        ws = new WebSocket(getLiveWsUrl());
      } catch {
        setConnectionMode('polling');
        startPolling();
        return;
      }

      ws.onopen = () => {
        if (closed) return;
        reconnectAttempt = 0;
        setConnectionMode('live');
        stopPolling();
      };

      ws.onmessage = (ev) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(ev.data as string);
          const next = extractTacticalState(parsed);
          if (next) {
            setState(next);
          } else {
            // Incremental notification without full state: pull fresh state
            void refreshState();
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onerror = () => {
        // onclose handles fallback
      };

      ws.onclose = () => {
        if (closed) return;
        setConnectionMode('polling');
        startPolling();
        const delay = Math.min(8000, 1200 * Math.pow(1.5, reconnectAttempt++));
        reconnectTimer = window.setTimeout(connectWs, delay);
      };
    };

    void refreshState();
    connectWs();

    return () => {
      closed = true;
      stopPolling();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [refreshState]);

  // Esc key cancels click-to-inject mode
  useEffect(() => {
    if (!injectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInjectMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [injectMode]);

  const handleSelectScenario = useCallback(
    async (sc: ScenarioName) => {
      setSwitchingScenario(true);
      setInjectMode(null);
      setSelected(null);
      const targetMeta = SCENARIOS[sc];
      if (targetMeta) {
        mapCenterRef.current = {
          lat: targetMeta.center[0],
          lon: targetMeta.center[1],
          zoom: targetMeta.zoom,
        };
      }
      try {
        const updated = await switchScenario(sc);
        if (updated) {
          setState(updated);
        } else {
          await refreshState();
        }
        pushToast(`Theater switched to ${SCENARIOS[sc].label}`);
      } catch (err: unknown) {
        pushToast(
          err instanceof Error ? err.message : 'Failed to switch scenario',
          true,
        );
      } finally {
        setSwitchingScenario(false);
      }
    },
    [pushToast, refreshState],
  );

  const performInject = useCallback(
    async (threatType: ThreatType, lat: number, lon: number) => {
      const scenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.berlin_live;
      // Scale radius sensibly based on zoom level
      const radiusM =
        mapCenterRef.current.zoom >= 11
          ? 1200
          : mapCenterRef.current.zoom >= 9
            ? 8000
            : scenarioMeta.defaultInjectRadiusM;
      try {
        const res = await injectThreat({
          threat_type: threatType,
          lat: Number(lat.toFixed(5)),
          lon: Number(lon.toFixed(5)),
          radius_m: radiusM,
          node_count: 6,
        });
        const next = extractTacticalState(res);
        if (next) {
          setState(next);
        } else {
          await refreshState();
        }
        pushToast(
          `Injected ${threatType.toUpperCase()} wave at ${lat.toFixed(4)}, ${lon.toFixed(4)}`,
        );
      } catch (err: unknown) {
        pushToast(
          err instanceof Error ? err.message : 'Threat injection failed',
          true,
        );
      }
    },
    [pushToast, refreshState, state.scenario],
  );

  const handleQuickInject = useCallback(
    (threatType: ThreatType) => {
      setInjectMode(null);
      const { lat, lon } = mapCenterRef.current;
      void performInject(threatType, lat, lon);
    },
    [performInject],
  );

  const handleMapInjectClick = useCallback(
    (lat: number, lon: number) => {
      if (!injectMode) return;
      const mode = injectMode;
      setInjectMode(null);
      void performInject(mode, lat, lon);
    },
    [injectMode, performInject],
  );

  const handleUploadCsv = useCallback(
    async (file: File) => {
      setUploadingCsv(true);
      try {
        const res = await uploadGnssLogger(file);
        await refreshState();
        const epochs = res.epochs_ingested ?? res.records?.length ?? 0;
        const lastRec = res.records && res.records.length > 0 ? res.records[res.records.length - 1] : null;
        if (lastRec) {
          setSelected({ kind: 'node', id: lastRec.device_id });
          setFlyToRequest({
            lat: lastRec.lat,
            lon: lastRec.lon,
            zoom: 12,
            nonce: Date.now(),
          });
        }
        pushToast(
          `GNSSLogger CSV ingested: ${epochs} epochs parsed from ${file.name}`,
        );
      } catch (err: unknown) {
        pushToast(
          err instanceof Error ? err.message : 'GNSSLogger CSV upload failed',
          true,
        );
      } finally {
        setUploadingCsv(false);
      }
    },
    [pushToast, refreshState],
  );

  const handleSelectEmitterFromFeed = useCallback((em: Emitter) => {
    setSelected({ kind: 'emitter', id: em.id });
    setFlyToRequest({
      lat: em.estimated_lat,
      lon: em.estimated_lon,
      zoom: em.affected_radius_m < 4000 ? 13 : 9,
      nonce: Date.now(),
    });
  }, []);

  const handleSelectAlertFromFeed = useCallback(
    (al: AlertItem) => {
      const matchedNode = state.nodes.find((n) => n.device_id === al.device_id);
      if (matchedNode) {
        setSelected({ kind: 'node', id: matchedNode.device_id });
      }
      setFlyToRequest({
        lat: al.lat,
        lon: al.lon,
        zoom: Math.max(mapCenterRef.current.zoom, 10),
        nonce: Date.now(),
      });
    },
    [state.nodes],
  );

  const handleSelectNodeById = useCallback(
    (nodeId: string) => {
      setSelected({ kind: 'node', id: nodeId });
      const node = state.nodes.find((n) => n.device_id === nodeId);
      if (node) {
        setFlyToRequest({
          lat: node.lat,
          lon: node.lon,
          zoom: Math.max(mapCenterRef.current.zoom, 10),
          nonce: Date.now(),
        });
      }
    },
    [state.nodes],
  );

  const selectedNode = useMemo(
    () =>
      selected?.kind === 'node'
        ? state.nodes.find((n) => n.device_id === selected.id) ?? null
        : null,
    [selected, state.nodes],
  );

  const selectedEmitter = useMemo(
    () =>
      selected?.kind === 'emitter'
        ? state.emitters.find((e) => e.id === selected.id) ?? null
        : null,
    [selected, state.emitters],
  );

  return (
    <div className="c2-shell">
      <TopBar
        connectionMode={connectionMode}
        scenario={state.scenario}
        switchingScenario={switchingScenario}
        uploadingCsv={uploadingCsv}
        injectMode={injectMode}
        onSelectScenario={handleSelectScenario}
        onQuickInject={handleQuickInject}
        onToggleMapInject={setInjectMode}
        onUploadCsv={handleUploadCsv}
        onOpenQr={() => setQrOpen(true)}
      />

      <KpiStrip stats={state.stats} nodes={state.nodes} />

      <div className="c2-workspace">
        <div style={{ flex: 1, minWidth: 0, position: 'relative', display: 'flex' }}>
          <TacticalMap
            scenario={state.scenario}
            nodes={state.nodes}
            emitters={state.emitters}
            aircraftLayer={state.aircraft_layer}
            selected={selected}
            injectMode={injectMode}
            flyToRequest={flyToRequest}
            onSelectNode={(id) => setSelected({ kind: 'node', id })}
            onSelectEmitter={(id) => setSelected({ kind: 'emitter', id })}
            onCancelInject={() => setInjectMode(null)}
            onMapInjectClick={handleMapInjectClick}
            onCenterChange={(c) => {
              mapCenterRef.current = c;
            }}
          />

          <ForensicsDrawer
            node={selectedNode}
            emitter={selectedEmitter}
            allNodes={state.nodes}
            onClose={() => setSelected(null)}
            onSelectNodeById={handleSelectNodeById}
          />
        </div>

        <ThreatFeed
          emitters={state.emitters}
          alerts={state.recent_alerts}
          selected={selected}
          onSelectEmitter={handleSelectEmitterFromFeed}
          onSelectAlert={handleSelectAlertFromFeed}
        />
      </div>

      <QrModal open={qrOpen} onClose={() => setQrOpen(false)} />

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.isError ? 'error' : ''}`}>
              <span>{t.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default function App() {
  const [sensorView, setSensorView] = useState<boolean>(isSensorRoute);

  useEffect(() => {
    const syncRoute = () => setSensorView(isSensorRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  return sensorView ? <SensorPwa /> : <TacticalDashboard />;
}
