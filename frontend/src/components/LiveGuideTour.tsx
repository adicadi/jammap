import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Compass, X } from 'lucide-react';

export const LIVE_GUIDE_STORAGE_KEY = 'jammap_live_guide_seen_v1';

interface TourStep {
  target: string;
  title: string;
  body: string;
  tip: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    target: 'sectors',
    title: 'Sector selector',
    body: 'Switch between Baltic and Kaliningrad, Black Sea, and Berlin live. Clicking the active tab resets simulated traffic while keeping real paired phones connected.',
    tip: 'Start in Baltic and Kaliningrad to see coastal jamming and maritime spoofing immediately.',
  },
  {
    target: 'kpi',
    title: 'Live telemetry strip',
    body: 'Summarizes active nodes (distinguishing simulated fleet from real hardware), jammed and spoofed nodes, blocked urban multipath false positives, localized emitters, offline bursts, and ADS-B blind spot share.',
    tip: 'Watch Multipath filtered count garages and tunnels that do not trigger false alerts.',
  },
  {
    target: 'layers',
    title: 'Map layers and ADS-B comparator',
    body: 'Press B or use the top-left comparator to flip between Aircraft ADS-B only and the Jammap ground layer. Here you can also filter to Real phones only, toggle CEP circles, switch Chart/Satellite, or tilt into 3D view (T).',
    tip: 'Press B in Baltic and Kaliningrad to watch two hidden coastal emitters snap into view.',
  },
  {
    target: 'feed',
    title: 'Emitters, bearings, and alerts',
    body: 'Lists every localized emitter with WGS84 coordinates, CEP radius, estimated ERP in watts, corroborating node count, and Missed by ADS-B status. Selecting an emitter draws dashed triangulation bearing lines to every corroborating sensor node.',
    tip: 'Click any emitter or map dot to inspect C/N0 vs. AGC forensics and live CoT XML.',
  },
  {
    target: 'inject',
    title: 'Inject threat and reset',
    body: 'Legally test the real geolocation solver without transmitting RF. Drop a calibrated barrage jamming or spoofing wave anywhere on the map, watch CEP solve from scratch, and remove it anytime with Clear injected threats.',
    tip: 'Press Esc at any time to cancel map placement mode.',
  },
  {
    target: 'csv',
    title: 'Real Android GNSSLogger CSV',
    body: 'Click Load Berlin Android log for an instant 15-epoch hardware trace (nominal, multipath, and jamming) with zero file setup—or upload any raw CSV recorded on Android with Google Play GNSSLogger.',
    tip: 'The map automatically flies to Berlin and opens the RF forensics timeline for the trace.',
  },
  {
    target: 'cot',
    title: 'ATAK Cursor-on-Target export',
    body: 'Downloads every localized hostile emitter as MIL-STD-2525 Cursor-on-Target (.cot) XML ready to import into ATAK (a-h-G-E-X-J for jammers, a-h-G-E-X-S for spoofers).',
    tip: 'You can also preview and copy single-emitter CoT XML inside the Forensics drawer.',
  },
  {
    target: 'connect',
    title: 'Pair a phone sensor (QR)',
    body: 'Generates a scannable QR code opening the mobile /sensor PWA on any smartphone—streaming live GPS, IMU velocity, and offline Store-and-Forward burst queues straight onto this map.',
    tip: 'Keyboard shortcuts: 1–3 switches sector, B flips ADS-B, R filters real phones only, and G reopens this guide.',
  },
];

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface LiveGuideTourProps {
  open: boolean;
  onClose: () => void;
}

