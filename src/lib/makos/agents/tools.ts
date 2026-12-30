/**
 * MAKOS Agents layer - tool implementations.
 * The complete data-mining algorithm library lives in mining.ts (pure TS, no LLM);
 * this module wraps those algorithms as planner-invocable tools, converts results
 * to artifacts, persists fitted models, and hosts the viz/knowledge tools.
 * Data access goes through the guarded Mercury engine.
 */
import type {
  Artifact,
  DashboardTile,
  QueryResult,
  TableMeta,
  VizChart,
  VizChartType,
  VizFilter,
  VizMeasure,
  VizRequest,
} from '@/types/makos';
import { runQuery } from '../mercury/engine';
import { assertDatasetTable, introspectTable, listTablesMeta } from '../mercury/schema';
import { recommendChart } from '../mercury/charts';
import { search } from '../venus/retrieval';
import { chatJSON } from '../core/llm';
import { getAgent } from './registry';
import { executeViz, VIZ_CHART_TYPES } from '../viz/engine';
import { saveChart, saveDashboard } from '../viz/dashboards';
import {
  aprioriRules,
  correlationMatrix as correlationMatrixLib,
  dbscanAnalysis,
  decisionTreeCART,
  descriptiveStats as descriptiveStatsLib,
  forecastAnalysis,
  gaussianNaiveBayes,
  hierarchicalClustering,
  hypothesisTesting,
  knnClassifier,
  kmeansAnalysis,
  linearRegression as linearRegressionLib,
  logisticRegression,
  miningArtifacts,
  outlierAnalysis,
  pcaAnalysis,
  timeSeriesDecomposition,
  type MiningResult,
} from './mining';

export type ToolArgs = Record<string, unknown>;

export interface ToolOutput {
  summary: string; // compact view for the synthesis model
  data?: unknown; // full structured result (kept in memory)
  artifacts?: Artifact[];
}

export interface ToolDef {
  id: string;
  schema: string; // argument description for the planner
  run: (args: ToolArgs) => Promise<ToolOutput>;
}

/* ------------------------------ shared helpers ------------------------------ */

export function round(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function asStringArray(v: unknown): string[] | null {
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
  if (typeof v === 'string') return [v];
  return null;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function asNumber(v: unknown, fallback: number): number {
  const n = typeof v === 'string' ? Number.parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function optNumber(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number.parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function optStringList(v: unknown): string[] | undefined {
  const arr = asStringArray(v);
  return arr && arr.length > 0 ? arr : undefined;
}

interface TableData {
  table: string;
  columns: string[];
  rows: Record<string, string | number | null>[];
}

async function fetchTableData(table: string, cap = 5000): Promise<TableData> {
  const name = assertDatasetTable(String(table));
  const result = await runQuery(`SELECT * FROM "${name}" LIMIT ${cap}`, { log: false });
  return { table: name, columns: result.columns, rows: result.rows };
}

function numericColumnsOf(data: TableData): string[] {
  return data.columns.filter((col) => {
    let nums = 0;
    let nonNull = 0;
    for (const row of data.rows.slice(0, 500)) {
      const v = row[col];
      if (v === null) continue;
      nonNull++;
      if (typeof v === 'number') nums++;
    }
    return nonNull > 0 && nums === nonNull;
  });
}

function columnValues(data: TableData, col: string): number[] {
  const out: number[] = [];
  for (const row of data.rows) {
    const v = row[col];
    if (typeof v === 'number') out.push(v);
  }
  return out;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function labelize(key: string): string {
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

/* --------------------------- chart digest (for LLM) --------------------------- */

function fmtDigestNum(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 10_000) return `${(v / 1_000).toFixed(0)}K`;
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 1) return v.toFixed(1);
  return v.toFixed(3);
}

/**
 * Compact numeric digest of a chart artifact - the REAL numbers the synthesis
 * model needs so narratives reference actual data instead of inventing it.
 */
function chartDigest(chart: Artifact): string {
  if (chart.type !== 'chart' || !Array.isArray(chart.data) || chart.data.length === 0) return '';
  const rows = chart.data as Record<string, string | number>[];
  const xKey = chart.xKey;
  const seriesKeys = (chart.series ?? [])
    .map((s) => s.key)
    .filter((k) => rows.some((r) => typeof r[k] === 'number'));
  if (seriesKeys.length === 0) return `${rows.length} rows`;

  const parts: string[] = [];
  const num = (r: Record<string, string | number>, k: string): number =>
    typeof r[k] === 'number' ? (r[k] as number) : 0;

  // Per-series totals (the headline numbers).
  for (const key of seriesKeys.slice(0, 6)) {
    const total = rows.reduce((a, r) => a + num(r, key), 0);
    parts.push(`${key} total ${fmtDigestNum(total)}`);
  }

  const primary = seriesKeys[0];
  const sorted = [...rows].sort((a, b) => num(b, primary) - num(a, primary));
  const timeLike = !!xKey && /^\d{4}/.test(String(rows[0]?.[xKey] ?? ''));

  if (timeLike && xKey) {
    const first = rows[0];
    const last = rows[rows.length - 1];
    const peak = sorted[0];
    parts.push(
      `${String(first?.[xKey])} ${fmtDigestNum(num(first, primary))} → ${String(last?.[xKey])} ${fmtDigestNum(num(last, primary))}`
    );
    if (peak) parts.push(`peak ${String(peak[xKey])} ${fmtDigestNum(num(peak, primary))}`);
  } else if (xKey && rows.length > 1) {
    const top3 = sorted.slice(0, 3).map((r) => `${String(r[xKey])} ${fmtDigestNum(num(r, primary))}`);
    parts.push(`top: ${top3.join(', ')}`);
    if (seriesKeys.length === 1) {
      const total = rows.reduce((a, r) => a + num(r, primary), 0);
      if (total > 0) {
        const shares = sorted
          .slice(0, 4)
          .map((r) => `${String(r[xKey])} ${((100 * num(r, primary)) / total).toFixed(0)}%`);
        parts.push(`share: ${shares.join(', ')}`);
      }
    }
  } else if (rows.length === 1) {
    const r = rows[0];
    parts.push(`value ${fmtDigestNum(num(r, primary))}`);
  }
  return parts.join('; ');
}

/* ------------------------- mining library bridge ------------------------------ */

/** Persist a fitted model (algorithms with fit + metrics outcomes). */
async function persistMiningModel(result: MiningResult, dataset: string, artifacts: Artifact[]): Promise<void> {
  if (!result.model) return;
  try {
    const { db } = await import('@/lib/db');
    await db.miningModel.create({
      data: {
        name: `${result.model.algorithm} on ${dataset}`,
        algorithm: result.model.algorithm,
        dataset,
        paramsJson: JSON.stringify(result.model.params),
        metricsJson: JSON.stringify(result.model.metrics),
        artifactsJson: JSON.stringify(artifacts.slice(0, 3)),
      },
    });
  } catch (err) {
    console.error('[makos:mining] model persistence failed:', err instanceof Error ? err.message : err);
  }
}

/**
 * Run a mining-library algorithm as a tool: validate the table argument, execute,
 * convert to artifacts, persist the fitted model when one was produced.
 */
async function runMiningTool(
  args: ToolArgs,
  title: string,
  fn: (table: string) => Promise<MiningResult>
): Promise<ToolOutput> {
  const table = asString(args.table);
  if (!table) throw new Error(`${title.toLowerCase().replace(/ /g, '_')} needs a "table" argument.`);
  const result = await fn(table);
  const artifacts = miningArtifacts(result, `${title} - ${table}`);
  await persistMiningModel(result, table, artifacts);
  return {
    summary: truncate(result.summary, 2600),
    data: result.data,
    artifacts,
  };
}

/* ------------------------------ statistics core ------------------------------ */

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function median(xs: number[]): number {
  return quantile(xs, 0.5);
}

export function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[Math.min(base + 1, sorted.length - 1)];
  return sorted[base] + rest * (next - sorted[base]);
}

export function sampleStd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  const variance = xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(variance);
}

/** Adjusted Fisher-Pearson sample skewness (G1). */
export function skewness(xs: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  const m = mean(xs);
  let m2 = 0;
  let m3 = 0;
  for (const x of xs) {
    const d = x - m;
    m2 += d * d;
    m3 += d ** 3;
  }
  m2 /= n;
  m3 /= n;
  if (m2 <= 0) return 0;
  const g1 = m3 / m2 ** 1.5;
  return (Math.sqrt(n * (n - 1)) / (n - 2)) * g1;
}

export function pearson(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx <= 0 || vy <= 0) return 0;
  return cov / Math.sqrt(vx * vy);
}

export interface OlsResult {
  slope: number;
  intercept: number;
  r: number;
  r2: number;
  rmse: number;
  n: number;
}

export function ols(xs: number[], ys: number[]): OlsResult {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) throw new Error('Linear regression needs at least 2 paired numeric points.');
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let cov = 0;
  let vx = 0;
  for (let i = 0; i < n; i++) {
    cov += (xs[i] - mx) * (ys[i] - my);
    vx += (xs[i] - mx) ** 2;
  }
  if (vx === 0) throw new Error('The x column has zero variance - cannot fit a line.');
  const slope = cov / vx;
  const intercept = my - slope * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    sse += (ys[i] - (intercept + slope * xs[i])) ** 2;
  }
  const rmse = Math.sqrt(sse / n);
  const r = pearson(xs.slice(0, n), ys.slice(0, n));
  return { slope, intercept, r, r2: r * r, rmse, n };
}

