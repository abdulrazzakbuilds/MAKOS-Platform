'use client';

/**
 * VIZ STUDIO · ATLAS - the PowerBI-class chart builder + dashboard canvas.
 * 19 chart types, measures / calculated fields / filters / bucketing /
 * trendline / forecast, live preview with debounced auto-render, CSV export,
 * saved charts and a drag+resize 12-column dashboard grid.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  AlignJustify,
  AreaChart,
  BarChart2,
  BarChart3,
  BarChartHorizontal,
  Circle,
  CircleDot,
  Columns3,
  Download,
  Filter,
  Gauge,
  Grid3x3,
  LayoutGrid,
  Layers,
  LineChart,
  PieChart,
  Play,
  Plus,
  Presentation,
  Radar,
  RefreshCw,
  Save,
  ScatterChart,
  Sigma,
  Table2,
  Trash2,
  Waves,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type {
  AggFn,
  ColumnMeta,
  DashboardDef,
  DashboardTile,
  DatasetMeta,
  VizCalculated,
  VizChart,
  VizChartType,
  VizFilter,
  VizMeasure,
  VizRequest,
} from '@/types/makos';
import {
  deleteVizChart,
  deleteVizDashboard,
  getVizCharts,
  getVizDashboards,
  getVizDashboard,
  getVizMeta,
  saveVizChart,
  saveVizDashboard,
  vizQuery,
  type VizQueryResult,
} from './api';
import { ArtifactRenderer } from './ArtifactRenderer';
import { EmptyState, ErrorLine, FadeIn, KernelLabel, Panel, QUIET_EASE, Skeleton, Spinner, ViewHeader } from './shared';

/* ------------------------------ constants ---------------------------------- */

const CHART_TYPES: { type: VizChartType; label: string; icon: React.ElementType }[] = [
  { type: 'bar', label: 'Bar', icon: BarChart3 },
  { type: 'stacked-bar', label: 'Stack', icon: Layers },
  { type: 'grouped-bar', label: 'Group', icon: Columns3 },
  { type: 'line', label: 'Line', icon: LineChart },
  { type: 'area', label: 'Area', icon: AreaChart },
  { type: 'pie', label: 'Pie', icon: PieChart },
  { type: 'donut', label: 'Donut', icon: Circle },
  { type: 'scatter', label: 'Scatter', icon: ScatterChart },
  { type: 'bubble', label: 'Bubble', icon: CircleDot },
  { type: 'radar', label: 'Radar', icon: Radar },
  { type: 'composed', label: 'Mixed', icon: BarChartHorizontal },
  { type: 'treemap', label: 'Tree', icon: LayoutGrid },
  { type: 'funnel', label: 'Funnel', icon: Filter },
  { type: 'gauge', label: 'Gauge', icon: Gauge },
  { type: 'waterfall', label: 'Fall', icon: Waves },
  { type: 'heatmap', label: 'Heat', icon: Grid3x3 },
  { type: 'histogram', label: 'Hist', icon: BarChart2 },
  { type: 'boxplot', label: 'Box', icon: AlignJustify },
  { type: 'kpi', label: 'KPI', icon: Activity },
];

const AGG_OPTIONS: AggFn[] = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const FILTER_OPS: { value: VizFilter['op']; label: string }[] = [
  { value: 'eq', label: '=' },
  { value: 'neq', label: '≠' },
  { value: 'gt', label: '>' },
  { value: 'gte', label: '≥' },
  { value: 'lt', label: '<' },
  { value: 'lte', label: '≤' },
  { value: 'contains', label: 'contains' },
  { value: 'in', label: 'in' },
];
const BUCKET_OPTIONS = ['day', 'week', 'month'] as const;

const GRID_COLS = 12;
const ROW_H = 120;
const NONE = '__none__';

function isNumericCol(c: ColumnMeta): boolean {
  const t = (c.type || '').toUpperCase();
  return /INT|REAL|NUM|FLOA|DOUB|DEC/i.test(t);
}

function isDateLike(c: ColumnMeta): boolean {
  const t = (c.type || '').toUpperCase();
  if (t.includes('DATE') || t.includes('TIME') || t.includes('YEAR')) return true;
  return /(^|_)(date|day|month|year|week|time|ts|_at$)/i.test(c.name) || /(created|updated)/i.test(c.name);
}

function defaultAxisFor(cols: ColumnMeta[]): string {
  const dateCol = cols.find(isDateLike);
  if (dateCol) return dateCol.name;
  const textCol = cols.find((c) => !isNumericCol(c));
  return textCol?.name ?? cols[0]?.name ?? '';
}

function defaultMeasureFor(cols: ColumnMeta[]): VizMeasure[] {
  const numCol = cols.find(isNumericCol);
  if (numCol) return [{ col: numCol.name, agg: 'sum' }];
  const usable = cols.find((c) => !isDateLike(c));
  return usable ? [{ col: usable.name, agg: 'count' }] : [];
}

/* ------------------------------- root view ---------------------------------- */

