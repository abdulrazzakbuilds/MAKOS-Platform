'use client';

/**
 * MAKOS kernel chrome primitives — glass panels with corner brackets,
 * mono labels, status dots, count-up metrics. The "V0.1 kernel" language.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AccentName } from './types';
import { accent } from './theme';

/* ------------------------------- mono label -------------------------------- */

export function KernelLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'font-mono text-[10px] uppercase tracking-[0.22em] text-white/40',
        className
      )}
    >
      {children}
    </span>
  );
}

/* ------------------------------- status dot -------------------------------- */

export function StatusDot({
  name,
  className,
  pulse = true,
}: {
  name: AccentName;
  className?: string;
  pulse?: boolean;
}) {
  const a = accent(name === 'neutral' ? undefined : (name as AccentName));
  return (
    <span
      className={cn(
        'inline-block size-[7px] shrink-0 rounded-full',
        a.dot,
        pulse && 'animate-pulse-dot',
        className
      )}
    />
  );
}

/* ------------------------------ corner brackets ---------------------------- */

export function Corners({ className }: { className?: string }) {
  const base = 'pointer-events-none absolute size-2 border-white/20';
  return (
    <span aria-hidden className={cn('pointer-events-none absolute inset-0', className)}>
      <span className={cn(base, 'left-0 top-0 border-l border-t')} />
      <span className={cn(base, 'right-0 top-0 border-r border-t')} />
      <span className={cn(base, 'bottom-0 left-0 border-b border-l')} />
      <span className={cn(base, 'bottom-0 right-0 border-b border-r')} />
    </span>
  );
}

/* -------------------------------- glass panel ------------------------------ */

export function Panel({
  children,
  className,
  corners = true,
  hover = false,
}: {
  children: React.ReactNode;
  className?: string;
  corners?: boolean;
  hover?: boolean;
}) {
  if (hover) {
    return (
      <motion.div
        whileHover={{ y: -2 }}
        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
        className={cn('makos-panel relative rounded-lg', className)}
      >
        {corners && <Corners />}
        {children}
      </motion.div>
    );
  }
  return (
    <div className={cn('makos-panel relative rounded-lg', className)}>
      {corners && <Corners />}
      {children}
    </div>
  );
}

/* --------------------------------- spinner --------------------------------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-3.5 animate-spin', className)} aria-label="loading" />;
}

/* -------------------------------- error line ------------------------------- */

export function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 font-mono text-xs leading-relaxed text-[#ff6a4d]">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="break-words">{children}</span>
    </p>
  );
}

/* --------------------------------- count up -------------------------------- */

export function CountUp({
  value,
  className,
  format,
}: {
  value: number;
  className?: string;
  format?: (n: number) => string;
}) {
  const [display, setDisplay] = React.useState(0);
  const prev = React.useRef(0);

  React.useEffect(() => {
    const from = prev.current;
    const to = value;
    prev.current = value;
    if (from === to) {
      setDisplay(to);
      return;
    }
    const duration = 550;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span className={cn('font-mono tabular-nums', className)}>
      {format ? format(display) : display.toLocaleString()}
    </span>
  );
}

/* ------------------------------- section header ---------------------------- */

export function ViewHeader({
  tag,
  title,
  subtitle,
  right,
  accentName = 'neutral',
}: {
  tag: string;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  accentName?: AccentName;
}) {
  const a = accent(accentName);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'rounded border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.2em]',
            a.chip
          )}
        >
          {tag}
        </span>
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white/90">{title}</h1>
          {subtitle && <p className="font-mono text-[10px] text-white/35">{subtitle}</p>}
        </div>
      </div>
      {right}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
   Legacy instrument primitives (Section · Stat · Mono · PlaneBadge ·
   ChartRenderer · DataTable · LoadingRows) — reconstructed for the
   makos-app shell from the Round-9 QA reference build.
   ─────────────────────────────────────────────────────────────────────────── */

import { useId } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer,
  Scatter, ScatterChart, Tooltip as RTooltip, XAxis, YAxis, Area, AreaChart,
} from 'recharts';
import { CHART_PALETTE } from './theme';

