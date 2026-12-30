/**
 * MAKOS Viz dashboards — persisted charts + dashboards over the ChartSpec and
 * Dashboard Prisma models. Every saved chart materializes its artifact through
 * the viz engine at save time and stores {request, artifact} in specJson, so
 * GET responses are fully hydrated with live-shaped chart data.
 *
 * JSON columns are parsed defensively: a corrupt row degrades to defaults
 * instead of throwing.
 */
import { db } from '@/lib/db';
import type {
  Artifact,
  DashboardDef,
  DashboardTile,
  VizCalculated,
  VizChart,
  VizChartType,
  VizFilter,
  VizMeasure,
  VizRequest,
} from '@/types/makos';
import { executeViz } from './engine';

const LIST_CHARTS_CAP = 50;
const LIST_DASHBOARDS_CAP = 20;
const CHART_TYPES = new Set<string>([
  'bar', 'stacked-bar', 'grouped-bar', 'line', 'area', 'pie', 'donut',
  'scatter', 'bubble', 'radar', 'composed', 'treemap', 'funnel', 'gauge',
  'waterfall', 'heatmap', 'histogram', 'boxplot', 'kpi',
]);

/* ------------------------------ defensive parsing ------------------------------ */

function safeParse<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string' || text.trim() === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

const FALLBACK_ARTIFACT: Artifact = {
  type: 'chart',
  title: 'Chart',
  chartType: 'bar',
  series: [],
  data: [],
};

function fallbackRequest(chartType: string, dataset: string): VizRequest {
  return {
    chartType: (CHART_TYPES.has(chartType) ? chartType : 'bar') as VizChartType,
    dataset: dataset || 'ds_sales',
    measures: [{ col: '*', agg: 'count' }],
    groupBy: [],
    filters: [],
    sort: null,
    limit: 500,
  };
}

/* ------------------------------ charts ------------------------------ */

/** Persist a VizRequest as a ChartSpec (materializing the artifact). */
export async function saveChart(request: VizRequest): Promise<VizChart> {
  const exec = await executeViz(request);
  const name =
    typeof request.name === 'string' && request.name.trim()
      ? request.name.trim()
      : exec.artifact.title || 'Chart';
  const sortJson =
    request.sort && typeof request.sort.col === 'string'
      ? JSON.stringify({ col: request.sort.col, dir: request.sort.dir === 'asc' ? 'asc' : 'desc' })
      : '{}';

  const row = await db.chartSpec.create({
    data: {
      name: String(name).slice(0, 120),
      chartType: request.chartType,
      dataset: request.dataset,
      measuresJson: JSON.stringify(request.measures ?? []),
      groupByJson: JSON.stringify(request.groupBy ?? []),
      filtersJson: JSON.stringify(request.filters ?? []),
      sortJson,
      limit: Math.max(1, Math.min(5000, Math.floor(Number(request.limit) || 500))),
      calcJson: request.calculated ? JSON.stringify(request.calculated) : null,
      trendline: request.trendline === true,
      forecast: Math.max(0, Math.min(24, Math.floor(Number(request.forecastPeriods) || 0))),
      specJson: JSON.stringify({ request, artifact: exec.artifact }),
    },
  });
  return rowToVizChart(row);
}

interface ChartSpecRow {
  id: string;
  name: string;
  chartType: string;
  dataset: string;
  measuresJson: string;
  groupByJson: string;
  filtersJson: string;
  sortJson: string;
  limit: number;
  calcJson: string | null;
  trendline: boolean;
  forecast: number;
  specJson: string;
  createdAt: Date;
  updatedAt: Date;
}

function rowToVizChart(row: ChartSpecRow): VizChart {
  const spec = safeParse<{ request?: VizRequest; artifact?: Artifact }>(row.specJson, {});
  const chartType = (CHART_TYPES.has(row.chartType) ? row.chartType : 'bar') as VizChartType;
  const request: VizRequest = spec.request ?? fallbackRequest(row.chartType, row.dataset);
  const artifact: Artifact =
    spec.artifact && spec.artifact.type === 'chart' ? spec.artifact : FALLBACK_ARTIFACT;
  const sortParsed = safeParse<{ col?: string; dir?: string } | null>(row.sortJson, null);
  const sort =
    sortParsed && typeof sortParsed.col === 'string'
      ? { col: sortParsed.col, dir: sortParsed.dir === 'asc' ? ('asc' as const) : ('desc' as const) }
      : null;
  return {
    id: row.id,
    name: row.name,
    chartType,
    dataset: row.dataset,
    measures: safeParse<VizMeasure[]>(row.measuresJson, []),
    groupBy: safeParse<string[]>(row.groupByJson, []),
    filters: safeParse<VizFilter[]>(row.filtersJson, []),
    sort,
    limit: row.limit,
    calculated: row.calcJson ? safeParse<VizCalculated[] | null>(row.calcJson, null) : null,
    trendline: row.trendline === true,
    forecastPeriods: row.forecast,
    request,
    artifact,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listCharts(cap = LIST_CHARTS_CAP): Promise<VizChart[]> {
  const rows = await db.chartSpec.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.max(1, Math.min(200, cap)),
  });
  return rows.map(rowToVizChart);
}

