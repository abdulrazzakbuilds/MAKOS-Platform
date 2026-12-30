'use client';

/**
 * EarthMark — the MAKOS brand mark. A cute kawaii Earth on a tilted orbit
 * with a revolving amber satellite and twinkling stars. Pure SVG + CSS.
 * `active` → gentle bob + fast satellite + soft amber glow ring (agent running).
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

const KEYFRAMES = `
@keyframes em-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.4px); } }
@keyframes em-twinkle { 0%, 100% { opacity: 0.15; transform: scale(0.75); } 50% { opacity: 0.55; transform: scale(1); } }
@keyframes em-pulse { 0%, 100% { opacity: 0.45; transform: scale(0.96); } 50% { opacity: 1; transform: scale(1.05); } }
.em-bob { animation: em-bob 1.6s ease-in-out infinite; }
.em-star { animation: em-twinkle 2.6s ease-in-out infinite; }
.em-glow { transform-box: fill-box; transform-origin: center; animation: em-pulse 1.7s ease-in-out infinite; }
.em-star-2 { animation-delay: 0.7s; } .em-star-3 { animation-delay: 1.3s; } .em-star-4 { animation-delay: 1.9s; }
@media (prefers-reduced-motion: reduce) { .em-bob, .em-star, .em-glow { animation: none !important; } }
`;

/** One 4-point star cross, centered at 0,0. */
function starPath(): string {
  return 'M0 -3.2 L0.8 -0.8 L3.2 0 L0.8 0.8 L0 3.2 L-0.8 0.8 L-3.2 0 L-0.8 -0.8 Z';
}

export function EarthMark({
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
  const ocean = `em-oc-${uid}`;
  const clip = `em-clip-${uid}`;
  const orbit = `em-orbit-${uid}`;

  return (
    <span
      role="img"
      aria-label="MAKOS Earth mark"
      className={cn('relative inline-flex shrink-0 select-none items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <style>{KEYFRAMES}</style>
      <svg viewBox="0 0 64 64" width={size} height={size} className="block">
        <defs>
          <radialGradient id={ocean} cx="0.38" cy="0.3" r="0.9">
            <stop offset="0" stopColor="#12241c" />
            <stop offset="0.45" stopColor="#0a1512" />
            <stop offset="1" stopColor="#05060a" />
          </radialGradient>
          <clipPath id={clip}>
            <circle cx="32" cy="33" r="17" />
          </clipPath>
        </defs>

        {/* soft amber glow ring — only while the agent works */}
        {active && (
          <circle cx="32" cy="33" r="20.5" fill="none" stroke="rgba(245,158,11,0.3)" strokeWidth="1.4" className="em-glow" />
        )}

        {/* the Earth (bobs while active) */}
        <g className={active ? 'em-bob' : undefined}>
          <circle cx="32" cy="33" r="17" fill={`url(#${ocean})`} stroke="rgba(255,255,255,0.16)" strokeWidth="0.8" />
          <g clipPath={`url(#${clip})`}>
            {/* continents — soft emerald blobs */}
            <path d="M18 24 C17 20 21 16.5 25.5 17.5 C28.5 18.5 27.5 21.5 25.5 24 C23 27.5 19 27.5 18 24 Z" fill="#10b981" opacity="0.78" />
            <path d="M33 16.5 C39 14.5 45.5 18.5 44.5 24 C43.5 28.5 37 29.5 34 26.5 C31 23.5 30 18.5 33 16.5 Z" fill="#059669" opacity="0.85" />
            <path d="M24 38 C28 34.5 34 35.5 36 39.5 C37 44 33 48.5 28 47.5 C23.5 46.5 21.5 41 24 38 Z" fill="#059669" opacity="0.8" />
            <path d="M15.5 30 C17.5 28 19.5 29 19.5 31.5 C19.5 33.5 16.5 34.5 15.2 32.5 Z" fill="#34d399" opacity="0.55" />
            <path d="M42 36 C44.2 35 46.2 37 45.2 39.2 C43.2 40.5 41 38.5 42 36 Z" fill="#34d399" opacity="0.5" />

            {/* kawaii face */}
            <rect x="25.2" y="31.4" width="2.7" height="4.1" rx="1.35" fill="rgba(4,12,9,0.92)" />
            <rect x="36.1" y="31.4" width="2.7" height="4.1" rx="1.35" fill="rgba(4,12,9,0.92)" />
            <circle cx="26.1" cy="32.3" r="0.55" fill="rgba(255,255,255,0.8)" />
            <circle cx="37" cy="32.3" r="0.55" fill="rgba(255,255,255,0.8)" />
            <path d="M28.6 39.1 Q32 41.6 35.4 39.1" stroke="rgba(4,12,9,0.85)" strokeWidth="1.3" strokeLinecap="round" fill="none" />

            {/* soft top-left highlight */}
            <path d="M19.5 22.5 A15.5 15.5 0 0 1 26.2 18.4" stroke="white" strokeOpacity="0.22" strokeWidth="2.3" strokeLinecap="round" fill="none" />
          </g>
        </g>

        {/* tilted orbit + revolving amber satellite */}
        <g transform="rotate(-20 32 33)">
          <path
            id={orbit}
            d="M57 33 A25 11 0 1 1 7 33 A25 11 0 1 1 57 33"
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="0.9"
            strokeDasharray="0.5 3"
            strokeLinecap="round"
          />
          <circle r="2.1" fill="#fbbf24">
            <animateMotion
              key={active ? 'fast' : 'slow'}
              dur={active ? '4s' : '12s'}
              repeatCount="indefinite"
              rotate="0"
              calcMode="linear"
            >
              <mpath href={`#${orbit}`} xlinkHref={`#${orbit}`} />
            </animateMotion>
          </circle>
        </g>

        {/* twinkling star sparkles */}
        <g fill="rgba(255,255,255,0.5)">
          <path d={starPath()} transform="translate(11 13)" className="em-star" />
          <path d={starPath()} transform="translate(53 11) scale(0.8)" className="em-star em-star-2" />
          <path d={starPath()} transform="translate(56 50) scale(0.7)" className="em-star em-star-3" />
          <path d={starPath()} transform="translate(8 47) scale(0.85)" className="em-star em-star-4" />
        </g>
      </svg>
    </span>
  );
}