export function VizStudio() {
  const [tab, setTab] = React.useState<'builder' | 'dashboards'>('builder');
  const [tiles, setTiles] = React.useState<DashboardTile[]>([]);
  const [chartsTick, setChartsTick] = React.useState(0);

  const addToCanvas = React.useCallback((chartId: string) => {
    setTiles((prev) => {
      if (prev.some((t) => t.chartId === chartId)) return prev;
      const maxY = prev.reduce((m, t) => Math.max(m, t.y + t.h), 0);
      return [...prev, { chartId, x: 0, y: maxY, w: 6, h: 3 }];
    });
  }, []);

  return (
    <div className="flex h-full flex-col overflow-y-auto pr-1">
      <ViewHeader
        tag="ATLAS"
        title="Viz Studio"
        subtitle="Build charts from live dataset queries, then compose dashboards."
        accentName="amber"
        right={
          <span className="flex items-center gap-2 rounded-full border border-white/[0.06] bg-white/[0.03] px-3 py-1 text-[12px] text-zinc-400">
            <Presentation className="size-3 text-amber-400" />
            19 chart types · live preview
          </span>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'builder' | 'dashboards')} className="mt-4 flex flex-col">
        <TabsList className="h-8 w-fit gap-0.5 border border-white/[0.06] bg-white/[0.02] p-0.5">
          <TabsTrigger
            value="builder"
            className="h-6 gap-1.5 px-3 text-[12px] text-zinc-400 transition-colors data-[state=active]:bg-white/[0.07] data-[state=active]:text-zinc-100"
          >
            <Sigma className="size-3.5" />
            Chart builder
          </TabsTrigger>
          <TabsTrigger
            value="dashboards"
            className="h-6 gap-1.5 px-3 text-[12px] text-zinc-400 transition-colors data-[state=active]:bg-white/[0.07] data-[state=active]:text-zinc-100"
          >
            <LayoutGrid className="size-3.5" />
            Dashboards
          </TabsTrigger>
        </TabsList>
        <TabsContent value="builder" className="mt-4">
          <ChartBuilder onAddToCanvas={addToCanvas} onSaved={() => setChartsTick((t) => t + 1)} />
        </TabsContent>
        <TabsContent value="dashboards" className="mt-4">
          <DashboardsView tiles={tiles} setTiles={setTiles} chartsTick={chartsTick} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ------------------------------ chart builder ------------------------------- */

interface BuilderSpec {
  chartType: VizChartType;
  dataset: string;
  axis: string;
  bucket: string;
  seriesKey: string;
  sizeKey: string;
  measures: VizMeasure[];
  calc: VizCalculated[];
  filters: { col: string; op: VizFilter['op']; value: string }[];
  trendline: boolean;
  forecastPeriods: number;
  sortDir: 'none' | 'asc' | 'desc';
  limit: number;
}

function ChartBuilder({
  onAddToCanvas,
  onSaved,
}: {
  onAddToCanvas: (chartId: string) => void;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [datasets, setDatasets] = React.useState<DatasetMeta[] | null>(null);
  const [metaError, setMetaError] = React.useState<string | null>(null);

  const [spec, setSpec] = React.useState<BuilderSpec>({
    chartType: 'bar',
    dataset: '',
    axis: '',
    bucket: '',
    seriesKey: '',
    sizeKey: '',
    measures: [],
    calc: [],
    filters: [],
    trendline: false,
    forecastPeriods: 0,
    sortDir: 'none',
    limit: 0,
  });
  const set = React.useCallback(<K extends keyof BuilderSpec>(key: K, value: BuilderSpec[K]) => {
    setSpec((s) => ({ ...s, [key]: value }));
  }, []);

  const [preview, setPreview] = React.useState<VizQueryResult | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [renderError, setRenderError] = React.useState<string | null>(null);
  const [showData, setShowData] = React.useState(false);

  const [saveName, setSaveName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const savedChartRef = React.useRef<VizChart | null>(null);
  const savedSigRef = React.useRef<string>('');

  const hasRenderedRef = React.useRef(false);
  const lastRenderedSigRef = React.useRef<string>('');

  /* ---- meta load ---- */
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meta = await getVizMeta();
        const list = Array.isArray(meta?.datasets) ? meta.datasets : [];
        if (cancelled) return;
        setDatasets(list);
        const first = list[0];
        if (first) {
          const cols = Array.isArray(first.columns) ? first.columns : [];
          setSpec((s) =>
            s.dataset
              ? s
              : {
                  ...s,
                  dataset: first.table,
                  axis: defaultAxisFor(cols),
                  measures: defaultMeasureFor(cols),
                }
          );
        }
      } catch (e) {
        if (!cancelled) setMetaError(e instanceof Error ? e.message : 'Viz meta unavailable');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const datasetMeta = React.useMemo(
    () => datasets?.find((d) => d.table === spec.dataset) ?? null,
    [datasets, spec.dataset]
  );
  const cols = React.useMemo(
    () => (datasetMeta && Array.isArray(datasetMeta.columns) ? datasetMeta.columns : []),
    [datasetMeta]
  );

  const onDatasetChange = (table: string) => {
    const d = datasets?.find((x) => x.table === table);
    const dc = d && Array.isArray(d.columns) ? d.columns : [];
    setSpec((s) => ({
      ...s,
      dataset: table,
      axis: defaultAxisFor(dc),
      bucket: '',
      seriesKey: '',
      sizeKey: '',
      measures: defaultMeasureFor(dc),
    }));
  };

  /* ---- request build ---- */
  const request = React.useMemo<VizRequest>(() => {
    const measures = spec.measures.filter((m) => m.col);
    const filters: VizFilter[] = spec.filters
      .filter((f) => f.col && f.value !== '')
      .map((f) => {
        const v = f.value.trim();
        const numeric = v !== '' && !Number.isNaN(Number(v));
        return { col: f.col, op: f.op, value: numeric ? Number(v) : v };
      });
    const calculated = spec.calc.filter((c) => c.name.trim() && c.expr.trim());
    const groupBy = spec.axis ? [spec.bucket ? `${spec.axis}:${spec.bucket}` : spec.axis] : undefined;
    return {
      chartType: spec.chartType,
      dataset: spec.dataset,
      measures,
      groupBy,
      seriesKey: spec.seriesKey || undefined,
      sizeKey: spec.chartType === 'bubble' && spec.sizeKey ? spec.sizeKey : undefined,
      xKey: (spec.chartType === 'scatter' || spec.chartType === 'bubble') && spec.axis ? spec.axis : undefined,
      filters: filters.length ? filters : undefined,
      calculated: calculated.length ? calculated : undefined,
      sort:
        spec.sortDir !== 'none' && measures[0]
          ? { col: measures[0].col, dir: spec.sortDir as 'asc' | 'desc' }
          : null,
      limit: spec.limit > 0 ? spec.limit : undefined,
      trendline: spec.trendline || undefined,
      forecastPeriods: spec.forecastPeriods > 0 ? Math.min(12, Math.max(1, spec.forecastPeriods)) : undefined,
    };
  }, [spec]);

  const requestSig = React.useMemo(() => JSON.stringify(request), [request]);
  const specValid = spec.dataset !== '' && spec.measures.some((m) => m.col);

  /* ---- render ---- */
  const render = React.useCallback(
    async (req: VizRequest) => {
      if (!req.dataset || req.measures.length === 0) return;
      setLoading(true);
      setRenderError(null);
      try {
        const res = await vizQuery(req);
        setPreview({
          ...res,
          rows: Array.isArray(res?.rows) ? res.rows : [],
          columns: Array.isArray(res?.columns) ? res.columns : [],
        });
        hasRenderedRef.current = true;
        lastRenderedSigRef.current = JSON.stringify(req);
      } catch (e) {
        setRenderError(e instanceof Error ? e.message : 'Render failed');
        setPreview(null);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Debounced auto-render on control changes - armed after the first manual render.
  React.useEffect(() => {
    if (!hasRenderedRef.current) return;
    if (requestSig === lastRenderedSigRef.current) return;
    if (!specValid) return;
    const t = setTimeout(() => void render(request), 400);
    return () => clearTimeout(t);
  }, [requestSig, request, specValid, render]);

  /* ---- actions ---- */
  const currentSavedDirty = savedChartRef.current ? savedSigRef.current !== requestSig : true;

  const save = async () => {
    if (!saveName.trim() || saving || !specValid) return;
    setSaving(true);
    try {
      const chart = await saveVizChart({ ...request, name: saveName.trim() });
      savedChartRef.current = chart;
      savedSigRef.current = requestSig;
      toast({ title: 'Chart saved', description: `${chart.name} · ${chart.chartType}` });
      onSaved();
    } catch (e) {
      toast({
        title: 'Save failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const addToCanvas = () => {
    const chart = savedChartRef.current;
    if (!chart || currentSavedDirty) {
      toast({
        title: 'Save chart first',
        description: 'Rendered preview must be saved before it can join a dashboard canvas.',
      });
      return;
    }
    onAddToCanvas(chart.id);
    toast({ title: 'Tile added', description: `${chart.name} placed on the dashboard canvas.` });
  };

  const exportCsv = () => {
    if (!preview || preview.rows.length === 0 || preview.columns.length === 0) return;
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [
      preview.columns.join(','),
      ...preview.rows.map((r) => preview.columns.map((c) => esc(r[c])).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(saveName || 'makos-chart').trim().replace(/\s+/g, '-').toLowerCase()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const axisCol = cols.find((c) => c.name === spec.axis);
  const axisIsDate = axisCol ? isDateLike(axisCol) : false;

  /* ---- render ---- */
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]">
      {/* control rail */}
      <Panel className="h-fit p-3.5">
        <div className="flex items-center justify-between">
          <KernelLabel>Controls</KernelLabel>
          <KernelLabel className="text-zinc-600">{CHART_TYPES.length} types</KernelLabel>
        </div>

        <RailSection label="Dataset">
          {metaError && <ErrorLine>{metaError}</ErrorLine>}
          {datasets === null && !metaError && <Skeleton className="h-9 w-full" />}
          {datasets !== null && (
            <Select value={spec.dataset || NONE} onValueChange={(v) => onDatasetChange(v === NONE ? '' : v)}>
              <SelectTrigger className="h-9 w-full border-white/10 bg-white/[0.03] font-mono text-[12px]">
                <SelectValue placeholder={datasets.length ? 'Select dataset' : 'No datasets'} />
              </SelectTrigger>
              <SelectContent className="border-white/[0.08] bg-[var(--mk-panel)]">
                {datasets.map((d) => (
                  <SelectItem key={d.id ?? d.table} value={d.table} className="font-mono text-xs">
                    {d.name} · {d.rowCount.toLocaleString()} rows
                  </SelectItem>
                ))}
                {datasets.length === 0 && (
                  <SelectItem value={NONE} disabled className="text-[12px] text-zinc-500">
                    No datasets available
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          )}
        </RailSection>

        <RailSection label="Chart type">
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-5 xl:grid-cols-4">
            {CHART_TYPES.map((ct) => {
              const Icon = ct.icon;
              const active = spec.chartType === ct.type;
              return (
                <button
                  key={ct.type}
                  onClick={() => set('chartType', ct.type)}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-lg border px-1 py-2 transition-colors',
                    active
                      ? 'border-amber-400/30 bg-amber-400/[0.08] text-amber-200'
                      : 'border-white/[0.06] bg-white/[0.04] text-zinc-500 hover:border-white/15 hover:text-zinc-300'
                  )}
                  title={ct.type}
                >
                  <Icon className="size-4" />
                  <span className="text-[10px]">{ct.label}</span>
                </button>
              );
            })}
          </div>
        </RailSection>

        <RailSection label="Fields">
          <RailField label="Axis / category">
            <ColumnSelect
              value={spec.axis || NONE}
              columns={cols}
              onChange={(v) => set('axis', v === NONE ? '' : v)}
              placeholder="None"
            />
          </RailField>
          <RailField label="Legend / series">
            <ColumnSelect
              value={spec.seriesKey || NONE}
              columns={cols}
              onChange={(v) => set('seriesKey', v === NONE ? '' : v)}
              placeholder="None"
            />
          </RailField>
          {spec.chartType === 'bubble' && (
            <RailField label="Bubble size">
              <ColumnSelect
                value={spec.sizeKey || NONE}
                columns={cols}
                onChange={(v) => set('sizeKey', v === NONE ? '' : v)}
                placeholder="None"
              />
            </RailField>
          )}
        </RailSection>

        <RailSection label={`Measures · ${spec.measures.length}`}>
          <div className="space-y-1.5">
            {spec.measures.map((m, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <ColumnSelect
                    value={m.col || NONE}
                    columns={cols}
                    onChange={(v) =>
                      set('measures', spec.measures.map((x, j) => (j === i ? { ...x, col: v } : x)))
                    }
                    placeholder="Column"
                  />
                </div>
                <Select
                  value={m.agg}
                  onValueChange={(v) =>
                    set('measures', spec.measures.map((x, j) => (j === i ? { ...x, agg: v as AggFn } : x)))
                  }
                >
                  <SelectTrigger className="h-8 w-[104px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-white/[0.08] bg-[var(--mk-panel)]">
                    {AGG_OPTIONS.map((a) => (
                      <SelectItem key={a} value={a} className="font-mono text-xs">
                        {a}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <button
                  onClick={() => set('measures', spec.measures.filter((_, j) => j !== i))}
                  className="shrink-0 rounded p-1 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                  aria-label="Remove measure"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
          <RailAddButton onClick={() => set('measures', [...spec.measures, { col: '', agg: 'sum' }])}>
            Add measure
          </RailAddButton>
        </RailSection>

        {axisIsDate && (
          <RailSection label="Time bucket">
            <Select value={spec.bucket || NONE} onValueChange={(v) => set('bucket', v === NONE ? '' : v)}>
              <SelectTrigger className="h-8 w-full border-white/10 bg-white/[0.03] text-[12px] text-zinc-300">
                <SelectValue placeholder="Raw values" />
              </SelectTrigger>
              <SelectContent className="border-white/[0.08] bg-[var(--mk-panel)]">
                <SelectItem value={NONE} className="text-[12px] text-zinc-300">Raw values</SelectItem>
                {BUCKET_OPTIONS.map((b) => (
                  <SelectItem key={b} value={b} className="text-[12px] text-zinc-300">
                    By {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 font-mono text-[10px] text-zinc-600">Sent as groupBy: {spec.axis}:{spec.bucket || 'none'}</p>
          </RailSection>
        )}

        <RailSection label={`Calculated fields · ${spec.calc.length}`}>
          <div className="space-y-1.5">
            {spec.calc.map((c, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <Input
                  value={c.name}
                  onChange={(e) =>
                    set('calc', spec.calc.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                  }
                  placeholder="name"
                  className="h-8 w-[86px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px]"
                />
                <Input
                  value={c.expr}
                  onChange={(e) =>
                    set('calc', spec.calc.map((x, j) => (j === i ? { ...x, expr: e.target.value } : x)))
                  }
                  placeholder="(revenue - discount) / revenue * 100"
                  className="h-8 min-w-0 flex-1 border-white/10 bg-white/[0.03] font-mono text-[11px]"
                />
                <button
                  onClick={() => set('calc', spec.calc.filter((_, j) => j !== i))}
                  className="shrink-0 rounded p-1 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                  aria-label="Remove calculated field"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
          <RailAddButton onClick={() => set('calc', [...spec.calc, { name: '', expr: '' }])}>
            Add calculated field
          </RailAddButton>
          <p className="mt-1 font-mono text-[10px] text-zinc-600">expr e.g. (revenue - discount) / revenue * 100</p>
        </RailSection>

        <RailSection label={`Filters · ${spec.filters.length}`}>
          <div className="space-y-1.5">
            {spec.filters.map((f, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <div className="min-w-0 flex-1">
                  <ColumnSelect
                    value={f.col || NONE}
                    columns={cols}
                    onChange={(v) =>
                      set('filters', spec.filters.map((x, j) => (j === i ? { ...x, col: v === NONE ? '' : v } : x)))
                    }
                    placeholder="Column"
                  />
                </div>
                <Select
                  value={f.op}
                  onValueChange={(v) =>
                    set('filters', spec.filters.map((x, j) => (j === i ? { ...x, op: v as VizFilter['op'] } : x)))
                  }
                >
                  <SelectTrigger className="h-8 w-[84px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-white/[0.08] bg-[var(--mk-panel)]">
                    {FILTER_OPS.map((o) => (
                      <SelectItem key={o.value} value={o.value} className="font-mono text-xs">
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={f.value}
                  onChange={(e) =>
                    set('filters', spec.filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))
                  }
                  placeholder="value"
                  className="h-8 w-[80px] shrink-0 border-white/10 bg-white/[0.03] font-mono text-[11px]"
                />
                <button
                  onClick={() => set('filters', spec.filters.filter((_, j) => j !== i))}
                  className="shrink-0 rounded p-1 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                  aria-label="Remove filter"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
          <RailAddButton
            onClick={() => set('filters', [...spec.filters, { col: '', op: 'eq', value: '' }])}
          >
            Add filter
          </RailAddButton>
        </RailSection>

        <RailSection label="Options">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-zinc-500">Trendline</span>
              <Switch
                checked={spec.trendline}
                onCheckedChange={(v) => set('trendline', v)}
                className="data-[state=checked]:bg-amber-400/70"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-zinc-500">Forecast periods</span>
              <Input
                type="number"
                min={0}
                max={12}
                value={spec.forecastPeriods}
                onChange={(e) => set('forecastPeriods', Math.max(0, Math.min(12, Number(e.target.value) || 0)))}
                className="h-8 w-[72px] border-white/10 bg-white/[0.03] text-right font-mono tabular-nums text-[12px] text-zinc-300"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-zinc-500">Sort (first measure)</span>
              <Select value={spec.sortDir} onValueChange={(v) => set('sortDir', v as BuilderSpec['sortDir'])}>
                <SelectTrigger className="h-8 w-[112px] border-white/10 bg-white/[0.03] text-[12px] text-zinc-300">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-white/[0.08] bg-[var(--mk-panel)]">
                  <SelectItem value="none" className="text-[12px] text-zinc-300">None</SelectItem>
                  <SelectItem value="asc" className="text-[12px] text-zinc-300">Ascending</SelectItem>
                  <SelectItem value="desc" className="text-[12px] text-zinc-300">Descending</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-zinc-500">Row limit</span>
              <Input
                type="number"
                min={0}
                value={spec.limit}
                onChange={(e) => set('limit', Math.max(0, Number(e.target.value) || 0))}
                className="h-8 w-[72px] border-white/10 bg-white/[0.03] text-right font-mono tabular-nums text-[12px] text-zinc-300"
              />
            </div>
          </div>
        </RailSection>

        <RailSection label="Render">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void render(request)}
            disabled={loading || !specValid}
            className="h-9 w-full gap-1.5 border-amber-400/25 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14] hover:text-amber-100"
          >
            {loading ? <Spinner /> : <Play className="size-3.5" />}
            Render
          </Button>
          <div className="mt-2 flex items-center gap-1.5">
            <Input
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="chart name…"
              className="h-8 min-w-0 flex-1 border-white/10 bg-white/[0.03] text-[13px] text-zinc-200"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => void save()}
              disabled={saving || !saveName.trim() || !specValid}
              className="h-8 shrink-0 gap-1.5 border-amber-400/25 bg-amber-400/[0.08] text-[12px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14] hover:text-amber-100"
            >
              {saving ? <Spinner /> : <Save className="size-3" />}
              Save
            </Button>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={exportCsv}
              disabled={!preview || preview.rows.length === 0}
              className="h-8 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
            >
              <Download className="size-3" />
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={addToCanvas}
              disabled={!specValid}
              className="h-8 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
            >
              <LayoutGrid className="size-3" />
              To canvas
            </Button>
          </div>
          {currentSavedDirty === false && (
            <p className="mt-1.5 text-[11px] text-emerald-400/80">Matches the saved chart</p>
          )}
        </RailSection>
      </Panel>

      {/* live preview */}
      <Panel className="flex min-h-[420px] flex-col p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <KernelLabel>Live preview</KernelLabel>
            {preview && (
              <span className="font-mono text-[10px] tabular-nums text-zinc-500">
                {preview.rowCount.toLocaleString()} rows · {preview.durationMs}ms
                {datasetMeta ? ` · ${datasetMeta.name}` : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowData((v) => !v)}
              disabled={!preview}
              className={cn(
                'h-7 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200',
                showData && 'border-amber-400/30 bg-amber-400/[0.08] text-amber-200 hover:border-amber-400/30 hover:text-amber-200'
              )}
            >
              <Table2 className="size-3" />
              Data grid
            </Button>
            {renderError && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void render(request)}
                className="h-7 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
              >
                <RefreshCw className="size-3" />
                Retry
              </Button>
            )}
          </div>
        </div>

        {metaError && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
            <ErrorLine>{metaError}</ErrorLine>
            <Button
              size="sm"
              variant="outline"
              onClick={() => window.location.reload()}
              className="h-7 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
            >
              <RefreshCw className="size-3" />
              Reload studio
            </Button>
          </div>
        )}

        {renderError && !metaError && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
            <ErrorLine>{renderError}</ErrorLine>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void render(request)}
              className="h-7 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
            >
              <RefreshCw className="size-3" />
              Retry render
            </Button>
          </div>
        )}

        {!metaError && !renderError && loading && (
          <div className="flex-1 space-y-3">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-72 w-full" />
          </div>
        )}

        {!metaError && !renderError && !loading && !preview && (
          <EmptyState
            icon={Sigma}
            title="No render yet"
            description="Configure the controls and press Render - the preview live-updates on every change afterwards."
            className="flex-1"
          />
        )}

        {!metaError && !renderError && !loading && preview && (
          <div className="space-y-4">
            <AnimatePresence mode="wait">
              <motion.div
                key={requestSig}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, ease: QUIET_EASE }}
              >
                {preview.artifact ? (
                  <ArtifactRenderer artifact={preview.artifact} />
                ) : (
                  <ErrorLine>Engine returned no artifact for this specification.</ErrorLine>
                )}
              </motion.div>
            </AnimatePresence>
            {showData && <RowsGrid columns={preview.columns} rows={preview.rows} />}
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------ rail primitives ----------------------------- */

function RailSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-4 border-t border-white/[0.05] pt-3 first:mt-0 first:border-0 first:pt-0">
      <KernelLabel className="mb-2 block">{label}</KernelLabel>
      {children}
    </div>
  );
}

function RailField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-2 last:mb-0">
      <p className="mb-1 text-[12px] text-zinc-500">{label}</p>
      {children}
    </div>
  );
}

function RailAddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-white/[0.09] py-1.5 text-[12px] text-zinc-500 transition-colors hover:border-amber-400/30 hover:text-amber-200"
    >
      <Plus className="size-3" />
      {children}
    </button>
  );
}

function ColumnSelect({
  value,
  columns,
  onChange,
  placeholder,
}: {
  value: string;
  columns: ColumnMeta[];
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const list = Array.isArray(columns) ? columns : [];
  return (
    <Select value={value || NONE} onValueChange={onChange}>
      <SelectTrigger className="h-8 w-full border-white/10 bg-white/[0.03] font-mono text-[12px]">
        <SelectValue placeholder={placeholder ?? 'Column'} />
      </SelectTrigger>
      <SelectContent className="max-h-56 border-white/[0.08] bg-[var(--mk-panel)]">
        <SelectItem value={NONE} className="font-mono text-xs">None</SelectItem>
        {list.map((c) => (
          <SelectItem key={c.name} value={c.name} className="font-mono text-xs">
            {c.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* --------------------------------- rows grid -------------------------------- */

function RowsGrid({ columns, rows }: { columns: string[]; rows: Record<string, unknown>[] }) {
  if (columns.length === 0 || rows.length === 0) {
    return (
      <p className="rounded-lg border border-white/[0.06] p-4 text-center text-[12px] text-zinc-500">
        No data rows
      </p>
    );
  }
  return (
    <div className="overflow-hidden rounded-lg border border-white/[0.06]">
      <ScrollArea className="max-h-72">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--mk-panel-2)]">
            <tr>
              {columns.map((c) => (
                <th
                  key={c}
                  className="whitespace-nowrap border-b border-white/[0.06] px-3 py-2 text-left font-mono text-[11px] text-zinc-500"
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
                  const v = row?.[c];
                  const isNum = typeof v === 'number';
                  return (
                    <td
                      key={c}
                      className={cn(
                        'max-w-[240px] truncate whitespace-nowrap border-b border-white/[0.04] px-3 py-1.5 text-zinc-300',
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
          </tbody>
        </table>
      </ScrollArea>
    </div>
  );
}

/* ----------------------------- dashboards view ------------------------------ */

function DashboardsView({
  tiles,
  setTiles,
  chartsTick,
}: {
  tiles: DashboardTile[];
  setTiles: React.Dispatch<React.SetStateAction<DashboardTile[]>>;
  chartsTick: number;
}) {
  const { toast } = useToast();
  const [charts, setCharts] = React.useState<VizChart[] | null>(null);
  const [chartsError, setChartsError] = React.useState<string | null>(null);
  const [dashboards, setDashboards] = React.useState<DashboardDef[] | null>(null);
  const [dashError, setDashError] = React.useState<string | null>(null);
  const [dashName, setDashName] = React.useState('');
  const [dashDesc, setDashDesc] = React.useState('');
  const [savingDash, setSavingDash] = React.useState(false);
  const [openDash, setOpenDash] = React.useState<DashboardDef | null>(null);
  const [openLoading, setOpenLoading] = React.useState(false);
  const [openError, setOpenError] = React.useState<string | null>(null);

  const loadCharts = React.useCallback(async () => {
    try {
      setChartsError(null);
      const res = await getVizCharts();
      setCharts(Array.isArray(res) ? res : []);
    } catch (e) {
      setChartsError(e instanceof Error ? e.message : 'Saved charts unavailable');
    }
  }, []);

  const loadDashboards = React.useCallback(async () => {
    try {
      setDashError(null);
      const res = await getVizDashboards();
      setDashboards(Array.isArray(res) ? res : []);
    } catch (e) {
      setDashError(e instanceof Error ? e.message : 'Dashboards unavailable');
    }
  }, []);

  React.useEffect(() => {
    void loadCharts();
  }, [loadCharts, chartsTick]);

  React.useEffect(() => {
    void loadDashboards();
  }, [loadDashboards]);

  const chartsById = React.useMemo(() => {
    const map = new Map<string, VizChart>();
    for (const c of charts ?? []) map.set(c.id, c);
    return map;
  }, [charts]);

  const removeChart = async (chart: VizChart) => {
    try {
      await deleteVizChart(chart.id);
      toast({ title: 'Chart deleted', description: chart.name });
      setTiles((prev) => prev.filter((t) => t.chartId !== chart.id));
      await loadCharts();
    } catch (e) {
      toast({
        title: 'Delete failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    }
  };

  const saveDashboard = async () => {
    if (!dashName.trim() || savingDash) return;
    if (tiles.length === 0) {
      toast({ title: 'Empty canvas', description: 'Add at least one saved chart tile first.' });
      return;
    }
    setSavingDash(true);
    try {
      const dash = await saveVizDashboard({
        name: dashName.trim(),
        ...(dashDesc.trim() ? { description: dashDesc.trim() } : {}),
        tiles,
      });
      toast({ title: 'Dashboard saved', description: `${dash.name} · ${tiles.length} tiles` });
      setTiles([]);
      setDashName('');
      setDashDesc('');
      await loadDashboards();
    } catch (e) {
      toast({
        title: 'Save failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    } finally {
      setSavingDash(false);
    }
  };

  const openDashboard = async (id: string) => {
    setOpenLoading(true);
    setOpenError(null);
    setOpenDash(null);
    try {
      const dash = await getVizDashboard(id);
      setOpenDash(dash);
    } catch (e) {
      setOpenError(e instanceof Error ? e.message : 'Dashboard open failed');
    } finally {
      setOpenLoading(false);
    }
  };

  const removeDashboard = async (dash: DashboardDef) => {
    try {
      await deleteVizDashboard(dash.id);
      toast({ title: 'Dashboard deleted', description: dash.name });
      if (openDash?.id === dash.id) setOpenDash(null);
      await loadDashboards();
    } catch (e) {
      toast({
        title: 'Delete failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* saved charts strip */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <KernelLabel>Saved charts · {charts?.length ?? ' - '}</KernelLabel>
          <p className="text-[12px] text-zinc-500">Add charts to the canvas to build a dashboard</p>
        </div>
        {chartsError && <ErrorLine>{chartsError}</ErrorLine>}
        {charts === null && !chartsError && (
          <div className="flex gap-3 overflow-hidden">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-52 w-52 shrink-0" />
            ))}
          </div>
        )}
        {charts !== null && charts.length === 0 && (
          <Panel hover={false} className="p-2">
            <EmptyState
              icon={BarChart3}
              title="No charts yet"
              description="Build your first chart in the builder, name it, and save - it will appear here for canvas placement."
            />
          </Panel>
        )}
        {charts !== null && charts.length > 0 && (
          <div className="flex gap-3 overflow-x-auto pb-2">
            {charts.map((chart, i) => {
              const Icon = CHART_TYPES.find((c) => c.type === chart.chartType)?.icon ?? BarChart3;
              return (
                <FadeIn key={chart.id} index={i} className="w-52 shrink-0">
                  <Panel hover className="flex h-full flex-col p-2.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <Icon className="size-3.5 shrink-0 text-zinc-500" />
                        <p className="truncate text-[13px] font-semibold text-zinc-100" title={chart.name}>
                          {chart.name}
                        </p>
                      </div>
                      <button
                        onClick={() => void removeChart(chart)}
                        className="shrink-0 rounded p-1 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                        aria-label={`Delete ${chart.name}`}
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
                      {chart.chartType} · {chart.dataset}
                    </p>
                    <div className="mt-2 h-24 overflow-hidden rounded-lg border border-white/[0.05] bg-black/20 p-1">
                      {chart.artifact ? (
                        <ArtifactRenderer artifact={chart.artifact} compact="mini" />
                      ) : (
                        <div className="flex h-full items-center justify-center">
                          <Icon className="size-5 text-zinc-600" />
                        </div>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTiles((prev) =>
                          prev.some((t) => t.chartId === chart.id)
                            ? prev
                            : [
                                ...prev,
                                {
                                  chartId: chart.id,
                                  x: 0,
                                  y: prev.reduce((m, t) => Math.max(m, t.y + t.h), 0),
                                  w: 6,
                                  h: 3,
                                },
                              ]
                        );
                      }}
                      className="mt-2 h-7 w-full gap-1 border-amber-400/25 bg-amber-400/[0.08] text-[12px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14] hover:text-amber-100"
                    >
                      <Plus className="size-3" />
                      Add to canvas
                    </Button>
                  </Panel>
                </FadeIn>
              );
            })}
          </div>
        )}
      </div>

      {/* dashboard controls */}
      <Panel className="p-3.5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-[240px] flex-1 flex-wrap items-end gap-2">
            <div className="min-w-[160px] flex-1">
              <p className="mb-1 text-[12px] text-zinc-500">Dashboard name</p>
              <Input
                value={dashName}
                onChange={(e) => setDashName(e.target.value)}
                placeholder="e.g. Revenue Operations"
                className="h-8 border-white/10 bg-white/[0.03] text-[13px] text-zinc-200"
              />
            </div>
            <div className="min-w-[180px] flex-1">
              <p className="mb-1 text-[12px] text-zinc-500">Description</p>
              <Input
                value={dashDesc}
                onChange={(e) => setDashDesc(e.target.value)}
                placeholder="optional"
                className="h-8 border-white/10 bg-white/[0.03] text-[13px] text-zinc-200"
              />
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void saveDashboard()}
            disabled={savingDash || !dashName.trim() || tiles.length === 0}
            className="h-9 gap-1.5 border-amber-400/25 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14] hover:text-amber-100"
          >
            {savingDash ? <Spinner /> : <Save className="size-3.5" />}
            Save dashboard
          </Button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
          Canvas tiles reference saved charts only · dashboard-level filters apply at query time
        </p>
      </Panel>

      {/* canvas */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <KernelLabel>Canvas · {tiles.length} tiles · drag to move, corner to resize</KernelLabel>
          {tiles.length > 0 && (
            <button
              onClick={() => setTiles([])}
              className="rounded-md border border-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-500 transition-colors hover:border-[#ff4d2e]/30 hover:text-[#ff8a70]"
            >
              Clear
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[760px]">
            <DashboardCanvas tiles={tiles} chartsById={chartsById} onChange={setTiles} readOnly={false} />
          </div>
        </div>
        {tiles.length === 0 && (
          <Panel hover={false} className="mt-2 p-2">
            <EmptyState
              icon={LayoutGrid}
              title="Canvas is empty"
              description="Render a chart in the builder, save it, then add it to the canvas from the strip above."
            />
          </Panel>
        )}
      </div>

      {/* my dashboards */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <KernelLabel>Dashboards · {dashboards?.length ?? ' - '}</KernelLabel>
        </div>
        {dashError && <ErrorLine>{dashError}</ErrorLine>}
        {dashboards === null && !dashError && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
        )}
        {dashboards !== null && dashboards.length === 0 && (
          <Panel hover={false} className="p-2">
            <EmptyState
              icon={Presentation}
              title="No dashboards yet"
              description="Render a chart, save it, add tiles to the canvas, then save the dashboard."
            />
          </Panel>
        )}
        {dashboards !== null && dashboards.length > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {dashboards.map((dash, i) => (
              <FadeIn key={dash.id} index={i}>
                <Panel hover className="flex h-full flex-col p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-zinc-100" title={dash.name}>
                        {dash.name}
                      </p>
                      {dash.description && (
                        <p className="mt-0.5 truncate text-[12px] text-zinc-500" title={dash.description}>
                          {dash.description}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => void removeDashboard(dash)}
                      className="shrink-0 rounded p-1 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                      aria-label={`Delete ${dash.name}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5 text-[11px] text-zinc-500">
                    <span>{dash.layout?.length ?? 0} chart tiles</span>
                    {dash.createdAt && (
                      <span className="font-mono tabular-nums">{new Date(dash.createdAt).toLocaleDateString()}</span>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void openDashboard(dash.id)}
                    disabled={openLoading}
                    className="mt-2.5 h-7 w-full gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
                  >
                    {openLoading ? <Spinner /> : <Presentation className="size-3" />}
                    Open
                  </Button>
                </Panel>
              </FadeIn>
            ))}
          </div>
        )}

        {openError && (
          <div className="mt-3">
            <ErrorLine>{openError}</ErrorLine>
          </div>
        )}

        <AnimatePresence>
          {openDash && (
            <motion.div
              key={openDash.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: QUIET_EASE }}
              className="mt-3"
            >
              <Panel className="p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-zinc-100">{openDash.name}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      Read-only · {openDash.layout?.length ?? 0} tiles
                      {openDash.filters?.length ? ` · ${openDash.filters.length} dashboard filters` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const dash = openDash;
                        setDashName(dash.name);
                        setDashDesc(dash.description ?? '');
                        setTiles(
                          (dash.layout ?? []).map((t) => ({
                            chartId: t.chartId,
                            x: Math.max(0, t.x ?? 0),
                            y: Math.max(0, t.y ?? 0),
                            w: Math.min(GRID_COLS, Math.max(2, t.w ?? 4)),
                            h: Math.max(2, t.h ?? 3),
                          }))
                        );
                        toast({ title: 'Dashboard loaded to canvas', description: dash.name });
                      }}
                      className="h-7 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
                    >
                      <RefreshCw className="size-3" />
                      Edit copy
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setOpenDash(null)}
                      className="h-7 gap-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200"
                    >
                      <X className="size-3" />
                      Close
                    </Button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <div className="min-w-[760px]">
                    <DashboardCanvas
                      tiles={(openDash.layout ?? []).map((t) => ({
                        chartId: t.chartId,
                        x: Math.max(0, t.x ?? 0),
                        y: Math.max(0, t.y ?? 0),
                        w: Math.min(GRID_COLS, Math.max(2, t.w ?? 4)),
                        h: Math.max(2, t.h ?? 3),
                      }))}
                      chartsById={(() => {
                        const map = new Map(chartsById);
                        for (const c of openDash.charts ?? []) map.set(c.id, c);
                        return map;
                      })()}
                      onChange={() => undefined}
                      readOnly
                    />
                  </div>
                </div>
              </Panel>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ------------------------------ dashboard canvas ---------------------------- */

interface CanvasDrag {
  index: number;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  orig: DashboardTile;
}

function DashboardCanvas({
  tiles,
  chartsById,
  onChange,
  readOnly,
}: {
  tiles: DashboardTile[];
  chartsById: Map<string, VizChart>;
  onChange: React.Dispatch<React.SetStateAction<DashboardTile[]>>;
  readOnly: boolean;
}) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [drag, setDrag] = React.useState<CanvasDrag | null>(null);

  const rows = tiles.reduce((m, t) => Math.max(m, t.y + t.h), 0);
  const height = Math.max(rows, 4) * ROW_H;

  React.useEffect(() => {
    if (!drag || readOnly) return;
    const onMove = (e: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const colW = rect.width / GRID_COLS;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (drag.mode === 'move') {
        const nx = Math.max(0, Math.min(GRID_COLS - drag.orig.w, Math.round(drag.orig.x + dx / colW)));
        const ny = Math.max(0, Math.round(drag.orig.y + dy / ROW_H));
        onChange((prev) => prev.map((t, i) => (i === drag.index ? { ...t, x: nx, y: ny } : t)));
      } else {
        const nw = Math.max(2, Math.min(GRID_COLS - drag.orig.x, Math.round(drag.orig.w + dx / colW)));
        const nh = Math.max(2, Math.round(drag.orig.h + dy / ROW_H));
        onChange((prev) => prev.map((t, i) => (i === drag.index ? { ...t, w: nw, h: nh } : t)));
      }
    };
    const onUp = () => setDrag(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [drag, onChange, readOnly]);

  if (tiles.length === 0) return null;

  return (
    <div
      ref={containerRef}
      className="relative w-full rounded-xl border border-white/[0.05]"
      style={{
        height,
        backgroundImage:
          'linear-gradient(to right, rgba(255,255,255,0.02) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.02) 1px, transparent 1px)',
        backgroundSize: `${100 / GRID_COLS}% ${ROW_H}px`,
      }}
    >
      {tiles.map((tile, i) => {
        const chart = chartsById.get(tile.chartId);
        return (
          <div
            key={`${tile.chartId}-${i}`}
            className={cn(
              'absolute p-1',
              !readOnly && 'cursor-grab active:cursor-grabbing',
              drag?.index === i && 'z-20'
            )}
            style={{
              left: `${(tile.x / GRID_COLS) * 100}%`,
              top: tile.y * ROW_H,
              width: `${(tile.w / GRID_COLS) * 100}%`,
              height: tile.h * ROW_H,
            }}
            onPointerDown={readOnly ? undefined : (e) => {
              if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
              e.preventDefault();
              setDrag({ index: i, mode: 'move', startX: e.clientX, startY: e.clientY, orig: tile });
            }}
          >
            {chart ? (
              <ArtifactRenderer artifact={chart.artifact} compact="tile" className="h-full" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center rounded-lg border border-dashed border-white/[0.1] bg-white/[0.02]">
                <p className="text-[11px] text-zinc-500">Chart unavailable</p>
                <p className="mt-0.5 font-mono text-[10px] text-zinc-600">{tile.chartId}</p>
              </div>
            )}
            {!readOnly && (
              <>
                <button
                  data-no-drag
                  onClick={() => onChange((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 z-30 flex size-5 items-center justify-center rounded-full border border-white/[0.1] bg-[var(--mk-panel)] text-zinc-500 transition-colors hover:border-[#ff4d2e]/40 hover:text-[#ff8a70]"
                  aria-label="Remove tile"
                >
                  <X className="size-3" />
                </button>
                <div
                  data-no-drag
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDrag({ index: i, mode: 'resize', startX: e.clientX, startY: e.clientY, orig: tile });
                  }}
                  className="absolute -bottom-0.5 -right-0.5 z-30 size-3 cursor-nwse-resize rounded-sm border border-amber-400/40 bg-amber-400/25"
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
