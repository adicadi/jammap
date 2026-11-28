import React, { useState } from 'react';
import { EyeOff, Radio, ShieldAlert, Activity, Target } from 'lucide-react';
import type { AlertItem, Emitter, SelectedEntity } from '../types';
import {
  CLASSIFICATION_LABEL,
  formatCoord,
  formatDistance,
  formatPercent,
  formatUtcTime,
} from '../utils/tactical';

interface ThreatFeedProps {
  emitters: Emitter[];
  alerts: AlertItem[];
  selected: SelectedEntity;
  onSelectEmitter: (emitter: Emitter) => void;
  onSelectAlert: (alert: AlertItem) => void;
}

export const ThreatFeed: React.FC<ThreatFeedProps> = ({
  emitters,
  alerts,
  selected,
  onSelectEmitter,
  onSelectAlert,
}) => {
  const [tab, setTab] = useState<'emitters' | 'alerts'>('emitters');

  return (
    <aside className="right-rail" aria-label="EW Threat Intelligence Feed">
      <div className="rail-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'emitters'}
          className={`rail-tab ${tab === 'emitters' ? 'active' : ''}`}
          onClick={() => setTab('emitters')}
        >
          <Target size={13} />
          <span>EMITTERS</span>
          <span className="tab-count">{emitters.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'alerts'}
          className={`rail-tab ${tab === 'alerts' ? 'active' : ''}`}
          onClick={() => setTab('alerts')}
        >
          <Activity size={13} />
          <span>EW ALERTS</span>
          <span className="tab-count">{alerts.length}</span>
        </button>
      </div>

      <div className="rail-scroll">
        {tab === 'emitters' ? (
          emitters.length === 0 ? (
            <div
              style={{
                padding: '28px 14px',
                textAlign: 'center',
                color: 'var(--text-muted)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                lineHeight: 1.6,
              }}
            >
              NO ACTIVE HOSTILE EMITTERS TRIANGULATED IN CURRENT SECTOR.
              <br />
              Use <span style={{ color: 'var(--cyan)' }}>Inject Threat</span> or pair a mobile
              sensor to trigger real-time EW localization.
            </div>
          ) : (
            emitters.map((em) => {
              const isSelected = selected?.kind === 'emitter' && selected.id === em.id;
              return (
                <div
                  key={em.id}
                  role="button"
                  tabIndex={0}
                  className={`emitter-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectEmitter(em)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectEmitter(em);
                    }
                  }}
                >
                  <div className="emitter-card-top">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {em.threat_type === 'jamming' ? (
                        <Radio size={14} color="#ff3b5c" />
                      ) : (
                        <ShieldAlert size={14} color="#ffb020" />
                      )}
                      <span className="emitter-id">{em.id}</span>
                      <span className={`badge ${em.threat_type}`}>
                        {em.threat_type.toUpperCase()}
                      </span>
                    </div>

                    {!em.aircraft_visible && (
                      <span
                        className="badge blind"
                        title="Ground-level RF emitter invisible to high-altitude aircraft ADS-B / GPSJam.org"
                      >
                        <EyeOff size={10} />
                        BLIND TO ADS-B
                      </span>
                    )}
                  </div>

                  <div className="emitter-region">{em.region_label}</div>

                  <div className="emitter-grid">
                    <div>
                      <span className="emitter-kv-label">EST. POSITION</span>
                      <span className="emitter-kv-val">
                        {formatCoord(em.estimated_lat, 'lat')} {formatCoord(em.estimated_lon, 'lon')}
                      </span>
                    </div>
                    <div>
                      <span className="emitter-kv-label">CEP UNCERTAINTY</span>
                      <span className="emitter-kv-val" style={{ color: 'var(--cyan)' }}>
                        ±{formatDistance(em.cep_radius_m)}
                      </span>
                    </div>
                    <div>
                      <span className="emitter-kv-label">EST. ERP</span>
                      <span className="emitter-kv-val">{Math.round(em.estimated_erp_w)} W</span>
                    </div>
                    <div>
                      <span className="emitter-kv-label">CORROBORATION</span>
                      <span className="emitter-kv-val">
                        {em.corroborating_nodes} nodes ({formatPercent(em.confidence)})
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )
        ) : alerts.length === 0 ? (
          <div
            style={{
              padding: '28px 14px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
            }}
          >
            AWAITING LIVE EW TELEMETRY EVENTS...
          </div>
        ) : (
          alerts.map((al) => (
            <div
              key={al.id}
              role="button"
              tabIndex={0}
              className={`alert-row ${al.classification}`}
              onClick={() => onSelectAlert(al)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectAlert(al);
                }
              }}
            >
              <div className="alert-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span className={`badge ${al.classification}`}>
                    {CLASSIFICATION_LABEL[al.classification]}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--text-primary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {al.device_id}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  {formatUtcTime(al.timestamp)}
                </span>
              </div>
              <div className="alert-summary">{al.summary}</div>
              <div
                className="mono"
                style={{
                  marginTop: 5,
                  fontSize: 10,
                  color: 'var(--text-muted)',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>
                  {formatCoord(al.lat, 'lat')} {formatCoord(al.lon, 'lon')}
                </span>
                <span>CONF {formatPercent(al.confidence)}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
