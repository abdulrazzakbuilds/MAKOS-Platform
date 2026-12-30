'use client';

import { useId, useMemo } from 'react';
import { cn } from '@/lib/utils';

export interface SparklineProps {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
  className?: string;
}

type Pt = { x: number; y: number };

/** Catmull-Rom spline converted to cubic bezier segments. */
function catmullRomPath(pts: Pt[]): string {
  if (pts.length < 2) return '';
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

export function Sparkline({
  values,
  color = 'var(--mk-accent)',
  width = 120,
  height = 32,
  className,
}: SparklineProps) {
  const uid = useId().replace(/:/g, '');
  const W = Math.max(24, width);
  const H = Math.max(10, height);

  const geom = useMemo(() => {
    const clean = values.filter((v) => Number.isFinite(v));
    if (clean.length === 0) return null;
    const pad = 3;
    const plotW = W - pad * 2;
    const plotH = H - pad * 2;
    let yMin = Math.min(...clean);
    let yMax = Math.max(...clean);
    const flat = yMin === yMax;
    if (flat) {
      yMin -= 1;
      yMax += 1;
    }
    const n = clean.length;
    const px = (i: number) => pad + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
    const py = (v: number) => pad + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
    const pts = clean.map((v, i) => ({ x: px(i), y: py(v) }));
    const line =
      flat || n < 3
        ? n === 1
          ? ''
          : `M ${pts[0].x} ${pts[0].y} L ${pts[pts.length - 1].x} ${pts[pts.length - 1].y}`
        : catmullRomPath(pts);
    const baseY = H - pad;
    const area = line
      ? `${line} L ${pts[pts.length - 1].x} ${baseY} L ${pts[0].x} ${baseY} Z`
      : '';
    return { line, area, last: pts[pts.length - 1], single: n === 1 };
  }, [values, W, H]);

  return (
    <div className={cn('relative inline-block', className)}>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Sparkline"
        style={{ overflow: 'visible', display: 'block' }}
      >
        <defs>
          <linearGradient id={`${uid}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.2} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <style>{`
          @keyframes makos-spark-pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 0.1; } }
          @keyframes makos-spark-in { from { opacity: 0; } to { opacity: 1; } }
          @keyframes makos-spark-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
          .makos-spark-pulse { animation: makos-spark-pulse 2.4s ease-in-out infinite; }
          .makos-spark-in { opacity: 0; animation: makos-spark-in 0.5s ease-out forwards; }
          .makos-spark-draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: makos-spark-draw 0.65s cubic-bezier(0.22, 1, 0.36, 1) 0.1s forwards; }
          @media (prefers-reduced-motion: reduce) {
            .makos-spark-pulse, .makos-spark-in, .makos-spark-draw {
              animation: none !important;
              opacity: 1;
              stroke-dashoffset: 0;
            }
          }
        `}</style>
        {geom && (
          <g className="makos-spark-in">
            {geom.area && <path d={geom.area} fill={`url(#${uid}-fill)`} />}
            {geom.line && (
              <path
                d={geom.line}
                fill="none"
                stroke={color}
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={1}
                className="makos-spark-draw"
              />
            )}
            {geom.single ? (
              <circle cx={geom.last.x} cy={geom.last.y} r={2.5} fill={color} />
            ) : (
              <>
                <circle
                  cx={geom.last.x}
                  cy={geom.last.y}
                  r={6}
                  fill={color}
                  opacity={0.25}
                  className="makos-spark-pulse"
                />
                <circle cx={geom.last.x} cy={geom.last.y} r={2.5} fill={color} />
              </>
            )}
          </g>
        )}
      </svg>
    </div>
  );
}