/** Deterministic RNG for reproducible sampling (k-means++ init, silhouette). */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function distance2(a: number[], b: number[]): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += (a[i] - b[i]) ** 2;
  return d;
}

export interface KmeansResult {
  assignments: number[];
  centroids: number[][];
  sizes: number[];
  inertia: number;
  iterations: number;
}

/** k-means++ initialization + Lloyd iterations. */
export function kmeans(points: number[][], k: number, maxIterations: number): KmeansResult {
  const n = points.length;
  if (n === 0) throw new Error('No numeric points to cluster.');
  if (k < 2) throw new Error('k must be at least 2.');
  if (n < k) throw new Error(`Only ${n} points available - cannot form ${k} clusters.`);
  const dims = points[0].length;
  const rng = seededRandom(
    points.reduce((acc, p) => acc + Math.round(Math.abs(p[0] ?? 0) * 100) + 7, 11)
  );

  // --- k-means++ seeding ---
  const centroids: number[][] = [points[Math.floor(rng() * n)].slice()];
  const bestDist = new Array<number>(n).fill(Infinity);
  while (centroids.length < k) {
    const last = centroids[centroids.length - 1];
    let total = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.min(bestDist[i], distance2(points[i], last));
      bestDist[i] = d;
      total += d;
    }
    if (total === 0) {
      // All points identical - duplicate the centroid slightly offset.
      centroids.push(centroids[centroids.length - 1].map((v) => v + centroids.length));
      continue;
    }
    let threshold = rng() * total;
    let chosen = n - 1;
    for (let i = 0; i < n; i++) {
      threshold -= bestDist[i];
      if (threshold <= 0) {
        chosen = i;
        break;
      }
    }
    centroids.push(points[chosen].slice());
  }

  // --- Lloyd iterations ---
  let assignments = new Array<number>(n).fill(-1);
  let iterations = 0;
  for (let iter = 0; iter < maxIterations; iter++) {
    iterations = iter + 1;
    let changed = false;
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = distance2(points[i], centroids[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (assignments[i] !== best) {
        assignments[i] = best;
        changed = true;
      }
    }
    // Recompute centroids.
    const sums = Array.from({ length: k }, () => new Array<number>(dims).fill(0));
    const counts = new Array<number>(k).fill(0);
    for (let i = 0; i < n; i++) {
      counts[assignments[i]]++;
      const p = points[i];
      for (let d = 0; d < dims; d++) sums[assignments[i]][d] += p[d] ?? 0;
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) continue;
      centroids[c] = sums[c].map((v) => v / counts[c]);
    }
    if (!changed && iter > 0) break;
  }

  const sizes = new Array<number>(k).fill(0);
  let inertia = 0;
  for (let i = 0; i < n; i++) {
    sizes[assignments[i]]++;
    inertia += distance2(points[i], centroids[assignments[i]]);
  }
  return { assignments, centroids, sizes, inertia, iterations };
}

/** Mean silhouette score; samples when the point count is large. */
export function silhouetteScore(
  points: number[][],
  assignments: number[],
  k: number,
  sampleLimit = 1000
): number {
  const n = points.length;
  if (n < 3 || k < 2) return 0;
  let idx = Array.from({ length: n }, (_, i) => i);
  if (n > sampleLimit) {
    const rng = seededRandom(n + k);
    idx = idx.filter(() => rng() < sampleLimit / n).slice(0, sampleLimit);
  }
  const clusterMembers = new Map<number, number[]>();
  for (const i of idx) {
    const c = assignments[i];
    if (!clusterMembers.has(c)) clusterMembers.set(c, []);
    clusterMembers.get(c)!.push(i);
  }

  let total = 0;
  let count = 0;
  for (const i of idx) {
    const own = clusterMembers.get(assignments[i]) ?? [];
    if (own.length <= 1) continue;
    let a = 0;
    for (const j of own) {
      if (j !== i) a += Math.sqrt(distance2(points[i], points[j]));
    }
    a /= own.length - 1;
    let b = Infinity;
    for (const [c, members] of clusterMembers) {
      if (c === assignments[i]) continue;
      let d = 0;
      for (const j of members) d += Math.sqrt(distance2(points[i], points[j]));
      b = Math.min(b, d / members.length);
    }
    if (!Number.isFinite(b)) continue;
    total += (b - a) / Math.max(a, b);
    count++;
  }
  return count > 0 ? total / count : 0;
}

/* ------------------------------ data tools ------------------------------ */

