import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Compass,
  Navigation,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Wifi,
  WifiOff,
  Building2,
} from 'lucide-react';
import type { DeviceType, TelemetryIn, TelemetryRecord } from '../types';
import { postTelemetry, syncBatch, uploadGnssLogger } from '../api/client';
import {
  CLASSIFICATION_COLOR,
  CLASSIFICATION_LABEL,
  formatCoord,
  formatPercent,
  formatSigned,
  formatUtcTime,
} from '../utils/tactical';

const QUEUE_STORAGE_KEY = 'jammap_store_forward_queue_v1';
const DEVICE_ID_KEY = 'jammap_pwa_device_id';
const BERLIN_FALLBACK = { lat: 52.52, lon: 13.405, accuracy_m: 12.0 };

type SimPreset = 'normal' | 'multipath' | 'jamming' | 'spoofing';

function getOrCreateDeviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY);
    if (saved) return saved;
    const id = `pwa-berlin-${Math.floor(1000 + Math.random() * 9000)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return 'pwa-berlin-01';
  }
}

function loadQueue(): TelemetryIn[] {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TelemetryIn[]) : [];
  } catch {
    return [];
  }
}

export const SensorPwa: React.FC = () => {
  const [deviceId, setDeviceId] = useState<string>(getOrCreateDeviceId);
  const [deviceType, setDeviceType] = useState<DeviceType>('mobile_pwa');
  const [stealthMode, setStealthMode] = useState<boolean>(false);
  const [autoStream, setAutoStream] = useState<boolean>(false);

  // GPS state
  const [gpsStatus, setGpsStatus] = useState<'acquiring' | 'locked' | 'fallback'>('acquiring');
  const [coords, setCoords] = useState<{
    lat: number;
    lon: number;
    altitude_m: number;
    accuracy_m: number;
    speed_mps: number;
  }>({
    lat: BERLIN_FALLBACK.lat,
    lon: BERLIN_FALLBACK.lon,
    altitude_m: 34.0,
    accuracy_m: BERLIN_FALLBACK.accuracy_m,
    speed_mps: 0.4,
  });

  // IMU state
  const [imuSupported, setImuSupported] = useState<boolean>(typeof window !== 'undefined' && 'DeviceMotionEvent' in window);
  const [imuActive, setImuActive] = useState<boolean>(false);
  const [imuAccel, setImuAccel] = useState<number>(0);
  const [imuSpeedMps, setImuSpeedMps] = useState<number>(0.4);

  // Queue + Network feedback
  const [queue, setQueue] = useState<TelemetryIn[]>(loadQueue);
  const [sending, setSending] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [uploadingCsv, setUploadingCsv] = useState<boolean>(false);
  const [lastRecord, setLastRecord] = useState<TelemetryRecord | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ tone: 'info' | 'ok' | 'err'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Persist deviceId
  useEffect(() => {
    try {
      localStorage.setItem(DEVICE_ID_KEY, deviceId);
    } catch {
      // ignore
    }
  }, [deviceId]);

  // Persist Store-and-Forward queue
  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    } catch {
      // ignore
    }
  }, [queue]);

  // Watch Browser Geolocation
  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setGpsStatus('fallback');
      return;
    }

    const fallbackTimer = window.setTimeout(() => {
      setGpsStatus((curr) => (curr === 'acquiring' ? 'fallback' : curr));
    }, 6000);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        window.clearTimeout(fallbackTimer);
        setGpsStatus('locked');
        setCoords({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          altitude_m:
            pos.coords.altitude != null && Number.isFinite(pos.coords.altitude)
              ? pos.coords.altitude
              : 34.0,
          accuracy_m:
            pos.coords.accuracy != null &&
            Number.isFinite(pos.coords.accuracy) &&
            pos.coords.accuracy >= 0
              ? pos.coords.accuracy
              : 8.0,
          speed_mps:
            pos.coords.speed != null &&
            Number.isFinite(pos.coords.speed) &&
            pos.coords.speed >= 0
              ? pos.coords.speed
              : 0.5,
        });
      },
      () => {
        window.clearTimeout(fallbackTimer);
        setGpsStatus('fallback');
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 10000 },
    );

    return () => {
      window.clearTimeout(fallbackTimer);
      navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  // DeviceMotion IMU listener
  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setImuSupported(false);
      return;
    }

    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.acceleration || e.accelerationIncludingGravity;
      if (!a) return;
      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      const az = a.z ?? 0;
      const rawMag = Math.sqrt(ax * ax + ay * ay + az * az);
      const net = e.acceleration ? rawMag : Math.max(0, Math.abs(rawMag - 9.81));
      setImuActive(true);
      setImuAccel(Number(net.toFixed(2)));
      // Smooth low-pass estimate of pedestrian/vehicle IMU speed
      setImuSpeedMps((prev) => Number(Math.max(0, prev * 0.78 + net * 0.45).toFixed(2)));
    };

    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, []);

  const requestIosImuPermission = async () => {
    try {
      const dm = DeviceMotionEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof dm.requestPermission === 'function') {
        const res = await dm.requestPermission();
        if (res === 'granted') {
          setImuActive(true);
          setStatusBanner({ tone: 'ok', text: 'IMU motion sensors enabled.' });
        }
      }
    } catch {
      setStatusBanner({ tone: 'err', text: 'IMU permission denied or unsupported.' });
    }
  };

  const buildPayload = (preset: SimPreset): TelemetryIn => {
    const now = new Date().toISOString();
    // Keep fallback micro-jitter tiny (~2-3 m) so rapid taps never trigger >80 m/s position-jump spoofing
    const jitterLat = gpsStatus === 'fallback' ? (Math.random() - 0.5) * 0.00003 : 0;
    const jitterLon = gpsStatus === 'fallback' ? (Math.random() - 0.5) * 0.00004 : 0;
    const lat = Number((coords.lat + jitterLat).toFixed(6));
    const lon = Number((coords.lon + jitterLon).toFixed(6));
    const baseDelivery = stealthMode ? 'store_forward' : 'live';

    switch (preset) {
      case 'normal':
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: coords.altitude_m,
          accuracy_m: Math.min(coords.accuracy_m, 4.5),
          mean_cn0_dbhz: Number((37.8 + Math.random() * 2.5).toFixed(1)),
          cn0_std_dbhz: 2.8,
          agc_db: -1.4,
          agc_baseline_db: -1.5,
          satellites_visible: 18,
          satellites_used: 13,
          constellations: {
            GPS: { count: 5, mean_cn0: 38.9 },
            GALILEO: { count: 4, mean_cn0: 39.4 },
            GLONASS: { count: 2, mean_cn0: 37.2 },
            BEIDOU: { count: 2, mean_cn0: 38.1 },
          },
          clock_bias_ns: 95.0,
          clock_bias_jump_ns: 4.0,
          gnss_speed_mps: coords.speed_mps,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 2.1,
          delivery_mode: baseDelivery,
          simulated_label: 'normal',
        };

      case 'multipath':
        // Low C/N0 + low sat count, BUT nominal AGC delta (-0.4 dB) -> anti-false-positive filter!
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: coords.altitude_m,
          accuracy_m: 18.5,
          mean_cn0_dbhz: Number((20.4 + Math.random() * 2.4).toFixed(1)),
          cn0_std_dbhz: 5.2,
          agc_db: -1.9,
          agc_baseline_db: -1.5,
          satellites_visible: 9,
          satellites_used: 4,
          constellations: {
            GPS: { count: 2, mean_cn0: 21.8 },
            GALILEO: { count: 1, mean_cn0: 19.6 },
            GLONASS: { count: 1, mean_cn0: 20.1 },
          },
          clock_bias_ns: 112.0,
          clock_bias_jump_ns: 15.0,
          gnss_speed_mps: coords.speed_mps,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 11.0,
          delivery_mode: baseDelivery,
          simulated_label: 'multipath',
        };

      case 'jamming':
        // Sharp AGC front-end compression (-8.8 dB delta) + multi-constellation C/N0 collapse
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: coords.altitude_m,
          accuracy_m: 64.0,
          mean_cn0_dbhz: Number((15.2 + Math.random() * 2.5).toFixed(1)),
          cn0_std_dbhz: 1.9,
          agc_db: -10.3,
          agc_baseline_db: -1.5,
          satellites_visible: 14,
          satellites_used: 2,
          constellations: {
            GPS: { count: 4, mean_cn0: 15.9 },
            GALILEO: { count: 4, mean_cn0: 16.3 },
            GLONASS: { count: 3, mean_cn0: 15.1 },
            BEIDOU: { count: 3, mean_cn0: 16.0 },
          },
          clock_bias_ns: 128.0,
          clock_bias_jump_ns: 18.0,
          gnss_speed_mps: coords.speed_mps,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 6.5,
          delivery_mode: baseDelivery,
          simulated_label: 'jamming',
        };

      case 'spoofing':
        // Unusually high/uniform C/N0 + clock jump + IMU velocity divergence + constellation split
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: coords.altitude_m,
          accuracy_m: 3.1,
          mean_cn0_dbhz: Number((43.4 + Math.random() * 1.4).toFixed(1)),
          cn0_std_dbhz: 0.45,
          agc_db: -1.1,
          agc_baseline_db: -1.5,
          satellites_visible: 16,
          satellites_used: 12,
          constellations: {
            GPS: { count: 8, mean_cn0: 45.2 },
            GALILEO: { count: 4, mean_cn0: 36.1 },
            GLONASS: { count: 4, mean_cn0: 35.4 },
          },
          clock_bias_ns: 1640.0,
          clock_bias_jump_ns: 1420.0,
          gnss_speed_mps: 31.4,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 168.0,
          delivery_mode: baseDelivery,
          simulated_label: 'spoofing',
        };
    }
  };

  const dispatchTelemetry = async (preset: SimPreset) => {
    const payload = buildPayload(preset);

    if (stealthMode) {
      setQueue((prev) => [...prev, payload]);
      setStatusBanner({
        tone: 'info',
        text: `Packet queued locally (${preset.toUpperCase()}). Stealth comms-denied mode active.`,
      });
      return;
    }

    setSending(true);
    try {
      const rec = await postTelemetry(payload);
      setLastRecord(rec);
      setStatusBanner({
        tone: 'ok',
        text: `Transmitted ${preset.toUpperCase()} → Backend classified: ${rec.classification.toUpperCase()} (${formatPercent(rec.confidence)})`,
      });
    } catch (err: unknown) {
      // Auto-fallback to store-and-forward queue if unreachable!
      setQueue((prev) => [...prev, { ...payload, delivery_mode: 'store_forward' }]);
      setStatusBanner({
        tone: 'err',
        text: `Link disrupted (${err instanceof Error ? err.message : 'offline'}). Buffered to Store-and-Forward queue.`,
      });
    } finally {
      setSending(false);
    }
  };

  // Optional 5s live heartbeat
  useEffect(() => {
    if (!autoStream) return;
    const id = window.setInterval(() => {
      void dispatchTelemetry('normal');
    }, 5000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStream, stealthMode, deviceId, deviceType, coords.lat, coords.lon]);

  const handleBurstSync = async () => {
    if (queue.length === 0 || syncing) return;
    setSyncing(true);
    try {
      const res = await syncBatch(deviceId.trim() || 'pwa-field-01', queue);
      setQueue([]);
      if (res.records && res.records.length > 0) {
        setLastRecord(res.records[res.records.length - 1]);
      }
      setStatusBanner({
        tone: 'ok',
        text: `Burst Sync complete: ${res.ingested} packets ingested, ${res.threats_detected} EW threats detected.`,
      });
    } catch (err: unknown) {
      setStatusBanner({
        tone: 'err',
        text: `Burst Sync failed: ${err instanceof Error ? err.message : 'Server unreachable'}`,
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleUploadCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setUploadingCsv(true);
    try {
      const res = await uploadGnssLogger(file);
      if (res.records && res.records.length > 0) {
        setLastRecord(res.records[res.records.length - 1]);
      }
      setStatusBanner({
        tone: 'ok',
        text: `GNSSLogger CSV uploaded: ${res.epochs_ingested} epochs ingested into live C2.`,
      });
    } catch (err: unknown) {
      setStatusBanner({
        tone: 'err',
        text: `CSV upload failed: ${err instanceof Error ? err.message : 'Invalid file'}`,
      });
    } finally {
      setUploadingCsv(false);
    }
  };

  return (
    <main className="pwa-shell">
      <div className="pwa-container">
        {/* Header */}
        <header
          className="pwa-card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <div>
            <div
              className="mono"
              style={{
                fontSize: 15,
                fontWeight: 700,
                letterSpacing: '0.12em',
                display: 'flex',
                alignItems: 'center',
                gap: 7,
              }}
            >
              <Radio size={16} color="#00e5ff" />
              JAMMAP SENSOR
            </div>
            <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)', marginTop: 2 }}>
              MOBILE FIELD NODE // EDTH BERLIN
            </div>
          </div>

          <a
            href="/"
            className="tac-btn"
            style={{ textDecoration: 'none', height: 32 }}
            title="Return to Tactical C2 Dashboard"
          >
            <ArrowLeft size={13} />
            <span>C2 Map</span>
          </a>
        </header>

        {/* Live GPS + IMU Telemetry Card */}
        <section className="pwa-card">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10,
            }}
          >
            <span
              className="mono"
              style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '0.09em', color: 'var(--cyan)' }}
            >
              LIVE HARDWARE SENSORS
            </span>
            <span
              className={`badge ${gpsStatus === 'locked' ? 'normal' : gpsStatus === 'fallback' ? 'spoofing' : 'cyan'}`}
            >
              <Navigation size={10} />
              {gpsStatus === 'locked'
                ? 'GPS LOCK'
                : gpsStatus === 'fallback'
                  ? 'BERLIN FALLBACK'
                  : 'ACQUIRING GPS'}
            </span>
          </div>

          <div className="telemetry-mini-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <div className="mini-stat">
              <div className="mini-stat-label">POSITION (WGS84)</div>
              <div className="mini-stat-val" style={{ fontSize: 11.5 }}>
                {formatCoord(coords.lat, 'lat')}
                <br />
                {formatCoord(coords.lon, 'lon')}
              </div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-label">ACCURACY / GNSS SPD</div>
              <div className="mini-stat-val" style={{ fontSize: 12 }}>
                ±{Math.round(coords.accuracy_m)} m
                <br />
                <span style={{ color: 'var(--cyan)' }}>{coords.speed_mps.toFixed(1)} m/s</span>
              </div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-label">IMU ACCEL (NET)</div>
              <div className="mini-stat-val" style={{ fontSize: 12 }}>
                {imuActive ? `${imuAccel.toFixed(2)} m/s²` : imuSupported ? 'STANDBY' : 'N/A'}
              </div>
            </div>
            <div className="mini-stat">
              <div className="mini-stat-label">IMU EST. SPEED</div>
              <div className="mini-stat-val" style={{ fontSize: 12, color: 'var(--nominal)' }}>
                {imuSpeedMps.toFixed(1)} m/s
              </div>
            </div>
          </div>

          {imuSupported && !imuActive && (
            <button
              type="button"
              className="tac-btn"
              style={{ width: '100%', justifyContent: 'center', marginTop: 9, height: 34 }}
              onClick={requestIosImuPermission}
            >
              <Compass size={13} />
              <span>Enable Phone IMU Motion Sensor</span>
            </button>
          )}
        </section>

        {/* Device Identity */}
        <section className="pwa-card">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1.2fr 1fr',
              gap: 8,
            }}
          >
            <div>
              <label
                htmlFor="pwa-device-id"
                className="mono"
                style={{ fontSize: 9.5, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}
              >
                DEVICE CALLSIGN
              </label>
              <input
                id="pwa-device-id"
                type="text"
                className="tac-input"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="pwa-device-type"
                className="mono"
                style={{ fontSize: 9.5, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}
              >
                NODE CLASS
              </label>
              <select
                id="pwa-device-type"
                className="tac-input"
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value)}
              >
                <option value="mobile_pwa">mobile_pwa</option>
                <option value="android_raw">android_raw</option>
                <option value="border_patrol">border_patrol</option>
              </select>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 10,
              paddingTop: 10,
              borderTop: '1px solid var(--border-hairline)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Activity size={14} color={autoStream ? '#10b981' : '#586d8a'} />
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                AUTO HEARTBEAT (5s)
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoStream}
              className={`switch-track ${autoStream ? 'on' : ''}`}
              style={
                autoStream
                  ? { background: 'rgba(16,185,129,0.3)', borderColor: '#10b981' }
                  : undefined
              }
              onClick={() => setAutoStream((v) => !v)}
            >
              <span
                className="switch-thumb"
                style={autoStream ? { background: '#10b981' } : undefined}
              />
            </button>
          </div>
        </section>

        {/* Stealth / Comms-Denied Store-and-Forward Toggle */}
        <section
          className="pwa-card"
          style={{
            borderColor: stealthMode ? 'rgba(255, 176, 32, 0.55)' : 'var(--border-hairline)',
            background: stealthMode ? 'rgba(32, 22, 8, 0.72)' : 'rgba(14, 21, 34, 0.92)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div
                className="mono"
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: stealthMode ? 'var(--spoofing)' : 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {stealthMode ? <WifiOff size={14} /> : <Wifi size={14} color="#10b981" />}
                <span>STEALTH / COMMS-DENIED MODE</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3 }}>
                {stealthMode
                  ? 'Store-and-Forward ON — packets buffer offline in localStorage.'
                  : 'Live RF telemetry streaming directly to C2 backend.'}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={stealthMode}
              className={`switch-track ${stealthMode ? 'on' : ''}`}
              onClick={() => setStealthMode((v) => !v)}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div
            style={{
              marginTop: 11,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              BUFFERED QUEUE:{' '}
              <strong style={{ color: queue.length > 0 ? 'var(--spoofing)' : 'var(--text-primary)' }}>
                {queue.length} PKTS
              </strong>
            </div>
            <button
              type="button"
              className={`tac-btn ${queue.length > 0 ? 'amber' : ''}`}
              style={{ height: 34, padding: '0 13px' }}
              disabled={queue.length === 0 || syncing}
              onClick={handleBurstSync}
            >
              <Send size={13} />
              <span>{syncing ? 'Syncing...' : `Burst Sync Now (${queue.length})`}</span>
            </button>
          </div>
        </section>

        {/* Live Field Simulation Triggers */}
        <section className="pwa-card">
          <div
            className="mono"
            style={{
              fontSize: 10.5,
              fontWeight: 700,
              letterSpacing: '0.09em',
              color: 'var(--text-secondary)',
              marginBottom: 9,
            }}
          >
            LIVE FIELD RF SIMULATION (TAGGED AT PHONE GPS)
          </div>

          <div className="pwa-sim-grid">
            <button
              type="button"
              className="pwa-sim-btn normal"
              disabled={sending}
              onClick={() => dispatchTelemetry('normal')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#34d399', fontWeight: 700, fontSize: 12.5 }}>
                <ShieldCheck size={15} />
                Normal
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                C/N0 39 dB-Hz • AGC 0 dB
              </div>
            </button>

            <button
              type="button"
              className="pwa-sim-btn multipath"
              disabled={sending}
              onClick={() => dispatchTelemetry('multipath')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#c78aff', fontWeight: 700, fontSize: 12.5 }}>
                <Building2 size={15} />
                Tunnel / Multipath
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                Low C/N0 • Nominal AGC
              </div>
            </button>

            <button
              type="button"
              className="pwa-sim-btn jamming"
              disabled={sending}
              onClick={() => dispatchTelemetry('jamming')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#ff6b84', fontWeight: 700, fontSize: 12.5 }}>
                <Radio size={15} />
                Barrage Jamming
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                AGC -8.8 dB • C/N0 16 dB
              </div>
            </button>

            <button
              type="button"
              className="pwa-sim-btn spoofing"
              disabled={sending}
              onClick={() => dispatchTelemetry('spoofing')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#ffc554', fontWeight: 700, fontSize: 12.5 }}>
                <ShieldAlert size={15} />
                GPS Spoofing
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                C/N0 44 dB • IMU + Clk Jump
              </div>
            </button>
          </div>
        </section>

        {/* Status Banner */}
        {statusBanner && (
          <div
            className="pwa-card mono"
            style={{
              fontSize: 11,
              lineHeight: 1.45,
              borderColor:
                statusBanner.tone === 'ok'
                  ? 'rgba(16,185,129,0.55)'
                  : statusBanner.tone === 'err'
                    ? 'rgba(255,59,92,0.55)'
                    : 'rgba(0,229,255,0.45)',
              color:
                statusBanner.tone === 'ok'
                  ? '#6ee7b7'
                  : statusBanner.tone === 'err'
                    ? '#ff94a7'
                    : 'var(--cyan)',
            }}
          >
            {statusBanner.text}
          </div>
        )}

        {/* Backend Classification Verdict Card */}
        {lastRecord && (
          <section
            className="pwa-card"
            style={{
              borderColor: CLASSIFICATION_COLOR[lastRecord.classification],
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                BACKEND RF ENGINE VERDICT
              </span>
              <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                {formatUtcTime(lastRecord.timestamp)}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span
                className={`badge ${lastRecord.classification}`}
                style={{ fontSize: 12, padding: '4px 10px' }}
              >
                {CLASSIFICATION_LABEL[lastRecord.classification]}
              </span>
              <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
                CONF {formatPercent(lastRecord.confidence)}
              </span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                AGC Δ{' '}
                {lastRecord.agc_delta_db != null
                  ? `${formatSigned(lastRecord.agc_delta_db)} dB`
                  : 'N/A'}
              </span>
            </div>

            {lastRecord.reasons && lastRecord.reasons.length > 0 && (
              <ul className="reason-list">
                {lastRecord.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Direct Android GNSSLogger CSV Upload */}
        <section className="pwa-card">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt,.log"
            style={{ display: 'none' }}
            onChange={handleUploadCsv}
          />
          <button
            type="button"
            className="tac-btn primary"
            style={{ width: '100%', justifyContent: 'center', height: 40, fontSize: 12 }}
            disabled={uploadingCsv}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            <span>
              {uploadingCsv ? 'Uploading GNSSLogger CSV...' : 'Upload Android GNSSLogger CSV'}
            </span>
          </button>
        </section>
      </div>
    </main>
  );
};
