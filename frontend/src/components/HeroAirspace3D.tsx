import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Move3d, RotateCcw } from 'lucide-react';
import type { ScenarioName, TacticalState } from '../types';
import { SCENARIOS } from '../utils/tactical';

interface HeroAirspace3DProps {
  state: TacticalState;
  onOpenLive: () => void;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface AirlinerAgent {
  callsign: string;
  fl: string;
  y: number;
  zTrack: number;
  speed: number;
  phase: number;
  dir: 1 | -1;
  degraded: boolean;
}

// Three generously spaced commercial corridors so aircraft & callsigns never collide
const AIRLINERS: AirlinerAgent[] = [
  { callsign: 'FIN142', fl: 'FL350', y: 1.78, zTrack: -1.35, speed: 0.14, phase: 0.24, dir: 1, degraded: true },
  { callsign: 'DLH884', fl: 'FL370', y: 2.02, zTrack: 0.15, speed: 0.12, phase: 0.62, dir: -1, degraded: false },
  { callsign: 'RYR291', fl: 'FL340', y: 1.56, zTrack: 1.38, speed: 0.15, phase: 0.72, dir: 1, degraded: false },
];

const SECTOR_EMITTERS: Record<
  ScenarioName,
  Array<{
    id: string;
    label: string;
    kind: 'jamming' | 'spoofing';
    x: number;
    z: number;
    radius: number;
    height: number;
  }>
> = {
  baltic_kaliningrad: [
    { id: 'EMIT-01', label: 'Kaliningrad · Jammer', kind: 'jamming', x: -1.95, z: 0.42, radius: 1.28, height: 0.88 },
    { id: 'EMIT-02', label: 'Gdansk Bay · Spoofer', kind: 'spoofing', x: 1.95, z: -0.48, radius: 0.96, height: 0.66 },
  ],
  black_sea: [
    { id: 'EMIT-01', label: 'Sevastopol · Jammer', kind: 'jamming', x: -1.95, z: 0.42, radius: 1.28, height: 0.88 },
    { id: 'EMIT-02', label: 'Kerch Strait · Spoofer', kind: 'spoofing', x: 1.95, z: -0.48, radius: 0.96, height: 0.66 },
  ],
  berlin_live: [
    { id: 'EMIT-01', label: 'Berlin Sector · Jammer', kind: 'jamming', x: -1.95, z: 0.42, radius: 1.22, height: 0.84 },
    { id: 'EMIT-02', label: 'Spree Corridor · Spoofer', kind: 'spoofing', x: 1.95, z: -0.48, radius: 0.94, height: 0.64 },
  ],
};

// Ground sensor nodes placed outside dome cores so bearing lines read cleanly
const GROUND_SENSORS = [
  { x: -3.55, z: 1.15, target: 0 },
  { x: -2.45, z: 1.95, target: 0 },
  { x: -0.45, z: 1.65, target: 0 },
  { x: -3.15, z: -0.95, target: 0 },
  { x: 0.55, z: -1.65, target: 1 },
  { x: 3.35, z: -1.25, target: 1 },
  { x: 3.25, z: 0.95, target: 1 },
];

function drawJetliner(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  angleRad: number,
  scale: number,
  color: string,
) {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(angleRad);
  ctx.scale(scale, scale);

  // Commercial airliner silhouette (nose pointing +X before rotation)
  ctx.beginPath();
  ctx.moveTo(12, 0);
  ctx.quadraticCurveTo(10.8, 1.35, 8.4, 1.4);
  ctx.lineTo(3.2, 1.4);
  ctx.lineTo(-2.8, 10.6);
  ctx.lineTo(-5.0, 10.6);
  ctx.lineTo(-1.9, 1.4);
  ctx.lineTo(-7.4, 1.25);
  ctx.lineTo(-10.2, 5.0);
  ctx.lineTo(-11.6, 5.0);
  ctx.lineTo(-10.0, 0.95);
  ctx.lineTo(-10.8, 0);
  ctx.lineTo(-10.0, -0.95);
  ctx.lineTo(-11.6, -5.0);
  ctx.lineTo(-10.2, -5.0);
  ctx.lineTo(-7.4, -1.25);
  ctx.lineTo(-1.9, -1.4);
  ctx.lineTo(-5.0, -10.6);
  ctx.lineTo(-2.8, -10.6);
  ctx.lineTo(3.2, -1.4);
  ctx.lineTo(8.4, -1.4);
  ctx.quadraticCurveTo(10.8, -1.35, 12, 0);
  ctx.closePath();

  ctx.fillStyle = color;
  ctx.strokeStyle = '#090b0e';
  ctx.lineWidth = 1.15;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export const HeroAirspace3D: React.FC<HeroAirspace3DProps> = ({ state, onOpenLive }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layerMode, setLayerMode] = useState<'jammap' | 'adsb'>('jammap');
  const layerModeRef = useRef<'jammap' | 'adsb'>('jammap');
  layerModeRef.current = layerMode;

  const scenarioRef = useRef<ScenarioName>(state.scenario);
  scenarioRef.current = state.scenario;

  const camRef = useRef({
    yaw: -0.22,
    pitch: 0.42,
    targetYaw: -0.22,
    targetPitch: 0.42,
    dragging: false,
    lastX: 0,
    lastY: 0,
    userInteracted: false,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const startTs = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const project = (v: Vec3, w: number, h: number, yaw: number, pitch: number) => {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      const x1 = v.x * cosY - v.z * sinY;
      const z1 = v.x * sinY + v.z * cosY;
      const y2 = v.y * cosP - z1 * sinP;
      const z2 = v.y * sinP + z1 * cosP;

      const camDist = 7.4;
      const fov = Math.min(w * 0.92, h * 1.48);
      const persp = fov / (camDist + z2);
      return {
        x: w * 0.5 + x1 * persp,
        y: h * 0.64 - y2 * persp,
        z: z2,
        scale: persp / 92,
      };
    };

    const drawFrame = (now: number) => {
      const t = reducedMotion ? 1.5 : (now - startTs) / 1000;
      const rect = canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      const cam = camRef.current;

      if (!cam.dragging && !reducedMotion && !cam.userInteracted) {
        cam.targetYaw = -0.22 + Math.sin(t * 0.16) * 0.10;
      }
      cam.yaw += (cam.targetYaw - cam.yaw) * 0.08;
      cam.pitch += (cam.targetPitch - cam.pitch) * 0.08;

      const showGround = layerModeRef.current === 'jammap';
      const emitters3d = SECTOR_EMITTERS[scenarioRef.current] || SECTOR_EMITTERS.baltic_kaliningrad;

      // Clean radial obsidian backdrop
      ctx.clearRect(0, 0, W, H);
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.55, 24, W * 0.5, H * 0.52, W * 0.7);
      bgGrad.addColorStop(0, '#121821');
      bgGrad.addColorStop(1, '#090b0e');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const proj = (v: Vec3) => project(v, W, H, cam.yaw, cam.pitch);

      // 1) Wide-angle 3D Tactical Ground Grid Plane (fills stage edge-to-edge cleanly)
      const gridX = 4.4;
      const gridZ = 2.6;
      const step = 0.65;
      ctx.lineWidth = 1;

      for (let gx = -gridX; gx <= gridX + 0.01; gx += step) {
        const a = proj({ x: gx, y: 0, z: -gridZ });
        const b = proj({ x: gx, y: 0, z: gridZ });
        const gGrad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        gGrad.addColorStop(0, 'rgba(235, 241, 248, 0.015)');
        gGrad.addColorStop(0.5, 'rgba(235, 241, 248, 0.065)');
        gGrad.addColorStop(1, 'rgba(235, 241, 248, 0.025)');
        ctx.strokeStyle = gGrad;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (let gz = -gridZ; gz <= gridZ + 0.01; gz += step) {
        const c = proj({ x: -gridX, y: 0, z: gz });
        const d = proj({ x: gridX, y: 0, z: gz });
        const gGrad = ctx.createLinearGradient(c.x, c.y, d.x, d.y);
        gGrad.addColorStop(0, 'rgba(235, 241, 248, 0.015)');
        gGrad.addColorStop(0.5, 'rgba(235, 241, 248, 0.065)');
        gGrad.addColorStop(1, 'rgba(235, 241, 248, 0.015)');
        ctx.strokeStyle = gGrad;
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }

      // Subtle coastline polyline on surface
      const coast: Array<[number, number]> = [
        [-4.2, 1.3],
        [-3.0, 0.95],
        [-1.8, 0.65],
        [-0.5, 0.82],
        [0.65, 0.15],
        [1.75, -0.35],
        [2.9, -0.78],
        [4.1, -1.25],
      ];
      ctx.beginPath();
      coast.forEach(([cx, cz], idx) => {
        const p = proj({ x: cx, y: 0.01, z: cz });
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 2) Clean Volumetric 3D RF Domes (smooth radial glow + restrained latitude contours)
      const labelQueue: Array<{ x: number; y: number; text: string; rgb: string }> = [];

      emitters3d.forEach((em, eIdx) => {
        const isJam = em.kind === 'jamming';
        const rgb = isJam ? '240, 82, 82' : '240, 165, 51';
        const alphaMult = showGround ? 1 : 0.14;
        const pulse = reducedMotion ? 1 : 1 + Math.sin(t * 1.8 + eIdx * 1.4) * 0.025;
        const R = em.radius * pulse;
        const Hdome = em.height * pulse;

        // Soft volumetric dome gradient fill
        const domeTop = proj({ x: em.x, y: Hdome, z: em.z });
        const domeBase = proj({ x: em.x, y: 0, z: em.z });
        const edgePt = proj({ x: em.x + R, y: 0, z: em.z });
        const pxRadius = Math.max(24, Math.hypot(edgePt.x - domeBase.x, edgePt.y - domeBase.y));

        const domeGrad = ctx.createRadialGradient(
          domeBase.x,
          domeBase.y - (domeBase.y - domeTop.y) * 0.35,
          4,
          domeBase.x,
          domeBase.y,
          pxRadius,
        );
        domeGrad.addColorStop(0, `rgba(${rgb}, ${(0.24 * alphaMult).toFixed(3)})`);
        domeGrad.addColorStop(0.65, `rgba(${rgb}, ${(0.09 * alphaMult).toFixed(3)})`);
        domeGrad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = domeGrad;
        ctx.beginPath();
        ctx.arc(domeBase.x, domeBase.y, pxRadius, 0, Math.PI * 2);
        ctx.fill();

        // 3 crisp latitude contour rings + 4 subtle meridian ribs
        [0.0, 0.42, 0.78].forEach((lvl, lIdx) => {
          const ringR = R * Math.cos(lvl * (Math.PI / 2));
          const ringY = Hdome * Math.sin(lvl * (Math.PI / 2));
          ctx.beginPath();
          for (let s = 0; s <= 40; s++) {
            const ang = (s / 40) * Math.PI * 2;
            const pt = proj({
              x: em.x + Math.cos(ang) * ringR,
              y: ringY,
              z: em.z + Math.sin(ang) * ringR,
            });
            if (s === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
          ctx.closePath();
          ctx.strokeStyle = `rgba(${rgb}, ${((lIdx === 0 ? 0.58 : 0.26) * alphaMult).toFixed(3)})`;
          ctx.lineWidth = lIdx === 0 ? 1.35 : 0.9;
          ctx.stroke();
        });

        for (let m = 0; m < 4; m++) {
          const phi = (m / 4) * Math.PI;
          ctx.beginPath();
          for (let s = 0; s <= 20; s++) {
            const theta = (s / 20) * Math.PI;
            const pt = proj({
              x: em.x + Math.cos(phi) * R * Math.cos(theta),
              y: Hdome * Math.sin(theta),
              z: em.z + Math.sin(phi) * R * Math.cos(theta),
            });
            if (s === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
          ctx.strokeStyle = `rgba(${rgb}, ${(0.22 * alphaMult).toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.stroke();
        }

        // Core surface emitter reticle
        if (showGround) {
          ctx.beginPath();
          ctx.arc(domeBase.x, domeBase.y, 7.5, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${rgb}, 0.9)`;
          ctx.lineWidth = 1.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(domeBase.x, domeBase.y, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgb(${rgb})`;
          ctx.fill();

          // Queue callout pill cleanly ABOVE the dome apex so zero ground sensors touch it!
          labelQueue.push({
            x: domeTop.x,
            y: domeTop.y - 16,
            text: `${em.id} · ${em.label}`,
            rgb,
          });
        }
      });

      // 3) Ground Sensor Nodes + Dashed Triangulation Vectors
      if (showGround) {
        GROUND_SENSORS.forEach((node) => {
          const em = emitters3d[node.target];
          const pNode = proj({ x: node.x, y: 0.02, z: node.z });
          const pEm = proj({ x: em.x, y: 0.02, z: em.z });

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(240, 165, 51, 0.45)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(pNode.x, pNode.y);
          ctx.lineTo(pEm.x, pEm.y);
          ctx.stroke();
          ctx.restore();

          ctx.beginPath();
          ctx.arc(pNode.x, pNode.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#0d1014';
          ctx.strokeStyle = '#f0a533';
          ctx.lineWidth = 1.4;
          ctx.fill();
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pNode.x, pNode.y, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = '#f0a533';
          ctx.fill();
        });
      }

      // 4) Commercial Airliners at FL340-FL370 (well above domes, crisp silhouettes)
      const projectedPlanes = AIRLINERS.map((ac) => {
        const u = ((ac.phase + t * ac.speed * 0.14) % 1 + 1) % 1;
        const x = ac.dir === 1 ? -3.8 + u * 7.6 : 3.8 - u * 7.6;
        const xTail = Math.max(-4.1, Math.min(4.1, x - ac.dir * 1.45));
        const xAhead = x + ac.dir * 0.3;
        const pAir = proj({ x, y: ac.y, z: ac.zTrack });
        const pGnd = proj({ x, y: 0, z: ac.zTrack });
        const pTail = proj({ x: xTail, y: ac.y, z: ac.zTrack });
        const pAhead = proj({ x: xAhead, y: ac.y, z: ac.zTrack });
        const screenAngle = Math.atan2(pAhead.y - pAir.y, pAhead.x - pAir.x);
        return { ac, pAir, pGnd, pTail, screenAngle };
      }).sort((a, b) => b.pAir.z - a.pAir.z);

      projectedPlanes.forEach(({ ac, pAir, pGnd, pTail, screenAngle }) => {
        const planeColor = ac.degraded ? '#f0a533' : '#38bdf8';

        // Ground shadow dot + vertical altitude drop stem
        ctx.beginPath();
        ctx.arc(pGnd.x, pGnd.y, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = ac.degraded ? 'rgba(240, 165, 51, 0.42)' : 'rgba(56, 189, 248, 0.35)';
        ctx.fill();

        const stemGrad = ctx.createLinearGradient(pAir.x, pAir.y, pGnd.x, pGnd.y);
        stemGrad.addColorStop(0, ac.degraded ? 'rgba(240, 165, 51, 0.62)' : 'rgba(56, 189, 248, 0.45)');
        stemGrad.addColorStop(1, 'rgba(255, 255, 255, 0.03)');
        ctx.strokeStyle = stemGrad;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pAir.x, pAir.y);
        ctx.lineTo(pGnd.x, pGnd.y);
        ctx.stroke();

        // Contrail wake
        const trailGrad = ctx.createLinearGradient(pAir.x, pAir.y, pTail.x, pTail.y);
        trailGrad.addColorStop(0, ac.degraded ? 'rgba(240, 165, 51, 0.82)' : 'rgba(56, 189, 248, 0.74)');
        trailGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.strokeStyle = trailGrad;
        ctx.lineWidth = ac.degraded ? 1.8 : 1.3;
        ctx.beginPath();
        ctx.moveTo(pTail.x, pTail.y);
        ctx.lineTo(pAir.x, pAir.y);
        ctx.stroke();

        // Commercial jetliner silhouette
        drawJetliner(ctx, pAir.x, pAir.y, screenAngle, Math.max(0.88, Math.min(1.25, pAir.scale * 1.1)), planeColor);

        // Crisp pill-less callsign tag offset cleanly above plane
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        const tag = ac.degraded ? `${ac.callsign} · NIC<7` : `${ac.callsign} · ${ac.fl}`;
        ctx.fillStyle = ac.degraded ? '#f0a533' : '#cbd5e1';
        ctx.fillText(tag, pAir.x - ctx.measureText(tag).width / 2, pAir.y - 14);
      });

      // 5) FINAL PASS: Emitter labels drawn cleanly ON TOP of everything (zero collisions!)
      labelQueue.forEach(({ x, y, text, rgb }) => {
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(text).width;
        const padX = 8;
        const boxW = tw + padX * 2;
        const boxH = 20;
        const bx = Math.max(12, Math.min(W - boxW - 12, x - boxW / 2));
        const by = Math.max(54, Math.min(H - 60, y - boxH / 2));

        ctx.fillStyle = 'rgba(9, 11, 14, 0.92)';
        ctx.strokeStyle = `rgba(${rgb}, 0.55)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f2f5f9';
        ctx.fillText(text, bx + padX, by + 13.5);
      });

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    rafId = window.requestAnimationFrame(drawFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cam = camRef.current;
    cam.dragging = true;
    cam.userInteracted = true;
    cam.lastX = e.clientX;
    cam.lastY = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cam = camRef.current;
    if (!cam.dragging) return;
    const dx = e.clientX - cam.lastX;
    const dy = e.clientY - cam.lastY;
    cam.lastX = e.clientX;
    cam.lastY = e.clientY;
    cam.targetYaw += dx * 0.0065;
    cam.targetPitch = Math.max(0.22, Math.min(0.95, cam.targetPitch + dy * 0.0055));
  };

  const handlePointerUp = () => {
    camRef.current.dragging = false;
  };

  const resetCamera = () => {
    camRef.current.targetYaw = -0.22;
    camRef.current.targetPitch = 0.42;
    camRef.current.userInteracted = false;
  };

  const scenarioMeta = SCENARIOS[state.scenario] || SCENARIOS.baltic_kaliningrad;
  const liveFlights = state.stats.live_aircraft_total ?? 0;
  const degradedFlights = state.stats.live_aircraft_degraded ?? 0;
  const hasLiveAdsb = Boolean(state.adsb_source && state.adsb_source !== 'fallback' && liveFlights > 0);

  return (
    <div className="hero-3d-shell" aria-label="Interactive 3D dual-layer airspace visualization">
      <div className="console-topbar">
        <div className="console-topbar-left">
          <span className="link-dot live" />
          <span>3D Airspace · {scenarioMeta.sectorTitle}</span>
        </div>
        <span className="console-blindspot">
          {hasLiveAdsb
            ? `${degradedFlights}/${liveFlights} live ADS-B NIC<7`
            : `${Math.round(state.stats.aircraft_blindspot_pct)}% missed by ADS-B`}
        </span>
      </div>

      <div className="hero-3d-stage">
        <canvas
          ref={canvasRef}
          className="hero-3d-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        <div className="hero-3d-overlay-top">
          <div className="hero-3d-switcher" role="group" aria-label="Toggle 3D airspace layers">
            <button
              type="button"
              className={`segmented-btn ${layerMode === 'adsb' ? 'active' : ''}`}
              onClick={() => setLayerMode('adsb')}
            >
              Aircraft ADS-B only
            </button>
            <button
              type="button"
              className={`segmented-btn ${layerMode === 'jammap' ? 'active' : ''}`}
              onClick={() => setLayerMode('jammap')}
            >
              Jammap 3D dual-layer
            </button>
          </div>

          <button
            type="button"
            className="btn btn-sm hero-3d-reset"
            onClick={resetCamera}
            title="Reset 3D camera angle"
          >
            <RotateCcw size={13} strokeWidth={1.5} />
            <span>Reset</span>
          </button>
        </div>

        <div className="hero-3d-overlay-bottom">
          <span className="hero-3d-hint mono">
            <Move3d size={13} strokeWidth={1.5} />
            <span>Drag to orbit 3D airspace</span>
          </span>
          <button type="button" className="btn btn-sm" onClick={onOpenLive}>
            <span>Launch full 3D map</span>
            <ArrowRight size={13} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="console-stats-row">
        <div className="console-stat">
          <span className="console-stat-label">Active ground nodes</span>
          <span className="console-stat-value">{state.stats.total_nodes}</span>
        </div>
        <div className="console-stat">
          <span className="console-stat-label">Localized emitters</span>
          <span className="console-stat-value accent">{state.stats.active_emitters}</span>
        </div>
        <div className="console-stat">
          <span className="console-stat-label">Multipath blocked</span>
          <span className="console-stat-value">{state.stats.multipath_filtered}</span>
        </div>
      </div>
    </div>
  );
};
