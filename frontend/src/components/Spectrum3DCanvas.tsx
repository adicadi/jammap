import React, { useEffect, useRef } from 'react';
import type { Classification } from '../types';

interface Spectrum3DCanvasProps {
  regime: Classification;
}

/**
 * Real-time 3D RF Spectrum Waterfall (GPS L1 / Galileo E1 at 1575.42 MHz).
 * Visually demonstrates why Jamming elevates the broadband noise floor (AGC drop),
 * Spoofing injects sharp artificial carrier spikes, and Multipath leaves the floor flat.
 */
export const Spectrum3DCanvas: React.FC<Spectrum3DCanvasProps> = ({ regime }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const regimeRef = useRef<Classification>(regime);
  regimeRef.current = regime;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

    let rafId = 0;
    const start = performance.now();

    const samplePower = (u: number, sliceT: number, mode: Classification): number => {
      // u in [0, 1] spanning 1573 -> 1577 MHz (center 0.5 = 1575.42 MHz L1/E1)
      const jitter = Math.sin(u * 47 + sliceT * 2.1) * 0.03 + Math.cos(u * 83 - sliceT * 1.6) * 0.02;
      const gauss = (center: number, width: number, amp: number) =>
        amp * Math.exp(-Math.pow((u - center) / width, 2));

      if (mode === 'jamming') {
        // Broadband RF barrage noise wall lifting entire floor & crushing AGC
        const barrage =
          0.56 +
          0.16 * Math.exp(-Math.pow((u - 0.5) / 0.34, 2)) +
          Math.sin(u * 31 + sliceT * 3.4) * 0.065 +
          Math.cos(u * 61 - sliceT * 2.7) * 0.045;
        return Math.max(0.08, Math.min(0.95, barrage));
      }
      if (mode === 'spoofing') {
        // Calm noise floor + unnaturally tall, razor-sharp counterfeit carrier spikes
        const floor = 0.14 + jitter * 0.4;
        const fakeCenter = gauss(0.5, 0.026, 0.78);
        const sideLobeL = gauss(0.41, 0.018, 0.42);
        const sideLobeR = gauss(0.59, 0.018, 0.42);
        return Math.max(0.05, Math.min(0.96, floor + fakeCenter + sideLobeL + sideLobeR));
      }
      if (mode === 'multipath') {
        // Calm flat floor (AGC stays 0 dB!), weakened/broadened reflected satellite lobes
        const floor = 0.12 + jitter * 0.5;
        const weak1 = gauss(0.36, 0.06, 0.18);
        const weak2 = gauss(0.52, 0.075, 0.22);
        const weak3 = gauss(0.68, 0.055, 0.14);
        return Math.max(0.04, Math.min(0.9, floor + weak1 + weak2 + weak3));
      }
      // Nominal clear sky: quiet noise floor + clean crisp multi-constellation carriers
      const floor = 0.12 + jitter * 0.35;
      const gps = gauss(0.5, 0.038, 0.44);
      const gal = gauss(0.32, 0.032, 0.36);
      const glo = gauss(0.71, 0.035, 0.32);
      return Math.max(0.04, Math.min(0.9, floor + gps + gal + glo));
    };

    const draw = (now: number) => {
      const t = reducedMotion ? 1.0 : (now - start) / 1000;
      const rect = canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      const mode = regimeRef.current;

      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#090b0e';
      ctx.fillRect(0, 0, W, H);

      const strokeRgb =
        mode === 'jamming'
          ? '240, 82, 82'
          : mode === 'spoofing'
            ? '240, 165, 51'
            : mode === 'multipath'
              ? '148, 163, 184'
              : '52, 211, 153';

      // Isometric 3D waterfall slices (back-to-front)
      const slices = 15;
      const cols = 64;
      const padX = 24;
      const baseBottom = H - 28;
      const depthSpanY = H * 0.56;
      const depthSkewX = 36;
      const maxPeakH = H * 0.44;

      for (let s = slices - 1; s >= 0; s--) {
        const depth = s / (slices - 1); // 0 = front (newest), 1 = back (oldest)
        const baseY = baseBottom - depth * depthSpanY;
        const leftX = padX + depth * depthSkewX;
        const spanW = W - padX * 2 - depth * (depthSkewX * 1.45);
        const sliceT = t - depth * 2.2;

        ctx.beginPath();
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const pwr = samplePower(u, sliceT, mode);
          const px = leftX + u * spanW;
          const py = baseY - pwr * maxPeakH * (1 - depth * 0.22);
          if (c === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }

        // Occlude back slices cleanly for genuine 3D hidden-surface depth
        ctx.lineTo(leftX + spanW, baseY + 6);
        ctx.lineTo(leftX, baseY + 6);
        ctx.closePath();
        ctx.fillStyle = s === 0 ? `rgba(${strokeRgb}, 0.14)` : 'rgba(9, 11, 14, 0.90)';
        ctx.fill();

        // Re-stroke top ridge
        ctx.beginPath();
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const pwr = samplePower(u, sliceT, mode);
          const px = leftX + u * spanW;
          const py = baseY - pwr * maxPeakH * (1 - depth * 0.22);
          if (c === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        const lineAlpha = 0.22 + (1 - depth) * 0.72;
        ctx.strokeStyle = `rgba(${strokeRgb}, ${lineAlpha.toFixed(2)})`;
        ctx.lineWidth = s === 0 ? 1.8 : 1.05;
        ctx.stroke();
      }

      // Axis labels
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#7a8798';
      ctx.fillText('1573 MHz', padX, H - 8);
      ctx.fillStyle = '#f2f5f9';
      const midLbl = '1575.42 MHz (L1 / E1)';
      ctx.fillText(midLbl, W * 0.5 - ctx.measureText(midLbl).width / 2, H - 8);
      ctx.fillStyle = '#7a8798';
      const rLbl = '1577 MHz';
      ctx.fillText(rLbl, W - padX - ctx.measureText(rLbl).width, H - 8);

      // Top-left live RF state badge
      ctx.fillStyle = `rgb(${strokeRgb})`;
      const badge =
        mode === 'jamming'
          ? '3D RF WATERFALL · NOISE FLOOR ELEVATED (AGC −8.4 dB)'
          : mode === 'spoofing'
            ? '3D RF WATERFALL · COUNTERFEIT CARRIER SPIKE (+0.4 dB AGC)'
            : mode === 'multipath'
              ? '3D RF WATERFALL · ATTENUATED LOBES, FLAT NOISE FLOOR'
              : '3D RF WATERFALL · CLEAN MULTI-CONSTELLATION SPECTRUM';
      ctx.fillText(badge, 14, 18);

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="spectrum-3d-wrap" aria-label="3D RF spectrum waterfall visualization">
      <canvas ref={canvasRef} className="spectrum-3d-canvas" />
    </div>
  );
};
