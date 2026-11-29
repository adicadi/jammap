import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Building2,
  Compass,
  Navigation,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { DeviceType, LoraIngestResponse, TelemetryIn, TelemetryRecord } from '../types';
import { postTelemetry, relayViaLoraMesh, syncBatch, uploadGnssLogger } from '../api/client';
import {
  CLASSIFICATION_LABEL,
  formatCoord,
  formatPercent,
  formatSigned,
  formatUtcTime,
} from '../utils/tactical';

const QUEUE_STORAGE_KEY = 'jammap_store_forward_queue_v1';
const DEVICE_ID_KEY = 'jammap_pwa_device_id';
const LAST_REAL_COORDS_KEY = 'jammap_last_real_coords_v1';

type SimPreset = 'normal' | 'multipath' | 'jamming' | 'spoofing';

interface DeviceCoords {
  lat: number;
  lon: number;
  altitude_m: number;
  accuracy_m: number;
  speed_mps: number;
}

function getOrCreateDeviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY);
    if (saved) return saved;
    const id = `pwa-node-${Math.floor(1000 + Math.random() * 9000)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return 'pwa-node-01';
  }
}

function loadLastRealCoords(): DeviceCoords | null {
  try {
    const raw = localStorage.getItem(LAST_REAL_COORDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceCoords>;
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lon === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lon)
    ) {
      return {
        lat: parsed.lat,
        lon: parsed.lon,
        altitude_m: typeof parsed.altitude_m === 'number' ? parsed.altitude_m : 34.0,
        accuracy_m: typeof parsed.accuracy_m === 'number' ? parsed.accuracy_m : 15.0,
        speed_mps: typeof parsed.speed_mps === 'number' ? parsed.speed_mps : 0.0,
      };
    }
    return null;
  } catch {
    return null;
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
  const [autoStream, setAutoStream] = useState<boolean>(true);
  const [activePreset, setActivePreset] = useState<SimPreset>('normal');
  const [packetsSent, setPacketsSent] = useState<number>(0);

  const [coords, setCoords] = useState<DeviceCoords | null>(loadLastRealCoords);
  const [gpsStatus, setGpsStatus] = useState<'acquiring' | 'locked' | 'denied' | 'unavailable'>(
    () => (loadLastRealCoords() ? 'locked' : 'acquiring'),
  );
  const [gpsRetryNonce, setGpsRetryNonce] = useState<number>(0);

  const [imuSupported, setImuSupported] = useState<boolean>(
    typeof window !== 'undefined' && 'DeviceMotionEvent' in window,
  );
  const [imuActive, setImuActive] = useState<boolean>(false);
  const [imuAccel, setImuAccel] = useState<number>(0);
  const [imuSpeedMps, setImuSpeedMps] = useState<number>(0.4);

  const [queue, setQueue] = useState<TelemetryIn[]>(loadQueue);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [relayingLora, setRelayingLora] = useState<boolean>(false);
  const [lastLora, setLastLora] = useState<LoraIngestResponse | null>(null);
  const [uploadingCsv, setUploadingCsv] = useState<boolean>(false);
  const [lastRecord, setLastRecord] = useState<TelemetryRecord | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'info' | 'ok' | 'err';
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const activePresetRef = useRef<SimPreset>('normal');
  activePresetRef.current = activePreset;
  const initialSentRef = useRef<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem(DEVICE_ID_KEY, deviceId);
    } catch {
      // ignore
    }
  }, [deviceId]);

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    } catch {
      // ignore
    }
  }, [queue]);

  // Real Device Geolocation: fast network/coarse fix + continuous high-accuracy GPS refinement (zero fake fallback)
  useEffect(() => {
    if (!('geolocation' in navigator)) {
      setGpsStatus('unavailable');
      return;
    }

    const applyPosition = (pos: GeolocationPosition) => {
      const next: DeviceCoords = {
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
            : 12.0,
        speed_mps:
          pos.coords.speed != null &&
          Number.isFinite(pos.coords.speed) &&
          pos.coords.speed >= 0
            ? pos.coords.speed
            : 0.0,
      };
      setCoords(next);
      setGpsStatus('locked');
      try {
        localStorage.setItem(LAST_REAL_COORDS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
    };

    const handleGeoError = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setGpsStatus('denied');
      } else {
        setGpsStatus((curr) => (curr === 'locked' ? 'locked' : 'unavailable'));
      }
    };

    // Stage 1: Quick coarse/Wi-Fi/cell fix so indoor devices lock onto their real city immediately
    navigator.geolocation.getCurrentPosition(applyPosition, handleGeoError, {
      enableHighAccuracy: false,
      maximumAge: 60000,
      timeout: 15000,
    });

    // Stage 2: Continuous high-accuracy GPS refinement
    const watchId = navigator.geolocation.watchPosition(applyPosition, handleGeoError, {
      enableHighAccuracy: true,
      maximumAge: 5000,
      timeout: 30000,
    });

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [gpsRetryNonce]);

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
          setStatusBanner({ tone: 'ok', text: 'Phone IMU motion sensors enabled.' });
        }
      }
    } catch {
      setStatusBanner({ tone: 'err', text: 'IMU permission denied or unsupported.' });
    }
  };

  const buildPayload = (preset: SimPreset, fix: DeviceCoords): TelemetryIn => {
    const now = new Date().toISOString();
    const lat = Number(fix.lat.toFixed(6));
    const lon = Number(fix.lon.toFixed(6));
    const baseDelivery = stealthMode ? 'store_forward' : 'live';

    switch (preset) {
      case 'normal':
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: fix.altitude_m,
          accuracy_m: Math.min(fix.accuracy_m, 4.5),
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
          gnss_speed_mps: fix.speed_mps,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 2.1,
          delivery_mode: baseDelivery,
          simulated_label: 'normal',
        };

      case 'multipath':
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: fix.altitude_m,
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
          gnss_speed_mps: fix.speed_mps,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 11.0,
          delivery_mode: baseDelivery,
          simulated_label: 'multipath',
        };

      case 'jamming':
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: fix.altitude_m,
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
          gnss_speed_mps: fix.speed_mps,
          imu_speed_mps: imuSpeedMps,
          constellation_divergence_m: 6.5,
          delivery_mode: baseDelivery,
          simulated_label: 'jamming',
        };

      case 'spoofing':
        return {
          device_id: deviceId.trim() || 'pwa-field-01',
          device_type: deviceType,
          timestamp: now,
          lat,
          lon,
          altitude_m: fix.altitude_m,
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

  const dispatchTelemetry = async (preset: SimPreset, opts?: { isHeartbeat?: boolean }) => {
    const isHeartbeat = Boolean(opts?.isHeartbeat);
    if (!isHeartbeat) {
      activePresetRef.current = preset;
      setActivePreset(preset);
    }

    if (!coords) {
      if (!isHeartbeat) {
        setStatusBanner({
          tone: 'err',
          text: 'Waiting for your device’s real GPS location. Enable Location permission and tap Retry GPS lock.',
        });
      }
      return;
    }

    const payload = buildPayload(preset, coords);

    if (stealthMode) {
      setQueue((prev) => [...prev, payload]);
      if (!isHeartbeat) {
        setStatusBanner({
          tone: 'info',
          text: `Buffered ${preset} packet offline. Stealth mode is active.`,
        });
      }
      return;
    }

    if (isHeartbeat && inFlightRef.current) return;
    inFlightRef.current = true;

    try {
      const rec = await postTelemetry(payload);
      setLastRecord(rec);
      setPacketsSent((n) => n + 1);
      if (!isHeartbeat) {
        setStatusBanner({
          tone: 'ok',
          text: `Active mode: ${CLASSIFICATION_LABEL[rec.classification]} (${formatPercent(rec.confidence)}) — streaming keepalive every 2.5s.`,
        });
      }
    } catch (err: unknown) {
      if (!isHeartbeat) {
        setQueue((prev) => [...prev, { ...payload, delivery_mode: 'store_forward' }]);
        setStatusBanner({
          tone: 'err',
          text: `Link disrupted (${err instanceof Error ? err.message : 'offline'}). Buffered to store-and-forward queue.`,
        });
      }
    } finally {
      inFlightRef.current = false;
    }
  };

  // Auto-register phone on live map as soon as a real device GPS fix is acquired
  useEffect(() => {
    if (!autoStream || stealthMode || initialSentRef.current || !coords) return;
    initialSentRef.current = true;
    void dispatchTelemetry(activePresetRef.current, { isHeartbeat: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coords, autoStream, stealthMode]);

  // Continuous 2.5s keepalive of the currently selected RF preset (never reverts jamming/spoofing to normal)
  useEffect(() => {
    if (!autoStream || stealthMode || !coords) return;
    const id = window.setInterval(() => {
      void dispatchTelemetry(activePresetRef.current, { isHeartbeat: true });
    }, 2500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStream, stealthMode, deviceId, deviceType, coords?.lat, coords?.lon, activePreset]);

  // Keep phone screen awake while live streaming & immediately resend when returning to tab / regaining network
  useEffect(() => {
    if (!autoStream || stealthMode) return;
    let wakeLock: { release?: () => Promise<void> } | null = null;
    const navWithWake = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
    };

    const requestWake = async () => {
      try {
        if (navWithWake.wakeLock) {
          wakeLock = await navWithWake.wakeLock.request('screen');
        }
      } catch {
        // WakeLock optional on unsupported browsers
      }
    };
    void requestWake();

    const onVisibleOrOnline = () => {
      if (document.visibilityState === 'visible') {
        void requestWake();
        void dispatchTelemetry(activePresetRef.current, { isHeartbeat: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibleOrOnline);
    window.addEventListener('online', onVisibleOrOnline);

    return () => {
      document.removeEventListener('visibilitychange', onVisibleOrOnline);
      window.removeEventListener('online', onVisibleOrOnline);
      if (wakeLock?.release) {
        void wakeLock.release().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStream, stealthMode]);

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
        text: `Burst sync complete: ${res.ingested} packets ingested, ${res.threats_detected} threats detected.`,
      });
    } catch (err: unknown) {
      setStatusBanner({
        tone: 'err',
        text: `Burst sync failed: ${err instanceof Error ? err.message : 'Server unreachable'}`,
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleLoraMeshRelay = async () => {
    if (relayingLora) return;
    if (!coords) {
      setStatusBanner({
        tone: 'err',
        text: 'Waiting for real GPS lock before encoding EU868 LoRa frame.',
      });
      return;
    }
    setRelayingLora(true);
    try {
      const sample = buildPayload(activePresetRef.current, coords);
      const agcDelta =
        sample.agc_db != null && sample.agc_baseline_db != null
          ? Number((sample.agc_db - sample.agc_baseline_db).toFixed(1))
          : null;
      const res = await relayViaLoraMesh({
        device_id: sample.device_id,
        device_type: 'lora_mesh_node',
        lat: sample.lat,
        lon: sample.lon,
        mean_cn0_dbhz: sample.mean_cn0_dbhz,
        agc_delta_db: agcDelta,
        clock_bias_jump_ns: sample.clock_bias_jump_ns ?? 0,
        gnss_speed_mps: sample.gnss_speed_mps ?? 0,
        imu_speed_mps: sample.imu_speed_mps ?? 0,
        constellation_divergence_m: sample.constellation_divergence_m ?? 0,
        satellites_used: sample.satellites_used,
        hop_count: 2,
        gateway_id: 'GW-EU868-01',
      });
      setLastLora(res);
      setLastRecord(res.record);
      setStatusBanner({
        tone: 'ok',
        text: `Relayed ${res.payload_bytes}-byte EU868 LoRa frame via ${res.relay.hop_count} hops to ${res.relay.gateway_id} (${CLASSIFICATION_LABEL[res.record.classification]}).`,
      });
    } catch (err: unknown) {
      setStatusBanner({
        tone: 'err',
        text: `LoRa gateway relay failed: ${err instanceof Error ? err.message : 'Server unreachable'}`,
      });
    } finally {
      setRelayingLora(false);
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
        text: `Uploaded GNSSLogger CSV: ${res.epochs_ingested} epochs ingested.`,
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
    <main id="main-content" className="pwa-shell">
      <div className="pwa-container">
        {/* Heading */}
        <section style={{ padding: '4px 0 8px' }}>
          <h1 className="pwa-title">Field sensor</h1>
          <p className="pwa-subtitle">
            Stream live device coordinates and RF profiles or buffer offline for burst sync.
          </p>
        </section>

        {/* Live GPS + IMU Card */}
        <section className="pwa-card">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 16,
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 500 }}>Hardware sensors</span>
            <span
              className={`tag ${
                gpsStatus === 'locked'
                  ? 'tag-normal'
                  : gpsStatus === 'denied' || gpsStatus === 'unavailable'
                    ? 'tag-jamming'
                    : ''
              }`}
            >
              <Navigation size={16} strokeWidth={1.5} />
              <span>
                {gpsStatus === 'locked'
                  ? 'Real GPS lock'
                  : gpsStatus === 'denied'
                    ? 'Location blocked'
                    : gpsStatus === 'unavailable'
                      ? 'GPS unavailable'
                      : 'Acquiring real GPS'}
              </span>
            </span>
          </div>

          <div
            className="telemetry-mini-grid"
            style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
          >
            <div className="mini-stat">
              <div className="mini-stat-label">Position (WGS84)</div>
              <div className="mini-stat-val" style={{ fontSize: 13, lineHeight: 1.4 }}>
                {coords ? (
                  <>
                    {formatCoord(coords.lat, 'lat')}
                    <br />
                    {formatCoord(coords.lon, 'lon')}
                  </>
                ) : (
                  <span style={{ color: 'var(--fg-muted)' }}>Waiting for GPS...</span>
                )}
              </div>
            </div>

            <div className="mini-stat">
              <div className="mini-stat-label">Accuracy and GNSS speed</div>
              <div className="mini-stat-val" style={{ fontSize: 13, lineHeight: 1.4 }}>
                {coords ? (
                  <>
                    ±{Math.round(coords.accuracy_m)} m
                    <br />
                    <span style={{ color: 'var(--fg-secondary)' }}>
                      {coords.speed_mps.toFixed(1)} m/s
                    </span>
                  </>
                ) : (
                  <span style={{ color: 'var(--fg-muted)' }}>—</span>
                )}
              </div>
            </div>

            <div className="mini-stat">
              <div className="mini-stat-label">IMU net acceleration</div>
              <div className="mini-stat-val" style={{ fontSize: 13 }}>
                {imuActive ? `${imuAccel.toFixed(2)} m/s²` : imuSupported ? 'Standby' : 'N/A'}
              </div>
            </div>

            <div className="mini-stat">
              <div className="mini-stat-label">IMU estimated speed</div>
              <div className="mini-stat-val" style={{ fontSize: 13 }}>
                {imuSpeedMps.toFixed(1)} m/s
              </div>
            </div>
          </div>

          {(gpsStatus === 'denied' || gpsStatus === 'unavailable' || !coords) && (
            <button
              type="button"
              className="btn btn-lg"
              style={{ width: '100%', marginTop: 12 }}
              onClick={() => {
                setGpsStatus('acquiring');
                setGpsRetryNonce((n) => n + 1);
              }}
            >
              <Navigation size={16} strokeWidth={1.5} />
              <span>Retry real GPS lock</span>
            </button>
          )}

          {imuSupported && !imuActive && (
            <button
              type="button"
              className="btn btn-lg"
              style={{ width: '100%', marginTop: 12 }}
              onClick={requestIosImuPermission}
            >
              <Compass size={16} strokeWidth={1.5} />
              <span>Enable phone IMU sensor</span>
            </button>
          )}
        </section>

        {/* Device Identity & Heartbeat */}
        <section className="pwa-card">
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12 }}>
            <div>
              <label
                htmlFor="pwa-device-id"
                style={{
                  display: 'block',
                  fontSize: 12,
                  color: 'var(--fg-muted)',
                  marginBottom: 8,
                }}
              >
                Device callsign
              </label>
              <input
                id="pwa-device-id"
                type="text"
                className="field-input"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
              />
            </div>

            <div>
              <label
                htmlFor="pwa-device-type"
                style={{
                  display: 'block',
                  fontSize: 12,
                  color: 'var(--fg-muted)',
                  marginBottom: 8,
                }}
              >
                Node class
              </label>
              <select
                id="pwa-device-type"
                className="field-input"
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
              marginTop: 16,
              paddingTop: 16,
              borderTop: '1px solid var(--line)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={16} strokeWidth={1.5} className="icon-muted" />
              <span style={{ fontSize: 14, color: 'var(--fg)' }}>
                Live keepalive (2.5s{packetsSent > 0 ? ` · ${packetsSent} sent` : ''})
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoStream}
              className={`switch-track ${autoStream ? 'on' : ''}`}
              onClick={() => setAutoStream((v) => !v)}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </section>

        {/* Stealth / Comms-Denied Store-and-Forward */}
        <section className={`pwa-card ${stealthMode ? 'stealth' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 500 }}>
                {stealthMode ? (
                  <WifiOff size={16} strokeWidth={1.5} className="icon-muted" />
                ) : (
                  <Wifi size={16} strokeWidth={1.5} className="icon-muted" />
                )}
                <span>Stealth comms-denied mode</span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--fg-secondary)', marginTop: 4 }}>
                {stealthMode
                  ? 'Packets buffer offline in local storage until burst sync.'
                  : 'Telemetry streams directly to the backend.'}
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
              marginTop: 16,
              paddingTop: 16,
              borderTop: '1px solid var(--line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div className="mono" style={{ fontSize: 13, color: 'var(--fg-secondary)' }}>
              Queued packets: <span style={{ color: 'var(--fg)', fontWeight: 500 }}>{queue.length}</span>
            </div>
            <button
              type="button"
              className={`btn btn-lg ${queue.length > 0 ? 'btn-primary' : ''}`}
              disabled={queue.length === 0 || syncing}
              onClick={handleBurstSync}
            >
              <Send size={16} strokeWidth={1.5} />
              <span>{syncing ? 'Syncing...' : `Burst sync (${queue.length})`}</span>
            </button>
          </div>

          <div
            style={{
              marginTop: 14,
              paddingTop: 14,
              borderTop: '1px solid var(--line)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--fg)' }}>
                  EU868 LoRa mesh backhaul (24 B)
                </div>
                <div style={{ fontSize: 12, color: 'var(--fg-muted)', marginTop: 2 }}>
                  BLE-paired Meshtastic / LoRa node relays 24-byte frames hop-by-hop when cellular is jammed.
                </div>
              </div>
              <button
                type="button"
                className="btn"
                disabled={relayingLora || !coords}
                onClick={handleLoraMeshRelay}
                style={{ flexShrink: 0 }}
              >
                <Radio size={15} strokeWidth={1.5} />
                <span>{relayingLora ? 'Relaying...' : 'Relay via LoRa'}</span>
              </button>
            </div>

            {lastLora && (
              <div
                className="mono"
                style={{
                  fontSize: 11,
                  color: 'var(--fg-secondary)',
                  background: 'var(--chrome)',
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                  padding: '8px 10px',
                  lineHeight: 1.5,
                  wordBreak: 'break-all',
                }}
              >
                <div style={{ color: '#2dd4bf', marginBottom: 2 }}>
                  EU868 {lastLora.relay.frequency_mhz} MHz · SF{lastLora.relay.spreading_factor} · {lastLora.payload_bytes} B / 51 B · {lastLora.relay.hop_count} hops → {lastLora.relay.gateway_id}
                </div>
                <div>HEX: {lastLora.payload_hex}</div>
              </div>
            )}
          </div>
        </section>

        {/* Live Field RF Presets */}
        <section className="pwa-card">
          <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 4 }}>
            Field telemetry presets
          </div>
          <div style={{ fontSize: 13, color: 'var(--fg-secondary)', marginBottom: 16 }}>
            Tagged at your phone coordinates and classified live by the backend engine.
          </div>

          <div className="pwa-sim-grid">
            <button
              type="button"
              className="pwa-sim-btn"
              style={activePreset === 'normal' ? { borderColor: 'var(--nominal)' } : undefined}
              onClick={() => dispatchTelemetry('normal')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: 14 }}>
                <ShieldCheck size={16} strokeWidth={1.5} className="icon-muted" />
                <span>Normal{activePreset === 'normal' ? ' · Active' : ''}</span>
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                C/N0 39 dB-Hz · AGC 0 dB
              </div>
            </button>

            <button
              type="button"
              className="pwa-sim-btn"
              style={activePreset === 'multipath' ? { borderColor: 'var(--fg-secondary)' } : undefined}
              onClick={() => dispatchTelemetry('multipath')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: 14 }}>
                <Building2 size={16} strokeWidth={1.5} className="icon-muted" />
                <span>Multipath{activePreset === 'multipath' ? ' · Active' : ''}</span>
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                Low C/N0 · Flat AGC
              </div>
            </button>

            <button
              type="button"
              className="pwa-sim-btn"
              style={activePreset === 'jamming' ? { borderColor: 'var(--jamming)' } : undefined}
              onClick={() => dispatchTelemetry('jamming')}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontWeight: 500,
                  fontSize: 14,
                  color: 'var(--jamming)',
                }}
              >
                <Radio size={16} strokeWidth={1.5} />
                <span>Jamming{activePreset === 'jamming' ? ' · Active' : ''}</span>
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                AGC −8.8 dB · C/N0 16 dB-Hz
              </div>
            </button>

            <button
              type="button"
              className="pwa-sim-btn"
              style={activePreset === 'spoofing' ? { borderColor: 'var(--spoofing)' } : undefined}
              onClick={() => dispatchTelemetry('spoofing')}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontWeight: 500,
                  fontSize: 14,
                  color: 'var(--spoofing)',
                }}
              >
                <ShieldAlert size={16} strokeWidth={1.5} />
                <span>Spoofing{activePreset === 'spoofing' ? ' · Active' : ''}</span>
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                C/N0 44 dB-Hz · Clock jump
              </div>
            </button>
          </div>
        </section>

        {/* Status Banner */}
        {statusBanner && (
          <div
            className="pwa-card"
            style={{
              padding: '12px 16px',
              borderColor:
                statusBanner.tone === 'err'
                  ? 'var(--jamming)'
                  : statusBanner.tone === 'ok'
                    ? 'var(--nominal)'
                    : 'var(--accent)',
              fontSize: 13,
              color: statusBanner.tone === 'err' ? 'var(--jamming)' : 'var(--fg)',
            }}
            role="status"
          >
            {statusBanner.text}
          </div>
        )}

        {/* Backend Classification Verdict */}
        {lastRecord && (
          <section className="pwa-card" style={{ borderColor: 'var(--line-strong)' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 500 }}>Backend verdict</span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
                {formatUtcTime(lastRecord.timestamp)}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 12,
                marginBottom: 12,
              }}
            >
              <span className={`tag tag-${lastRecord.classification}`}>
                {CLASSIFICATION_LABEL[lastRecord.classification]}
              </span>
              <span className="mono" style={{ fontSize: 13, fontWeight: 500 }}>
                Confidence {formatPercent(lastRecord.confidence)}
              </span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
                AGC delta{' '}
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
            className="btn btn-primary btn-lg"
            style={{ width: '100%' }}
            disabled={uploadingCsv}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={16} strokeWidth={1.5} />
            <span>
              {uploadingCsv ? 'Uploading GNSSLogger CSV...' : 'Upload Android GNSSLogger CSV'}
            </span>
          </button>
        </section>
      </div>
    </main>
  );
};