export const LiveGuideTour: React.FC<LiveGuideTourProps> = ({ open, onClose }) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [cardHeight, setCardHeight] = useState(348);
  const [viewport, setViewport] = useState(() => ({
    vw: typeof window !== 'undefined' ? window.innerWidth : 1280,
    vh: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const cardRef = useRef<HTMLDivElement | null>(null);

  const step = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  const markSeenAndClose = useCallback(() => {
    try {
      localStorage.setItem(LIVE_GUIDE_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (open) {
      setStepIdx(0);
    }
  }, [open]);

  const measureTarget = useCallback(() => {
    if (!open) return;
    if (typeof window !== 'undefined') {
      setViewport((prev) =>
        prev.vw === window.innerWidth && prev.vh === window.innerHeight
          ? prev
          : { vw: window.innerWidth, vh: window.innerHeight }
      );
    }
    const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      setRect(null);
      return;
    }
    setRect({
      top: Math.max(4, r.top - 4),
      left: Math.max(4, r.left - 4),
      width: r.width + 8,
      height: r.height + 8,
    });
  }, [open, step.target]);

  useEffect(() => {
    if (!open) return;
    measureTarget();
    const raf = window.requestAnimationFrame(measureTarget);
    const onResize = () => measureTarget();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, measureTarget]);

  useLayoutEffect(() => {
    if (!open || !cardRef.current) return;
    const updateCardHeight = () => {
      if (!cardRef.current) return;
      const h = Math.ceil(cardRef.current.getBoundingClientRect().height);
      if (h > 0) {
        setCardHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev));
      }
    };
    updateCardHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateCardHeight);
    ro.observe(cardRef.current);
    return () => ro.disconnect();
  }, [open, stepIdx, viewport.vw, viewport.vh]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markSeenAndClose();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (stepIdx < TOUR_STEPS.length - 1) {
          setStepIdx((i) => i + 1);
        } else {
          markSeenAndClose();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stepIdx, markSeenAndClose]);

  if (!open) return null;

  // Compute non-overlapping viewport-safe card position using measured height
  const { vw, vh } = viewport;
  const edgePad = 16;
  const gap = 14;
  const isCompactMobile = vw <= 720;
  const cardW = isCompactMobile ? vw - 24 : Math.min(384, vw - edgePad * 2);
  const effectiveCardH = Math.min(cardHeight, Math.max(180, vh - edgePad * 2));
  let cardTop = Math.round((vh - effectiveCardH) / 2);
  let cardLeft = Math.round((vw - cardW) / 2);

  if (isCompactMobile) {
    cardLeft = 12;
    cardTop = Math.max(edgePad, vh - effectiveCardH - edgePad);
  } else if (rect) {
    const spaceBelow = vh - (rect.top + rect.height) - edgePad;
    const spaceAbove = rect.top - edgePad;
    const spaceLeft = rect.left - edgePad;
    const spaceRight = vw - (rect.left + rect.width) - edgePad;

    if (rect.width > vw * 0.55) {
      // Wide bar (KPI strip): place below centered, or above if tight
      if (spaceBelow >= effectiveCardH + gap) {
        cardTop = rect.top + rect.height + gap;
      } else if (spaceAbove >= effectiveCardH + gap) {
        cardTop = rect.top - effectiveCardH - gap;
      } else {
        cardTop = vh - effectiveCardH - edgePad;
      }
      cardLeft = Math.round((vw - cardW) / 2);
    } else if (rect.height > vh * 0.42 && spaceLeft >= cardW + gap) {
      // Tall panel on the right (right rail or tall Map layers): place to its left
      cardLeft = rect.left - cardW - gap;
      cardTop = rect.top;
    } else if (spaceBelow >= effectiveCardH + gap) {
      cardTop = rect.top + rect.height + gap;
      cardLeft = rect.left;
    } else if (spaceLeft >= cardW + gap) {
      cardLeft = rect.left - cardW - gap;
      cardTop = rect.top;
    } else if (spaceRight >= cardW + gap) {
      cardLeft = rect.left + rect.width + gap;
      cardTop = rect.top;
    } else if (spaceAbove >= effectiveCardH + gap) {
      cardTop = rect.top - effectiveCardH - gap;
      cardLeft = rect.left;
    }
  }

  // Strictly clamp inside viewport so header and Skip/Back/Next footer never clip
  const minLeft = isCompactMobile ? 12 : edgePad;
  const maxLeft = Math.max(minLeft, vw - cardW - minLeft);
  const maxTop = Math.max(edgePad, vh - effectiveCardH - edgePad);
  cardLeft = Math.max(minLeft, Math.min(maxLeft, Math.round(cardLeft)));
  cardTop = Math.max(edgePad, Math.min(maxTop, Math.round(cardTop)));

  const isFirst = stepIdx === 0;
  const isLast = stepIdx === TOUR_STEPS.length - 1;
  const stepLabel = `${String(stepIdx + 1).padStart(2, '0')} / ${String(TOUR_STEPS.length).padStart(2, '0')}`;

  return (
    <div className="tour-layer" role="dialog" aria-modal="true" aria-label="Live map walkthrough">
      {/* Crisp cutout scrim so the highlighted UI control stays razor-sharp */}
      <svg className="tour-scrim" width="100%" height="100%" onClick={markSeenAndClose}>
        <defs>
          <mask id="jammap-tour-cutout">
            <rect width="100%" height="100%" fill="#ffffff" />
            {rect && (
              <rect
                x={rect.left}
                y={rect.top}
                width={rect.width}
                height={rect.height}
                rx="8"
                fill="#000000"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(10, 10, 11, 0.72)"
          mask="url(#jammap-tour-cutout)"
        />
      </svg>

      {rect && (
        <div
          className="tour-highlight-frame"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      <div
        ref={cardRef}
        className="tour-card"
        style={{
          top: cardTop,
          left: cardLeft,
          width: cardW,
        }}
      >
        <div className="tour-card-head">
          <div className="tour-card-kicker">
            <Compass size={16} strokeWidth={1.5} className="icon-muted" />
            <span className="mono">{stepLabel}</span>
            <span>·</span>
            <span>Instrument guide</span>
          </div>
          <button
            type="button"
            className="btn btn-icon-only btn-sm"
            onClick={markSeenAndClose}
            aria-label="Close guide"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="tour-card-body">
          <h3 className="tour-card-title">{step.title}</h3>
          <p className="tour-card-copy">{step.body}</p>
          <div className="tour-card-tip">{step.tip}</div>
        </div>

        <div className="tour-card-foot">
          <button type="button" className="btn btn-sm" onClick={markSeenAndClose}>
            Skip
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={isFirst}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft size={16} strokeWidth={1.5} />
              <span>Back</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (isLast) {
                  markSeenAndClose();
                } else {
                  setStepIdx((i) => i + 1);
                }
              }}
            >
              <span>{isLast ? 'Finish' : 'Next'}</span>
              {!isLast && <ArrowRight size={16} strokeWidth={1.5} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
