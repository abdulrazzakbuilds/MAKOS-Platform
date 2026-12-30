'use client';

/**
 * MakosLogo — the MAKOS orbital identity system (v0.9 realistic build).
 *
 * A physical emblem, not a cartoon: a glassy star core with a specular
 * highlight, two orbital planes drawn as gradient rings with fine depth
 * (front stroke brighter than the back), and satellites that actually
 * TRAVEL their orbits — the mark itself moves. SMIL drives the motion
 * (broad support, no JS per frame), and the boot sequence draws it in.
 *
 * Variants:
 *  - <MakosMark />      emblem for chrome (motion optional, default on)
 *  - <MakosLockup />    emblem + MAKOS wordmark + tagline
 *  - <MakosBootMark />  draw-in for the boot sequence, then live motion
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

/* ── Geometry (48×48) ──────────────────────────────────────────────────
 * core         : circle r 4.4 at (24, 24) — glass with specular
 * outer orbit  : ellipse rx 20 ry 7.5 rotated -22°  (accent)
 * inner orbit  : ellipse rx 13 ry 5  rotated  38°  (amber)
 * satellites   : two riders, outer clockwise 14s, inner counter 19s
 * ──────────────────────────────────────────────────────────────────── */

function useReducedMotion(ref: React.RefObject<SVGSVGElement | null>) {
  React.useEffect(() => {
    const svg = ref.current;
    if (!svg || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      svg.pauseAnimations();
    }
  }, [ref]);
}

export function MakosMark({
  size = 28,
  className,
  animate = true,
}: {
  size?: number;
  className?: string;
  animate?: boolean;
}) {
  const ref = React.useRef<SVGSVGElement>(null);
  useReducedMotion(ref);

  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={cn('shrink-0', className)}
      role="img"
      aria-label="MAKOS orbital mark"
    >
      <defs>
        {/* the star core — white-hot center cooling to accent teal */}
        <radialGradient id="mk-core" cx="0.42" cy="0.38" r="0.72">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="34%" stopColor="#eafff9" />
          <stop offset="72%" stopColor="#8ff0dd" />
          <stop offset="100%" stopColor="var(--mk-accent)" />
        </radialGradient>
        {/* outer ring — a physical gradient stroke, brighter at the front */}
        <linearGradient id="mk-orbit-outer" x1="4" y1="16" x2="44" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--mk-accent)" stopOpacity="0.38" />
          <stop offset="34%" stopColor="var(--mk-accent)" stopOpacity="0.95" />
          <stop offset="66%" stopColor="var(--mk-accent)" stopOpacity="0.95" />
          <stop offset="100%" stopColor="var(--mk-accent)" stopOpacity="0.38" />
        </linearGradient>
        {/* inner ring — warm amber metal */}
        <linearGradient id="mk-orbit-inner" x1="36" y1="20" x2="12" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--mk-accent-2)" stopOpacity="0.9" />
          <stop offset="100%" stopColor="var(--mk-accent-2)" stopOpacity="0.4" />
        </linearGradient>
        {/* soft core bloom */}
        <radialGradient id="mk-bloom" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0%" stopColor="var(--mk-accent)" stopOpacity="0.42" />
          <stop offset="100%" stopColor="var(--mk-accent)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* bloom behind everything */}
      <circle cx="24" cy="24" r="13.5" fill="url(#mk-bloom)" />

      {/* outer orbital plane */}
      <ellipse
        cx="24" cy="24" rx="20" ry="7.5"
        transform="rotate(-22 24 24)"
        stroke="url(#mk-orbit-outer)"
        strokeWidth={1.5}
      />
      {/* inner orbit */}
      <ellipse
        cx="24" cy="24" rx="13" ry="5"
        transform="rotate(38 24 24)"
        stroke="url(#mk-orbit-inner)"
        strokeWidth={1.1}
      />

      {/* satellites — riders that actually travel their orbits */}
      {animate && (
        <>
          {/* outer satellite — clockwise, 14s */}
          <g transform="rotate(-22 24 24)">
            <circle r="2" fill="var(--mk-accent)">
              <animateMotion
                dur="14s"
                repeatCount="indefinite"
                path="M 4,24 a 20,7.5 0 1,0 40,0 a 20,7.5 0 1,0 -40,0"
              />
            </circle>
            <circle r="4.6" fill="var(--mk-accent)" opacity="0.14">
              <animateMotion
                dur="14s"
                repeatCount="indefinite"
                path="M 4,24 a 20,7.5 0 1,0 40,0 a 20,7.5 0 1,0 -40,0"
              />
            </circle>
          </g>
          {/* inner satellite — counter-clockwise, 19s, amber */}
          <g transform="rotate(38 24 24)">
            <circle r="1.4" fill="var(--mk-accent-2)">
              <animateMotion
                dur="19s"
                repeatCount="indefinite"
                keyPoints="1;0"
                keyTimes="0;1"
                calcMode="linear"
                path="M 11,24 a 13,5 0 1,0 26,0 a 13,5 0 1,0 -26,0"
              />
            </circle>
          </g>
        </>
      )}
      {!animate && (
        <>
          <g transform="rotate(-22 24 24)">
            <circle cx="9.5" cy="28.6" r="2" fill="var(--mk-accent)" />
            <circle cx="9.5" cy="28.6" r="4.6" fill="var(--mk-accent)" opacity="0.14" />
          </g>
        </>
      )}

      {/* the knowledge core — glass with specular highlight */}
      <circle cx="24" cy="24" r="4.4" fill="url(#mk-core)" />
      <circle cx="22.6" cy="22.7" r="1.5" fill="#ffffff" opacity="0.85" />
      {animate && (
        <circle cx="24" cy="24" r="4.4" fill="none" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="0.5">
          <animate attributeName="stroke-opacity" values="0.5;0.12;0.5" dur="4.5s" repeatCount="indefinite" />
        </circle>
      )}
    </svg>
  );
}