export async function getChart(id: string): Promise<VizChart | null> {
  const row = await db.chartSpec.findUnique({ where: { id } });
  return row ? rowToVizChart(row) : null;
}

export async function deleteChart(id: string): Promise<boolean> {
  const existing = await db.chartSpec.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return false;
  await db.chartSpec.delete({ where: { id } });
  return true;
}

/* ------------------------------ dashboards ------------------------------ */

export interface SaveDashboardInput {
  name: string;
  description?: string;
  tiles: DashboardTile[];
  filters?: VizFilter[];
  agentId?: string;
}

/** Persist a dashboard layout referencing saved charts. */
export async function saveDashboard(input: SaveDashboardInput): Promise<DashboardDef> {
  if (!input || typeof input.name !== 'string' || !input.name.trim()) {
    throw new Error('Dashboard needs a "name".');
  }
  const tiles = Array.isArray(input.tiles) ? input.tiles : [];
  if (tiles.length === 0) throw new Error('Dashboard needs at least one tile.');
  if (tiles.length > 24) throw new Error('Dashboard accepts max 24 tiles.');
  const cleanTiles: DashboardTile[] = tiles.map((t, i) => ({
    chartId: String(t?.chartId ?? ''),
    x: Number.isFinite(Number(t?.x)) ? Math.floor(Number(t?.x)) : (i % 2) * 6,
    y: Number.isFinite(Number(t?.y)) ? Math.floor(Number(t?.y)) : Math.floor(i / 2) * 4,
    w: Number.isFinite(Number(t?.w)) ? Math.max(1, Math.min(12, Math.floor(Number(t?.w)))) : 6,
    h: Number.isFinite(Number(t?.h)) ? Math.max(1, Math.min(12, Math.floor(Number(t?.h)))) : 4,
  }));
  for (const t of cleanTiles) {
    if (!t.chartId) throw new Error('Every dashboard tile needs a "chartId".');
  }
  // Verify referenced charts exist (defensive: dangling ids rejected).
  const ids = [...new Set(cleanTiles.map((t) => t.chartId))];
  const found = await db.chartSpec.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const foundIds = new Set(found.map((f) => f.id));
  const missing = ids.filter((id) => !foundIds.has(id));
  if (missing.length > 0) {
    throw new Error(`Unknown chartId(s) in tiles: ${missing.join(', ')}.`);
  }

  const row = await db.dashboard.create({
    data: {
      name: input.name.trim().slice(0, 120),
      description: (input.description ?? '').slice(0, 500),
      layoutJson: JSON.stringify(cleanTiles),
      filtersJson: JSON.stringify(Array.isArray(input.filters) ? input.filters : []),
      agentId: (input.agentId ?? 'analyst').slice(0, 40),
    },
  });
  return hydrateDashboard(row);
}

interface DashboardRow {
  id: string;
  name: string;
  description: string;
  layoutJson: string;
  filtersJson: string;
  agentId: string;
  createdAt: Date;
  updatedAt: Date;
}

async function hydrateDashboard(row: DashboardRow): Promise<DashboardDef> {
  const layout = safeParse<DashboardTile[]>(row.layoutJson, []);
  const filters = safeParse<VizFilter[]>(row.filtersJson, []);
  const chartIds = layout.map((t) => String(t?.chartId ?? '')).filter(Boolean);
  const chartRows =
    chartIds.length > 0
      ? await db.chartSpec.findMany({ where: { id: { in: chartIds } } })
      : [];
  const byId = new Map(chartRows.map((r) => [r.id, rowToVizChart(r)]));
  const charts = chartIds
    .map((id) => byId.get(id))
    .filter((c): c is VizChart => Boolean(c));
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    layout,
    filters,
    agentId: row.agentId,
    charts,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listDashboards(cap = LIST_DASHBOARDS_CAP): Promise<DashboardDef[]> {
  const rows = await db.dashboard.findMany({
    orderBy: { createdAt: 'desc' },
    take: Math.max(1, Math.min(100, cap)),
  });
  const out: DashboardDef[] = [];
  for (const row of rows) {
    out.push(await hydrateDashboard(row));
  }
  return out;
}

export async function getDashboard(id: string): Promise<DashboardDef | null> {
  const row = await db.dashboard.findUnique({ where: { id } });
  return row ? hydrateDashboard(row) : null;
}

export async function deleteDashboard(id: string): Promise<boolean> {
  const existing = await db.dashboard.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return false;
  await db.dashboard.delete({ where: { id } });
  return true;
}
