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
      width: 224,
      margin: 2,
      color: {
        dark: '#121417',
        light: '#f4f4f0',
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
            <Smartphone size={16} strokeWidth={1.5} className="icon-muted" />
            <span id="qr-modal-title" style={{ fontSize: 15, fontWeight: 500 }}>
              Pair field sensor
            </span>
          </div>
          <button
            type="button"
            className="btn btn-icon-only btn-sm"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 13, color: 'var(--fg-secondary)', lineHeight: 1.55 }}>
            Scan with a smartphone to open the Jammap field sensor with live GPS, IMU velocity, and
            offline store-and-forward sync.
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              padding: 16,
              background: '#f4f4f0',
              border: '1px solid var(--line)',
              borderRadius: 6,
            }}
          >
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="Jammap field sensor QR code"
                width={216}
                height={216}
                style={{ display: 'block', borderRadius: 4 }}
              />
            ) : (
              <div
                className="mono"
                style={{
                  width: 216,
                  height: 216,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#697079',
                  fontSize: 12,
                }}
              >
                Generating QR...
              </div>
            )}
          </div>

          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <label
                htmlFor="lan-host-input"
                style={{ fontSize: 12, color: 'var(--fg-muted)', fontWeight: 500 }}
              >
                Sensor host origin
              </label>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void syncNetworkEndpoints()}
                title="Re-check public HTTPS tunnel and LAN IP"
              >
                <RefreshCw size={16} strokeWidth={1.5} />
                <span>Refresh</span>
              </button>
            </div>

            <input
              id="lan-host-input"
              type="text"
              className="field-input"
              value={baseOrigin}
              onChange={(e) => setBaseOrigin(e.target.value)}
              placeholder="https://xxxx.lhr.life or http://192.168.1.118:5173"
            />

            {(publicUrl && normalizedOrigin === publicUrl) ||
            (!isLocalhost && normalizedOrigin.startsWith('https://')) ? (
              <div
                className="mono"
                style={{
                  marginTop: 8,
                  fontSize: 12,
                  color: 'var(--nominal)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  lineHeight: 1.4,
                }}
              >
                <Wifi size={16} strokeWidth={1.5} />
                <span>Public HTTPS active for cellular and Wi-Fi phones with live GPS</span>
              </div>
            ) : isLocalhost ? (
              <div
                className="mono"
                style={{
                  marginTop: 8,
                  fontSize: 12,
                  color: 'var(--spoofing)',
                  lineHeight: 1.45,
                }}
              >
                Replace localhost with your LAN IP
                {lanIp ? ` (http://${lanIp}:5173)` : ''} or run ./scripts/run_dev.sh to open a
                public HTTPS tunnel.
              </div>
            ) : null}
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              background: 'var(--bg)',
              border: '1px solid var(--line)',
              borderRadius: 6,
              padding: '8px 12px',
            }}
          >
            <span
              className="mono"
              style={{
                fontSize: 12,
                color: 'var(--fg-secondary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {sensorUrl}
            </span>
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              <button type="button" className="btn btn-sm" onClick={handleCopy}>
                {copied ? (
                  <Check size={16} strokeWidth={1.5} />
                ) : (
                  <Copy size={16} strokeWidth={1.5} />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <a
                href="/sensor"
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm btn-primary"
              >
                <ExternalLink size={16} strokeWidth={1.5} />
                <span>Open</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
