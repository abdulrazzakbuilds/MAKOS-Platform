'use client';

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { cn } from '@/lib/utils';

export interface DonutSlice {
  label: string;
  value: number;
  color: string;
}

export interface DonutChartProps {
  data: DonutSlice[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerSub?: string;
  className?: string;
}

const TOOLTIP_CLS =
  'pointer-events-none absolute z-20 whitespace-nowrap rounded-lg border border-white/10 bg-zinc-900/95 px-2.5 py-1.5 text-[11px] text-zinc-200 shadow-xl backdrop-blur';

function formatNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  if (abs >= 100) return `${Math.round(n)}`;
  return `${Math.round(n * 10) / 10}`;
}

export function DonutChart({
  data,
  size = 160,
  thickness = 16,
  centerLabel,
  centerSub,
  className,
}: DonutChartProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setMounted(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, []);

  const total = data.reduce(
    (sum, d) => sum + (Number.isFinite(d.value) ? Math.max(0, d.value) : 0),
    0
  );
  const empty = data.length === 0 || total <= 0;
  const stroke = Math.max(2, Math.min(thickness, size / 2 - 1));
  const radius = Math.max(2, (size - stroke) / 2);
  const circumference = 2 * Math.PI * radius;
  const gap = data.length > 1 ? Math.min(3, circumference / (data.length * 4)) : 0;

  const fracs = data.map((d) => {
    const value = Number.isFinite(d.value) ? Math.max(0, d.value) : 0;
    return total > 0 ? value / total : 0;
  });
  const starts: number[] = [];
  let acc = 0;
  for (const frac of fracs) {
    starts.push(acc);
    acc += frac;
  }
  const slices = data.map((slice, i) => ({
    ...slice,
    index: i,
    frac: fracs[i],
    len: Math.max(0, fracs[i] * circumference - gap),
    offset: -starts[i] * circumference,
  }));

  const hovered = hoverIndex != null ? slices[hoverIndex] : undefined;
  const labelSize = Math.round(Math.max(13, Math.min(26, size * 0.14)));
  const subSize = Math.round(Math.max(9, Math.min(12, size * 0.065)));

  const handleSliceMove = (index: number) => (e: ReactMouseEvent) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHoverIndex(index);
    setTipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const tipX =
    tipPos != null
      ? Math.min(Math.max(tipPos.x, 58), Math.max(58, size - 58))
      : 0;
  const tipY = tipPos != null ? Math.min(Math.max(tipPos.y, 34), size - 6) : 0;

  return (
    <div ref={rootRef} className={cn('relative inline-flex flex-col items-center', className)}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={empty ? 'Donut chart, no data' : 'Donut chart'}
        onMouseLeave={() => {
          setHoverIndex(null);
          setTipPos(null);
        }}
      >
        {empty ? (
          <>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="var(--mk-ink-soft)"
              strokeOpacity={0.45}
              strokeWidth={stroke}
              strokeDasharray="3 7"
            />
            <text
              x={size / 2}
              y={size / 2}
              textAnchor="middle"
              dominantBaseline="central"
              className="fill-zinc-500"
              style={{ fontSize: 11 }}
            >
              No data
            </text>
          </>
        ) : (
          <g transform={`rotate(-90 ${size / 2} ${size / 2})`} className="mk-donut-anim">
            {slices.map((slice) =>
              slice.len <= 0 ? null : (
                <circle
                  key={`${slice.label}-${slice.index}`}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={hoverIndex === slice.index ? stroke + 2 : stroke}
                  strokeDasharray={`${mounted ? slice.len : 0} ${circumference}`}
                  strokeDashoffset={slice.offset}
                  opacity={hoverIndex != null ? (hoverIndex === slice.index ? 1 : 0.35) : 0.85}
                  style={{
                    transition:
                      'stroke-dasharray 900ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease, stroke-width 180ms ease',
                    transitionDelay:
                      hoverIndex != null ? '0ms' : mounted ? `${slice.index * 70}ms` : '0ms',
                  }}
                  onMouseMove={handleSliceMove(slice.index)}
                  onMouseEnter={handleSliceMove(slice.index)}
                />
              )
            )}
          </g>
        )}
        <style>{`
          @media (prefers-reduced-motion: reduce) {
            .mk-donut-anim circle { transition: none !important; }
          }
        `}</style>

        {!empty && centerLabel && (
          <text
            x={size / 2}
            y={centerSub ? size / 2 - size * 0.045 : size / 2}
            textAnchor="middle"
            dominantBaseline="central"
            className="fill-white"
            style={{ fontSize: labelSize, fontWeight: 600, letterSpacing: '-0.02em' }}
          >
            {centerLabel}
          </text>
        )}
        {!empty && centerSub && (
          <text
            x={size / 2}
            y={size / 2 + size * 0.085}
            textAnchor="middle"
            dominantBaseline="central"
            className="fill-zinc-500"
            style={{ fontSize: subSize }}
          >
            {centerSub}
          </text>
        )}
      </svg>

      {!empty && (
        <div className="mt-3 flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1.5">
          {slices.map((slice) => (
            <div
              key={`legend-${slice.label}-${slice.index}`}
              className="flex items-center gap-1.5 text-[11px] text-zinc-400"
              onMouseEnter={() => setHoverIndex(slice.index)}
              onMouseLeave={() => setHoverIndex(null)}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: slice.color, boxShadow: `0 0 6px ${slice.color}55` }}
              />
              <span className="max-w-[120px] truncate">{slice.label}</span>
              <span className="text-zinc-500">{Math.round(slice.frac * 100)}%</span>
            </div>
          ))}
        </div>
      )}

      {hovered && tipPos != null && (
        <div
          className={TOOLTIP_CLS}
          style={{ left: tipX, top: tipY, transform: 'translate(-50%, -130%)' }}
        >
          <span
            className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle"
            style={{ backgroundColor: hovered.color }}
          />
          <span className="font-medium text-white">{hovered.label}</span>
          <span className="ml-1.5 text-zinc-400">{formatNumber(hovered.value)}</span>
          <span className="ml-1 text-zinc-500">({Math.round(hovered.frac * 100)}%)</span>
        </div>
      )}
    </div>
  );
}