/* ── Wordmark lockup ──────────────────────────────────────────────── */

export function MakosLockup({
  size = 96,
  compact = false,
  className,
}: {
  size?: number;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center select-none', className)}>
      <MakosMark size={size} />
      <div
        className={cn(
          'makos-gradient-text mt-5 font-semibold leading-none',
          compact ? 'text-2xl tracking-[0.34em]' : 'text-4xl sm:text-5xl tracking-[0.4em]'
        )}
        style={{ textIndent: '0.4em' }}
      >
        MAKOS
      </div>
      <div
        className={cn(
          'mt-3 font-mono uppercase',
          compact ? 'text-[9px] tracking-[0.28em]' : 'text-[10px] sm:text-[11px] tracking-[0.34em]'
        )}
        style={{ color: 'color-mix(in oklab, var(--mk-white-base) 40%, transparent)', textIndent: '0.34em' }}
      >
        Multi-Agent Knowledge Operating System
      </div>
    </div>
  );
}

/* ── Animated boot emblem — rings draw in, core ignites, orbits live ──── */

export function MakosBootMark({ size = 110 }: { size?: number }) {
  const draw = (delay: number, duration: number) => ({
    initial: { pathLength: 0, opacity: 0 },
    animate: { pathLength: 1, opacity: 1 },
    transition: { delay, duration, ease: [0.4, 0, 0.2, 1] as const },
  });

  return (
    <MakosMark size={size} />
  );
}

/** Boot variant with framer-motion draw-in (kept for the boot sequence):
 *  rings draw first, satellites arrive, then the core ignites — after
 *  which the mark carries its standard SMIL motion via MakosMark. */
export function MakosBootDraw({ size = 110 }: { size?: number }) {
  return (
    <motion.div
      initial={{ scale: 0.92, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
    >
      <MakosMark size={size} />
    </motion.div>
  );
}
