'use client';

/**
 * ArtifactRenderer - renders the Artifact union from the shared contract.
 * All 19 chart types (recharts + custom CSS/SVG) on the four-accent cosmic
 * palette; table / metrics / code / report artifacts unchanged.
 * compact="tile" → dashboard-tile framing; compact="mini" → tiny preview.
 */
import * as React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Funnel,
  FunnelChart,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  FileCode2,
  FileText,
  LayoutGrid,
  ListOrdered,
  Sigma,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Artifact } from '@/types/makos';
import { CHART_PALETTE } from './theme';
import { EmptyState, KernelLabel, Panel } from './shared';

const AXIS_TICK = {
  fill: 'rgba(255,255,255,0.38)',
  fontSize: 10,
  fontFamily: 'var(--font-geist-mono), monospace',
};
const GRID_STROKE = 'rgba(255,255,255,0.05)';
const AMBER = '#f59e0b';
const EMERALD = '#10b981';
const VERMILION = '#ff4d2e';
const ROSE = '#f43f5e';

/** Warm-neutral series overflow - extends the 4-accent CHART_PALETTE cycle. */
const WARM_EXT = ['#d97706', '#059669', '#e11d48', '#f97316', '#78716c', '#a8a29e'] as const;
const FULL_PALETTE = [...CHART_PALETTE, ...WARM_EXT] as const;

function seriesColor(i: number): string {
  return FULL_PALETTE[i % FULL_PALETTE.length];
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function fmtNum(v: unknown): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return ' - ';
    return Math.abs(v) >= 1000
      ? v.toLocaleString(undefined, { maximumFractionDigits: 1 })
      : String(Math.round(v * 100) / 100);
  }
  return v === null || v === undefined || v === '' ? ' - ' : String(v);
}

function lerpColor(a: string, b: string, t: number): string {
  const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
  const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * Math.max(0, Math.min(1, t))));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/* ------------------------------ chart tooltip ------------------------------ */

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number | string; color?: string; dataKey?: string }[];
  label?: string | number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-white/[0.07] bg-[var(--mk-panel)]/95 px-3 py-2 shadow-lg">
      {label !== undefined && label !== '' && (
        <p className="mb-1 text-[12px] text-zinc-400">{label}</p>
      )}
      {payload.map((p, i) => (
        <p key={i} className="flex items-center gap-2 text-[12px] text-zinc-200">
          <span className="size-2 rounded-sm" style={{ background: p.color ?? AMBER }} />
          <span className="text-zinc-500">{p.name ?? p.dataKey}</span>
          <span className="ml-auto font-mono tabular-nums">{p.value}</span>
        </p>
      ))}
    </div>
  );
}

/** Tooltip reading the full datum (bubble / waterfall / custom shapes). */
function DatumTooltip({
  active,
  payload,
  fields,
}: {
  active?: boolean;
  payload?: { payload?: Record<string, unknown>; color?: string }[];
  fields: { key: string; label: string }[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const datum = payload[0]?.payload;
  if (!datum) return null;
  return (
    <div className="rounded-lg border border-white/[0.07] bg-[var(--mk-panel)]/95 px-3 py-2 shadow-lg">
      {typeof datum.label === 'string' && datum.label !== '' && (
        <p className="mb-1 text-[12px] text-zinc-400">{datum.label}</p>
      )}
      {fields.map((f) => (
        <p key={f.key} className="flex items-center gap-2 text-[12px] text-zinc-200">
          <span className="size-2 rounded-sm" style={{ background: payload[0]?.color ?? AMBER }} />
          <span className="text-zinc-500">{f.label}</span>
          <span className="ml-auto font-mono tabular-nums">{fmtNum(datum[f.key])}</span>
        </p>
      ))}
    </div>
  );
}

/* ------------------------------- chart legend ------------------------------ */

function ChartLegend({ labels }: { labels: { label: string; color: string }[] }) {
  if (labels.length <= 1) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
      {labels.map((l) => (
        <span key={l.label} className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <span className="size-2 rounded-sm" style={{ background: l.color }} />
          {l.label}
        </span>
      ))}
    </div>
  );
}

/* -------------------------------- treemap cell ------------------------------ */

interface TreemapNodeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  name?: string;
  size?: number;
  index?: number;
}

