import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Compass,
  Crosshair,
  Download,
  MapPin,
  Radio,
  RotateCcw,
  ShieldAlert,
  Upload,
  Zap,
} from 'lucide-react';
import type {
  AlertItem,
  Emitter,
  ScenarioName,
  SelectedEntity,
  TacticalState,
  ThreatType,
} from '../types';
import { getAllCotUrl } from '../api/client';
import { SCENARIO_LIST, SCENARIOS, type ThemeMode } from '../utils/tactical';
import { KpiStrip } from './KpiStrip';
import { TacticalMap, type FlyToRequest } from './TacticalMap';
import { ThreatFeed } from './ThreatFeed';
import { ForensicsDrawer } from './ForensicsDrawer';
import { LIVE_GUIDE_STORAGE_KEY, LiveGuideTour } from './LiveGuideTour';

interface LiveWorkspaceProps {
  theme: ThemeMode;
  state: TacticalState;
  switchingScenario: boolean;
  uploadingCsv: boolean;
  guideTrigger: number;
  onSelectScenario: (scenario: ScenarioName) => Promise<void>;
  onInjectThreat: (threatType: ThreatType, lat: number, lon: number, zoom: number) => Promise<void>;
  onUploadCsv: (file: File) => Promise<{ device_id: string; lat: number; lon: number } | null>;
}

