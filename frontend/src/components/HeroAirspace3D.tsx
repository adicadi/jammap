import React, { useEffect, useRef, useState } from 'react';
import { Move3d, RotateCcw } from 'lucide-react';
import type { TacticalState } from '../types';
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
  y: number; // altitude in scene units
  zTrack: number;
  speed: number;
  phase: number;
  dir: 1 | -1;
  degraded: boolean;
}

const AIRLINERS: AirlinerAgent[] = [
  { callsign: 'FIN142', fl: 'FL350', y: 1.55, zTrack: -1.65, speed: 0.22, phase: 0.12, dir: 1, degraded: true },
  { callsign: 'DLH884', fl: 'FL370', y: 1.82, zTrack: 0.35, speed: 0.18, phase: 0.56, dir: -1, degraded: false },
  { callsign: 'RYR291', fl: 'FL340', y: 1.42, zTrack: 1.75, speed: 0.24, phase: 0.80, dir: 1, degraded: false },
  { callsign: 'SAS412', fl: 'FL360', y: 1.68, zTrack: -0.68, speed: 0.19, phase: 0.34, dir: 1, degraded: true },
  { callsign: 'LOT308', fl: 'FL330', y: 1.32, zTrack: 1.12, speed: 0.21, phase: 0.18, dir: -1, degraded: false },
];

const GROUND_SENSORS = [
  { id: 'Ferry-01', x: -2.45, z: 1.15, target: 0 },
  { id: 'Port-02', x: -1.15, z: 2.05, target: 0 },
  { id: 'Truck-04', x: 0.35, z: 1.75, target: 0 },
  { id: 'Border-07', x: -2.15, z: -0.95, target: 0 },
  { id: 'Vessel-03', x: 1.25, z: -1.85, target: 1 },
  { id: 'Fleet-09', x: 2.55, z: -0.25, target: 1 },
  { id: 'Patrol-11', x: 0.55, z: -0.35, target: 1 },
];

