'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { cn } from '@/lib/utils';

export interface AreaPoint {
  x: string;
  y: number;
}

export interface AreaChartProps {
  data: AreaPoint[];
  color?: string;
  height?: number;
  yLabel?: string;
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

type Pt = { x: number; y: number };

/** Catmull-Rom spline converted to cubic bezier segments. */
function catmullRomPath(pts: Pt[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}`;
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = i === 0 ? pts[0] : pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = i + 2 < pts.length ? pts[i + 2] : pts[pts.length - 1];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export function AreaChart({
  data,
  color = 'var(--mk-accent)',
  height = 180,
  yLabel,
  className,
}: AreaChartProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const uid = useId().replace(/:/g, '');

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

  const H = Math.max(80, height);
  const padTop = yLabel ? 30 : 18;
  const padBottom = 10;
  const padLeft = 44;
  const padRight = 14;

  const geom = useMemo(() => {
    const W = Math.max(160, width);
    const plotW = Math.max(10, W - padLeft - padRight);
    const plotH = Math.max(10, H - padTop - padBottom);
    const values = data.map((d) => (Number.isFinite(d.y) ? d.y : 0));
    const rawMin = values.length ? Math.min(...values) : 0;
    const rawMax = values.length ? Math.max(...values) : 1;
    let yMin = rawMin;
    let yMax = rawMax;
    if (yMin === yMax) {
      const pad = Math.abs(yMin) > 0 ? Math.abs(yMin) * 0.25 : 1;
      yMin -= pad;
      yMax += pad;
    }
    const range = yMax - yMin;
    yMin -= range * 0.06;
    yMax += range * 0.1;
    // Counts never dip below zero - keep the axis honest.
    if (rawMin >= 0) yMin = Math.max(0, yMin);
    const n = data.length;
    const px = (i: number) => padLeft + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
    const py = (v: number) => padTop + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
    const pts: Pt[] = data.map((d, i) => ({ x: px(i), y: py(Number.isFinite(d.y) ? d.y : 0) }));
    const baseY = padTop + plotH;
    const line = catmullRomPath(pts);
    const area =
      pts.length > 1
        ? `${line} L ${pts[pts.length - 1].x.toFixed(2)} ${baseY} L ${pts[0].x.toFixed(2)} ${baseY} Z`
        : '';
    return { W, plotH, yMin, yMax, pts, baseY, line, area };
  }, [data, width, H, padTop]);

  const gridTicks = [0, 1, 2, 3].map((t) => {
    const frac = t / 3;
    return {
      y: padTop + geom.plotH - frac * geom.plotH,
      value: geom.yMin + frac * (geom.yMax - geom.yMin),
    };
  });

  const handleMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (geom.pts.length === 0) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const mx = ((e.clientX - rect.left) / rect.width) * geom.W;
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    geom.pts.forEach((p, i) => {
      const dist = Math.abs(p.x - mx);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    setHover(best);
    const p = geom.pts[best];
    setTip({ x: (p.x / geom.W) * rect.width, y: (p.y / H) * rect.height });
  };

  if (data.length === 0) {
    return (
      <div className={cn('relative', className)} style={{ height: H }}>
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-zinc-500">
          No activity yet
        </div>
      </div>
    );
  }

  const hovered = hover != null ? geom.pts[hover] : null;

  return (
    <div ref={rootRef} className={cn('relative', className)} style={{ height: H }}>
      {width > 0 && (
        <svg
          ref={svgRef}
          width="100%"
          height={H}
          viewBox={`0 0 ${geom.W.toFixed(2)} ${H}`}
          role="img"
          aria-label="Area chart"
          onMouseMove={handleMove}
          onMouseLeave={() => {
            setHover(null);
            setTip(null);
          }}
        >
          <defs>
            <linearGradient id={`${uid}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.32} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
            <linearGradient id={`${uid}-stroke`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor={color} stopOpacity={0.45} />
              <stop offset="30%" stopColor={color} stopOpacity={1} />
              <stop offset="100%" stopColor={color} stopOpacity={0.75} />
            </linearGradient>
          </defs>
          <style>{`
            @keyframes makos-area-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
            @keyframes makos-area-fade { from { opacity: 0; } to { opacity: 1; } }
            .makos-area-draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: makos-area-draw 1.1s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
            .makos-area-fade { opacity: 0; animation: makos-area-fade 0.8s ease-out 0.45s forwards; }
            @media (prefers-reduced-motion: reduce) {
              .makos-area-draw, .makos-area-fade { animation: none !important; opacity: 1; stroke-dashoffset: 0; }
            }
          `}</style>

          {gridTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                y1={tick.y}
                x2={geom.W - padRight}
                y2={tick.y}
                stroke="var(--mk-ink-soft)"
                strokeOpacity={0.35}
                strokeWidth={1}
              />
              <text
                x={padLeft - 8}
                y={tick.y}
                textAnchor="end"
                dominantBaseline="central"
                className="fill-zinc-500 text-[10px]"
              >
                {formatNumber(tick.value)}
              </text>
            </g>
          ))}
          {yLabel && (
            <text
              x={padLeft}
              y={11}
              className="fill-zinc-500 text-[10px] uppercase"
              style={{ letterSpacing: '0.08em' }}
            >
              {yLabel}
            </text>
          )}

          {/* transparent capture layer so hover works across the whole plot */}
          <rect x={0} y={0} width={geom.W} height={H} fill="transparent" />

          {geom.area && <path d={geom.area} fill={`url(#${uid}-fill)`} className="makos-area-fade" />}
          <path
            d={geom.line}
            fill="none"
            stroke={color}
            strokeWidth={6}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.16}
            className="makos-area-fade"
          />
          <path
            d={geom.line}
            pathLength={1}
            fill="none"
            stroke={`url(#${uid}-stroke)`}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="makos-area-draw"
          />
          {geom.pts.length === 1 && (
            <circle cx={geom.pts[0].x} cy={geom.pts[0].y} r={3.5} fill={color} />
          )}

          {hovered && (
            <g className="pointer-events-none">
              <line
                x1={hovered.x}
                y1={padTop - 6}
                x2={hovered.x}
                y2={geom.baseY}
                stroke="var(--mk-ink-soft)"
                strokeOpacity={0.6}
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <circle cx={hovered.x} cy={hovered.y} r={7} fill={color} opacity={0.2} />
              <circle
                cx={hovered.x}
                cy={hovered.y}
                r={3.5}
                fill={color}
                stroke="var(--mk-panel)"
                strokeWidth={1.5}
              />
            </g>
          )}
        </svg>
      )}

      {hover != null && tip != null && data[hover] != null && (
        <div
          className={TOOLTIP_CLS}
          style={{
            left: Math.min(Math.max(tip.x, 48), Math.max(48, width - 48)),
            top: Math.max(10, tip.y - 14),
            transform: 'translate(-50%, -100%)',
          }}
        >
          <span
            className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle"
            style={{ backgroundColor: color }}
          />
          <span className="font-medium text-white">{data[hover].x}</span>
          <span className="ml-1.5 text-zinc-400">{formatNumber(data[hover].y)}</span>
        </div>
      )}
    </div>
  );
}
