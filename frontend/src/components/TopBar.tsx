import React, { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Download,
  QrCode,
  Radio,
  ShieldAlert,
  Upload,
  Zap,
  ChevronDown,
  MapPin,
} from 'lucide-react';
import type { ConnectionMode, ScenarioName, ThreatType } from '../types';
import { SCENARIO_LIST } from '../utils/tactical';
import { getAllCotUrl } from '../api/client';

interface TopBarProps {
  connectionMode: ConnectionMode;
  scenario: ScenarioName;
  switchingScenario: boolean;
  uploadingCsv: boolean;
  injectMode: ThreatType | null;
  onSelectScenario: (scenario: ScenarioName) => void;
  onQuickInject: (threatType: ThreatType) => void;
  onToggleMapInject: (threatType: ThreatType | null) => void;
  onUploadCsv: (file: File) => void;
  onOpenQr: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  connectionMode,
  scenario,
  switchingScenario,
  uploadingCsv,
  injectMode,
  onSelectScenario,
  onQuickInject,
  onToggleMapInject,
  onUploadCsv,
  onOpenQr,
}) => {
  const [injectMenuOpen, setInjectMenuOpen] = useState(false);
  const [utcNow, setUtcNow] = useState(() => new Date().toISOString().slice(11, 19) + 'Z');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setUtcNow(new Date().toISOString().slice(11, 19) + 'Z');
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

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

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadCsv(file);
      e.target.value = '';
    }
  };

  const handleDownloadAllCot = () => {
    const a = document.createElement('a');
    a.href = getAllCotUrl();
    a.download = `jammap-ew-emitters-${scenario}.cot`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const statusLabel =
    connectionMode === 'live'
      ? 'LIVE WS'
      : connectionMode === 'polling'
        ? 'POLLING'
        : 'SYNCING';

  return (
    <header className="topbar">
      {/* Left: Brand + WS Status */}
      <div className="topbar-left">
        <div className="brand-lockup">
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1"
              y="1"
              width="26"
              height="26"
              rx="4"
              fill="#070b12"
              stroke="#1b263b"
              strokeWidth="1.5"
            />
            <circle cx="14" cy="14" r="9" stroke="#00e5ff" strokeOpacity="0.35" strokeWidth="1.2" />
            <circle cx="14" cy="14" r="4.5" stroke="#00e5ff" strokeWidth="1.4" />
            <path d="M14 3V7M14 21V25M3 14H7M21 14H25" stroke="#00e5ff" strokeWidth="1.4" />
            <circle cx="14" cy="14" r="1.8" fill="#ff3b5c" />
          </svg>
          <div>
            <div className="brand-title">JAMMAP</div>
            <div className="brand-sub">EW COP // TERRESTRIAL GNSS</div>
          </div>
        </div>

        <div className="status-pill" title="Backend Telemetry Link Status">
          <span className={`status-dot ${connectionMode}`} />
          <span
            style={{
              color:
                connectionMode === 'live'
                  ? 'var(--nominal)'
                  : connectionMode === 'polling'
                    ? 'var(--spoofing)'
                    : 'var(--cyan)',
            }}
          >
            {statusLabel}
          </span>
          <span style={{ color: 'var(--border-strong)' }}>|</span>
          <span className="mono" style={{ color: 'var(--text-secondary)' }}>
            {utcNow}
          </span>
        </div>
      </div>

      {/* Center: Scenario Switcher */}
      <div className="topbar-center">
        <div className="scenario-group" role="tablist" aria-label="Operational Theater">
          {SCENARIO_LIST.map((sc) => {
            const active = sc.id === scenario;
            return (
              <button
                key={sc.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={switchingScenario}
                className={`scenario-pill ${active ? 'active' : ''}`}
                onClick={() => onSelectScenario(sc.id)}
              >
                {sc.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right: Quick Demo Actions */}
      <div className="topbar-right">
        {/* Inject Threat Dropdown */}
        <div className="dropdown-anchor" ref={menuRef}>
          <button
            type="button"
            className={`tac-btn ${injectMode === 'jamming' ? 'danger' : injectMode === 'spoofing' ? 'amber' : 'danger'}`}
            onClick={() => setInjectMenuOpen((v) => !v)}
          >
            <Zap size={13} />
            <span>{injectMode ? `Click Map (${injectMode.toUpperCase()})` : 'Inject Threat'}</span>
            <ChevronDown size={13} />
          </button>

          {injectMenuOpen && (
            <div className="dropdown-menu">
              <div className="dropdown-section-label">Instant Inject (Current Viewport)</div>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  setInjectMenuOpen(false);
                  onQuickInject('jamming');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Radio size={14} color="#ff3b5c" />
                  <span>Barrage Jamming Wave</span>
                </span>
                <span className="badge jamming">RF DENIAL</span>
              </button>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  setInjectMenuOpen(false);
                  onQuickInject('spoofing');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <ShieldAlert size={14} color="#ffb020" />
                  <span>GPS Spoofing Emitter</span>
                </span>
                <span className="badge spoofing">MEACON</span>
              </button>

              <div className="dropdown-divider" />
              <div className="dropdown-section-label">Tactical Map Placement</div>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  setInjectMenuOpen(false);
                  onToggleMapInject(injectMode === 'jamming' ? null : 'jamming');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Crosshair size={14} color="#ff3b5c" />
                  <span>Click Map to Place Jammer</span>
                </span>
                <MapPin size={13} color="#8ea3c1" />
              </button>
              <button
                type="button"
                className="dropdown-item"
                onClick={() => {
                  setInjectMenuOpen(false);
                  onToggleMapInject(injectMode === 'spoofing' ? null : 'spoofing');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Crosshair size={14} color="#ffb020" />
                  <span>Click Map to Place Spoofer</span>
                </span>
                <MapPin size={13} color="#8ea3c1" />
              </button>
            </div>
          )}
        </div>

        {/* Hidden CSV input */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.txt,.log"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />

        <button
          type="button"
          className="tac-btn"
          disabled={uploadingCsv}
          onClick={() => fileInputRef.current?.click()}
          title="Upload Google Android GNSSLogger Raw CSV"
        >
          <Upload size={13} />
          <span>{uploadingCsv ? 'Parsing CSV...' : 'GNSSLogger CSV'}</span>
        </button>

        <button
          type="button"
          className="tac-btn primary"
          onClick={onOpenQr}
          title="Pair a smartphone over Wi-Fi as a live terrestrial EW sensor"
        >
          <QrCode size={13} />
          <span>Connect Phone (QR)</span>
        </button>

        <button
          type="button"
          className="tac-btn"
          onClick={handleDownloadAllCot}
          title="Export all active EW emitters as MIL-STD-2525 ATAK Cursor-on-Target XML"
        >
          <Download size={13} />
          <span>ATAK CoT</span>
        </button>
      </div>
    </header>
  );
};