/** Plane name → four-accent mapping (mercury=gold · venus=teal · mars=vermilion · core=rose). */
const PLANE_GLYPH: Record<string, string> = {
  core: '◉', mercury: '◇', venus: '◈', mars: '▲', agents: '✧', humain: '◉',
};
const PLANE_HEX: Record<string, string> = {
  core: '#f43f5e', mercury: '#f59e0b', venus: '#10b981', mars: '#ff4d2e',
  agents: '#f59e0b', humain: '#f43f5e',
};
function planeHex(plane?: string): string {
  return PLANE_HEX[plane ?? 'core'] ?? '#f43f5e';
}

export function PlaneBadge({
  plane,
  size = 'md',
  className,
}: {
  plane?: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const hex = planeHex(plane);
  return (
    <span
      className={`inline-flex select-none items-center gap-1.5 rounded-md border px-1.5 py-0.5 font-mono font-medium leading-none ${
        size === 'sm' ? 'text-[10px]' : 'text-[11px]'
      } ${className ?? ''}`}
      style={{ color: hex, borderColor: `${hex}44`, backgroundColor: `${hex}14` }}
    >
      <span aria-hidden>{PLANE_GLYPH[plane ?? 'core'] ?? '◉'}</span>
      <span className="capitalize">{plane ?? 'core'}</span>
    </span>
  );
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`font-mono text-[12px] tabular-nums ${className ?? ''}`}>{children}</span>
  );
}

export function Section({
  title,
  subtitle,
  plane,
  right,
  actions,
  className,
  children,
}: {
  title: string;
  subtitle?: string;
  plane?: string;
  right?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const hex = planeHex(plane);
  return (
    <section
      className={`mk-surface mk-reveal relative overflow-hidden ${className ?? ''}`}
      style={{ ['--mk-i' as string]: 0 }}
    >
      {/* plane accent hairline along the top edge */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
        style={{ background: `linear-gradient(to right, ${hex}66, ${hex}18 60%, transparent)` }}
      />
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-2 pt-3.5">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-wide text-zinc-100">
          <span aria-hidden style={{ color: hex }}>
            {PLANE_GLYPH[plane ?? 'core'] ?? '◉'}
          </span>
          {title}
        </h2>
        {subtitle && <p className="min-w-0 flex-1 truncate text-[11px] text-zinc-500">{subtitle}</p>}
        {(right || actions) && <div className="ml-auto flex shrink-0 items-center gap-2">{right}{actions}</div>}
      </header>
      <div className="px-4 pb-4">{children}</div>
    </section>
  );
}

export function Stat({
  label,
  value,
  plane,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  plane?: string;
  hint?: string;
}) {
  const hex = planeHex(plane);
  return (
    <div className="rounded-lg border border-white/[0.06] bg-[var(--mk-input)] px-3 py-2">
      <div className="text-[9px] font-medium uppercase tracking-[0.14em] text-zinc-500">{label}</div>
      <div className="mt-0.5 font-mono text-[15px] font-semibold tabular-nums" style={{ color: hex }}>
        {value}
      </div>
      {hint && <div className="mt-0.5 truncate text-[10px] text-zinc-600">{hint}</div>}
    </div>
  );
}

export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-1">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-8 animate-pulse rounded-md bg-white/[0.04]"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  );
}

