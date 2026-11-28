import React from 'react';

/**
 * Aerospace-grade commercial jetliner silhouette oriented nose-up (0° = North).
 * Used consistently across 2D Leaflet, 3D MapLibre, Overview diagrams, and legends.
 */
export const AIRCRAFT_PATH_D =
  'M12 1.2' +
  ' C12.7 1.2 13.15 2.1 13.15 3.6' +
  ' L13.15 8.2' +
  ' L21.4 13.2' +
  ' L21.4 15.1' +
  ' L13.15 12.6' +
  ' L13.15 17.6' +
  ' L16.5 19.9' +
  ' L16.5 21.3' +
  ' L12 20.0' +
  ' L7.5 21.3' +
  ' L7.5 19.9' +
  ' L10.85 17.6' +
  ' L10.85 12.6' +
  ' L2.6 15.1' +
  ' L2.6 13.2' +
  ' L10.85 8.2' +
  ' L10.85 3.6' +
  ' C10.85 2.1 11.3 1.2 12 1.2 Z';

export function renderAircraftSvgHtml(opts: {
  size: number;
  headingDeg: number;
  color: string;
  opacity?: number;
  strokeColor?: string;
}): string {
  const { size, headingDeg, color, opacity = 0.96, strokeColor = '#090b0e' } = opts;
  const rot = Number.isFinite(headingDeg) ? headingDeg : 0;
  return (
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" ` +
    `style="transform:rotate(${rot.toFixed(0)}deg);display:block;opacity:${opacity};` +
    `filter:drop-shadow(0 1px 2px rgba(0,0,0,0.85));">` +
    `<path d="${AIRCRAFT_PATH_D}" fill="${color}" stroke="${strokeColor}" stroke-width="1.05" stroke-linejoin="round"/>` +
    `</svg>`
  );
}

interface AircraftIconProps {
  size?: number;
  color?: string;
  headingDeg?: number;
  className?: string;
}

export const AircraftIcon: React.FC<AircraftIconProps> = ({
  size = 18,
  color = 'currentColor',
  headingDeg = 90,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    className={className}
    style={{
      transform: `rotate(${headingDeg}deg)`,
      display: 'inline-block',
      flexShrink: 0,
    }}
    aria-hidden="true"
  >
    <path
      d={AIRCRAFT_PATH_D}
      fill={color}
      stroke="#090b0e"
      strokeWidth="0.9"
      strokeLinejoin="round"
    />
  </svg>
);
