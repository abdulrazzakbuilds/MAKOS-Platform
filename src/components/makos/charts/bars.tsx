'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { cn } from '@/lib/utils';

export interface BarItem {
  label: string;
  value: number;
  color?: string;
}

export interface BarChartProps {
  data: BarItem[];
  height?: number;
  showValues?: boolean;
  className?: string;
}

const PALETTE = [
  '#f59e0b',
  '#f43f5e',
  'var(--mk-accent)',
  '#a78bfa',
  '#10b981',
  '#fb923c',
  '#38bdf8',
  '#e879f9',
] as const;

const TOOLTIP_CLS =
  'pointer-events-none absolute z-20 whitespace-nowrap rounded-lg border border-white/10 bg-zinc-900/95 px-2.5 py-1.5 text-[11px] text-zinc-200 shadow-xl backdrop-blur';

function formatNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  if (abs >= 100) return `${Math.round(n)}`;
  return `${Math.round(n * 10) / 10}`;
}

/** Rounded-top bar path (square bottom corners sit on the baseline). */
function roundedTopBar(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  const b = y + h;
  return `M ${x.toFixed(2)} ${b.toFixed(2)} L ${x.toFixed(2)} ${(y + rr).toFixed(2)} Q ${x.toFixed(2)} ${y.toFixed(2)} ${(x + rr).toFixed(2)} ${y.toFixed(2)} L ${(x + w - rr).toFixed(2)} ${y.toFixed(2)} Q ${(x + w).toFixed(2)} ${y.toFixed(2)} ${(x + w).toFixed(2)} ${(y + rr).toFixed(2)} L ${(x + w).toFixed(2)} ${b.toFixed(2)} Z`;
}

export function BarChart({
  data,
  height = 200,
  showValues = true,
  className,
}: BarChartProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const uid = useId().replace(/:/g, '');
  const [width, setWidth] = useState(0);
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

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = Math.max(100, height);
  const n = data.length;
  const W = Math.max(140, width);
  const rotated = n > 8;
  const topPad = showValues ? 24 : 12;
  const bottomPad = rotated ? 42 : 22;
  const sidePad = 8;
  const plotH = Math.max(20, H - topPad - bottomPad);
  const slot = n > 0 ? (W - sidePad * 2) / n : 0;
  const barW = n > 0 ? Math.min(48, Math.max(5, slot * 0.62)) : 0;
  const baseline = topPad + plotH;

  const values = data.map((d) => (Number.isFinite(d.value) ? d.value : 0));
  const vMax = Math.max(1, ...values.map((v) => Math.max(0, v)));

  const bars = data.map((item, i) => {
    const value = Number.isFinite(item.value) ? item.value : 0;
    const color = item.color || PALETTE[i % PALETTE.length];
    const h = value <= 0 ? 0 : Math.max(2, (Math.max(0, value) / vMax) * plotH);
    const x = sidePad + slot * i + (slot - barW) / 2;
    const y = baseline - h;
    return {
      index: i,
      value,
      color,
      h,
      x,
      y,
      cx: x + barW / 2,
      slotX: sidePad + slot * i,
      label: item.label.length > 8 ? `${item.label.slice(0, 7)}…` : item.label,
    };
  });

  const handleEnter = (index: number) => (e: ReactMouseEvent) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHoverIndex(index);
    setTipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const clearHover = () => {
    setHoverIndex(null);
    setTipPos(null);
  };

  if (n === 0) {
    return (
      <div className={cn('relative', className)} style={{ height: H }}>
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-zinc-500">
          No data
        </div>
      </div>
    );
  }

  const hovered = hoverIndex != null ? bars[hoverIndex] : undefined;
  const tipX =
    tipPos != null ? Math.min(Math.max(tipPos.x, 46), Math.max(46, W - 46)) : 0;
  const tipY = tipPos != null ? Math.min(Math.max(tipPos.y, 34), H - 8) : 0;

  return (
    <div ref={rootRef} className={cn('relative', className)} style={{ height: H }}>
      {width > 0 && (
        <svg
          width="100%"
          height={H}
          viewBox={`0 0 ${W.toFixed(2)} ${H}`}
          role="img"
          aria-label="Bar chart"
          onMouseLeave={clearHover}
          className="mk-bar-anim"
        >
          <style>{`
            @media (prefers-reduced-motion: reduce) {
              .mk-bar-anim path, .mk-bar-anim text { transition: none !important; }
            }
          `}</style>
          <defs>
            {bars.map((bar) => (
              <linearGradient key={bar.index} id={`${uid}-g${bar.index}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={bar.color} stopOpacity={1} />
                <stop offset="100%" stopColor={bar.color} stopOpacity={0.25} />
              </linearGradient>
            ))}
          </defs>

          <line
            x1={sidePad}
            y1={baseline}
            x2={W - sidePad}
            y2={baseline}
            stroke="var(--mk-ink-soft)"
            strokeOpacity={0.5}
            strokeWidth={1}
          />

          {bars.map((bar) => (
            <g key={bar.index}>
              {bar.h > 0 && (
                <path
                  d={roundedTopBar(bar.x, bar.y, barW, bar.h, Math.min(5, barW / 2))}
                  fill={`url(#${uid}-g${bar.index})`}
                  opacity={hoverIndex != null ? (hoverIndex === bar.index ? 1 : 0.5) : 0.92}
                  style={{
                    transform: mounted ? 'scaleY(1)' : 'scaleY(0)',
                    transformBox: 'fill-box',
                    transformOrigin: '50% 100%',
                    transition:
                      'transform 700ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease',
                    transitionDelay:
                      hoverIndex != null ? '0ms' : mounted ? `${bar.index * 45}ms` : '0ms',
                    filter: hoverIndex === bar.index ? 'brightness(1.35)' : 'none',
                  }}
                />
              )}
              {showValues && (
                <text
                  x={bar.cx}
                  y={bar.y - 6}
                  textAnchor="middle"
                  className="fill-zinc-400 text-[10px]"
                  style={{
                    opacity: mounted ? 1 : 0,
                    transition: 'opacity 500ms ease',
                    transitionDelay: mounted ? `${bar.index * 45 + 250}ms` : '0ms',
                  }}
                >
                  {formatNumber(bar.value)}
                </text>
              )}
              <text
                x={bar.cx}
                y={baseline + (rotated ? 12 : 15)}
                textAnchor={rotated ? 'end' : 'middle'}
                transform={rotated ? `rotate(-30 ${bar.cx} ${baseline + 12})` : undefined}
                className="fill-zinc-500 text-[10px]"
              >
                {bar.label}
              </text>
              <rect
                x={bar.slotX}
                y={0}
                width={Math.max(slot, 1)}
                height={H}
                fill="none"
                pointerEvents="all"
                onMouseMove={handleEnter(bar.index)}
                onMouseEnter={handleEnter(bar.index)}
                onMouseLeave={clearHover}
              />
            </g>
          ))}
        </svg>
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
          <span className="font-medium text-white">{data[hovered.index].label}</span>
          <span className="ml-1.5 text-zinc-400">{formatNumber(hovered.value)}</span>
        </div>
      )}
    </div>
  );
}