export function DataTable({
  columns,
  rows,
  maxHeight = 280,
}: {
  columns: string[];
  rows: Record<string, unknown>[];
  maxHeight?: number;
}) {
  if (!rows.length) return <p className="py-4 text-center text-[12px] text-zinc-600">Empty result set</p>;
  const fmt = (v: unknown) => {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'number')
      return Math.abs(v) >= 1000
        ? v.toLocaleString(undefined, { maximumFractionDigits: 2 })
        : String(v);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    const s = String(v);
    return s.length > 64 ? `${s.slice(0, 64)}…` : s;
  };
  return (
    <div className="overflow-auto rounded-lg border border-white/[0.06]" style={{ maxHeight }}>
      <table className="w-full border-collapse text-[11.5px]">
        <thead className="sticky top-0 z-10 bg-[var(--mk-sunken)] backdrop-blur">
          <tr>
            {columns.map((c) => (
              <th
                key={c}
                className="whitespace-nowrap border-b border-white/[0.07] px-3 py-2 text-left font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-500"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="transition-colors hover:bg-white/[0.03]">
              {columns.map((c) => (
                <td
                  key={c}
                  className="whitespace-nowrap border-b border-white/[0.03] px-3 py-1.5 font-mono tabular-nums text-zinc-300"
                >
                  {fmt(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartRenderer({
  spec,
  height = 240,
}: {
  spec: {
    chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'radar';
    title: string;
    xKey: string;
    yKeys: string[];
    data: Record<string, unknown>[];
    xLabel?: string;
    yLabel?: string;
  };
  height?: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gridColor = 'rgba(255,255,255,0.06)';
  const axisStyle = { fill: '#a1a1aa', fontSize: 10 };
  const tooltipStyle = {
    backgroundColor: 'var(--mk-raised)',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: '8px',
    fontSize: '11px',
    color: '#e4e4e7',
  };
  const data = spec.data ?? [];
  // Shape tolerance: legacy specs carry yKeys; kernel artifacts carry series.
  const yKeys: string[] =
    Array.isArray(spec.yKeys) && spec.yKeys.length
      ? spec.yKeys
      : ((spec as { series?: Array<{ key?: unknown; label?: unknown }> }).series ?? [])
          .map((sr) => String(sr?.key ?? sr?.label ?? ''))
          .filter(Boolean);
  const title = (
    <div className="mb-1 truncate font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
      {spec.title}
    </div>
  );
  if (!data.length || !yKeys.length) return <div>{title}<p className="py-6 text-center text-[12px] text-zinc-600">No data points</p></div>;
  const valTick = (v: unknown) =>
    typeof v === 'number' && Math.abs(v) >= 1000
      ? v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : `${(v / 1000).toFixed(1)}k`
      : String(v);

  /* ── smart scaling (the chart polish pass) ───────────────────────
     · y-domain: fitted to the data (not always zero-based), padded and
       snapped to human step values (1/2/5 × 10^n) — lines never squash.
     · x-axis: auto-thin to at most ~9 visible labels.
     · pie legend: two-column grid that fits inside the card. */
  const numeric = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const values = data.flatMap((row) => yKeys.map((k) => numeric(row[k])));
  const finite = values.filter((v): v is number => v !== null) as number[];
  const dataMin = finite.length ? Math.min(...finite) : 0;
  const dataMax = finite.length ? Math.max(...finite) : 1;
  const span = Math.max(dataMax - dataMin, Math.abs(dataMax) || 1, 1e-9);
  // Zero-base only when the data naturally sits near zero; otherwise fit.
  const zeroBased = dataMin >= 0 && dataMin < span * 0.18;
  const rawLo = zeroBased ? 0 : dataMin - span * 0.08;
  const rawHi = zeroBased ? dataMax + span * 0.06 || 1 : dataMax + span * 0.08;
  const niceStep = (target: number): number => {
    const pow = Math.pow(10, Math.floor(Math.log10(target)));
    const base = target / pow;
    return (base >= 5 ? 10 : base >= 2.5 ? 5 : base >= 1.5 ? 2 : 1) * pow;
  };
  const yStep = niceStep((rawHi - rawLo) / 4);
  const yLo = zeroBased ? 0 : Math.floor(rawLo / yStep) * yStep;
  const yHi = Math.ceil(rawHi / yStep) * yStep;
  const yTicks = Array.from(
    { length: Math.round((yHi - yLo) / yStep) + 1 },
    (_, i) => yLo + i * yStep
  );
  const xTickInterval = Math.max(
    0,
    Math.ceil((data.length - 1) / 9) - 1
  );
  const pieOuter = Math.max(48, Math.round(height * 0.3));
  const pieInner = Math.round(pieOuter * 0.66);

  const common = { data, margin: { top: 6, right: 10, left: 2, bottom: 2 } };
  const yAxisProps = {
    tick: axisStyle,
    stroke: 'rgba(255,255,255,0.12)',
    tickFormatter: valTick,
    width: 46,
    domain: [yLo, yHi] as [number, number],
    ticks: yTicks,
  };
  const xAxisProps = {
    tick: axisStyle,
    stroke: 'rgba(255,255,255,0.12)',
    interval: xTickInterval,
  };

  return (
    <div>
      {title}
      <ResponsiveContainer width="100%" height={height}>
        {spec.chartType === 'bar' ? (
          <BarChart {...common}>
            <CartesianGrid stroke={gridColor} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey={spec.xKey} {...xAxisProps} />
            <YAxis {...yAxisProps} />
            <RTooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.03)' }} />
            <Legend wrapperStyle={{ fontSize: '10px' }} iconType="circle" iconSize={7} />
            {yKeys.map((k, i) => (
              <Bar key={k} dataKey={k} fill={CHART_PALETTE[i % CHART_PALETTE.length]} radius={[3, 3, 0, 0]} />
            ))}
          </BarChart>
        ) : spec.chartType === 'line' ? (
          <LineChart {...common}>
            <CartesianGrid stroke={gridColor} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey={spec.xKey} {...xAxisProps} />
            <YAxis {...yAxisProps} />
            <RTooltip contentStyle={tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: '10px' }} iconType="circle" iconSize={7} />
            {yKeys.map((k, i) => (
              <Line
                key={k}
                dataKey={k}
                stroke={CHART_PALETTE[i % CHART_PALETTE.length]}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 3.5, strokeWidth: 0 }}
              />
            ))}
          </LineChart>
        ) : spec.chartType === 'area' ? (
          <AreaChart {...common}>
            <CartesianGrid stroke={gridColor} strokeDasharray="2 4" vertical={false} />
            <XAxis dataKey={spec.xKey} {...xAxisProps} />
            <YAxis {...yAxisProps} />
            <RTooltip contentStyle={tooltipStyle} />
            {yKeys.map((k, i) => (
              <Area key={k} dataKey={k} stroke={CHART_PALETTE[i % CHART_PALETTE.length]} fill={CHART_PALETTE[i % CHART_PALETTE.length]} fillOpacity={0.18} />
            ))}
          </AreaChart>
        ) : spec.chartType === 'pie' ? (
          <PieChart margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
            <RTooltip contentStyle={tooltipStyle} />
            <Legend
              verticalAlign="bottom"
              height={44}
              wrapperStyle={{
                fontSize: '10px',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(88px, 1fr))',
                gap: '2px 8px',
                maxHeight: 44,
                overflow: 'hidden',
              }}
              iconType="circle"
              iconSize={7}
            />
            <Pie data={data} dataKey={yKeys[0]} nameKey={spec.xKey} innerRadius={pieInner} outerRadius={pieOuter} paddingAngle={2} cy="42%">
              {data.map((_, i) => (
                <Cell key={i} fill={CHART_PALETTE[i % CHART_PALETTE.length]} />
              ))}
            </Pie>
          </PieChart>
        ) : spec.chartType === 'scatter' ? (
          <ScatterChart {...common}>
            <CartesianGrid stroke={gridColor} strokeDasharray="2 4" />
            <XAxis dataKey={spec.xKey} type="category" tick={axisStyle} stroke="rgba(255,255,255,0.12)" interval={xTickInterval} />
            <YAxis tick={axisStyle} stroke="rgba(255,255,255,0.12)" width={44} tickFormatter={valTick} />
            <RTooltip contentStyle={tooltipStyle} />
            {yKeys.map((k, i) => (
              <Scatter key={k} dataKey={k} fill={CHART_PALETTE[i % CHART_PALETTE.length]} />
            ))}
          </ScatterChart>
        ) : (
          <RadarChart data={data} outerRadius="72%">
            <PolarGrid stroke={gridColor} />
            <PolarAngleAxis dataKey={spec.xKey} tick={axisStyle} />
            <PolarRadiusAxis tick={axisStyle} stroke="rgba(255,255,255,0.12)" />
            <RTooltip contentStyle={tooltipStyle} />
            {yKeys.map((k, i) => (
              <Radar key={k} dataKey={k} stroke={CHART_PALETTE[i % CHART_PALETTE.length]} fill={CHART_PALETTE[i % CHART_PALETTE.length]} fillOpacity={0.25} />
            ))}
          </RadarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function EmptyState({
  glyph,
  title,
  hint,
  plane,
}: {
  glyph?: string;
  title: string;
  hint?: string;
  plane?: string;
}) {
  const hex = planeHex(plane);
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/[0.08] bg-white/[0.015] px-6 py-8 text-center">
      {glyph && (
        <span className="text-lg" style={{ color: hex }} aria-hidden>
          {glyph}
        </span>
      )}
      <p className="text-[13px] font-medium text-zinc-400">{title}</p>
      {hint && <p className="max-w-sm text-[11.5px] leading-relaxed text-zinc-600">{hint}</p>}
    </div>
  );
}