const EMITTERS_3D = [
  {
    id: 'EMIT-01',
    label: 'Kaliningrad coast · 293 W',
    kind: 'jamming' as const,
    x: -1.25,
    z: 0.45,
    radius: 1.32,
    height: 0.86,
  },
  {
    id: 'EMIT-02',
    label: 'Gdansk Bay · Spoofer',
    kind: 'spoofing' as const,
    x: 1.48,
    z: -0.82,
    radius: 0.88,
    height: 0.62,
  },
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
  ctx.moveTo(11.5, 0);
  ctx.quadraticCurveTo(10.5, 1.3, 8.2, 1.35);
  ctx.lineTo(3.2, 1.35);
  ctx.lineTo(-2.6, 10.2);
  ctx.lineTo(-4.8, 10.2);
  ctx.lineTo(-1.8, 1.35);
  ctx.lineTo(-7.2, 1.2);
  ctx.lineTo(-10.0, 4.8);
  ctx.lineTo(-11.4, 4.8);
  ctx.lineTo(-9.8, 0.9);
  ctx.lineTo(-10.6, 0);
  ctx.lineTo(-9.8, -0.9);
  ctx.lineTo(-11.4, -4.8);
  ctx.lineTo(-10.0, -4.8);
  ctx.lineTo(-7.2, -1.2);
  ctx.lineTo(-1.8, -1.35);
  ctx.lineTo(-4.8, -10.2);
  ctx.lineTo(-2.6, -10.2);
  ctx.lineTo(3.2, -1.35);
  ctx.lineTo(8.2, -1.35);
  ctx.quadraticCurveTo(10.5, -1.3, 11.5, 0);
  ctx.closePath();

  ctx.fillStyle = color;
  ctx.strokeStyle = '#090b0e';
  ctx.lineWidth = 1.1;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export const HeroAirspace3D: React.FC<HeroAirspace3DProps> = ({ state, onOpenLive }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layerMode, setLayerMode] = useState<'jammap' | 'adsb'>('jammap');
  const layerModeRef = useRef<'jammap' | 'adsb'>('jammap');
  layerModeRef.current = layerMode;

  const camRef = useRef({
    yaw: -0.46,
    pitch: 0.48,
    targetYaw: -0.46,
    targetPitch: 0.48,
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
    let startTs = performance.now();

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

      // Rotate around Y (yaw)
      const x1 = v.x * cosY - v.z * sinY;
      const z1 = v.x * sinY + v.z * cosY;
      // Rotate around X (pitch)
      const y2 = v.y * cosP - z1 * sinP;
      const z2 = v.y * sinP + z1 * cosP;

      const camDist = 9.2;
      const fov = Math.min(w, h) * 1.18;
      const persp = fov / (camDist + z2);
      return {
        x: w * 0.5 + x1 * persp,
        y: h * 0.58 - y2 * persp,
        z: z2,
        scale: persp / 100,
      };
    };

    const drawFrame = (now: number) => {
      const t = reducedMotion ? 1.2 : (now - startTs) / 1000;
      const rect = canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      const cam = camRef.current;

      if (!cam.dragging && !reducedMotion && !cam.userInteracted) {
        cam.targetYaw = -0.46 + Math.sin(t * 0.18) * 0.16;
      }
      cam.yaw += (cam.targetYaw - cam.yaw) * 0.08;
      cam.pitch += (cam.targetPitch - cam.pitch) * 0.08;

      const showGround = layerModeRef.current === 'jammap';

      // Clear obsidian backdrop
      ctx.clearRect(0, 0, W, H);
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.52, W * 0.72);
      bgGrad.addColorStop(0, '#131922');
      bgGrad.addColorStop(1, '#090b0e');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const proj = (v: Vec3) => project(v, W, H, cam.yaw, cam.pitch);

      // 1) 3D Tactical Ground Grid Plane (y = 0)
      const gridRange = 3.2;
      const gridStep = 0.64;
      ctx.lineWidth = 1;
      for (let g = -gridRange; g <= gridRange + 0.01; g += gridStep) {
        const isAxis = Math.abs(g) < 0.05;
        ctx.strokeStyle = isAxis ? 'rgba(235, 241, 248, 0.12)' : 'rgba(235, 241, 248, 0.055)';
        const a = proj({ x: g, y: 0, z: -gridRange });
        const b = proj({ x: g, y: 0, z: gridRange });
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        const c = proj({ x: -gridRange, y: 0, z: g });
        const d = proj({ x: gridRange, y: 0, z: g });
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }

      // Subtle Baltic coastline contour on ground plane
      const coast: Array<[number, number]> = [
        [-3.1, 1.4],
        [-2.3, 1.05],
        [-1.6, 0.88],
        [-0.9, 0.52],
        [-0.2, 0.72],
        [0.55, 0.18],
        [1.15, -0.35],
        [1.85, -0.65],
        [2.75, -1.2],
        [3.1, -1.6],
      ];
      ctx.beginPath();
      coast.forEach(([cx, cz], idx) => {
        const p = proj({ x: cx, y: 0.01, z: cz });
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 2) Subtle FL340 Upper Airspace Reference Horizon Frame (y = 1.5)
      const corners = [
        proj({ x: -gridRange, y: 1.5, z: -gridRange }),
        proj({ x: gridRange, y: 1.5, z: -gridRange }),
        proj({ x: gridRange, y: 1.5, z: gridRange }),
        proj({ x: -gridRange, y: 1.5, z: gridRange }),
      ];
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      corners.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      const flTag = proj({ x: -gridRange + 0.15, y: 1.54, z: -gridRange + 0.1 });
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.fillText('FL340 · COMMERCIAL ADS-B CORRIDOR', flTag.x, flTag.y - 4);

      // 3) Volumetric 3D RF Jamming & Spoofing Domes (visible brightly in Jammap mode, faint ghost in ADS-B only)
      EMITTERS_3D.forEach((em, eIdx) => {
        const isJam = em.kind === 'jamming';
        const rgb = isJam ? '240, 82, 82' : '240, 165, 51';
        const alphaMult = showGround ? 1 : 0.14;
        const pulse = reducedMotion ? 1 : 1 + Math.sin(t * 2.1 + eIdx * 1.4) * 0.035;
        const R = em.radius * pulse;
        const Hdome = em.height * pulse;

        // Horizontal latitude rings of the 3D hemisphere dome
        const latLevels = [0.0, 0.35, 0.68, 0.9];
        latLevels.forEach((lvl, lIdx) => {
          const ringR = R * Math.cos(lvl * (Math.PI / 2));
          const ringY = Hdome * Math.sin(lvl * (Math.PI / 2));
          ctx.beginPath();
          const segs = 36;
          for (let s = 0; s <= segs; s++) {
            const ang = (s / segs) * Math.PI * 2;
            const pt = proj({
              x: em.x + Math.cos(ang) * ringR,
              y: ringY,
              z: em.z + Math.sin(ang) * ringR,
            });
            if (s === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
          ctx.closePath();
          if (lIdx === 0) {
            ctx.fillStyle = `rgba(${rgb}, ${(0.12 * alphaMult).toFixed(3)})`;
            ctx.fill();
          }
          ctx.strokeStyle = `rgba(${rgb}, ${((lIdx === 0 ? 0.52 : 0.32) * alphaMult).toFixed(3)})`;
          ctx.lineWidth = lIdx === 0 ? 1.3 : 0.9;
          ctx.stroke();
        });

        // Vertical meridian arches forming the 3D volumetric dome silhouette
        const meridians = 6;
        for (let m = 0; m < meridians; m++) {
          const phi = (m / meridians) * Math.PI;
          ctx.beginPath();
          for (let s = 0; s <= 20; s++) {
            const theta = (s / 20) * Math.PI; // 0 -> pi arch
            const localR = R * Math.cos(theta);
            const localY = Hdome * Math.sin(theta);
            const pt = proj({
              x: em.x + Math.cos(phi) * localR,
              y: localY,
              z: em.z + Math.sin(phi) * localR,
            });
            if (s === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
          ctx.strokeStyle = `rgba(${rgb}, ${(0.28 * alphaMult).toFixed(3)})`;
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }

        // Core emitter beacon on surface
        const core = proj({ x: em.x, y: 0.04, z: em.z });
        if (showGround) {
          ctx.beginPath();
          ctx.arc(core.x, core.y, 8, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${rgb}, 0.85)`;
          ctx.lineWidth = 1.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(core.x, core.y, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = `rgb(${rgb})`;
          ctx.fill();

          // Label pill
          ctx.font = '500 10px "IBM Plex Mono", monospace';
          const lbl = `${em.id} · ${em.label}`;
          const tw = ctx.measureText(lbl).width;
          ctx.fillStyle = 'rgba(9, 11, 14, 0.86)';
          ctx.strokeStyle = `rgba(${rgb}, 0.55)`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(core.x - tw / 2 - 6, core.y + 12, tw + 12, 18, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#f2f5f9';
          ctx.fillText(lbl, core.x - tw / 2, core.y + 24);
        }
      });

      // 4) Ground Sensors + Dashed Triangulation Bearing Vectors (Jammap mode)
      if (showGround) {
        GROUND_SENSORS.forEach((node) => {
          const em = EMITTERS_3D[node.target];
          const pNode = proj({ x: node.x, y: 0.03, z: node.z });
          const pEm = proj({ x: em.x, y: 0.04, z: em.z });

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle =
            em.kind === 'jamming' ? 'rgba(240, 165, 51, 0.58)' : 'rgba(240, 165, 51, 0.48)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(pNode.x, pNode.y);
          ctx.lineTo(pEm.x, pEm.y);
          ctx.stroke();
          ctx.restore();

          // Ground hardware ring + amber core
          ctx.beginPath();
          ctx.arc(pNode.x, pNode.y, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = '#0d1014';
          ctx.strokeStyle = '#f0a533';
          ctx.lineWidth = 1.5;
          ctx.fill();
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pNode.x, pNode.y, 2.1, 0, Math.PI * 2);
          ctx.fillStyle = '#f0a533';
          ctx.fill();
        });
      }

      // 5) Real Commercial Airliners Cruising at FL330-FL370 with Vertical Altitude Stems
      const projectedPlanes = AIRLINERS.map((ac) => {
        const u = ((ac.phase + t * ac.speed * 0.14) % 1 + 1) % 1;
        const x = ac.dir === 1 ? -3.0 + u * 6.0 : 3.0 - u * 6.0;
        const xPrev = x - ac.dir * 0.95;
        const xNext = x + ac.dir * 0.25;
        const pAir = proj({ x, y: ac.y, z: ac.zTrack });
        const pGnd = proj({ x, y: 0, z: ac.zTrack });
        const pTail = proj({ x: Math.max(-3.1, Math.min(3.1, xPrev)), y: ac.y, z: ac.zTrack });
        const pAhead = proj({ x: xNext, y: ac.y, z: ac.zTrack });
        const screenAngle = Math.atan2(pAhead.y - pAir.y, pAhead.x - pAir.x);
        return { ac, pAir, pGnd, pTail, screenAngle };
      }).sort((a, b) => b.pAir.z - a.pAir.z); // Painter's algorithm back-to-front

      projectedPlanes.forEach(({ ac, pAir, pGnd, pTail, screenAngle }) => {
        const planeColor = ac.degraded ? '#f0a533' : '#38bdf8';

        // Ground shadow dot
        ctx.beginPath();
        ctx.arc(pGnd.x, pGnd.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = ac.degraded ? 'rgba(240, 165, 51, 0.45)' : 'rgba(56, 189, 248, 0.38)';
        ctx.fill();

        // Vertical altitude drop stem
        const stemGrad = ctx.createLinearGradient(pAir.x, pAir.y, pGnd.x, pGnd.y);
        stemGrad.addColorStop(0, ac.degraded ? 'rgba(240, 165, 51, 0.72)' : 'rgba(56, 189, 248, 0.52)');
        stemGrad.addColorStop(1, 'rgba(255, 255, 255, 0.05)');
        ctx.strokeStyle = stemGrad;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(pAir.x, pAir.y);
        ctx.lineTo(pGnd.x, pGnd.y);
        ctx.stroke();

        // High-altitude flight trail
        const trailGrad = ctx.createLinearGradient(pAir.x, pAir.y, pTail.x, pTail.y);
        trailGrad.addColorStop(0, ac.degraded ? 'rgba(240, 165, 51, 0.85)' : 'rgba(56, 189, 248, 0.75)');
        trailGrad.addColorStop(1, 'rgba(56, 189, 248, 0.02)');
        ctx.strokeStyle = trailGrad;
        ctx.lineWidth = ac.degraded ? 1.8 : 1.3;
        ctx.beginPath();
        ctx.moveTo(pTail.x, pTail.y);
        ctx.lineTo(pAir.x, pAir.y);
        ctx.stroke();

        // Proper commercial jetliner silhouette
        drawJetliner(ctx, pAir.x, pAir.y, screenAngle, Math.max(0.75, Math.min(1.15, pAir.scale * 1.18)), planeColor);

        // Callsign + FL label
        ctx.font = '10px "IBM Plex Mono", monospace';
        const tag = ac.degraded ? `${ac.callsign} · NIC<7` : `${ac.callsign} · ${ac.fl}`;
        ctx.fillStyle = ac.degraded ? '#f0a533' : '#a4b0bf';
        ctx.fillText(tag, pAir.x + 12, pAir.y - 6);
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
    cam.targetYaw += dx * 0.007;
    cam.targetPitch = Math.max(0.18, Math.min(1.05, cam.targetPitch + dy * 0.006));
  };

  const handlePointerUp = () => {
    camRef.current.dragging = false;
  };

  const resetCamera = () => {
    camRef.current.targetYaw = -0.46;
    camRef.current.targetPitch = 0.48;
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

        {/* Top-left interactive mode flip inside 3D scene */}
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

        {/* Bottom-left drag hint & status */}
        <div className="hero-3d-overlay-bottom">
          <span className="hero-3d-hint mono">
            <Move3d size={13} strokeWidth={1.5} />
            <span>Drag to orbit 3D airspace</span>
          </span>
          <button type="button" className="btn btn-sm" onClick={onOpenLive}>
            <span>Launch full 3D map</span>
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
