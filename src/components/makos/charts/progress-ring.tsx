'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

export interface ProgressRingProps {
  value: number;
  size?: number;
  thickness?: number;
  color?: string;
  label?: string;
  className?: string;
}

/** Watches the operator's motion preference so charts arrive instantly when asked. */
function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduce(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduce(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduce;
}

export function ProgressRing({
  value,
  size = 64,
  thickness = 6,
  color = '#10b981',
  label,
  className,
}: ProgressRingProps) {
  const reduce = usePrefersReducedMotion();
  const clamped = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (reduce) {
      setProgress(clamped);
      return;
    }
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setProgress(clamped));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [clamped, reduce]);

  const t = Math.max(2, Math.min(thickness, size / 2 - 1));
  const r = Math.max(1, size / 2 - t);
  const c = 2 * Math.PI * r;
  const offset = c * (1 - progress / 100);
  const transition = reduce
    ? 'none'
    : 'stroke-dashoffset 1s cubic-bezier(0.22, 1, 0.36, 1)';

  return (
    <div className={cn('relative inline-block', className)}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`Progress ${Math.round(clamped)}%`}
      >
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--mk-ink-soft)"
            strokeOpacity={0.45}
            strokeWidth={t}
          />
          {clamped > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={color}
              strokeWidth={t * 2}
              opacity={0.3}
              strokeLinecap="round"
              strokeDasharray={`${c} ${c}`}
              strokeDashoffset={offset}
              style={{ transition }}
            />
          )}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={t}
            strokeLinecap="round"
            strokeDasharray={`${c} ${c}`}
            strokeDashoffset={offset}
            style={{ transition }}
          />
        </g>
        {label && (
          <text
            x={size / 2}
            y={size / 2}
            textAnchor="middle"
            dominantBaseline="central"
            className="fill-zinc-200"
            style={{ fontSize: 12, fontWeight: 600 }}
          >
            {label}
          </text>
        )}
      </svg>
    </div>
  );
}
