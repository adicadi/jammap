import React, { useState } from 'react';
import { Activity, Radio, ShieldAlert, Target } from 'lucide-react';
import type { AlertItem, Emitter, SelectedEntity } from '../types';
import {
  CLASSIFICATION_LABEL,
  THREAT_LABEL,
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
    <aside className="right-rail" aria-label="Emitters and alerts" data-tour="feed">
      <div className="rail-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'emitters'}
          className={`rail-tab ${tab === 'emitters' ? 'active' : ''}`}
          onClick={() => setTab('emitters')}
        >
          <Target size={16} strokeWidth={1.5} className="icon-muted" />
          <span>Emitters</span>
          <span className="tab-count">{emitters.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'alerts'}
          className={`rail-tab ${tab === 'alerts' ? 'active' : ''}`}
          onClick={() => setTab('alerts')}
        >
          <Activity size={16} strokeWidth={1.5} className="icon-muted" />
          <span>Alerts</span>
          <span className="tab-count">{alerts.length}</span>
        </button>
      </div>

      <div className="rail-scroll">
        {tab === 'emitters' ? (
          emitters.length === 0 ? (
            <div className="rail-empty">
              No active emitters localized in this sector. Use Inject threat or pair a phone sensor
              to record a live wave.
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
                    <div className="emitter-id-row">
                      {em.threat_type === 'jamming' ? (
                        <Radio size={16} strokeWidth={1.5} className="icon-muted" />
                      ) : (
                        <ShieldAlert size={16} strokeWidth={1.5} className="icon-muted" />
                      )}
                      <span className="emitter-id">{em.id}</span>
                      <span className={`tag tag-${em.threat_type}`}>
                        {THREAT_LABEL[em.threat_type]}
                      </span>
                    </div>

                    {!em.aircraft_visible && (
                      <span
                        className="blind-flag"
                        title="Ground-level emitter absent from high-altitude aircraft ADS-B coverage"
                      >
                        Missed by ADS-B
                      </span>
                    )}
                  </div>

                  <div className="emitter-region">{em.region_label}</div>

                  <div className="emitter-grid">
                    <div>
                      <span className="emitter-kv-label">Position</span>
                      <span className="emitter-kv-val">
                        {formatCoord(em.estimated_lat, 'lat')} {formatCoord(em.estimated_lon, 'lon')}
                      </span>
                    </div>
                    <div>
                      <span className="emitter-kv-label">CEP radius</span>
                      <span className="emitter-kv-val">±{formatDistance(em.cep_radius_m)}</span>
                    </div>
                    <div>
                      <span className="emitter-kv-label">Estimated ERP</span>
                      <span className="emitter-kv-val">{Math.round(em.estimated_erp_w)} W</span>
                    </div>
                    <div>
                      <span className="emitter-kv-label">Corroboration</span>
                      <span className="emitter-kv-val">
                        {em.corroborating_nodes} nodes · {formatPercent(em.confidence)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
          )
        ) : alerts.length === 0 ? (
          <div className="rail-empty">Waiting for live telemetry events in this sector.</div>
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span className={`tag tag-${al.classification}`}>
                    {CLASSIFICATION_LABEL[al.classification]}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 12,
                      fontWeight: 500,
                      color: 'var(--fg)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {al.device_id}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)', flexShrink: 0 }}>
                  {formatUtcTime(al.timestamp)}
                </span>
              </div>

              <div className="alert-summary">{al.summary}</div>

              <div className="alert-meta">
                <span>
                  {formatCoord(al.lat, 'lat')} {formatCoord(al.lon, 'lon')}
                </span>
                <span>Confidence {formatPercent(al.confidence)}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