const listDatasets: ToolDef = {
  id: 'list_datasets',
  schema: '{} - no arguments',
  run: async () => {
    const tables = await listTablesMeta();
    const summary =
      tables.length === 0
        ? 'No datasets connected.'
        : tables
            .map(
              (t) =>
                `${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name}:${c.type}`).join(', ')}`
            )
            .join('\n');
    return { summary, data: tables };
  },
};

const inspectSchema: ToolDef = {
  id: 'inspect_schema',
  schema: '{"table": "ds_sales"}',
  run: async (args) => {
    const table = asString(args.table);
    if (!table) throw new Error('inspect_schema needs a "table" argument.');
    const meta: TableMeta = await introspectTable(table);
    return {
      summary: `${meta.name} (${meta.rowCount} rows): ${meta.columns
        .map((c) => `${c.name} ${c.type}`)
        .join(', ')}`,
      data: meta,
    };
  },
};

const runQueryTool: ToolDef = {
  id: 'run_query',
  schema: '{"sql": "SELECT ... }',
  run: async (args) => {
    const sql = asString(args.sql);
    if (!sql) throw new Error('run_query needs a "sql" argument.');
    const result: QueryResult = await runQuery(sql);
    const preview = result.rows.slice(0, 12);
    return {
      summary: `Query returned ${result.rowCount} rows in ${result.durationMs}ms. Columns: ${result.columns.join(', ')}. Sample: ${JSON.stringify(preview)}`,
      data: result,
    };
  },
};

const profileDataset: ToolDef = {
  id: 'profile_dataset',
  schema: '{"table": "ds_sales"}',
  run: async (args) => {
    const table = asString(args.table);
    if (!table) throw new Error('profile_dataset needs a "table" argument.');
    const data = await fetchTableData(table, 5000);
    const numeric = new Set(numericColumnsOf(data));
    const profileRows: Record<string, string | number | null>[] = [];

    for (const col of data.columns) {
      const values = data.rows.map((r) => r[col]);
      const nonNull = values.filter((v) => v !== null);
      const nullCount = values.length - nonNull.length;
      const distinct = new Set(nonNull.map((v) => String(v)));
      const row: Record<string, string | number | null> = {
        column: col,
        type: numeric.has(col) ? 'numeric' : 'text',
        nulls: nullCount,
        distinct: distinct.size,
      };
      if (numeric.has(col)) {
        const nums = nonNull as number[];
        row.min = round(Math.min(...nums), 3);
        row.max = round(Math.max(...nums), 3);
        row.mean = round(mean(nums), 3);
      } else {
        const counts = new Map<string, number>();
        for (const v of nonNull) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
        const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
        row.top_values = top.map(([v, c]) => `${v}(${c})`).join(', ');
        row.top_value_share = round(
          (top[0]?.[1] ?? 0) / Math.max(1, nonNull.length) * 100,
          1
        );
      }
      profileRows.push(row);
    }

    const artifact: Artifact = {
      type: 'table',
      title: `Profile - ${data.table}`,
      columns: Object.keys(profileRows[0] ?? { column: '' }),
      rows: profileRows,
      rowCount: profileRows.length,
    };
    const summary = `Profiled ${data.table}: ${data.rows.length} rows, ${data.columns.length} columns.\n${JSON.stringify(profileRows)}`;
    return { summary: truncate(summary, 2500), data: profileRows, artifacts: [artifact] };
  },
};

/* ------------------------------ mining tools ------------------------------ */

const descriptiveStats: ToolDef = {
  id: 'descriptive_stats',
  schema: '{"table": "ds_sales", "columns": ["revenue", "units"]}  // columns optional',
  run: async (args) =>
    runMiningTool(args, 'Descriptive statistics', (table) =>
      descriptiveStatsLib(table, { columns: optStringList(args.columns) })
    ),
};

const correlationMatrix: ToolDef = {
  id: 'correlation_matrix',
  schema: '{"table": "ds_customers", "columns": ["a", "b"]}  // columns optional; Pearson + Spearman + p-values',
  run: async (args) =>
    runMiningTool(args, 'Correlation matrix', (table) =>
      correlationMatrixLib(table, { columns: optStringList(args.columns) })
    ),
};

const linearRegression: ToolDef = {
  id: 'linear_regression',
  schema:
    '{"table": "ds_sales", "y": "revenue", "x": "units"} or {"table": ..., "y": ..., "predictors": ["units", "discount"]}  // multiple predictors supported',
  run: async (args) =>
    runMiningTool(args, 'Linear regression', (table) =>
      linearRegressionLib(table, {
        y: asString(args.y) ?? '',
        x: asString(args.x),
        predictors: optStringList(args.predictors),
      })
    ),
};

const kmeansClustering: ToolDef = {
  id: 'kmeans_clustering',
  schema:
    '{"table": "ds_customers", "columns": ["lifetime_value", "orders"], "k": 3, "iterations": 20}',
  run: async (args) =>
    runMiningTool(args, 'k-means clustering', (table) =>
      kmeansAnalysis(table, {
        columns: optStringList(args.columns),
        k: optNumber(args.k),
        iterations: optNumber(args.iterations),
      })
    ),
};

const outlierDetection: ToolDef = {
  id: 'outlier_detection',
  schema:
    '{"table": "ds_sales", "column": "revenue", "method": "zscore" | "iqr" | "lof", "k": 20, "columns": ["a", "b"]}  // lof uses numeric columns (optional "columns"), z/iqr use one "column"',
  run: async (args) => {
    const method = asString(args.method);
    return runMiningTool(args, 'Outlier detection', (table) =>
      outlierAnalysis(table, {
        column: asString(args.column),
        columns: optStringList(args.columns),
        method: method === 'iqr' || method === 'lof' ? method : 'zscore',
        k: optNumber(args.k),
        threshold: optNumber(args.threshold),
      })
    );
  },
};

const DATE_VALUE_RE = /^\d{4}[-/]\d{1,2}([-/]\d{1,2})?$/;

function isDateLike(value: string | number | null): value is string {
  return typeof value === 'string' && DATE_VALUE_RE.test(value.trim());
}

const forecastTrend: ToolDef = {
  id: 'forecast_trend',
  schema:
    '{"table": "ds_traffic", "x": "date", "y": "sessions", "periods": 5, "method": "linear" | "holtwinters" | "movingavg", "period": 12, "window": 3}  // seasonal:true maps to holtwinters',
  run: async (args) => {
    const rawMethod = asString(args.method);
    const method: 'linear' | 'holtwinters' | 'movingavg' =
      rawMethod === 'holtwinters' || rawMethod === 'movingavg'
        ? rawMethod
        : args.seasonal === true
          ? 'holtwinters'
          : 'linear';
    return runMiningTool(args, `Forecast (${method})`, (table) =>
      forecastAnalysis(table, {
        x: asString(args.x) ?? '',
        y: asString(args.y) ?? '',
        periods: optNumber(args.periods),
        method,
        period: optNumber(args.period),
        window: optNumber(args.window),
        alpha: optNumber(args.alpha),
        beta: optNumber(args.beta),
        gamma: optNumber(args.gamma),
      })
    );
  },
};

const featureEngineering: ToolDef = {
  id: 'feature_engineering',
  schema: '{"table": "ds_sales"}',
  run: async (args) => {
    const table = asString(args.table);
    if (!table) throw new Error('feature_engineering needs a "table" argument.');
    const name = assertDatasetTable(table);
    const meta = await introspectTable(name);
    const data = await fetchTableData(name, 3000);
    const numeric = numericColumnsOf(data);

    interface Derived {
      name: string;
      type: 'INTEGER' | 'REAL' | 'TEXT';
      compute: (row: Record<string, string | number | null>) => string | number | null;
      formula: string;
    }
    const derived: Derived[] = [];

    // 1) Month / year extraction from date-like columns.
    for (const col of data.columns) {
      const sample = data.rows.slice(0, 20).map((r) => r[col]);
      const nonNull = sample.filter((v) => v !== null);
      if (nonNull.length > 0 && nonNull.every((v) => typeof v === 'string' && isDateLike(v))) {
        derived.push({
          name: `${col}_month`,
          type: 'INTEGER',
          compute: (row) => {
            const v = row[col];
            if (typeof v !== 'string') return null;
            const m = Number.parseInt(v.slice(5, 7), 10);
            return Number.isNaN(m) ? null : m;
          },
          formula: `substr(${col}, 6, 2) AS ${col}_month`,
        });
        derived.push({
          name: `${col}_year`,
          type: 'INTEGER',
          compute: (row) => {
            const v = row[col];
            if (typeof v !== 'string') return null;
            const y = Number.parseInt(v.slice(0, 4), 10);
            return Number.isNaN(y) ? null : y;
          },
          formula: `substr(${col}, 1, 4) AS ${col}_year`,
        });
      }
    }

    // 2) Ratios between the first numeric pairs (bounded, non-zero denominators).
    const ratioPairs: [string, string][] = [];
    for (let i = 0; i < numeric.length && ratioPairs.length < 3; i++) {
      for (let j = i + 1; j < numeric.length && ratioPairs.length < 3; j++) {
        const denom = columnValues(data, numeric[j]);
        if (denom.some((v) => v === 0)) continue;
        ratioPairs.push([numeric[i], numeric[j]]);
      }
    }
    for (const [a, b] of ratioPairs) {
      derived.push({
        name: `${a}_per_${b}`,
        type: 'REAL',
        compute: (row) => {
          const x = row[a];
          const y = row[b];
          if (typeof x !== 'number' || typeof y !== 'number' || y === 0) return null;
          return round(x / y, 6);
        },
        formula: `${a} / NULLIF(${b}, 0) AS ${a}_per_${b}`,
      });
    }

    // 3) Log transform for skewed positive numeric columns (computed in kernel).
    for (const col of numeric) {
      const xs = columnValues(data, col);
      const sk = skewness(xs);
      if (Math.abs(sk) > 1 && xs.every((v) => v > 0)) {
        derived.push({
          name: `${col}_log`,
          type: 'REAL',
          compute: (row) => {
            const v = row[col];
            if (typeof v !== 'number' || v <= 0) return null;
            return round(Math.log(v), 6);
          },
          formula: `ln(${col}) AS ${col}_log  -- skew ${round(sk, 2)}`,
        });
      }
    }

    // 4) One-hot for low-cardinality text columns.
    for (const col of data.columns) {
      if (numeric.includes(col)) continue;
      const distinct = new Set(
        data.rows.map((r) => r[col]).filter((v): v is string => typeof v === 'string')
      );
      if (distinct.size >= 2 && distinct.size <= 5) {
        for (const value of [...distinct].slice(0, 5)) {
          const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, '_');
          derived.push({
            name: `${col}_${slug}`,
            type: 'INTEGER',
            compute: (row) => (row[col] === value ? 1 : 0),
            formula: `(col = '${value}') AS ${col}_${slug}`,
          });
        }
      }
    }

    if (derived.length === 0) {
      throw new Error('No derivable features found for this dataset.');
    }

    const q = (ident: string) => `"${ident.replace(/"/g, '')}"`;
    const feTable = `ds_fe_${name.replace(/^ds_/, '')}`.slice(0, 60);
    assertDatasetTable(feTable);

    const baseCols = meta.columns.map((c) => c.name);
    const allCols = [...baseCols, ...derived.map((d) => d.name)];
    const colDefs = meta.columns
      .map((c) => `${q(c.name)} ${c.type || 'TEXT'}`)
      .concat(derived.map((d) => `${q(d.name)} ${d.type}`))
      .join(', ');

    const { db } = await import('@/lib/db');
    await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${q(feTable)}`);
    await db.$executeRawUnsafe(`CREATE TABLE ${q(feTable)} (${colDefs})`);

    const tableRows: (string | number | null)[][] = data.rows.map((row) => [
      ...baseCols.map((c) => row[c] ?? null),
      ...derived.map((d) => d.compute(row)),
    ]);

    const batchSize = Math.max(1, Math.floor(900 / allCols.length));
    const colList = allCols.map(q).join(', ');
    for (let start = 0; start < tableRows.length; start += batchSize) {
      const batch = tableRows.slice(start, start + batchSize);
      const placeholders = batch.map(() => `(${allCols.map(() => '?').join(', ')})`).join(', ');
      const params: (string | number | null)[] = [];
      for (const row of batch) params.push(...row);
      await db.$executeRawUnsafe(
        `INSERT INTO ${q(feTable)} (${colList}) VALUES ${placeholders}`,
        ...params
      );
    }

    const feMeta = await introspectTable(feTable);
    const artifact: Artifact = {
      type: 'code',
      title: `Feature view - ${feTable}`,
      language: 'sql',
      code: `-- Derived features from ${name}\n${derived.map((d) => d.formula).join(',\n')}`,
    };
    const metrics: Artifact = {
      type: 'metrics',
      title: `Feature engineering - ${name}`,
      items: [
        { label: 'New view', value: feTable },
        { label: 'Base columns', value: meta.columns.length },
        { label: 'Derived features', value: derived.length },
        { label: 'Rows', value: feMeta.rowCount },
      ],
    };
    return {
      summary: `Created feature view ${feTable} with ${derived.length} derived columns: ${derived
        .map((d) => d.name)
        .join(', ')}. The view now appears as a dataset (${feMeta.rowCount} rows).`,
      data: { table: feTable, features: derived.map((d) => d.name), meta: feMeta },
      artifacts: [artifact, metrics],
    };
  },
};

/* --------------------- extended mining library tools ------------------------ */

const logisticRegressionTool: ToolDef = {
  id: 'logistic_regression',
  schema:
    '{"table": "ds_customers", "target": "is_active", "features": ["lifetime_value", "orders"], "learningRate": 0.1, "iterations": 500, "positiveClass": "1"}  // binary target (2 classes or 0/1); features optional',
  run: async (args) =>
    runMiningTool(args, 'Logistic regression', (table) =>
      logisticRegression(table, {
        target: asString(args.target) ?? '',
        features: optStringList(args.features),
        learningRate: optNumber(args.learningRate),
        iterations: optNumber(args.iterations),
        positiveClass: asString(args.positiveClass) ?? asString(args.positive_class),
      })
    ),
};

const hierarchicalClusteringTool: ToolDef = {
  id: 'hierarchical_clustering',
  schema:
    '{"table": "ds_customers", "columns": ["lifetime_value", "orders"], "k": 3, "maxPoints": 600}  // Ward linkage dendrogram; k optional',
  run: async (args) =>
    runMiningTool(args, 'Hierarchical clustering', (table) =>
      hierarchicalClustering(table, {
        columns: optStringList(args.columns),
        k: optNumber(args.k),
        maxPoints: optNumber(args.maxPoints),
      })
    ),
};

const dbscanClusteringTool: ToolDef = {
  id: 'dbscan_clustering',
  schema:
    '{"table": "ds_customers", "columns": ["lifetime_value", "orders"], "eps": 3000, "minPts": 4}  // eps optional (auto-estimated); noise points flagged',
  run: async (args) =>
    runMiningTool(args, 'DBSCAN clustering', (table) =>
      dbscanAnalysis(table, {
        columns: optStringList(args.columns),
        eps: optNumber(args.eps),
        minPts: optNumber(args.minPts ?? args.minpts),
      })
    ),
};

const decisionTreeTool: ToolDef = {
  id: 'decision_tree',
  schema:
    '{"table": "ds_customers", "target": "segment", "features": ["lifetime_value", "orders", "satisfaction"], "maxDepth": 4, "minSamplesLeaf": 5}  // CART classification tree (Gini) with importances',
  run: async (args) =>
    runMiningTool(args, 'Decision tree (CART)', (table) =>
      decisionTreeCART(table, {
        target: asString(args.target) ?? '',
        features: optStringList(args.features),
        maxDepth: optNumber(args.maxDepth),
        minSamplesLeaf: optNumber(args.minSamplesLeaf ?? args.min_samples_leaf),
      })
    ),
};

const knnClassifierTool: ToolDef = {
  id: 'knn_classifier',
  schema:
    '{"table": "ds_customers", "target": "segment", "features": ["lifetime_value", "orders"], "k": 5, "testSplit": 0.2}  // z-scored Euclidean k-NN with 80/20 holdout',
  run: async (args) =>
    runMiningTool(args, 'k-NN classifier', (table) =>
      knnClassifier(table, {
        target: asString(args.target) ?? '',
        features: optStringList(args.features),
        k: optNumber(args.k),
        testSplit: optNumber(args.testSplit),
      })
    ),
};

const naiveBayesTool: ToolDef = {
  id: 'naive_bayes',
  schema:
    '{"table": "ds_customers", "target": "segment", "features": ["lifetime_value", "orders"]}  // Gaussian Naive Bayes with 80/20 holdout',
  run: async (args) =>
    runMiningTool(args, 'Gaussian Naive Bayes', (table) =>
      gaussianNaiveBayes(table, {
        target: asString(args.target) ?? '',
        features: optStringList(args.features),
      })
    ),
};

const aprioriRulesTool: ToolDef = {
  id: 'apriori_rules',
  schema:
    '{"table": "ds_sales", "minSupport": 0.1, "minConfidence": 0.5, "columns": ["region", "category"]}  // association rules (lift) from low-cardinality categorical columns; max 3-item sets',
  run: async (args) =>
    runMiningTool(args, 'Association rules (Apriori)', (table) =>
      aprioriRules(table, {
        minSupport: optNumber(args.minSupport ?? args.min_support),
        minConfidence: optNumber(args.minConfidence ?? args.min_confidence),
        columns: optStringList(args.columns),
        maxItemsetSize: optNumber(args.maxItemsetSize ?? args.max_itemset_size),
      })
    ),
};

const pcaAnalysisTool: ToolDef = {
  id: 'pca_analysis',
  schema:
    '{"table": "ds_products", "columns": ["unit_price", "unit_cost", "stock", "rating"], "components": 2}  // principal components, scree + loadings + scores',
  run: async (args) =>
    runMiningTool(args, 'PCA', (table) =>
      pcaAnalysis(table, {
        columns: optStringList(args.columns),
        components: optNumber(args.components),
      })
    ),
};

const hypothesisTestingTool: ToolDef = {
  id: 'hypothesis_testing',
  schema:
    '{"table": "ds_sales", "test": "anova", "column": "revenue", "groupColumn": "region"} | {"test": "ttest_one", "column": "revenue", "mu": 5000} | {"test": "ttest_two", "columnA": "revenue", "columnB": "units"} | {"test": "chi2", "columnA": "region", "columnB": "category"}  // alpha optional',
  run: async (args) => {
    const raw = asString(args.test) ?? asString(args.kind);
    const test: 'ttest_one' | 'ttest_two' | 'anova' | 'chi2' =
      raw === 'ttest_one' || raw === 'ttest_two' || raw === 'chi2' || raw === 'anova'
        ? raw
        : 'anova';
    const title =
      test === 'anova'
        ? 'One-way ANOVA'
        : test === 'chi2'
          ? 'Chi-square test'
          : test === 'ttest_one'
            ? 'One-sample t-test'
            : 'Welch two-sample t-test';
    return runMiningTool(args, title, (table) =>
      hypothesisTesting(table, {
        test,
        column: asString(args.column),
        mu: optNumber(args.mu),
        columnA: asString(args.columnA ?? args.column_a),
        columnB: asString(args.columnB ?? args.column_b),
        groupColumn: asString(args.groupColumn ?? args.group_column),
        alpha: optNumber(args.alpha),
      })
    );
  },
};

const timeSeriesDecompositionTool: ToolDef = {
  id: 'time_series_decomposition',
  schema:
    '{"table": "ds_traffic", "x": "date", "y": "sessions", "period": 12}  // classical additive trend/seasonal/residual decomposition',
  run: async (args) =>
    runMiningTool(args, 'Time series decomposition', (table) =>
      timeSeriesDecomposition(table, {
        x: asString(args.x) ?? '',
        y: asString(args.y) ?? '',
        period: optNumber(args.period),
      })
    ),
};

/* ------------------------------ viz tools ------------------------------ */

const VIZ_TYPE_SET = new Set<string>(VIZ_CHART_TYPES);

/**
 * Extract a full VizRequest from planner args (viz-engine path). Returns null
 * when no "dataset" is present so the legacy sql/data/table path applies.
 */
function extractVizRequest(args: ToolArgs): VizRequest | null {
  const dataset = asString(args.dataset);
  if (!dataset) return null;
  const chartType = asString(args.chartType) ?? 'bar';
  if (!VIZ_TYPE_SET.has(chartType)) {
    throw new Error(
      `Unsupported chartType "${chartType}" - supported: ${VIZ_CHART_TYPES.join(', ')}.`
    );
  }
  const measures: VizMeasure[] = Array.isArray(args.measures)
    ? (args.measures as Record<string, unknown>[])
        .filter((m) => m && typeof m === 'object')
        .map((m) => ({
          col: String(m.col ?? '*'),
          agg: String(m.agg ?? 'sum') as VizMeasure['agg'],
          label: typeof m.label === 'string' ? m.label : undefined,
        }))
    : [];
  const filters: VizFilter[] = Array.isArray(args.filters)
    ? (args.filters as unknown[]).filter((f) => f && typeof f === 'object') as VizFilter[]
    : [];
  const calculated = Array.isArray(args.calculated)
    ? ((args.calculated as unknown[]).filter(
        (c) => c && typeof c === 'object' && typeof (c as Record<string, unknown>).name === 'string'
      ) as VizRequest['calculated'])
    : undefined;
  const sortRaw = args.sort as { col?: unknown; dir?: unknown } | undefined | null;
  const sort =
    sortRaw && typeof sortRaw === 'object' && typeof sortRaw.col === 'string'
      ? { col: sortRaw.col, dir: sortRaw.dir === 'asc' ? ('asc' as const) : ('desc' as const) }
      : null;
  return {
    chartType: chartType as VizChartType,
    dataset,
    measures,
    groupBy: asStringArray(args.groupBy) ?? [],
    filters,
    sort,
    limit: asNumber(args.limit, 500),
    calculated,
    trendline: args.trendline === true,
    forecastPeriods: asNumber(args.forecastPeriods, 0),
    xKey: asString(args.xKey),
    yKey: asString(args.yKey),
    seriesKey: asString(args.seriesKey),
    sizeKey: asString(args.sizeKey),
    name: asString(args.name) ?? asString(args.chartName),
  };
}

async function resolveChartData(
  args: ToolArgs
): Promise<{ rows: Record<string, string | number | null>[]; columns: string[]; titleFallback: string }> {
  // 1) Rows injected by the runtime from a previous run_query step.
  if (Array.isArray(args.data)) {
    const rows = args.data as Record<string, string | number | null>[];
    const columns = asStringArray(args.columns) ?? (rows[0] ? Object.keys(rows[0]) : []);
    return { rows, columns, titleFallback: 'Query result' };
  }
  // 2) Explicit SQL.
  const sql = asString(args.sql);
  if (sql) {
    const result = await runQuery(sql);
    return { rows: result.rows, columns: result.columns, titleFallback: 'Query result' };
  }
  // 3) A table name → preview.
  const table = asString(args.table);
  if (table) {
    const name = assertDatasetTable(table);
    const result = await runQuery(`SELECT * FROM "${name}" LIMIT 500`, { log: false });
    return { rows: result.rows, columns: result.columns, titleFallback: name };
  }
  // 4) First dataset preview as last resort.
  const tables = await listTablesMeta();
  if (tables.length === 0) throw new Error('No datasets connected for charting.');
  const first = tables[0];
  const result = await runQuery(`SELECT * FROM "${first.name}" LIMIT 500`, { log: false });
  return { rows: result.rows, columns: result.columns, titleFallback: first.name };
}

const buildChart: ToolDef = {
  id: 'build_chart',
  schema:
    'PREFERRED for every chart request: {"chartType": "bar|stacked-bar|grouped-bar|line|area|pie|donut|scatter|bubble|radar|composed|treemap|funnel|gauge|waterfall|heatmap|histogram|boxplot|kpi", "dataset": "ds_sales", "measures": [{"col": "revenue", "agg": "sum|avg|count|count_distinct|min|max|median"}], "groupBy": ["category", "order_date:month"], "seriesKey": "channel", "filters": [{"col": "region", "op": "eq|neq|gt|gte|lt|lte|contains|in", "value": "East"}], "calculated": [{"name": "margin", "expr": "(revenue - discount) / revenue * 100"}], "sort": {"col": "revenue", "dir": "desc"}, "limit": 500, "trendline": true, "forecastPeriods": 3, "xKey": "units", "sizeKey": "discount", "name": "persist as a saved chart when set"}. Chart shape rules: for a trend SPLIT BY a category use groupBy=[time column] + seriesKey=category (NOT groupBy [time, category]); for two-dimensional density use groupBy=[colA, colB] + heatmap. Period rules: when the user asks for a period, ALWAYS add explicit filters - TEXT date/month columns accept string comparisons, e.g. {"col":"month","op":"gte","value":"2024-01"} + {"col":"month","op":"lte","value":"2024-12"}, or {"col":"created_date","op":"contains","value":"2024"}. No SQL needed. Legacy fallback: {"sql": "SELECT ...", "xKey": "col", "seriesKeys": ["a","b"], "title": "..."}',
  run: async (args) => {
    // Viz-engine path: full 19-type chart suite with aggregations, calculated
    // measures, filters, trendlines and Holt-Winters forecast overlays.
    const vizRequest = extractVizRequest(args);
    if (vizRequest) {
      const exec = await executeViz(vizRequest);
      const chart = exec.artifact;
      if (chart.type !== 'chart') throw new Error('Viz engine returned a non-chart artifact.');
      const saveName = asString(args.name) ?? asString(args.chartName) ?? vizRequest.name;
      let chartId: string | undefined;
      if (saveName || args.save === true) {
        const saved: VizChart = await saveChart({ ...vizRequest, name: saveName ?? chart.title });
        chartId = saved.id;
      }
      const digest = chartDigest(chart);
      const summary =
        `Built a ${vizRequest.chartType} chart "${chart.title}" - ${exec.rowCount} rows in ${exec.durationMs}ms. ` +
        `x=${chart.xKey ?? 'n/a'}, series=[${chart.series.map((s) => s.key).join(', ')}]. ` +
        (digest ? `Data digest: ${digest}. ` : '') +
        (chartId
          ? `Persisted as chart ${chartId} (GET /api/makos/viz/charts).`
          : 'Not persisted - pass "name" or "save": true to persist.');
      return {
        summary,
        data: { chart, chartId, request: vizRequest },
        artifacts: [chart],
      };
    }

    // Legacy path: chart from run_query rows / SQL / table preview.
    const { rows, columns, titleFallback } = await resolveChartData(args);
    if (rows.length === 0) throw new Error('No rows available to chart.');

    const result: QueryResult = {
      columns,
      rows,
      rowCount: rows.length,
      durationMs: 0,
      sql: asString(args.sql) ?? `SELECT * FROM ${titleFallback}`,
    };
    const rec = recommendChart(asString(args.question) ?? asString(args.title) ?? '', result);

    const chartType =
      (['bar', 'line', 'area', 'pie', 'scatter', 'radar', 'composed'] as const).find(
        (t) => t === asString(args.chartType)
      ) ?? (rec.chartType === 'table' ? 'bar' : rec.chartType);

    const numericCols = columns.filter((c) => rows.some((r) => typeof r[c] === 'number'));
    const xKey = asString(args.xKey) ?? rec.xKey ?? columns[0];
    const seriesKeys = asStringArray(args.seriesKeys)?.filter((k) => columns.includes(k));
    const series =
      seriesKeys && seriesKeys.length > 0
        ? seriesKeys.slice(0, 4).map((k) => ({ key: k, label: labelize(k) }))
        : chartType === 'pie'
          ? [{ key: numericCols[0] ?? columns[1] ?? columns[0], label: labelize(numericCols[0] ?? columns[1] ?? columns[0]) }]
          : rec.series.length > 0
            ? rec.series
            : numericCols.slice(0, 3).map((k) => ({ key: k, label: labelize(k) }));

    const chart: Artifact = {
      type: 'chart',
      title: asString(args.title) ?? `${labelize(xKey)} by ${series.map((s) => s.label).join(', ')}`,
      chartType,
      xKey,
      series,
      data: rows.slice(0, 200).map((r) => {
        const out: Record<string, string | number> = {};
        for (const [k, v] of Object.entries(r)) {
          if (v === null) continue;
          out[k] = v;
        }
        return out;
      }),
    };
    return {
      summary: `Built a ${chartType} chart "${chart.title}" with ${rows.length} rows, x=${xKey}, series=[${series.map((s) => s.key).join(', ')}].${chartDigest(chart) ? ` Data digest: ${chartDigest(chart)}.` : ''}`,
      data: chart,
      artifacts: [chart],
    };
  },
};

const buildDashboard: ToolDef = {
  id: 'build_dashboard',
  schema:
    '{"name": "Revenue Overview", "description": "...", "tiles": [{"chartType": "stacked-bar", "dataset": "ds_sales", "measures": [{"col": "revenue", "agg": "sum"}], "groupBy": ["category"], "seriesKey": "channel", "filters": [{"col": "region", "op": "eq", "value": "East"}], "name": "Revenue Mix"}, ...], "filters": [{"col": "region", "op": "eq", "value": "East"}]} - every tile is a full build_chart request (all 19 chart types, calculated measures, trendlines, forecasts); tiles are persisted as charts and composed into a saved dashboard. Apply the user\'s period/scope to EVERY tile with explicit filters (TEXT month columns: {"op":"gte","value":"2024-01"} + {"op":"lte","value":"2024-12"}; date columns: {"op":"contains","value":"2024"}). For trend tiles split by category use groupBy=[time]+seriesKey=category. Legacy fallback: {"table": "ds_sales", "sql": "SELECT ...", "title": "..."}',
  run: async (args) => {
    // Viz-engine path: tiles[] of VizRequests → persisted charts + dashboard.
    if (Array.isArray(args.tiles)) {
      const tileArgs = (args.tiles as unknown[]).filter(
        (t) => t && typeof t === 'object'
      ) as ToolArgs[];
      if (tileArgs.length === 0) {
        throw new Error('build_dashboard "tiles" must contain at least one chart request.');
      }
      if (tileArgs.length > 8) throw new Error('build_dashboard accepts max 8 tiles.');
      const charts: VizChart[] = [];
      const artifacts: Artifact[] = [];
      const tileScopes: string[] = [];
      for (let i = 0; i < tileArgs.length; i++) {
        const tile = tileArgs[i] as ToolArgs;
        const req = extractVizRequest({ ...tile, dataset: tile.dataset ?? args.dataset });
        if (!req) {
          throw new Error(`Tile ${i + 1} needs a "dataset" (or a top-level "dataset" argument).`);
        }
        const exec = await executeViz(req);
        if (exec.artifact.type !== 'chart') continue;
        artifacts.push(exec.artifact);
        const scope = [req.dataset, ...(req.filters ?? []).map((f) => `${f.col} ${f.op} ${String(f.value)}`)].join(', ');
        tileScopes.push(scope);
        const saved = await saveChart({ ...req, name: req.name ?? exec.artifact.title });
        charts.push(saved);
      }
      if (charts.length === 0) throw new Error('No tiles produced a chart.');
      const filters: VizFilter[] = Array.isArray(args.filters)
        ? ((args.filters as unknown[]).filter((f) => f && typeof f === 'object') as VizFilter[])
        : [];
      // Auto-grid: 12-column grid, 6x4 tiles, two per row.
      const tiles: DashboardTile[] = charts.map((c, i) => ({
        chartId: c.id,
        x: (i % 2) * 6,
        y: Math.floor(i / 2) * 4,
        w: 6,
        h: 4,
      }));
      const dashboard = await saveDashboard({
        name: asString(args.name) ?? asString(args.title) ?? 'Dashboard',
        description: asString(args.description) ?? '',
        tiles,
        filters,
        agentId: 'analyst',
      });
      const tileDigests = charts
        .map((c, i) => {
          const art = artifacts[i];
          const digest = art ? chartDigest(art) : '';
          const scope = tileScopes[i] ?? '';
          return `"${c.name}" [${c.chartType}] scope(${scope})${digest ? `: ${digest}` : ''}`;
        })
        .join(' | ');
      const summary =
        `Dashboard "${dashboard.name}" (${dashboard.id}) saved with ${charts.length} tiles: ` +
        tileDigests +
        `. Each tile digest lists its dataset and filters - narrate figures per that scope, use ONLY these numbers, and state the period/scope when you quote a total. Artifacts returned for preview (GET /api/makos/viz/dashboards for the hydrated layout).`;
      return {
        summary,
        data: { dashboardId: dashboard.id, charts: charts.map((c) => ({ id: c.id, name: c.name })), dashboard },
        artifacts,
      };
    }

    // Legacy path: metrics + bar + pie + line from run_query rows.
    const { rows, columns, titleFallback } = await resolveChartData(args);
    if (rows.length === 0) throw new Error('No rows available for a dashboard.');

    const numericCols = columns.filter((c) => rows.some((r) => typeof r[c] === 'number'));
    if (numericCols.length === 0) throw new Error('Dashboard needs at least one numeric column.');
    const textCols = columns.filter((c) => !numericCols.includes(c));
    const artifacts: Artifact[] = [];
    const title = asString(args.title) ?? `Dashboard - ${labelize(titleFallback)}`;

    // Metrics card.
    const metricsItems = [{ label: 'Rows', value: rows.length }];
    for (const col of numericCols.slice(0, 3)) {
      const xs = rows.map((r) => r[col]).filter((v): v is number => typeof v === 'number');
      metricsItems.push({
        label: `Total ${labelize(col)}`,
        value: round(xs.reduce((a, b) => a + b, 0), 2),
      });
      metricsItems.push({ label: `Avg ${labelize(col)}`, value: round(mean(xs), 2) });
    }
    artifacts.push({ type: 'metrics', title, items: metricsItems.slice(0, 8) });

    // Group by first text column → bar chart of the primary numeric.
    const groupCol = textCols[0];
    const valueCol = numericCols[0];
    if (groupCol) {
      const totals = new Map<string, number>();
      for (const row of rows) {
        const key = String(row[groupCol] ?? ' - ');
        const v = row[valueCol];
        totals.set(key, (totals.get(key) ?? 0) + (typeof v === 'number' ? v : 0));
      }
      const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
      artifacts.push({
        type: 'chart',
        title: `${labelize(valueCol)} by ${labelize(groupCol)}`,
        chartType: 'bar',
        xKey: groupCol,
        series: [{ key: valueCol, label: labelize(valueCol) }],
        data: sorted.map(([k, v]) => ({ [groupCol]: k, [valueCol]: round(v, 2) })),
      });

      // Pie of distribution (≤ 8 categories).
      if (totals.size <= 8) {
        artifacts.push({
          type: 'chart',
          title: `${labelize(groupCol)} share`,
          chartType: 'pie',
          xKey: groupCol,
          series: [{ key: 'count', label: 'Count' }],
          data: [...totals.entries()].map(([k]) => ({
            [groupCol]: k,
            count: rows.filter((r) => String(r[groupCol] ?? ' - ') === k).length,
          })),
        });
      }
    }

    // Time series if a temporal column exists.
    const temporal = textCols.find(
      (c) => /(date|month|year|week|day|time)/i.test(c)
    );
    if (temporal) {
      const series = new Map<string, number>();
      for (const row of rows) {
        const key = String(row[temporal] ?? ' - ');
        const v = row[valueCol];
        series.set(key, (series.get(key) ?? 0) + (typeof v === 'number' ? v : 0));
      }
      const ordered = [...series.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 60);
      artifacts.push({
        type: 'chart',
        title: `${labelize(valueCol)} over ${labelize(temporal)}`,
        chartType: 'line',
        xKey: temporal,
        series: [{ key: valueCol, label: labelize(valueCol) }],
        data: ordered.map(([k, v]) => ({ [temporal]: k, [valueCol]: round(v, 2) })),
      });
    }

    return {
      summary: `Dashboard "${title}" with ${artifacts.length} panels (metrics${groupCol ? ', bar by ' + groupCol : ''}${temporal ? ', trend over ' + temporal : ''}).`,
      data: artifacts,
      artifacts,
    };
  },
};

const businessSummary: ToolDef = {
  id: 'business_summary',
  schema: '{"table": "ds_sales", "sql": "SELECT ...", "question": "..."}',
  run: async (args) => {
    const { rows, columns, titleFallback } = await resolveChartData(args);
    const numericCols = columns.filter((c) => rows.some((r) => typeof r[c] === 'number'));
    if (rows.length === 0 || numericCols.length === 0) {
      throw new Error('No numeric data to summarize.');
    }
    const textCols = columns.filter((c) => !numericCols.includes(c));
    const items: { label: string; value: string | number; delta?: string; hint?: string }[] = [
      { label: 'Rows analyzed', value: rows.length },
    ];
    const lines: string[] = [`Business summary of ${titleFallback} (${rows.length} rows):`];
    for (const col of numericCols.slice(0, 4)) {
      const xs = rows.map((r) => r[col]).filter((v): v is number => typeof v === 'number');
      const total = xs.reduce((a, b) => a + b, 0);
      items.push({ label: `Total ${labelize(col)}`, value: round(total, 2) });
      items.push({ label: `Avg ${labelize(col)}`, value: round(mean(xs), 2) });
      lines.push(
        `- ${labelize(col)}: total ${round(total, 2)}, avg ${round(mean(xs), 2)}, range ${round(Math.min(...xs), 2)}–${round(Math.max(...xs), 2)}`
      );
    }
    if (textCols[0]) {
      const counts = new Map<string, number>();
      for (const row of rows) {
        const k = String(row[textCols[0]] ?? ' - ');
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top) {
        items.push({
          label: `Top ${labelize(textCols[0])}`,
          value: top[0],
          hint: `${top[1]} rows`,
        });
        lines.push(`- Top ${labelize(textCols[0])}: ${top[0]} (${top[1]} rows)`);
      }
    }
    const artifact: Artifact = { type: 'metrics', title: `Business summary - ${titleFallback}`, items };
    return { summary: lines.join('\n'), data: items, artifacts: [artifact] };
  },
};

/* ------------------------------ knowledge tools ------------------------------ */

const searchKnowledge: ToolDef = {
  id: 'search_knowledge',
  schema: '{"query": "..."}',
  run: async (args) => {
    const query = asString(args.query);
    if (!query) throw new Error('search_knowledge needs a "query" argument.');
    const results = await search(query, 5);
    const summary =
      results.length === 0
        ? 'No knowledge-base matches.'
        : results.map((r, i) => `[${i + 1}] ${r.docTitle}: ${truncate(r.text, 300)}`).join('\n');
    return { summary, data: results };
  },
};

const scientificReport: ToolDef = {
  id: 'scientific_report',
  schema: '{"topic": "...", "context": "..."}  // context auto-filled from prior steps',
  run: async (args) => {
    const topic = asString(args.topic) ?? 'Data analysis report';
    const context = (asString(args.context) ?? '').slice(0, 3500);
    const parsed = await chatJSON<{ title?: string; sections?: { heading?: string; body?: string }[] }>([
      {
        role: 'system',
        content:
          'You are NOVA, the AI Scientist of the MAKOS platform. Write a rigorous but readable scientific ' +
          'report from the analysis context. Return JSON {"title": string, "sections": [{"heading": string, "body": string}]} ' +
          'with 4-6 sections including Method, Results and Interpretation. Report concrete statistics verbatim.',
      },
      { role: 'user', content: `Topic: ${topic}\n\nAnalysis context:\n${context || '(none)'}` },
    ]);
    const sections = (parsed?.sections ?? [])
      .filter((s) => s?.heading && s?.body)
      .map((s) => ({ heading: String(s.heading), body: String(s.body) }));
    if (sections.length === 0) {
      throw new Error('The report generator produced no sections.');
    }
    const artifact: Artifact = {
      type: 'report',
      title: parsed?.title?.trim() || topic,
      sections,
    };
    const output = [`# ${artifact.title}`, ''].concat(
      sections.flatMap((s) => [`## ${s.heading}`, '', s.body, ''])
    ).join('\n');
    return { summary: truncate(output, 2000), data: artifact, artifacts: [artifact] };
  },
};