export const LiveWorkspace: React.FC<LiveWorkspaceProps> = ({
  theme,
  state,
  switchingScenario,
  uploadingCsv,
  guideTrigger,
  onSelectScenario,
  onInjectThreat,
  onUploadCsv,
}) => {
  const [selected, setSelected] = useState<SelectedEntity>(null);
  const [injectMode, setInjectMode] = useState<ThreatType | null>(null);
  const [injectMenuOpen, setInjectMenuOpen] = useState(false);
  const [flyToRequest, setFlyToRequest] = useState<FlyToRequest | null>(null);
  const [guideOpen, setGuideOpen] = useState<boolean>(() => {
    if (guideTrigger > 0) return true;
    try {
      return localStorage.getItem(LIVE_GUIDE_STORAGE_KEY) !== '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (guideTrigger > 0) {
      setGuideOpen(true);
    }
  }, [guideTrigger]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const initialScenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.baltic_kaliningrad;
  const mapCenterRef = useRef<{ lat: number; lon: number; zoom: number }>({
    lat: initialScenarioMeta.center[0],
    lon: initialScenarioMeta.center[1],
    zoom: initialScenarioMeta.zoom,
  });

  // Close dropdown on outside click
  useEffect(() => {
    if (!injectMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setInjectMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [injectMenuOpen]);

  // Esc key cancels click-to-inject mode
  useEffect(() => {
    if (!injectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInjectMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [injectMode]);

  const handleScenarioClick = async (sc: ScenarioName) => {
    setInjectMode(null);
    setSelected(null);
    const meta = SCENARIOS[sc];
    if (meta) {
      mapCenterRef.current = {
        lat: meta.center[0],
        lon: meta.center[1],
        zoom: meta.zoom,
      };
    }
    await onSelectScenario(sc);
  };

  const handleQuickInject = (threatType: ThreatType) => {
    setInjectMode(null);
    const { lat, lon, zoom } = mapCenterRef.current;
    void onInjectThreat(threatType, lat, lon, zoom);
  };

  const handleMapInjectClick = useCallback(
    (lat: number, lon: number) => {
      if (!injectMode) return;
      const mode = injectMode;
      setInjectMode(null);
      void onInjectThreat(mode, lat, lon, mapCenterRef.current.zoom);
    },
    [injectMode, onInjectThreat],
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const lastRec = await onUploadCsv(file);
    if (lastRec) {
      setSelected({ kind: 'node', id: lastRec.device_id });
      setFlyToRequest({
        lat: lastRec.lat,
        lon: lastRec.lon,
        zoom: 12,
        nonce: Date.now(),
      });
    }
  };

  const handleDownloadAllCot = () => {
    const a = document.createElement('a');
    a.href = getAllCotUrl();
    a.download = `jammap-emitters-${state.scenario}.cot`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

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
    <div className="live-shell">
      {/* Toolbar (48px) */}
      <div className="live-toolbar" role="toolbar" aria-label="Sector and simulation controls">
        <div className="segmented" role="tablist" aria-label="Sector" data-tour="sectors">
          {SCENARIO_LIST.map((sc) => {
            const active = sc.id === state.scenario;
            return (
              <button
                key={sc.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={switchingScenario}
                className={`segmented-btn ${active ? 'active' : ''}`}
                onClick={() => void handleScenarioClick(sc.id)}
              >
                {sc.label}
              </button>
            );
          })}
        </div>

        <div className="toolbar-actions">
          <div className="dropdown-anchor" ref={menuRef} data-tour="inject">
            <button
              type="button"
              className={`btn ${injectMode ? 'btn-accent' : ''}`}
              onClick={() => setInjectMenuOpen((v) => !v)}
              aria-expanded={injectMenuOpen}
            >
              <Zap size={16} strokeWidth={1.5} />
              <span>{injectMode ? `Place ${injectMode}` : 'Inject threat'}</span>
              <ChevronDown size={16} strokeWidth={1.5} />
            </button>

            {injectMenuOpen && (
              <div className="dropdown-menu">
                <div className="dropdown-section-label">Instant inject in view</div>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setInjectMenuOpen(false);
                    handleQuickInject('jamming');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Radio size={16} strokeWidth={1.5} className="icon-muted" />
                    <span>Barrage jamming wave</span>
                  </span>
                  <span className="tag tag-jamming">Jamming</span>
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setInjectMenuOpen(false);
                    handleQuickInject('spoofing');
                  }}
                >
                  <span className="dropdown-item-left">
                    <ShieldAlert size={16} strokeWidth={1.5} className="icon-muted" />
                    <span>Spoofing emitter</span>
                  </span>
                  <span className="tag tag-spoofing">Spoofing</span>
                </button>

                <div className="dropdown-divider" />
                <div className="dropdown-section-label">Place on chart</div>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setInjectMenuOpen(false);
                    setInjectMode(injectMode === 'jamming' ? null : 'jamming');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Crosshair size={16} strokeWidth={1.5} className="icon-muted" />
                    <span>Click map to place jammer</span>
                  </span>
                  <MapPin size={16} strokeWidth={1.5} className="icon-muted" />
                </button>
                <button
                  type="button"
                  className="dropdown-item"
                  onClick={() => {
                    setInjectMenuOpen(false);
                    setInjectMode(injectMode === 'spoofing' ? null : 'spoofing');
                  }}
                >
                  <span className="dropdown-item-left">
                    <Crosshair size={16} strokeWidth={1.5} className="icon-muted" />
                    <span>Click map to place spoofer</span>
                  </span>
                  <MapPin size={16} strokeWidth={1.5} className="icon-muted" />
                </button>

                <div className="dropdown-divider" />
                <button
                  type="button"
                  className="dropdown-item"
                  disabled={switchingScenario}
                  onClick={() => {
                    setInjectMenuOpen(false);
                    void handleScenarioClick(state.scenario);
                  }}
                >
                  <span className="dropdown-item-left">
                    <RotateCcw size={16} strokeWidth={1.5} className="icon-muted" />
                    <span>Clear injected threats</span>
                  </span>
                  <span className="tag">Reset</span>
                </button>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt,.log"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileChange(e)}
          />

          <button
            type="button"
            className="btn"
            data-tour="csv"
            disabled={uploadingCsv}
            onClick={() => fileInputRef.current?.click()}
            title="Upload Google Android GNSSLogger raw CSV"
          >
            <Upload size={16} strokeWidth={1.5} />
            <span>{uploadingCsv ? 'Parsing CSV...' : 'Upload GNSSLogger CSV'}</span>
          </button>

          <button
            type="button"
            className="btn"
            data-tour="cot"
            onClick={handleDownloadAllCot}
            title="Export active emitters as MIL-STD-2525 ATAK Cursor-on-Target XML"
          >
            <Download size={16} strokeWidth={1.5} />
            <span>Export ATAK CoT</span>
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => setGuideOpen(true)}
            title="Open interactive live map walkthrough"
          >
            <Compass size={16} strokeWidth={1.5} />
            <span>Guide</span>
          </button>
        </div>
      </div>

      {/* KPI Strip (56px) */}
      <KpiStrip stats={state.stats} nodes={state.nodes} />

      {/* Main Map + Right Rail */}
      <div className="live-body">
        <div className="map-column">
          <TacticalMap
            theme={theme}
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
            theme={theme}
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

      <LiveGuideTour open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
};
