import { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractTacticalState,
  fetchState,
  getLiveWsUrl,
  injectThreat,
  loadSampleGnssLogger,
  switchScenario,
  uploadGnssLogger,
} from './api/client';
import type { ConnectionMode, ScenarioName, TacticalState, ThreatType } from './types';
import { SCENARIOS } from './utils/tactical';
import { SiteHeader, type AppRoute } from './components/SiteHeader';
import { OverviewPage } from './components/OverviewPage';
import { LiveWorkspace } from './components/LiveWorkspace';
import { MethodPage } from './components/MethodPage';
import { SensorPwa } from './components/SensorPwa';
import { QrModal } from './components/QrModal';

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

function resolveRoute(): AppRoute {
  const path = window.location.pathname;
  const hash = window.location.hash;
  if (path.startsWith('/sensor') || hash.startsWith('#/sensor')) return '/sensor';
  if (path.startsWith('/live')) return '/live';
  if (path.startsWith('/method')) return '/method';
  return '/';
}

function getSavedScenario(): ScenarioName | null {
  try {
    const saved = sessionStorage.getItem('jammap_scenario');
    if (saved === 'baltic_kaliningrad' || saved === 'black_sea' || saved === 'berlin_live') {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(resolveRoute);
  const initialSavedScenario = getSavedScenario();
  const [state, setState] = useState<TacticalState>({
    ...EMPTY_STATE,
    scenario: initialSavedScenario ?? 'baltic_kaliningrad',
  });
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('connecting');
  const [qrOpen, setQrOpen] = useState(false);
  const [guideTrigger, setGuideTrigger] = useState(0);
  const [switchingScenario, setSwitchingScenario] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toastCounterRef = useRef(1);
  // Only non-null when this tab has explicitly chosen a sector (or synced from the live server)
  const desiredScenarioRef = useRef<ScenarioName | null>(initialSavedScenario);
  const switchingScenarioRef = useRef<boolean>(false);

  const applyServerState = useCallback((next: TacticalState) => {
    setState(next);
    if (!switchingScenarioRef.current) {
      desiredScenarioRef.current = next.scenario;
      try {
        sessionStorage.setItem('jammap_scenario', next.scenario);
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  const pushToast = useCallback((text: string, isError = false) => {
    const id = toastCounterRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, text, isError }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  // Listen to browser back/forward navigation
  useEffect(() => {
    const syncRoute = () => setRoute(resolveRoute());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, []);

  const navigate = useCallback((nextRoute: AppRoute) => {
    if (window.location.pathname !== nextRoute) {
      window.history.pushState({}, '', nextRoute);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const refreshState = useCallback(
    async (scenarioOverride?: ScenarioName) => {
      try {
        const targetScenario = scenarioOverride ?? desiredScenarioRef.current ?? undefined;
        const next = await fetchState(targetScenario);
        applyServerState(next);
      } catch {
        // preserve last known snapshot
      }
    },
    [applyServerState],
  );

  // Initial fetch + live WebSocket feed with automatic polling fallback.
  // Skip on /sensor (mobile field sensor only pushes telemetry and never reads tactical state).
  useEffect(() => {
    if (route === '/sensor') {
      setConnectionMode('live');
      return;
    }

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
            applyServerState(next);
          } else {
            void refreshState();
          }
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onerror = () => {
        // handled by onclose
      };

      ws.onclose = () => {
        if (closed) return;
        setConnectionMode('polling');
        startPolling();
        reconnectAttempt += 1;
        // On serverless hosts (e.g. Vercel) WS is unavailable; back off cleanly to 60s after 2 retries
        const delay =
          reconnectAttempt > 2 ? 60000 : Math.min(8000, 1200 * Math.pow(1.5, reconnectAttempt));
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
  }, [applyServerState, refreshState, route]);

  const handleSelectScenario = useCallback(
    async (sc: ScenarioName) => {
      desiredScenarioRef.current = sc;
      switchingScenarioRef.current = true;
      try {
        sessionStorage.setItem('jammap_scenario', sc);
      } catch {
        // ignore storage errors
      }
      setSwitchingScenario(true);
      try {
        const updated = await switchScenario(sc);
        if (updated) {
          setState(updated);
        } else {
          await refreshState(sc);
        }
        pushToast(`Sector switched to ${SCENARIOS[sc].sectorTitle}`);
      } catch (err: unknown) {
        pushToast(
          err instanceof Error ? err.message : 'Failed to switch sector',
          true,
        );
      } finally {
        switchingScenarioRef.current = false;
        setSwitchingScenario(false);
      }
    },
    [pushToast, refreshState],
  );

  const handleOpenSectorFromOverview = useCallback(
    (sc: ScenarioName) => {
      void handleSelectScenario(sc);
      navigate('/live');
    },
    [handleSelectScenario, navigate],
  );

  const handleInjectThreat = useCallback(
    async (threatType: ThreatType, lat: number, lon: number, zoom: number) => {
      const scenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.berlin_live;
      const radiusM =
        zoom >= 11 ? 1200 : zoom >= 9 ? 8000 : scenarioMeta.defaultInjectRadiusM;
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
          `Injected ${threatType} wave at ${lat.toFixed(4)}, ${lon.toFixed(4)}`,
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

  const handleUploadCsv = useCallback(
    async (file: File) => {
      setUploadingCsv(true);
      try {
        const res = await uploadGnssLogger(file);
        await refreshState();
        const epochs = res.epochs_ingested ?? res.records?.length ?? 0;
        const lastRec =
          res.records && res.records.length > 0
            ? res.records[res.records.length - 1]
            : null;
        pushToast(`Ingested ${epochs} epochs from ${file.name}`);
        return lastRec
          ? { device_id: lastRec.device_id, lat: lastRec.lat, lon: lastRec.lon }
          : null;
      } catch (err: unknown) {
        pushToast(
          err instanceof Error ? err.message : 'GNSSLogger CSV upload failed',
          true,
        );
        return null;
      } finally {
        setUploadingCsv(false);
      }
    },
    [pushToast, refreshState],
  );

  const handleLoadSampleCsv = useCallback(async () => {
    setUploadingCsv(true);
    try {
      const res = await loadSampleGnssLogger();
      await refreshState();
      const epochs = res.epochs_ingested ?? res.records?.length ?? 0;
      const lastRec =
        res.records && res.records.length > 0
          ? res.records[res.records.length - 1]
          : null;
      pushToast(`Loaded Berlin Android field trace (${epochs} epochs: nominal, multipath, jamming)`);
      return lastRec
        ? { device_id: lastRec.device_id, lat: lastRec.lat, lon: lastRec.lon }
        : null;
    } catch (err: unknown) {
      pushToast(
        err instanceof Error ? err.message : 'Failed to load sample GNSSLogger CSV',
        true,
      );
      return null;
    } finally {
      setUploadingCsv(false);
    }
  }, [pushToast, refreshState]);

  const handleStartLiveGuide = useCallback(() => {
    setGuideTrigger((n) => n + 1);
    navigate('/live');
  }, [navigate]);

  return (
    <>
      <SiteHeader
        route={route}
        connectionMode={connectionMode}
        onNavigate={navigate}
        onOpenQr={() => setQrOpen(true)}
      />

      {route === '/' && (
        <OverviewPage
          state={state}
          onNavigate={navigate}
          onOpenSector={handleOpenSectorFromOverview}
          onOpenQr={() => setQrOpen(true)}
          onStartGuide={handleStartLiveGuide}
        />
      )}

      {route === '/live' && (
        <LiveWorkspace
          state={state}
          switchingScenario={switchingScenario}
          uploadingCsv={uploadingCsv}
          guideTrigger={guideTrigger}
          onSelectScenario={handleSelectScenario}
          onInjectThreat={handleInjectThreat}
          onUploadCsv={handleUploadCsv}
          onLoadSampleCsv={handleLoadSampleCsv}
        />
      )}

      {route === '/method' && <MethodPage onNavigate={navigate} />}

      {route === '/sensor' && <SensorPwa />}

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
    </>
  );
}
