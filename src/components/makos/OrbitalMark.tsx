'use client';

/**
 * OrbitalMark - the MAKOS brand mark, mature edition. A wireframe globe
 * (hairline emerald latitudes + meridians over a near-black sphere) with a
 * thin tilted orbit ring and a small amber satellite revolving along it.
 * `active` (agent running) → satellite accelerates + a restrained radar
 * sweep: a soft meridian scan crossing the sphere and a pulsing rim arc.
 * Pure SVG + CSS/SMIL - no face, no stars, no bobbing, no kawaii.
 * `prefers-reduced-motion` disables every animation (satellite parks).
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

const KEYFRAMES = `
@keyframes om-rot { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes om-scan { 0% { transform: translateX(-19px); opacity: 0; } 14% { opacity: 1; } 86% { opacity: 1; } 100% { transform: translateX(19px); opacity: 0; } }
@keyframes om-rim { 0%, 100% { opacity: 0.05; } 50% { opacity: 0.28; } }
.om-rot { transform-box: fill-box; transform-origin: center; animation: om-rot 3.8s linear infinite; }
.om-scan { animation: om-scan 4.6s linear infinite; }
.om-rim { animation: om-rim 2.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .om-rot, .om-scan, .om-rim { animation: none !important; } }
`;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export function OrbitalMark({
  size = 40,
  active = false,
  className,
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  const raw = React.useId();
  const uid = raw.replace(/[^a-zA-Z0-9]/g, '');
  const grad = `om-g-${uid}`;
  const clip = `om-c-${uid}`;
  const orbit = `om-o-${uid}`;
  const reduced = usePrefersReducedMotion();

  return (
    <span
      role="img"
      aria-label="MAKOS orbital mark"
      className={cn('relative inline-flex shrink-0 select-none items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <style>{KEYFRAMES}</style>
      <svg viewBox="0 0 64 64" width={size} height={size} className="block">
        <defs>
          <radialGradient id={grad} cx="0.36" cy="0.3" r="0.9">
            <stop offset="0" stopColor="#0f1f18" />
            <stop offset="0.55" stopColor="#0a1512" />
            <stop offset="1" stopColor="#071009" />
          </radialGradient>
          <clipPath id={clip}>
            <circle cx="32" cy="32" r="17" />
          </clipPath>
        </defs>

        {/* sphere silhouette - near-black with a faint radial gradient */}
        <circle cx="32" cy="32" r="17" fill={`url(#${grad})`} stroke="rgba(52,211,153,0.2)" strokeWidth="1" />

        {/* wireframe: latitudes + meridians, hairline emerald */}
        <g clipPath={`url(#${clip})`} fill="none" stroke="rgba(52,211,153,0.3)" strokeWidth="0.9">
          <ellipse cx="32" cy="32" rx="17" ry="5.6" strokeOpacity="0.45" />
          <ellipse cx="32" cy="22.5" rx="14.1" ry="4.6" />
          <ellipse cx="32" cy="41.5" rx="14.1" ry="4.6" />
          <line x1="32" y1="15" x2="32" y2="49" strokeOpacity="0.42" />
          <ellipse cx="32" cy="32" rx="6.4" ry="17" />
          <ellipse cx="32" cy="32" rx="11.8" ry="17" />
        </g>

        {/* active: soft meridian scan sweeping across the sphere (clipped) */}
        {active && (
          <g clipPath={`url(#${clip})`}>
            <ellipse
              cx="32"
              cy="32"
              rx="5"
              ry="17"
              fill="none"
              stroke="rgba(245,158,11,0.18)"
              strokeWidth="6"
              className={reduced ? undefined : 'om-scan'}
            />
          </g>
        )}

        {/* active: pulsing rim light - a short amber arc orbiting the limb */}
        {active && (
          <circle
            cx="32"
            cy="32"
            r="17"
            fill="none"
            stroke="rgba(245,158,11,0.25)"
            strokeWidth="1.1"
            strokeDasharray="29.7 77.1"
            strokeLinecap="round"
            className={reduced ? undefined : 'om-rot'}
          />
        )}

        {/* orbit ring (tilted -18°, clears the sphere) + amber satellite */}
        <g transform="rotate(-18 32 32)">
          <ellipse cx="32" cy="32" rx="26.5" ry="19" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="0.9" />
          <path
            id={orbit}
            d="M58.5 32 A26.5 19 0 1 1 5.5 32 A26.5 19 0 1 1 58.5 32"
            fill="none"
            stroke="none"
          />
          {/* reduced-motion: satellite parks on the ring instead of revolving */}
          <g>
            <circle
              cx={reduced ? 56.4 : undefined}
              cy={reduced ? 38.3 : undefined}
              r="3.1"
              fill="rgba(245,158,11,0.16)"
            />
            <circle
              cx={reduced ? 56.4 : undefined}
              cy={reduced ? 38.3 : undefined}
              r="1.8"
              fill="#fbbf24"
            />
            {!reduced && (
              <animateMotion
                key={active ? 'fast' : 'slow'}
                dur={active ? '5s' : '14s'}
                repeatCount="indefinite"
                rotate="0"
                calcMode="linear"
              >
                <mpath href={`#${orbit}`} xlinkHref={`#${orbit}`} />
              </animateMotion>
            )}
          </g>
        </g>
      </svg>
    </span>
  );
}