function TreemapCell(props: TreemapNodeProps) {
  const { x = 0, y = 0, width = 0, height = 0, name, size, index = 0 } = props;
  if (width < 2 || height < 2) return null;
  const color = seriesColor(index);
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={3}
        fill={color}
        fillOpacity={0.55 + 0.3 * (index % 3 === 0 ? 1 : 0.5)}
        stroke="#05060a"
        strokeWidth={2}
      />
      {width > 52 && height > 24 && (
        <text
          x={x + 6}
          y={y + 14}
          fill="rgba(255,255,255,0.9)"
          fontSize={10}
        >
          {String(name ?? '').slice(0, Math.floor(width / 6))}
        </text>
      )}
      {width > 52 && height > 38 && (
        <text x={x + 6} y={y + 27} fill="rgba(255,255,255,0.55)" fontSize={9} fontFamily="var(--font-geist-mono), monospace">
          {fmtNum(size)}
        </text>
      )}
    </g>
  );
}

/* -------------------------------- boxplot row ------------------------------- */

const BOX_KEY_ALIASES: Record<'min' | 'q1' | 'median' | 'q3' | 'max', string[]> = {
  min: ['min', 'whisker_low', 'lower_fence', 'lo', 'low', 'p5'],
  q1: ['q1', 'p25', 'lower_quartile', 'lowerq', 'p25th'],
  median: ['median', 'p50', 'q2', 'med', 'p50th'],
  q3: ['q3', 'p75', 'upper_quartile', 'upperq', 'p75th'],
  max: ['max', 'whisker_high', 'upper_fence', 'hi', 'high', 'p95'],
};

function resolveBoxStat(row: Record<string, unknown>, stat: keyof typeof BOX_KEY_ALIASES): string | undefined {
  const keys = Object.keys(row);
  for (const alias of BOX_KEY_ALIASES[stat]) {
    const hit = keys.find((k) => k.toLowerCase() === alias);
    if (hit !== undefined && row[hit] !== null && row[hit] !== undefined && row[hit] !== '') return hit;
  }
  return undefined;
}

/* --------------------------------- charts ---------------------------------- */