/* ------------------------------ registry ------------------------------ */

export const TOOLS: Record<string, ToolDef> = {
  list_datasets: listDatasets,
  inspect_schema: inspectSchema,
  run_query: runQueryTool,
  profile_dataset: profileDataset,
  descriptive_stats: descriptiveStats,
  correlation_matrix: correlationMatrix,
  linear_regression: linearRegression,
  logistic_regression: logisticRegressionTool,
  kmeans_clustering: kmeansClustering,
  hierarchical_clustering: hierarchicalClusteringTool,
  dbscan_clustering: dbscanClusteringTool,
  decision_tree: decisionTreeTool,
  knn_classifier: knnClassifierTool,
  naive_bayes: naiveBayesTool,
  apriori_rules: aprioriRulesTool,
  pca_analysis: pcaAnalysisTool,
  outlier_detection: outlierDetection,
  forecast_trend: forecastTrend,
  hypothesis_testing: hypothesisTestingTool,
  time_series_decomposition: timeSeriesDecompositionTool,
  feature_engineering: featureEngineering,
  build_chart: buildChart,
  build_dashboard: buildDashboard,
  business_summary: businessSummary,
  search_knowledge: searchKnowledge,
  scientific_report: scientificReport,
};

export interface PlannerToolSpec {
  id: string;
  schema: string;
  description: string;
}

export function plannerToolSpecs(agentId: 'analyst' | 'scientist'): PlannerToolSpec[] {
  const agent = getAgent(agentId);
  if (!agent) return [];
  return agent.tools.map((tool) => ({
    id: tool.id,
    schema: TOOLS[tool.id]?.schema ?? '{}',
    description: tool.description,
  }));
}
