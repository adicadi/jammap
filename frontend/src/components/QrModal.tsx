import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, ExternalLink, RefreshCw, Smartphone, Wifi, X } from 'lucide-react';

interface QrModalProps {
  open: boolean;
  onClose: () => void;
}

export const QrModal: React.FC<QrModalProps> = ({ open, onClose }) => {
  const [baseOrigin, setBaseOrigin] = useState(() => window.location.origin);
  const [publicUrl, setPublicUrl] = useState<string | null>(null);
  const [lanIp, setLanIp] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const normalizedOrigin = baseOrigin.trim().replace(/\/+$/, '');
  const sensorUrl = `${normalizedOrigin}/sensor`;

  const syncNetworkEndpoints = useCallback(async () => {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return;
      const data: { lan_ip?: string | null; public_url?: string | null } = await res.json();
      setPublicUrl(data.public_url || null);
      setLanIp(data.lan_ip || null);
      if (data.public_url) {
        setBaseOrigin(data.public_url);
      } else if (
        data.lan_ip &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ) {
        const port = window.location.port ? `:${window.location.port}` : '';
        setBaseOrigin(`${window.location.protocol}//${data.lan_ip}${port}`);
      }
    } catch {
      // keep current origin on error
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void syncNetworkEndpoints();
  }, [open, syncNetworkEndpoints]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    QRCode.toDataURL(sensorUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#070b12',
        light: '#f1f5f9',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, sensorUrl]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isLocalhost =
    normalizedOrigin.includes('localhost') || normalizedOrigin.includes('127.0.0.1');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sensorUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Smartphone size={16} color="#00e5ff" />
            <span
              id="qr-modal-title"
              className="mono"
              style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: '0.08em' }}
            >
              PAIR FIELD SENSOR NODE (PWA)
            </span>
          </div>
          <button
            type="button"
            className="tac-btn"
            style={{ padding: '0 7px', height: 26 }}
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            Scan with any smartphone on the same Wi-Fi network to turn it into a live JAMMAP
            terrestrial GNSS &amp; IMU sensor with offline Store-and-Forward capability.
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              padding: '12px',
              background: '#070b12',
              border: '1px solid var(--border-hairline)',
              borderRadius: 6,
            }}
          >
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="JAMMAP Mobile Field Sensor QR Code"
                width={220}
                height={220}
                style={{ borderRadius: 4, display: 'block' }}
              />
            ) : (
              <div
                className="mono"
                style={{
                  width: 220,
                  height: 220,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--text-muted)',
                  fontSize: 11,
                }}
              >
                GENERATING QR...
              </div>
            )}
          </div>

          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 5,
              }}
            >
              <label
                htmlFor="lan-host-input"
                className="mono"
                style={{
                  fontSize: 10,
                  color: 'var(--text-muted)',
                  letterSpacing: '0.08em',
                }}
              >
                SENSOR HOST ORIGIN (AUTO-DETECTED)
              </label>
              <button
                type="button"
                className="tac-btn"
                style={{ height: 22, padding: '0 7px', fontSize: 10 }}
                onClick={() => void syncNetworkEndpoints()}
                title="Re-check public HTTPS tunnel and LAN IP"
              >
                <RefreshCw size={10} />
                <span>Refresh</span>
              </button>
            </div>
            <input
              id="lan-host-input"
              type="text"
              className="tac-input"
              value={baseOrigin}
              onChange={(e) => setBaseOrigin(e.target.value)}
              placeholder="https://xxxx.lhr.life or http://192.168.1.118:5173"
            />
            {publicUrl && normalizedOrigin === publicUrl ? (
              <div
                className="mono"
                style={{
                  marginTop: 5,
                  fontSize: 10,
                  color: 'var(--nominal)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  lineHeight: 1.4,
                }}
              >
                <Wifi size={11} />
                <span>PUBLIC HTTPS TUNNEL ACTIVE — WORKS ON ANY 5G / WI-FI PHONE + LIVE GPS</span>
              </div>
            ) : isLocalhost ? (
              <div
                className="mono"
                style={{
                  marginTop: 5,
                  fontSize: 10,
                  color: 'var(--spoofing)',
                  lineHeight: 1.4,
                }}
              >
                Tip: Replace <code>localhost</code> with your Mac&apos;s LAN IP
                {lanIp ? ` (http://${lanIp}:5173)` : ''} or run <code>./scripts/run_dev.sh</code>{' '}
                to auto-open a public HTTPS phone tunnel.
              </div>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              background: '#070b12',
              border: '1px solid var(--border-hairline)',
              borderRadius: 4,
              padding: '7px 10px',
            }}
          >
            <span
              className="mono"
              style={{
                fontSize: 11,
                color: 'var(--cyan)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {sensorUrl}
            </span>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button type="button" className="tac-btn" onClick={handleCopy}>
                {copied ? <Check size={12} color="#10b981" /> : <Copy size={12} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <a
                href="/sensor"
                target="_blank"
                rel="noreferrer"
                className="tac-btn primary"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={12} />
                <span>Open</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