function ChartArtifact({
  artifact,
  compact,
}: {
  artifact: Extract<Artifact, { type: 'chart' }>;
  compact?: 'tile' | 'mini';
}) {
  // Defensive normalization - API artifacts must never crash the page.
  const series = Array.isArray(artifact.series) ? artifact.series.filter((s) => s && typeof s.key === 'string') : [];
  const data = Array.isArray(artifact.data) ? artifact.data : [];
  const xKey = typeof artifact.xKey === 'string' ? artifact.xKey : undefined;
  const chartType = artifact.chartType;
  const legend = series.map((s, i) => ({ label: s.label, color: seriesColor(i) }));

  const heightClass = compact === 'tile' ? 'h-full min-h-[110px]' : compact === 'mini' ? 'h-24' : 'h-64 md:h-72';
  const common = { data, margin: { top: 8, right: 8, bottom: 0, left: -14 } };
  const xProps = xKey
    ? { dataKey: xKey as string, tick: AXIS_TICK, tickLine: false, axisLine: { stroke: GRID_STROKE } }
    : undefined;
  const yProps = { tick: AXIS_TICK, tickLine: false, axisLine: false, width: 44 };
  const firstKey = series[0]?.key ?? 'value';

  /* ---- derived datasets ---- */

  const pieLikeData = data.map((d) => ({
    ...d,
    value: num(d[firstKey]),
    name: String((xKey ? d[xKey] : (d.name as string)) ?? ''),
  }));

  const bubbleRows = data.map((d) => {
    const xk = xKey ?? series[0]?.key ?? 'x';
    const yk = series.find((s) => s.key !== xk)?.key ?? series[0]?.key ?? 'y';
    const zk =
      ['size', 'z', 'sizeKey'].find((k) => k in d) ??
      series.find((s) => s.key !== xk && s.key !== yk)?.key;
    return {
      x: num(d[xk]),
      y: num(d[yk]),
      z: zk ? num(d[zk]) : 80,
      label: xKey ? String(d[xKey] ?? '') : '',
    };
  });

  const waterfallBars: { label: string; base: number; height: number; delta: number; color: string }[] = [];
  let waterfallCum = 0;
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const v = num(d[firstKey]);
    const raw = d as Record<string, unknown>;
    const marked =
      String(raw.type ?? raw.kind ?? raw.__type ?? '').toLowerCase() === 'total' ||
      raw.isTotal === true ||
      raw.isTotal === 1 ||
      raw.is_total === 1;
    if (marked) {
      waterfallBars.push({
        label: String((xKey ? d[xKey] : i) ?? ''),
        base: Math.min(0, v),
        height: Math.abs(v),
        delta: v,
        color: AMBER,
      });
    } else {
      const prev = waterfallCum;
      waterfallCum += v;
      waterfallBars.push({
        label: String((xKey ? d[xKey] : i) ?? ''),
        base: v >= 0 ? prev : waterfallCum,
        height: Math.abs(v),
        delta: v,
        color: v >= 0 ? EMERALD : VERMILION,
      });
    }
  }

  const gaugeValue = data.length > 0 ? num(data[0][firstKey]) : 0;
  const gaugeTarget =
    data.length > 0 && data[0].target !== undefined
      ? num(data[0].target)
      : series[1] && data.length > 0
        ? num(data[0][series[1].key])
        : 100;
  const gaugePct = gaugeTarget !== 0 ? (gaugeValue / gaugeTarget) * 100 : 0;
  const gaugeData = [{ name: series[0]?.label ?? 'value', value: Math.max(0, Math.min(100, gaugePct)) }];

  const treemapData = data.map((d, i) => ({
    name: String((xKey ? d[xKey] : (d.name as string)) ?? i),
    size: num(d[firstKey]),
  }));

  const boxRows = data.map((d, i) => {
    const minK = resolveBoxStat(d, 'min');
    const q1K = resolveBoxStat(d, 'q1');
    const medK = resolveBoxStat(d, 'median');
    const q3K = resolveBoxStat(d, 'q3');
    const maxK = resolveBoxStat(d, 'max');
    const fallback = num(d[firstKey]);
    return {
      label: String((xKey ? d[xKey] : i) ?? ''),
      min: minK ? num(d[minK]) : q1K ? num(d[q1K]) : fallback,
      q1: q1K ? num(d[q1K]) : fallback,
      median: medK ? num(d[medK]) : fallback,
      q3: q3K ? num(d[q3K]) : fallback,
      max: maxK ? num(d[maxK]) : q3K ? num(d[q3K]) : fallback,
    };
  });
  const boxLo = boxRows.length ? Math.min(...boxRows.map((r) => r.min)) : 0;
  const boxHi = boxRows.length ? Math.max(...boxRows.map((r) => r.max)) : 1;
  const boxRange = boxHi - boxLo || 1;

  const kpiValues = data.map((d) => num(d[firstKey]));

  /* ---------------------------- switch render ------------------------------ */

  let chart: React.ReactNode = null;

  if (chartType === 'bar' || chartType === 'grouped-bar' || chartType === 'histogram') {
    const isHist = chartType === 'histogram';
    chart = (
      <BarChart {...common} barCategoryGap={isHist ? '1%' : '18%'}>
        <CartesianGrid stroke={GRID_STROKE} vertical={false} />
        {xProps && <XAxis {...xProps} />}
        <YAxis {...yProps} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            fill={seriesColor(i)}
            radius={isHist ? [3, 3, 3, 3] : [3, 3, 0, 0]}
            maxBarSize={isHist ? 28 : 36}
          />
        ))}
      </BarChart>
    );
  } else if (chartType === 'stacked-bar') {
    chart = (
      <BarChart {...common}>
        <CartesianGrid stroke={GRID_STROKE} vertical={false} />
        {xProps && <XAxis {...xProps} />}
        <YAxis {...yProps} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stackId="mk-stack"
            fill={seriesColor(i)}
            radius={i === series.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]}
            maxBarSize={36}
          />
        ))}
      </BarChart>
    );
  } else if (chartType === 'waterfall') {
    chart = (
      <BarChart data={waterfallBars} margin={{ top: 8, right: 8, bottom: 0, left: -14 }}>
        <CartesianGrid stroke={GRID_STROKE} vertical={false} />
        <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: GRID_STROKE }} />
        <YAxis {...yProps} />
        <Tooltip
          content={<DatumTooltip fields={[{ key: 'delta', label: series[0]?.label ?? 'delta' }]} />}
          cursor={{ fill: 'rgba(255,255,255,0.04)' }}
        />
        <Bar dataKey="base" stackId="mk-wf" fill="transparent" isAnimationActive={false} />
        <Bar dataKey="height" stackId="mk-wf" radius={[2, 2, 0, 0]} maxBarSize={30}>
          {waterfallBars.map((b, i) => (
            <Cell key={i} fill={b.color} />
          ))}
        </Bar>
      </BarChart>
    );
  } else if (chartType === 'line') {
    chart = (
      <LineChart {...common}>
        <CartesianGrid stroke={GRID_STROKE} vertical={false} />
        {xProps && <XAxis {...xProps} />}
        <YAxis {...yProps} />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: GRID_STROKE }} />
        {series.map((s, i) => (
          <Line
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stroke={seriesColor(i)}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 3 }}
          />
        ))}
      </LineChart>
    );
  } else if (chartType === 'area') {
    chart = (
      <AreaChart {...common}>
        <defs>
          {series.map((s, i) => (
            <linearGradient key={s.key} id={`mk-grad-${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={seriesColor(i)} stopOpacity={0.32} />
              <stop offset="100%" stopColor={seriesColor(i)} stopOpacity={0.02} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke={GRID_STROKE} vertical={false} />
        {xProps && <XAxis {...xProps} />}
        <YAxis {...yProps} />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: GRID_STROKE }} />
        {series.map((s, i) => (
          <Area
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stroke={seriesColor(i)}
            strokeWidth={2}
            fill={`url(#mk-grad-${i})`}
          />
        ))}
      </AreaChart>
    );
  } else if (chartType === 'pie' || chartType === 'donut') {
    const isDonut = chartType === 'donut';
    chart = (
      <PieChart>
        <Tooltip content={<ChartTooltip />} />
        <Pie
          data={pieLikeData}
          dataKey="value"
          nameKey="name"
          innerRadius={isDonut ? '55%' : '45%'}
          outerRadius={isDonut ? '82%' : '78%'}
          paddingAngle={2}
          strokeWidth={0}
        >
          {data.map((_, i) => (
            <Cell key={i} fill={seriesColor(i)} />
          ))}
        </Pie>
      </PieChart>
    );
  } else if (chartType === 'scatter') {
    chart = (
      <ScatterChart {...common}>
        <CartesianGrid stroke={GRID_STROKE} />
        {xProps ? (
          <XAxis {...xProps} type="category" />
        ) : (
          <XAxis dataKey={series[0]?.key} tick={AXIS_TICK} tickLine={false} axisLine={false} />
        )}
        <YAxis {...yProps} />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: GRID_STROKE }} />
        {series.map((s, i) => (
          <Scatter key={s.key} dataKey={s.key} name={s.label} fill={seriesColor(i)} fillOpacity={0.75} />
        ))}
      </ScatterChart>
    );
  } else if (chartType === 'bubble') {
    chart = (
      <ScatterChart margin={{ top: 10, right: 12, bottom: 0, left: -14 }}>
        <CartesianGrid stroke={GRID_STROKE} />
        <XAxis dataKey="x" type="number" tick={AXIS_TICK} tickLine={false} axisLine={false} name="x" />
        <YAxis dataKey="y" type="number" tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} />
        <ZAxis dataKey="z" range={[8, 400]} />
        <Tooltip
          content={
            <DatumTooltip
              fields={[
                { key: 'x', label: xKey ?? 'x' },
                { key: 'y', label: series[0]?.label ?? 'y' },
                { key: 'z', label: 'size' },
              ]}
            />
          }
          cursor={{ stroke: GRID_STROKE }}
        />
        <Scatter data={bubbleRows} dataKey="z" fill={AMBER} fillOpacity={0.62} name={series[0]?.label ?? 'value'} />
      </ScatterChart>
    );
  } else if (chartType === 'radar') {
    chart = (
      <RadarChart data={data} outerRadius="72%">
        <PolarGrid stroke={GRID_STROKE} />
        <PolarAngleAxis dataKey={xKey ?? 'name'} tick={AXIS_TICK} />
        <PolarRadiusAxis tick={AXIS_TICK} axisLine={false} tickLine={false} />
        <Tooltip content={<ChartTooltip />} />
        {series.map((s, i) => (
          <Radar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stroke={seriesColor(i)}
            fill={seriesColor(i)}
            fillOpacity={0.18}
            strokeWidth={2}
          />
        ))}
      </RadarChart>
    );
  } else if (chartType === 'treemap') {
    chart = (
      <Treemap
        data={treemapData}
        dataKey="size"
        nameKey="name"
        aspectRatio={4 / 3}
        stroke="#05060a"
        content={<TreemapCell />}
        isAnimationActive={false}
      />
    );
  } else if (chartType === 'funnel') {
    chart = (
      <FunnelChart margin={{ top: 4, right: 90, bottom: 4, left: 4 }}>
        <Tooltip content={<ChartTooltip />} />
        <Funnel data={pieLikeData} dataKey="value" nameKey="name" fill={AMBER} isAnimationActive>
          <LabelList position="right" dataKey="name" fill="rgba(255,255,255,0.55)" stroke="none" fontSize={10} />
          <LabelList position="inside" dataKey="value" fill="rgba(255,255,255,0.9)" stroke="none" fontSize={10} />
        </Funnel>
      </FunnelChart>
    );
  } else if (chartType === 'gauge') {
    chart = (
      <div className="relative h-full w-full">
        <RadialBarChart
          data={gaugeData}
          innerRadius="68%"
          outerRadius="100%"
          startAngle={210}
          endAngle={-30}
          margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
        >
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
          <RadialBar
            dataKey="value"
            cornerRadius={8}
            fill={AMBER}
            background={{ fill: 'rgba(255,255,255,0.06)' }}
          />
        </RadialBarChart>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-2">
          <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-100">{fmtNum(gaugeValue)}</p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {gaugeTarget !== 100 ? `of ${fmtNum(gaugeTarget)}` : series[0]?.label ?? 'value'}
          </p>
        </div>
      </div>
    );
  } else if (chartType === 'heatmap') {
    const cols = series.length > 0 ? series : [{ key: firstKey, label: firstKey }];
    const flat = data.flatMap((d) => cols.map((s) => num(d[s.key])));
    const lo = flat.length ? Math.min(...flat) : 0;
    const hi = flat.length ? Math.max(...flat) : 1;
    const range = hi - lo || 1;
    chart = (
      <div className="w-full overflow-x-auto">
        <div className="min-w-[340px]">
          <div
            className="grid gap-[3px]"
            style={{ gridTemplateColumns: `minmax(90px, 130px) repeat(${cols.length}, minmax(44px, 1fr))` }}
          >
            <div />
            {cols.map((s) => (
              <p
                key={s.key}
                className="truncate text-center text-[11px] text-zinc-500"
                title={s.label}
              >
                {s.label}
              </p>
            ))}
            {data.map((d, ri) => (
              <React.Fragment key={ri}>
                <p
                  className="flex items-center truncate pr-2 text-right font-mono text-[11px] text-zinc-400"
                  title={String((xKey ? d[xKey] : ri) ?? '')}
                >
                  {String((xKey ? d[xKey] : ri) ?? '')}
                </p>
                {cols.map((s, ci) => {
                  const v = num(d[s.key]);
                  const t = (v - lo) / range;
                  const rgb = lerpColor(AMBER, ROSE, t);
                  const alpha = 0.14 + 0.82 * t;
                  return (
                    <div
                      key={ci}
                      className="flex h-7 items-center justify-center rounded-[2px] font-mono text-[10px] tabular-nums text-white/85"
                      style={{ backgroundColor: rgb, opacity: alpha }}
                      title={`${String((xKey ? d[xKey] : ri) ?? '')} · ${s.label}: ${fmtNum(v)}`}
                    >
                      {t > 0.18 ? fmtNum(v) : ''}
                    </div>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>
    );
  } else if (chartType === 'boxplot') {
    chart = (
      <div className="flex h-full w-full flex-col">
        <div className="flex flex-1 flex-col justify-center gap-1.5 overflow-y-auto pr-1">
          {boxRows.map((r, i) => {
            const x0 = 4 + ((r.min - boxLo) / boxRange) * 92;
            const x1 = 4 + ((r.q1 - boxLo) / boxRange) * 92;
            const xm = 4 + ((r.median - boxLo) / boxRange) * 92;
            const x3 = 4 + ((r.q3 - boxLo) / boxRange) * 92;
            const x4 = 4 + ((r.max - boxLo) / boxRange) * 92;
            return (
              <div key={i} className="flex items-center gap-2">
                <p
                  className="w-24 shrink-0 truncate text-right font-mono text-[10px] text-white/55"
                  title={r.label}
                >
                  {r.label}
                </p>
                <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 min-w-0 flex-1">
                  <line x1={x0} y1={12} x2={x4} y2={12} stroke="rgba(255,255,255,0.3)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  <line x1={x0} y1={7} x2={x0} y2={17} stroke="rgba(255,255,255,0.35)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  <line x1={x4} y1={7} x2={x4} y2={17} stroke="rgba(255,255,255,0.35)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
                  <rect
                    x={x1}
                    y={6}
                    width={Math.max(1, x3 - x1)}
                    height={12}
                    rx={1.5}
                    fill="rgba(245,158,11,0.28)"
                    stroke={AMBER}
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                  <line x1={xm} y1={5} x2={xm} y2={19} stroke="rgba(255,255,255,0.9)" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
            );
          })}
        </div>
        <div className="mt-1 flex justify-between border-t border-white/[0.05] pt-1 font-mono text-[9px] tabular-nums text-white/35">
          <span>{fmtNum(boxLo)}</span>
          <span>{fmtNum(boxLo + boxRange / 2)}</span>
          <span>{fmtNum(boxHi)}</span>
        </div>
      </div>
    );
  } else if (chartType === 'kpi') {
    const single = data.length === 1;
    const heroDeltaRaw = single ? (data[0].delta ?? data[0].change) : undefined;
    const heroDelta =
      heroDeltaRaw !== undefined
        ? String(heroDeltaRaw)
        : kpiValues.length >= 2 && kpiValues[0] !== 0
          ? `${((kpiValues[kpiValues.length - 1] - kpiValues[0]) / Math.abs(kpiValues[0])) * 100 >= 0 ? '+' : ''}${(((kpiValues[kpiValues.length - 1] - kpiValues[0]) / Math.abs(kpiValues[0])) * 100).toFixed(1)}%`
          : undefined;
    const down = heroDelta?.trim().startsWith('-');
    if (single) {
      chart = (
        <div className="flex h-full min-h-[140px] flex-col items-center justify-center py-2">
          <p className="font-mono text-4xl font-semibold tabular-nums text-zinc-100">{fmtNum(kpiValues[0])}</p>
          <p className="mt-1 text-[11px] text-zinc-500">
            {series[0]?.label ?? 'value'}
          </p>
          {heroDelta && (
            <span
              className={cn(
                'mt-2 flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px]',
                down
                  ? 'border-[#ff4d2e]/30 bg-[#ff4d2e]/10 text-[#ff8a70]'
                  : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
              )}
            >
              {down ? <ArrowDownRight className="size-3" /> : <ArrowUpRight className="size-3" />}
              {heroDelta}
            </span>
          )}
        </div>
      );
    } else {
      chart = (
        <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
          {data.map((d, i) => {
            const deltaRaw = d.delta ?? d.change;
            const delta =
              deltaRaw !== undefined
                ? String(deltaRaw)
                : i > 0 && kpiValues[i - 1] !== 0
                  ? `${((kpiValues[i] - kpiValues[i - 1]) / Math.abs(kpiValues[i - 1])) * 100 >= 0 ? '+' : ''}${(((kpiValues[i] - kpiValues[i - 1]) / Math.abs(kpiValues[i - 1])) * 100).toFixed(1)}%`
                  : undefined;
            const dDown = delta?.trim().startsWith('-');
            return (
              <div key={i} className="rounded-xl border border-white/[0.05] bg-white/[0.026] px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate font-mono text-lg tabular-nums text-zinc-100">{fmtNum(kpiValues[i])}</p>
                  {delta && (
                    <span
                      className={cn(
                        'flex shrink-0 items-center gap-0.5 font-mono text-[11px]',
                        dDown ? 'text-[#ff8a70]' : 'text-emerald-400'
                      )}
                    >
                      {dDown ? <TrendingDown className="size-3" /> : <TrendingUp className="size-3" />}
                      {delta}
                    </span>
                  )}
                </div>
                <p className="truncate text-[11px] text-zinc-500">
                  {String((xKey ? d[xKey] : i) ?? '')}
                </p>
                <div className="mt-1.5 h-9">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.slice(0, i + 1)}>
                      <Line dataKey={firstKey} stroke={seriesColor(i)} dot={false} strokeWidth={1.5} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })}
        </div>
      );
    }
  } else {
    // composed (default) - bar + line mix
    chart = (
      <ComposedChart {...common}>
        <CartesianGrid stroke={GRID_STROKE} vertical={false} />
        {xProps && <XAxis {...xProps} />}
        <YAxis {...yProps} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
        {series.map((s, i) =>
          i === 0 ? (
            <Bar key={s.key} dataKey={s.key} name={s.label} fill={seriesColor(i)} radius={[3, 3, 0, 0]} maxBarSize={36} />
          ) : (
            <Line key={s.key} dataKey={s.key} name={s.label} stroke={seriesColor(i)} strokeWidth={2} dot={false} />
          )
        )}
      </ComposedChart>
    );
  }

  const wrapInContainer = chartType !== 'heatmap' && chartType !== 'boxplot' && chartType !== 'gauge' && chartType !== 'kpi';

  return (
    <div className={cn('w-full', compact === 'tile' ? 'flex h-full min-h-0 flex-col' : heightClass)}>
      {wrapInContainer ? (
        <ResponsiveContainer width="100%" height="100%" minHeight={compact === 'tile' ? 80 : undefined}>
          {chart as React.ReactElement}
        </ResponsiveContainer>
      ) : (
        chart
      )}
      {compact !== 'mini' && compact !== 'tile' && <ChartLegend labels={legend} />}
      {compact === 'tile' && series.length > 1 && (
        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
          {legend.map((l) => (
            <span key={l.label} className="flex items-center gap-1 text-[10px] text-zinc-500">
              <span className="size-1.5 rounded-sm" style={{ background: l.color }} />
              {l.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* --------------------------------- table ----------------------------------- */

function TableArtifact({ artifact }: { artifact: Extract<Artifact, { type: 'table' }> }) {
  const columns = Array.isArray(artifact.columns) ? artifact.columns : [];
  const rows = Array.isArray(artifact.rows) ? artifact.rows : [];
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.05]">
      <div className="max-h-80 overflow-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-10 bg-[var(--mk-panel-2)]">
            <tr>
              {columns.map((c) => (
                <th
                  key={c}
                  className="whitespace-nowrap border-b border-white/[0.06] px-3 py-2 text-left text-[12px] font-medium text-zinc-500"
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="transition-colors hover:bg-white/[0.03]">
                {columns.map((c) => {
                  const v = row[c];
                  const isNum = typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)));
                  return (
                    <td
                      key={c}
                      className={cn(
                        'max-w-[260px] truncate whitespace-nowrap border-b border-white/[0.04] px-3 py-1.5 text-zinc-300',
                        isNum && 'text-right font-mono tabular-nums text-zinc-200'
                      )}
                      title={v === null || v === undefined ? '' : String(v)}
                    >
                      {v === null || v === undefined || v === '' ? ' - ' : String(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length}>
                  <EmptyState icon={ListOrdered} title="No rows" className="py-8" />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {artifact.rowCount !== undefined && rows.length < artifact.rowCount && (
        <p className="border-t border-white/[0.05] px-3 py-1.5 text-[11px] tabular-nums text-zinc-500">
          Showing {rows.length} of {artifact.rowCount} rows
        </p>
      )}
    </div>
  );
}

/* -------------------------------- metrics ---------------------------------- */

function MetricsArtifact({ artifact }: { artifact: Extract<Artifact, { type: 'metrics' }> }) {
  const items = Array.isArray(artifact.items) ? artifact.items : [];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((m) => {
        const down = m.delta?.trim().startsWith('-');
        const up = m.delta && !down;
        return (
          <div
            key={m.label}
            className="rounded-xl border border-white/[0.05] bg-white/[0.026] px-3 py-2.5"
          >
            <p className="truncate text-[12px] text-zinc-500" title={m.label}>
              {m.label}
            </p>
            <p className="mt-1 truncate font-mono text-lg tabular-nums text-zinc-100" title={String(m.value)}>
              {m.value}
            </p>
            <div className="mt-0.5 flex items-center gap-1.5">
              {m.delta && (
                <span
                  className={cn(
                    'flex items-center gap-0.5 font-mono text-[11px]',
                    down ? 'text-[#ff8a70]' : up ? 'text-emerald-400' : 'text-zinc-500'
                  )}
                >
                  {down ? <TrendingDown className="size-3" /> : <TrendingUp className="size-3" />}
                  {m.delta}
                </span>
              )}
              {m.hint && <span className="truncate text-[11px] text-zinc-600">{m.hint}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------- code ----------------------------------- */

function CodeArtifact({ artifact }: { artifact: Extract<Artifact, { type: 'code' }> }) {
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.05] bg-black/40">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5">
        <KernelLabel>{artifact.language || 'code'}</KernelLabel>
      </div>
      <pre className="max-h-80 overflow-auto p-3 font-mono text-xs leading-relaxed text-zinc-300">
        <code>{artifact.code}</code>
      </pre>
    </div>
  );
}

/* --------------------------------- report ---------------------------------- */

function ReportArtifact({ artifact }: { artifact: Extract<Artifact, { type: 'report' }> }) {
  const sections = Array.isArray(artifact.sections) ? artifact.sections : [];
  const now = new Date();
  return (
    <div className="mk-doc mk-reveal p-6 md:p-8">
      {/* the letterhead */}
      <div className="mk-doc-head flex items-start justify-between gap-4 pb-4">
        <div>
          <div className="mk-doc-meta">MAKOS · Intelligence Report</div>
          <h1>{artifact.title}</h1>
          <div className="mk-doc-meta mt-1.5">
            Prepared {now.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })} · Internal distribution
          </div>
        </div>
        <div className="hidden flex-col items-end gap-1 sm:flex">
          <span className="mk-doc-meta">Document</span>
          <span className="mk-doc-meta" style={{ color: '#101623' }}>
            {String(sections.length).padStart(2, '0')} sections
          </span>
        </div>
      </div>

      {/* the body */}
      <div className="pt-2">
        {sections.map((s, i) => (
          <section key={i} className="mb-1">
            <h2>
              <span style={{ color: '#8a93a0', fontSize: 11, fontFamily: 'var(--font-mono-stack)', marginRight: 8 }}>
                {String(i + 1).padStart(2, '0')}
              </span>
              {s.heading}
            </h2>
            <p className="whitespace-pre-wrap">{s.body}</p>
          </section>
        ))}
      </div>

      {/* the colophon */}
      <div className="mk-doc-footer mt-6 flex items-center justify-between pt-3">
        <span>Generated by MAKOS</span>
        <span>
          {now.toLocaleDateString()} · {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
    </div>
  );
}

/* ------------------------------ dispatcher --------------------------------- */

const TYPE_ICON = {
  chart: LayoutGrid,
  table: ListOrdered,
  metrics: Sigma,
  code: FileCode2,
  report: FileText,
} as const;

const TYPE_TAG = {
  chart: 'Chart',
  table: 'Table',
  metrics: 'Metrics',
  code: 'Code',
  report: 'Report',
} as const;

export function ArtifactRenderer({
  artifact,
  className,
  compact,
}: {
  artifact: Artifact;
  className?: string;
  /** "tile" → dashboard tile framing; "mini" → tiny preview without chrome. */
  compact?: 'tile' | 'mini';
}) {
  if (!artifact || typeof artifact !== 'object' || !('type' in artifact)) return null;
  const Icon = TYPE_ICON[artifact.type as keyof typeof TYPE_ICON] ?? LayoutGrid;

  if (compact === 'mini') {
    if (artifact.type === 'chart') {
      return (
        <div className="w-full overflow-hidden">
          <ChartArtifact artifact={artifact} compact="mini" />
        </div>
      );
    }
    return (
      <div className="flex h-24 items-center justify-center rounded-xl border border-white/[0.05] bg-white/[0.026]">
        <Icon className="size-5 text-zinc-600" aria-hidden />
      </div>
    );
  }

  if (compact === 'tile') {
    return (
      <Panel className={cn('flex h-full flex-col overflow-hidden p-2.5', className)}>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="truncate text-[13px] font-medium text-zinc-300" title={artifact.title}>
            {artifact.title}
          </p>
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-zinc-500">
            <Icon className="size-3" aria-hidden />
            {TYPE_TAG[artifact.type as keyof typeof TYPE_TAG] ?? 'Data'}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          {artifact.type === 'chart' && <ChartArtifact artifact={artifact} compact="tile" />}
          {artifact.type === 'table' && (
            <div className="h-full overflow-auto">
              <TableArtifact artifact={artifact} />
            </div>
          )}
          {artifact.type === 'metrics' && <MetricsArtifact artifact={artifact} />}
          {artifact.type === 'code' && <CodeArtifact artifact={artifact} />}
          {artifact.type === 'report' && <ReportArtifact artifact={artifact} />}
        </div>
      </Panel>
    );
  }

  return (
    <Panel className={cn('p-4', className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="truncate text-[14px] font-semibold text-zinc-100" title={artifact.title}>
          {artifact.title}
        </h3>
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-zinc-500">
          <Icon className="size-3" aria-hidden />
          {TYPE_TAG[artifact.type as keyof typeof TYPE_TAG] ?? 'Data'}
        </span>
      </div>
      {artifact.type === 'chart' && <ChartArtifact artifact={artifact} />}
      {artifact.type === 'table' && <TableArtifact artifact={artifact} />}
      {artifact.type === 'metrics' && <MetricsArtifact artifact={artifact} />}
      {artifact.type === 'code' && <CodeArtifact artifact={artifact} />}
      {artifact.type === 'report' && <ReportArtifact artifact={artifact} />}
    </Panel>
  );
}
