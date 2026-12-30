/**
 * MAKOS Viz engine - the query + shape engine behind the Viz Studio and ATLAS.
 *
 * Pipeline: validate dataset (Mercury introspection) → calculated fields
 * (hand-rolled expression evaluator, NO eval) → filters (parameterized SQL
 * WHERE; calculated-column filters deferred to TS) → group + aggregate
 * (SQL with whitelist-validated identifiers, or TS when calculated columns
 * or median are involved) → sort + limit → per-chart shaping → trendline /
 * forecast overlays → chart Artifact.
 *
 * SEMANTICS (binding contract for the frontend + the ATLAS planner):
 *
 * SORT - request.sort.col references an OUTPUT column of the aggregation:
 *   1. a measure output key `${agg}(${col})` (e.g. "sum(revenue)") or the
 *      measure's custom `label`;
 *   2. a groupBy output column: the raw column name (e.g. "category") or its
 *      bucketed alias ("order_date_month" for groupBy "order_date:month");
 *   3. a raw dataset column referenced by exactly one measure ("revenue" →
 *      "sum(revenue)");
 *   4. derived chart keys where applicable ('value','count','size','median',
 *      'total','pct','conversion').
 *   Default: time-like first group column ascending, else first measure desc.
 *
 * TIME BUCKETS - groupBy entries accept "col:bucket" with bucket ∈
 * day|week|month|quarter|year. When a groupBy column (or xKey, when groupBy
 * is absent) holds ISO-looking dates and no explicit bucket is requested, it
 * is AUTO-BUCKETED BY MONTH (substr(col,1,7)) and the artifact title carries
 * the annotation, e.g. "sum(revenue) by order_date (monthly)".
 *
 * CHART ROW SHAPES (artifact.data rows; series[].key lists renderable keys):
 *   bar/line/area/pie/donut/radar/composed/grouped-bar (no seriesKey):
 *     { [groupBy cols...], [measure keys...] }
 *   stacked-bar / grouped-bar with seriesKey (pivoted wide):
 *     { [x col], [one key per distinct series value] } - series = values
 *   heatmap: { x, y, value } flat triplets (matrix cells, zeros filled)
 *   histogram: { bin, count, lo, hi } (Sturges bin count)
 *   boxplot:  { group, min, q1, median, q3, max, whiskerLow, whiskerHigh,
 *               outliers }
 *   waterfall:{ [x], value (delta), base (cumulative before), total
 *               (cumulative after), __type: 'contribution'|'total' }
 *   funnel:   { stage, value, pct (% of first stage), conversion (% of
 *               previous stage) }
 *   gauge/kpi:{ value, target } (target = numeric yKey, else null)
 *   treemap:  { name, size }
 *   scatter:  { x, y } ; bubble: { x, y, size }
 *   trendline: extra series key 'Trend' on existing rows (OLS over x-index;
 *              on pivoted charts it is fit over per-x row totals)
 *   forecast: extra rows appended with the SAME measure key plus
 *              __type: 'forecast' (actual rows get __type: 'actual');
 *              Holt-Winters additive when distinct-x ≥ 2×period (period 12
 *              if ≥24 points, else 7 if ≥14), otherwise OLS linear.
 *
 * SECURITY - every identifier is validated against the introspected column
 * whitelist ([A-Za-z0-9_] only, must exist in the table); all values are
 * bound as positional parameters through $queryRawUnsafe after the Mercury
 * guardSql() read-only check. User text is never concatenated into SQL.
 */
import { db } from '@/lib/db';
import type {
  AggFn,
  Artifact,
  VizCalculated,
  VizChartType,
  VizFilter,
  VizMeasure,
  VizRequest,
} from '@/types/makos';
import { assertDatasetTable, introspectTable, normalizeRow } from '../mercury/schema';
import { guardSql } from '../mercury/engine';
import {
  BUCKET_WORDS,
  boxStats,
  bucketLabel,
  compileCalculated,
  compileExpr,
  detectSeasonalPeriod,
  histogram,
  holtWinters,
  isIsoDateLike,
  linearForecast,
  nextTimeLabel,
  olsFit,
  quantile,
  roundNum,
  type RowEnv,
  type TimeBucket,
} from './builder';

/* ------------------------------ constants ------------------------------ */

export const VIZ_CHART_TYPES: VizChartType[] = [
  'bar', 'stacked-bar', 'grouped-bar', 'line', 'area', 'pie', 'donut',
  'scatter', 'bubble', 'radar', 'composed', 'treemap', 'funnel', 'gauge',
  'waterfall', 'heatmap', 'histogram', 'boxplot', 'kpi',
];

const CHART_TYPE_SET = new Set<string>(VIZ_CHART_TYPES);
const AGG_SET = new Set<string>(['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median']);
const RAW_CAP = 20_000;
const POINT_CAP = 5_000;
const MAX_PIVOT_SERIES = 12;
const MAX_HEATMAP_Y = 20;
const MAX_HEATMAP_X = 60;
const DEFAULT_LIMIT = 500;
const IDENT_RE = /^[A-Za-z0-9_]+$/;
const TIME_LABEL_RE = /^(?:\d{4}|\d{4}-\d{2}|\d{4}-\d{2}-\d{2}|\d{4}-Q[1-4]|\d{4}-W\d{2})$/;
const TRENDABLE = new Set<string>([
  'bar', 'stacked-bar', 'grouped-bar', 'line', 'area', 'composed', 'radar', 'waterfall',
]);
const FORECASTABLE = new Set<string>(['line', 'area', 'composed', 'bar']);

type Cell = string | number | null;
type OutRow = Record<string, string | number>;

export interface VizExecution {
  artifact: Artifact;
  /** The chart's final data rows (identical to artifact.data). */
  rows: OutRow[];
  columns: string[];
  rowCount: number;
  durationMs: number;
  sql: string;
}

export interface VizPreview {
  rows: OutRow[];
  columns: string[];
  rowCount: number;
  durationMs: number;
  sql: string;
}

/* ------------------------------ SQL plumbing ------------------------------ */

/** Quote a whitelist-validated identifier. */
function q(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

/**
 * Parameterized read-only query. The Mercury guardSql() enforces the
 * SELECT-only contract on the statement text; values travel as positional
 * parameters and are never interpolated into the SQL string.
 */
async function runVizSql(sql: string, params: unknown[]): Promise<Record<string, Cell>[]> {
  const guarded = guardSql(sql);
  const raw = (await db.$queryRawUnsafe(guarded, ...params)) as unknown;
  const rows = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  return rows.map((r) => normalizeRow(r));
}

/* ------------------------------ request parsing ------------------------------ */

interface MeasureSpec {
  col: string; // '*' allowed for count
  agg: AggFn;
  key: string; // output key (row key + series label)
  isCalc: boolean;
}

interface GroupSpec {
  col: string;
  bucket: TimeBucket | null;
  out: string; // output key
  isCalc: boolean;
}

interface FilterPlan {
  clauses: string[];
  params: unknown[];
  deferred: VizFilter[]; // filters on calculated columns → applied in TS
}

interface SortSpec {
  key: string | null;
  dir: 'asc' | 'desc';
}

const FILTER_OPS: Record<string, string> = {
  eq: '=',
  neq: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
};

function inList(value: unknown): (string | number)[] {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  const out: (string | number)[] = [];
  for (const v of raw) {
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
    else {
      const s = String(v ?? '').trim();
      if (s) out.push(s);
    }
  }
  return out;
}

function buildFilterPlan(
  filters: VizFilter[] | undefined,
  realCols: Set<string>,
  calcCols: Set<string>
): FilterPlan {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const deferred: VizFilter[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(filters) ? filters.filter((f) => f && typeof f === 'object') : [];
  if (list.length > 10) throw new Error('Too many filters (max 10).');
  for (const f of list) {
    if (typeof f.col !== 'string' || !IDENT_RE.test(f.col)) {
      throw new Error(`Invalid filter column "${String(f.col)}".`);
    }
    if (!realCols.has(f.col) && !calcCols.has(f.col)) {
      throw new Error(`Unknown filter column "${f.col}" - not present in the dataset.`);
    }
    const key = `${f.col}|${String(f.op)}|${JSON.stringify(f.value) ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!(f.op in FILTER_OPS) && f.op !== 'contains' && f.op !== 'in') {
      throw new Error(`Unsupported filter op "${String(f.op)}".`);
    }
    if (calcCols.has(f.col)) {
      deferred.push(f);
      continue;
    }
    if (f.op === 'in') {
      const values = inList(f.value);
      if (values.length === 0) throw new Error(`Filter "in" on ${f.col} needs at least one value.`);
      if (values.length > 50) throw new Error(`Filter "in" on ${f.col} accepts max 50 values.`);
      clauses.push(`${q(f.col)} IN (${values.map(() => '?').join(', ')})`);
      params.push(...values);
    } else if (f.op === 'contains') {
      clauses.push(`${q(f.col)} LIKE ?`);
      params.push(`%${String(f.value ?? '')}%`);
    } else {
      clauses.push(`${q(f.col)} ${FILTER_OPS[f.op]} ?`);
      params.push(typeof f.value === 'number' ? f.value : String(f.value ?? ''));
    }
  }
  return { clauses, params, deferred };
}

function matchesDeferred(row: Record<string, Cell>, f: VizFilter): boolean {
  const raw = row[f.col];
  if (raw === null || raw === undefined) return false;
  const target = f.value;
  if (f.op === 'in') {
    const values = inList(target);
    return values.some((v) => String(raw) === String(v));
  }
  if (f.op === 'contains') {
    return String(raw).toLowerCase().includes(String(target ?? '').toLowerCase());
  }
  const eq =
    typeof raw === 'number' && typeof target === 'number'
      ? raw === target
      : String(raw) === String(target ?? '');
  if (f.op === 'eq') return eq;
  if (f.op === 'neq') return !eq;
  const a = Number(raw);
  const b = Number(target);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  switch (f.op) {
    case 'gt':
      return a > b;
    case 'gte':
      return a >= b;
    case 'lt':
      return a < b;
    case 'lte':
      return a <= b;
    default:
      return false;
  }
}

function normalizeMeasures(
  measures: VizMeasure[] | undefined,
  realCols: Set<string>,
  calcCols: Set<string>
): MeasureSpec[] {
  const list = Array.isArray(measures) ? measures.filter((m) => m && typeof m === 'object') : [];
  if (list.length > 6) throw new Error('Too many measures (max 6).');
  const out: MeasureSpec[] = [];
  const used = new Set<string>();
  for (const m of list) {
    const agg = AGG_SET.has(String(m.agg)) ? (String(m.agg) as AggFn) : null;
    if (!agg) {
      throw new Error(
        `Unsupported aggregation "${String(m.agg)}" - use sum|avg|count|count_distinct|min|max|median.`
      );
    }
    const col = typeof m.col === 'string' ? m.col.trim() : '';
    if (!col) throw new Error('Each measure needs a "col".');
    if (col === '*') {
      if (agg !== 'count' && agg !== 'count_distinct') {
        throw new Error(`Measure col "*" only supports count/count_distinct (got "${agg}").`);
      }
    } else {
      if (!IDENT_RE.test(col)) throw new Error(`Invalid measure column "${col}".`);
      if (!realCols.has(col) && !calcCols.has(col)) {
        throw new Error(`Unknown measure column "${col}" - not present in the dataset.`);
      }
    }
    let key =
      typeof m.label === 'string' && m.label.trim()
        ? m.label.trim().replace(/"/g, '').slice(0, 80)
        : `${agg}(${col})`;
    while (used.has(key)) key = `${key} 2`;
    used.add(key);
    out.push({ col, agg, key, isCalc: calcCols.has(col) });
  }
  if (out.length === 0) out.push({ col: '*', agg: 'count', key: 'count(*)', isCalc: false });
  return out;
}

function aggExprSql(m: MeasureSpec): string {
  const c = m.col === '*' ? null : q(m.col);
  switch (m.agg) {
    case 'sum':
      return `SUM(${c})`;
    case 'avg':
      return `AVG(${c})`;
    case 'count':
      return m.col === '*' ? 'COUNT(*)' : `COUNT(${c})`;
    case 'count_distinct':
      return m.col === '*' ? 'COUNT(*)' : `COUNT(DISTINCT ${c})`;
    case 'min':
      return `MIN(${c})`;
    case 'max':
      return `MAX(${c})`;
    default:
      throw new Error(`Aggregation ${m.agg} cannot run in SQL.`);
  }
}

function bucketExprSql(spec: GroupSpec): string {
  const c = q(spec.col);
  switch (spec.bucket) {
    case 'day':
      return `substr(${c}, 1, 10)`;
    case 'month':
      return `substr(${c}, 1, 7)`;
    case 'year':
      return `substr(${c}, 1, 4)`;
    case 'quarter':
      return `substr(${c}, 1, 4) || '-Q' || ((CAST(substr(${c}, 6, 2) AS INTEGER) - 1) / 3 + 1)`;
    case 'week':
      return `strftime('%Y-W%W', ${c})`;
    default:
      return c;
  }
}

function parseGroupEntry(raw: string): { col: string; bucket: TimeBucket | null } {
  const m = /^([A-Za-z0-9_]+)(?::(day|week|month|quarter|year))?$/.exec(String(raw).trim());
  if (!m) {
    throw new Error(
      `Invalid groupBy entry "${String(raw)}" - use "column" or "column:bucket" (day|week|month|quarter|year).`
    );
  }
  return { col: m[1] as string, bucket: (m[2] as TimeBucket | undefined) ?? null };
}

async function isDateLikeColumn(table: string, col: string): Promise<boolean> {
  if (!IDENT_RE.test(col)) return false;
  const nameHint = /(date|time|month|week|day|year|quarter)/i.test(col);
  const rows = await runVizSql(
    `SELECT ${q(col)} AS v FROM ${q(table)} WHERE ${q(col)} IS NOT NULL LIMIT 3`,
    []
  );
  if (rows.length === 0) return nameHint;
  let iso = 0;
  for (const r of rows) {
    if (typeof r.v === 'string' && isIsoDateLike(r.v)) iso++;
  }
  if (iso === rows.length) return true;
  return nameHint && iso > 0;
}

/* ------------------------------ sorting ------------------------------ */

function compareCells(a: Cell, b: Cell): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function sortOutRows(rows: OutRow[], key: string | null, dir: 'asc' | 'desc'): OutRow[] {
  if (!key) return rows;
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => compareCells(a[key] ?? null, b[key] ?? null) * sign);
}

function resolveSortSpec(
  request: VizRequest,
  groupSpecs: GroupSpec[],
  measures: MeasureSpec[],
  timeLikeFirst: boolean
): SortSpec {
  const s = request.sort;
  if (s && typeof s.col === 'string' && s.col.trim()) {
    const col = s.col.trim();
    const dir = s.dir === 'asc' ? 'asc' : 'desc';
    const mk = measures.find((m) => m.key === col);
    if (mk) return { key: mk.key, dir };
    const parsed = parseGroupEntry(col);
    const normalized = parsed.bucket ? `${parsed.col}_${parsed.bucket}` : parsed.col;
    const g = groupSpecs.find((sp) => sp.out === col || sp.col === col || sp.out === normalized);
    if (g) return { key: g.out, dir };
    const byCol = measures.filter((m) => m.col === col);
    if (byCol.length === 1) return { key: (byCol[0] as MeasureSpec).key, dir };
    return { key: col, dir };
  }
  if (timeLikeFirst && groupSpecs[0]) return { key: groupSpecs[0].out, dir: 'asc' };
  if (measures[0]) return { key: (measures[0] as MeasureSpec).key, dir: 'desc' };
  if (groupSpecs[0]) return { key: groupSpecs[0].out, dir: 'asc' };
  return { key: null, dir: 'asc' };
}

function isTimeLikeValues(values: unknown[]): boolean {
  const vals = values.filter((v) => v !== null && v !== undefined);
  if (vals.length < 2) return false;
  let hits = 0;
  for (const v of vals) {
    if (typeof v === 'string' && TIME_LABEL_RE.test(v)) hits++;
  }
  return hits === vals.length;
}

/* ------------------------------ TS aggregation ------------------------------ */

interface AggState {
  rowCount: number;
  nonNullAny: number;
  sum: number;
  values: number[];
  distinct: Set<string>;
  min: number;
  max: number;
}

function newAggState(): AggState {
  return { rowCount: 0, nonNullAny: 0, sum: 0, values: [], distinct: new Set(), min: Infinity, max: -Infinity };
}

function finalizeAgg(m: MeasureSpec, st: AggState): number {
  switch (m.agg) {
    case 'sum':
      return roundNum(st.sum, 6);
    case 'avg':
      return st.values.length ? roundNum(st.sum / st.values.length, 6) : 0;
    case 'count':
      return m.col === '*' ? st.rowCount : st.nonNullAny;
    case 'count_distinct':
      return st.distinct.size;
    case 'min':
      return st.values.length ? roundNum(st.min, 6) : 0;
    case 'max':
      return st.values.length ? roundNum(st.max, 6) : 0;
    case 'median':
      return roundNum(quantile(st.values, 0.5), 6);
    default:
      return 0;
  }
}

/** Group + aggregate already-fetched raw rows in TypeScript. */
function aggregateInTs(
  rawRows: Record<string, Cell>[],
  groupSpecs: GroupSpec[],
  measures: MeasureSpec[]
): OutRow[] {
  const groups = new Map<string, { vals: Cell[]; states: AggState[] }>();
  for (const row of rawRows) {
    const vals: Cell[] = groupSpecs.map((sp) => {
      const v = row[sp.col] ?? null;
      if (sp.bucket !== null) {
        if (v === null) return null;
        return bucketLabel(String(v), sp.bucket) ?? String(v);
      }
      return v;
    });
    const gk = vals.map((v) => (v === null ? '\u0000' : `${typeof v}:${String(v)}`)).join('\u0001');
    let g = groups.get(gk);
    if (!g) {
      g = { vals, states: measures.map(() => newAggState()) };
      groups.set(gk, g);
    }
    for (const st of g.states) st.rowCount++;
    for (let i = 0; i < measures.length; i++) {
      const m = measures[i] as MeasureSpec;
      const st = g.states[i] as AggState;
      if (m.col === '*') {
        st.nonNullAny++;
        st.distinct.add('1');
        continue;
      }
      const raw = row[m.col] ?? null;
      if (raw === null) continue;
      st.nonNullAny++;
      st.distinct.add(String(raw));
      const num = typeof raw === 'number' ? raw : Number(raw);
      if (Number.isFinite(num)) {
        st.values.push(num);
        st.sum += num;
        if (num < st.min) st.min = num;
        if (num > st.max) st.max = num;
      }
    }
  }
  const out: OutRow[] = [];
  for (const g of groups.values()) {
    const row: OutRow = {};
    groupSpecs.forEach((sp, i) => {
      const v = g.vals[i] ?? null;
      row[sp.out] = v === null ? 0 : v;
    });
    measures.forEach((m, i) => {
      row[m.key] = finalizeAgg(m, g.states[i] as AggState);
    });
    out.push(row);
  }
  return out;
}

/* ------------------------------ shaping helpers ------------------------------ */

function seriesKeyFor(value: string, reserved: Set<string>): string {
  let k = value === '' ? '(blank)' : value;
  if (reserved.has(k)) k = `s_${k}`;
  while (reserved.has(k)) k = `_${k}`;
  reserved.add(k);
  return k;
}

function pivotLongRows(
  longRows: OutRow[],
  xSpec: GroupSpec,
  sSpec: GroupSpec,
  measure: MeasureSpec,
  limit: number
): { rows: OutRow[]; series: { key: string; label: string }[]; isPivot: true } {
  // Long rows: { [xSpec.out]: x, [sSpec.out]: s, [measure.key]: v }
  const bySeries = new Map<string, number>();
  const byX = new Map<string, number>();
  const cells = new Map<string, number>(); // `${x}\u0001${s}` → value
  for (const r of longRows) {
    const x = String(r[xSpec.out] ?? '');
    const s = String(r[sSpec.out] ?? '');
    const v = Number(r[measure.key] ?? 0) || 0;
    bySeries.set(s, (bySeries.get(s) ?? 0) + v);
    byX.set(x, (byX.get(x) ?? 0) + v);
    cells.set(`${x}\u0001${s}`, v);
  }
  // Series values by total desc, capped; overflow merged into "Other".
  const sVals = [...bySeries.entries()].sort((a, b) => b[1] - a[1]);
  const kept = sVals.slice(0, MAX_PIVOT_SERIES);
  const overflow = sVals.slice(MAX_PIVOT_SERIES);
  const seriesDefs: { value: string; total: number }[] = kept.map(([value, total]) => ({ value, total }));
  if (overflow.length > 0) {
    seriesDefs.push({ value: 'Other', total: overflow.reduce((a, [, t]) => a + t, 0) });
  }
  // X order: time-like labels ascending, else total desc.
  const xVals = [...byX.keys()];
  const timeLike = isTimeLikeValues(xVals);
  const xOrder = timeLike
    ? xVals.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    : [...byX.entries()].sort((a, b) => b[1] - a[1]).map(([x]) => x);
  const reserved = new Set<string>([xSpec.out, measure.key, 'Trend', '__type']);
  const series = seriesDefs.map((d) => {
    const key = seriesKeyFor(d.value, reserved);
    return { key, label: d.value };
  });
  const keyOfValue = new Map<string, string>();
  seriesDefs.forEach((d, i) => keyOfValue.set(d.value, (series[i] as { key: string }).key));
  const otherKeys = overflow.map(([v]) => v);
  const rows: OutRow[] = xOrder.slice(0, limit).map((x) => {
    const row: OutRow = { [xSpec.out]: x };
    for (const d of seriesDefs) {
      row[(keyOfValue.get(d.value) as string)] = 0;
    }
    for (const [s, v] of cells) {
      const [xk, sk] = s.split('\u0001');
      if (xk !== x) continue;
      const target =
        keyOfValue.get(sk) ??
        (overflow.length > 0 ? (keyOfValue.get('Other') as string) : undefined);
      if (!target) continue;
      row[target] = (Number(row[target]) || 0) + v;
    }
    void otherKeys;
    return row;
  });
  return { rows, series, isPivot: true };
}

/* ------------------------------ main engine ------------------------------ */

export async function executeViz(request: VizRequest): Promise<VizExecution> {
  const started = Date.now();
  if (!request || typeof request !== 'object') throw new Error('VizRequest body required.');
  const chartType = String(request.chartType ?? '') as VizChartType;
  if (!CHART_TYPE_SET.has(chartType)) {
    throw new Error(
      `Unsupported chartType "${String(request.chartType)}" - supported: ${VIZ_CHART_TYPES.join(', ')}.`
    );
  }
  if (typeof request.dataset !== 'string' || !request.dataset.trim()) {
    throw new Error('VizRequest needs a "dataset" (e.g. "ds_sales").');
  }
  const table = assertDatasetTable(request.dataset.trim().toLowerCase());
  const meta = await introspectTable(table);
  const realCols = new Set(meta.columns.map((c) => c.name));

  // --- calculated fields (compiled in declaration order; chaining allowed) ---
  const calculatedList = Array.isArray(request.calculated)
    ? request.calculated.filter((c) => c && typeof c === 'object')
    : [];
  if (calculatedList.length > 8) throw new Error('Too many calculated fields (max 8).');
  const calcCols = new Set<string>();
  const calcDeps = new Set<string>();
  for (let i = 0; i < calculatedList.length; i++) {
    const c = calculatedList[i] as VizCalculated;
    if (typeof c.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(c.name)) {
      throw new Error(`Invalid calculated column name "${String(c.name)}".`);
    }
    if (realCols.has(c.name)) {
      throw new Error(`Calculated column "${c.name}" collides with a real column.`);
    }
    if (typeof c.expr !== 'string') {
      throw new Error(`Calculated field "${c.name}" needs an "expr" string.`);
    }
    const refs = compileExpr(c.expr).columns;
    for (const ref of refs) {
      if (!realCols.has(ref) && !calcCols.has(ref)) {
        throw new Error(
          `Calculated field "${c.name}" references unknown column "${ref}" (only dataset columns and earlier calculated fields are allowed).`
        );
      }
      if (realCols.has(ref)) calcDeps.add(ref);
    }
    calcCols.add(c.name);
  }
  const compiledCalc = compileCalculated(calculatedList);

  const measures = normalizeMeasures(request.measures, realCols, calcCols);
  const filterPlan = buildFilterPlan(request.filters, realCols, calcCols);

  const limit = Math.max(1, Math.min(5_000, Math.floor(Number(request.limit) || DEFAULT_LIMIT)));
  const forecastPeriods = Math.max(
    0,
    Math.min(24, Math.floor(Number(request.forecastPeriods) || 0))
  );

  // --- group resolution ---
  const groupRaw: string[] = Array.isArray(request.groupBy)
    ? request.groupBy.filter((g) => typeof g === 'string')
    : [];
  const xKeyRaw = typeof request.xKey === 'string' ? request.xKey : '';
  const seriesKeyRaw = typeof request.seriesKey === 'string' ? request.seriesKey : '';

  const mode: 'points' | 'histogram' | 'boxplot' | 'scalar' | 'aggregate' =
    chartType === 'scatter' || chartType === 'bubble'
      ? 'points'
      : chartType === 'histogram'
        ? 'histogram'
        : chartType === 'boxplot'
          ? 'boxplot'
          : chartType === 'gauge' || chartType === 'kpi'
            ? 'scalar'
            : 'aggregate';

  const baseGroupRaw =
    mode === 'aggregate' && groupRaw.length === 0 && xKeyRaw ? [xKeyRaw] : groupRaw.slice(0, 3);

  const dateLikeCache = new Map<string, boolean>();
  const isDateLike = async (col: string): Promise<boolean> => {
    if (!dateLikeCache.has(col)) dateLikeCache.set(col, await isDateLikeColumn(table, col));
    return dateLikeCache.get(col) === true;
  };

  const buildGroupSpecs = async (entries: string[]): Promise<GroupSpec[]> => {
    const specs: GroupSpec[] = [];
    for (const raw of entries) {
      const { col, bucket } = parseGroupEntry(raw);
      const isCalc = calcCols.has(col);
      if (!isCalc && !realCols.has(col)) {
        throw new Error(`Unknown groupBy column "${col}" - not present in the dataset.`);
      }
      let b = bucket;
      if (b && isCalc) {
        throw new Error(`Time buckets are not supported on calculated columns ("${col}").`);
      }
      if (!b && !isCalc && (await isDateLike(col))) b = 'month'; // AUTO-BUCKET (monthly)
      let out = b ? `${col}_${b}` : col;
      if (out !== col && realCols.has(out)) out = `${out}_`;
      specs.push({ col, bucket: b, out, isCalc });
    }
    return specs;
  };

  let sqlLog: string[] = [];
  const trackSql = (sql: string) => {
    sqlLog.push(sql);
  };

  /* Helper: fetch raw rows with real-column filters, computed calc columns,
     deferred filters applied. Used by TS aggregation + raw modes. */
  const fetchRawRows = async (cols: string[]): Promise<Record<string, Cell>[]> => {
    const fetchCols = [...new Set(cols.filter((c) => realCols.has(c)))];
    const deps = [...calcDeps].filter((c) => !fetchCols.includes(c));
    const allCols = [...fetchCols, ...deps];
    if (allCols.length === 0) allCols.push(...realCols);
    const where =
      filterPlan.clauses.length > 0 ? ` WHERE ${filterPlan.clauses.join(' AND ')}` : '';
    const sql = `SELECT ${allCols.map((c) => q(c)).join(', ')} FROM ${q(table)}${where} LIMIT ${RAW_CAP}`;
    trackSql(sql);
    const rows = await runVizSql(sql, filterPlan.params);
    // computed calculated columns (chained)
    for (const c of compiledCalc) {
      for (const row of rows) {
        const v = c.eval(row as RowEnv);
        row[c.name] = v;
      }
    }
    // deferred filters (on calculated columns)
    let out = rows;
    if (filterPlan.deferred.length > 0) {
      out = rows.filter((row) => filterPlan.deferred.every((f) => matchesDeferred(row, f)));
    }
    return out;
  };

  let data: OutRow[] = [];
  let series: { key: string; label: string }[] = [];
  let xKey: string | undefined;
  let title = '';
  let isPivot = false;
  let primaryMeasure = measures[0] as MeasureSpec;
  let timeLikeX = false;

  if (mode === 'points') {
    /* ---------------- scatter / bubble: raw point cloud ---------------- */
    const xCol = parseGroupEntry(xKeyRaw || groupRaw[0] || '').col;
    if (!xCol || !(realCols.has(xCol) || calcCols.has(xCol))) {
      throw new Error(`${chartType} needs an "xKey" numeric column.`);
    }
    const yCol =
      measures[0] && (measures[0] as MeasureSpec).col !== '*'
        ? (measures[0] as MeasureSpec).col
        : parseGroupEntry(String(request.yKey ?? '')).col;
    if (!yCol || !(realCols.has(yCol) || calcCols.has(yCol))) {
      throw new Error(`${chartType} needs a numeric measure (or "yKey") for the y axis.`);
    }
    const sizeCol =
      chartType === 'bubble' && typeof request.sizeKey === 'string'
        ? parseGroupEntry(request.sizeKey).col
        : '';
    if (chartType === 'bubble' && (!sizeCol || !(realCols.has(sizeCol) || calcCols.has(sizeCol)))) {
      throw new Error('bubble needs a numeric "sizeKey" column.');
    }
    const cols = [xCol, yCol, ...(sizeCol ? [sizeCol] : [])];
    const raw = await fetchRawRows(cols);
    const cap = Math.min(POINT_CAP, limit);
    data = [];
    for (const row of raw) {
      const xv = row[xCol];
      const yv = row[yCol];
      if (typeof xv !== 'number' || typeof yv !== 'number') continue;
      const point: OutRow = { x: roundNum(xv, 6), y: roundNum(yv, 6) };
      if (sizeCol) {
        const sv = row[sizeCol];
        point.size = typeof sv === 'number' ? roundNum(sv, 6) : 0;
      }
      data.push(point);
    }
    data.sort((a, b) => (Number(a.x) || 0) - (Number(b.x) || 0));
    data = data.slice(0, cap);
    series = [{ key: 'y', label: yCol }];
    if (sizeCol) series.push({ key: 'size', label: sizeCol });
    xKey = 'x';
    title = `${yCol} vs ${xCol}${sizeCol ? ` (size: ${sizeCol})` : ''} - ${table}`;
  } else if (mode === 'histogram') {
    /* ---------------- histogram: Sturges-rule binning ---------------- */
    const col = parseGroupEntry(groupRaw[0] ?? xKeyRaw ?? '').col;
    const fallback =
      col ||
      (measures[0] && (measures[0] as MeasureSpec).col !== '*' ? (measures[0] as MeasureSpec).col : '');
    if (!fallback || !(realCols.has(fallback) || calcCols.has(fallback))) {
      throw new Error('histogram needs a numeric column (groupBy[0], xKey, or a measure).');
    }
    const raw = await fetchRawRows([fallback]);
    const values = raw
      .map((r) => r[fallback])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const bins = histogram(values);
    data = bins.map((b) => ({ bin: b.bin, count: b.count, lo: b.lo, hi: b.hi }));
    const sortDir = request.sort?.dir === 'asc' ? 'asc' : 'desc';
    if (request.sort && (request.sort.col === 'count' || request.sort.col === 'bin')) {
      data = sortOutRows(data, request.sort.col === 'bin' ? 'bin' : 'count', sortDir);
    }
    series = [{ key: 'count', label: 'count' }];
    xKey = 'bin';
    title = `Distribution of ${fallback} - ${table}`;
  } else if (mode === 'boxplot') {
    /* ---------------- boxplot: five-number summaries per group ---------------- */
    const gSpecs = await buildGroupSpecs(baseGroupRaw.length > 0 ? baseGroupRaw : [xKeyRaw].filter(Boolean));
    const gSpec = gSpecs[0];
    if (!gSpec) throw new Error('boxplot needs a groupBy column (the categorical axis).');
    const valueCol =
      measures[0] && (measures[0] as MeasureSpec).col !== '*'
        ? (measures[0] as MeasureSpec).col
        : parseGroupEntry(String(request.yKey ?? '')).col;
    if (!valueCol || !(realCols.has(valueCol) || calcCols.has(valueCol))) {
      throw new Error('boxplot needs a numeric measure column.');
    }
    const raw = await fetchRawRows([gSpec.col, valueCol]);
    const groups = new Map<string, number[]>();
    for (const row of raw) {
      const rawG = row[gSpec.col];
      if (rawG === null) continue;
      const label = gSpec.bucket ? (bucketLabel(String(rawG), gSpec.bucket) ?? String(rawG)) : String(rawG);
      const v = row[valueCol];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const list = groups.get(label) ?? [];
      list.push(v);
      groups.set(label, list);
    }
    const labels = [...groups.keys()];
    timeLikeX = gSpec.bucket !== null || isTimeLikeValues(labels);
    const ordered = timeLikeX
      ? labels.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      : labels.sort((a, b) => {
          const ma = (groups.get(a) ?? [])[0] ?? 0;
          const mb = (groups.get(b) ?? [])[0] ?? 0;
          return quantile(groups.get(b) ?? [], 0.5) - quantile(groups.get(a) ?? [], 0.5);
        });
    data = ordered.slice(0, limit).map((label) => ({
      group: label,
      ...boxStats(groups.get(label) ?? []),
    }));
    series = [
      { key: 'min', label: 'min' },
      { key: 'q1', label: 'q1' },
      { key: 'median', label: 'median' },
      { key: 'q3', label: 'q3' },
      { key: 'max', label: 'max' },
      { key: 'whiskerLow', label: 'whiskerLow' },
      { key: 'whiskerHigh', label: 'whiskerHigh' },
      { key: 'outliers', label: 'outliers' },
    ];
    xKey = 'group';
    title = `${valueCol} by ${gSpec.out}${gSpec.bucket ? ` (${BUCKET_WORDS[gSpec.bucket]})` : ''} - ${table}`;
  } else if (mode === 'scalar') {
    /* ---------------- gauge / kpi: single aggregate value ---------------- */
    const m = primaryMeasure;
    let value = 0;
    if (m.isCalc || m.agg === 'median') {
      const raw = await fetchRawRows(m.col === '*' ? [] : [m.col]);
      const st = newAggState();
      for (const row of raw) {
        st.rowCount++;
        if (m.col === '*') {
          st.nonNullAny++;
          continue;
        }
        const rawV = row[m.col] ?? null;
        if (rawV === null) continue;
        st.nonNullAny++;
        st.distinct.add(String(rawV));
        const num = typeof rawV === 'number' ? rawV : Number(rawV);
        if (Number.isFinite(num)) {
          st.values.push(num);
          st.sum += num;
          if (num < st.min) st.min = num;
          if (num > st.max) st.max = num;
        }
      }
      value = finalizeAgg(m, st);
    } else {
      const where =
        filterPlan.clauses.length > 0 ? ` WHERE ${filterPlan.clauses.join(' AND ')}` : '';
      const sql = `SELECT ${aggExprSql(m)} AS ${q(m.key)} FROM ${q(table)}${where}`;
      trackSql(sql);
      const rows = await runVizSql(sql, filterPlan.params);
      value = Number(rows[0]?.[m.key] ?? 0) || 0;
    }
    const targetNum = Number(request.yKey);
    const target =
      Number.isFinite(targetNum) && String(request.yKey ?? '').trim() !== ''
        ? targetNum
        : null;
    // Artifact rows are string|number only - target is included when a numeric
    // yKey was supplied (e.g. yKey: "250000"), otherwise omitted.
    data = target === null
      ? [{ value: roundNum(value, 6) }]
      : [{ value: roundNum(value, 6), target }];
    series = [{ key: 'value', label: m.key }];
    xKey = undefined;
    title = `${m.key} - ${table}`;
  } else {
    /* ---------------- aggregate mode (all grouped charts) ---------------- */
    const pivotWanted =
      (chartType === 'stacked-bar' || chartType === 'grouped-bar') &&
      seriesKeyRaw &&
      parseGroupEntry(seriesKeyRaw).col !== parseGroupEntry(baseGroupRaw[0] ?? '').col;
    const heatmapWanted = chartType === 'heatmap';
    const seriesColRaw =
      pivotWanted || heatmapWanted
        ? seriesKeyRaw || (groupRaw.length > 1 ? (groupRaw[1] as string) : '')
        : '';
    if (heatmapWanted && !seriesColRaw) {
      throw new Error('heatmap needs two groupBy columns (e.g. ["region","category"]) or a seriesKey.');
    }
    if ((pivotWanted || heatmapWanted) && seriesColRaw) {
      const parsed = parseGroupEntry(seriesColRaw);
      if (!realCols.has(parsed.col) && !calcCols.has(parsed.col)) {
        throw new Error(`Unknown seriesKey column "${seriesColRaw}".`);
      }
    }

    const groupEntries = [...baseGroupRaw];
    if ((pivotWanted || heatmapWanted) && seriesColRaw && groupEntries.length > 0) {
      groupEntries.push(seriesColRaw);
    }
    const groupSpecs = await buildGroupSpecs(groupEntries);
    const xSpec = groupSpecs[0];
    timeLikeX = xSpec ? xSpec.bucket !== null : false;

    const effectiveMeasures =
      heatmapWanted || pivotWanted || chartType === 'waterfall' || chartType === 'funnel' || chartType === 'treemap'
        ? [primaryMeasure]
        : measures;

    const needsTs =
      groupSpecs.some((g) => g.isCalc) ||
      effectiveMeasures.some((m) => m.isCalc) ||
      filterPlan.deferred.length > 0 ||
      effectiveMeasures.some((m) => m.agg === 'median');

    let longRows: OutRow[] = [];
    if (needsTs) {
      const cols = [
        ...groupSpecs.map((g) => g.col),
        ...effectiveMeasures.map((m) => (m.col === '*' ? '' : m.col)).filter(Boolean),
      ];
      const raw = await fetchRawRows(cols);
      longRows = aggregateInTs(raw, groupSpecs, effectiveMeasures);
    } else {
      const selectParts = groupSpecs.map((sp) => `${bucketExprSql(sp)} AS ${q(sp.out)}`);
      for (const m of effectiveMeasures) selectParts.push(`${aggExprSql(m)} AS ${q(m.key)}`);
      const groupParts = groupSpecs.map(bucketExprSql);
      const where =
        filterPlan.clauses.length > 0 ? ` WHERE ${filterPlan.clauses.join(' AND ')}` : '';
      let sql = `SELECT ${selectParts.join(', ')} FROM ${q(table)}${where}`;
      if (groupParts.length > 0) sql += ` GROUP BY ${groupParts.join(', ')}`;
      const sortSpec = resolveSortSpec(request, groupSpecs, effectiveMeasures, timeLikeX);
      if (sortSpec.key) {
        const dir = sortSpec.dir === 'asc' ? 'ASC' : 'DESC';
        const orderable =
          groupSpecs.some((sp) => sp.out === sortSpec.key) ||
          effectiveMeasures.some((m) => m.key === sortSpec.key);
        if (orderable) sql += ` ORDER BY ${q(sortSpec.key)} ${dir}`;
      }
      const applySqlLimit = !(pivotWanted || heatmapWanted);
      sql += ` LIMIT ${applySqlLimit ? limit : RAW_CAP}`;
      trackSql(sql);
      const fetched = await runVizSql(sql, filterPlan.params);
      longRows = fetched as OutRow[];
    }

    const sortSpec = resolveSortSpec(request, groupSpecs, effectiveMeasures, timeLikeX);
    if (!timeLikeX && xSpec) {
      const vals = longRows.map((r) => r[xSpec.out] ?? null);
      if (isTimeLikeValues(vals)) timeLikeX = true;
    }
    const sorted = timeLikeX && xSpec
      ? sortOutRows(longRows, xSpec.out, 'asc')
      : sortOutRows(longRows, sortSpec.key, sortSpec.dir);

    const measureKeyOf = (m: MeasureSpec) => m.key;

    if (pivotWanted && xSpec && groupSpecs.length > 1) {
      const pivoted = pivotLongRows(
        sorted,
        xSpec,
        groupSpecs[1] as GroupSpec,
        primaryMeasure,
        limit
      );
      data = pivoted.rows;
      series = pivoted.series;
      isPivot = true;
      xKey = xSpec.out;
      primaryMeasure = { ...primaryMeasure };
      title = `${measureKeyOf(primaryMeasure)} by ${xSpec.out} / ${(groupSpecs[1] as GroupSpec).out}`;
    } else if (heatmapWanted && xSpec && groupSpecs.length > 1) {
      const ySpec = groupSpecs[1] as GroupSpec;
      const byY = new Map<string, number>();
      for (const r of sorted) byY.set(String(r[ySpec.out] ?? ''), (byY.get(String(r[ySpec.out] ?? '')) ?? 0) + (Number(r[primaryMeasure.key]) || 0));
      const yVals = [...byY.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_HEATMAP_Y).map(([v]) => v);
      const xVals = [...new Set(sorted.map((r) => String(r[xSpec.out] ?? '')))];
      const xOrder = timeLikeX
        ? xVals.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        : xVals;
      const cellMap = new Map<string, number>();
      for (const r of sorted) {
        cellMap.set(
          `${String(r[xSpec.out] ?? '')}\u0001${String(r[ySpec.out] ?? '')}`,
          Number(r[primaryMeasure.key]) || 0
        );
      }
      data = [];
      for (const x of xOrder.slice(0, MAX_HEATMAP_X)) {
        for (const y of yVals) {
          data.push({ x, y, value: roundNum(cellMap.get(`${x}\u0001${y}`) ?? 0, 6) });
        }
      }
      series = [{ key: 'value', label: measureKeyOf(primaryMeasure) }];
      xKey = 'x';
      title = `${measureKeyOf(primaryMeasure)}: ${xSpec.out} × ${ySpec.out} - ${table}`;
    } else if (chartType === 'waterfall' && xSpec) {
      const rows = timeLikeX ? sorted : sortOutRows(sorted, sortSpec.key, sortSpec.dir);
      let cum = 0;
      const out: OutRow[] = [];
      for (const r of rows.slice(0, limit)) {
        const v = Number(r[primaryMeasure.key]) || 0;
        out.push({
          [xSpec.out]: r[xSpec.out] ?? '',
          value: roundNum(v, 6),
          base: roundNum(cum, 6),
          total: roundNum(cum + v, 6),
          __type: 'contribution',
        });
        cum += v;
      }
      out.push({
        [xSpec.out]: 'Total',
        value: roundNum(cum, 6),
        base: 0,
        total: roundNum(cum, 6),
        __type: 'total',
      });
      data = out;
      series = [
        { key: 'value', label: measureKeyOf(primaryMeasure) },
        { key: 'base', label: 'base' },
        { key: 'total', label: 'total' },
      ];
      xKey = xSpec.out;
      title = `${measureKeyOf(primaryMeasure)} waterfall by ${xSpec.out}`;
    } else if (chartType === 'funnel' && xSpec) {
      const rows = sortOutRows(sorted, primaryMeasure.key, 'desc');
      const first = rows.length > 0 ? Number(rows[0]?.[primaryMeasure.key]) || 0 : 0;
      data = rows.slice(0, limit).map((r, i) => {
        const v = Number(r[primaryMeasure.key]) || 0;
        const prev = i === 0 ? v : Number(rows[i - 1]?.[primaryMeasure.key]) || 0;
        return {
          stage: String(r[xSpec.out] ?? ''),
          value: roundNum(v, 6),
          pct: roundNum(first !== 0 ? (v / first) * 100 : 0, 2),
          conversion: roundNum(prev !== 0 ? (v / prev) * 100 : 0, 2),
        };
      });
      series = [{ key: 'value', label: measureKeyOf(primaryMeasure) }];
      xKey = 'stage';
      title = `${measureKeyOf(primaryMeasure)} funnel by ${xSpec.out}`;
    } else if (chartType === 'treemap' && xSpec) {
      const rows = sortOutRows(sorted, primaryMeasure.key, 'desc');
      data = rows.slice(0, limit).map((r) => ({
        name: String(r[xSpec.out] ?? ''),
        size: roundNum(Number(r[primaryMeasure.key]) || 0, 6),
      }));
      series = [{ key: 'size', label: measureKeyOf(primaryMeasure) }];
      xKey = 'name';
      title = `${measureKeyOf(primaryMeasure)} by ${xSpec.out}`;
    } else {
      data = sorted.slice(0, limit);
      series = effectiveMeasures.map((m) => ({ key: m.key, label: m.key }));
      xKey = xSpec?.out;
      title = effectiveMeasures.map((m) => m.key).join(', ') + (xSpec ? ` by ${xSpec.out}` : '');
    }

    // Bucket annotation in the title (spec: expose auto/explicit bucket).
    if (xSpec?.bucket) {
      title += ` (${BUCKET_WORDS[xSpec.bucket]})`;
    }
    if (groupSpecs.length > 1 && !pivotWanted && !heatmapWanted) {
      title += ` + ${(groupSpecs[1] as GroupSpec).out}`;
    }
  }

  /* ---------------- trendline overlay ---------------- */
  let trendFit: { at: (i: number) => number } | null = null;
  if (request.trendline === true && TRENDABLE.has(chartType) && xKey && data.length >= 2) {
    const numericSeriesKey =
      !isPivot && series.length > 0 ? (series[0] as { key: string }).key : null;
    const ys = data.map((row) => {
      if (numericSeriesKey) return Number(row[numericSeriesKey]) || 0;
      // pivoted charts: trend over the per-x total across series keys
      let total = 0;
      for (const s of series) {
        const v = row[s.key];
        if (typeof v === 'number') total += v;
      }
      return total;
    });
    if (ys.every((v) => Number.isFinite(v))) {
      try {
        const fit = olsFit(ys);
        trendFit = fit;
        data = data.map((row, i) => ({ ...row, Trend: roundNum(fit.at(i), 4) }));
        series = [...series, { key: 'Trend', label: 'Trend' }];
      } catch {
        // zero-variance x - skip trendline silently
      }
    }
  }

  /* ---------------- forecast overlay ---------------- */
  if (
    forecastPeriods > 0 &&
    FORECASTABLE.has(chartType) &&
    xKey &&
    !isPivot &&
    data.length >= 3 &&
    series.length >= 1
  ) {
    const mk = (series[0] as { key: string }).key;
    const ys = data.map((row) => Number(row[mk]));
    if (ys.every((v) => Number.isFinite(v))) {
      const labels = data.map((row) => String(row[xKey as string] ?? ''));
      if (isTimeLikeValues(labels)) {
        const period = detectSeasonalPeriod(data.length);
        const fc = holtWinters(ys, period, forecastPeriods) ?? linearForecast(ys, forecastPeriods);
        const lastLabel = labels[labels.length - 1] as string;
        const n = data.length;
        const marked: OutRow[] = data.map((row) => ({ ...row, __type: 'actual' }));
        for (let j = 1; j <= forecastPeriods; j++) {
          const row: OutRow = {
            [xKey as string]: nextTimeLabel(lastLabel, j),
            [mk]: roundNum(fc[j - 1] as number, 4),
            __type: 'forecast',
          };
          if (trendFit) row['Trend'] = roundNum(trendFit.at(n + j - 1), 4);
          marked.push(row);
        }
        data = marked;
      }
    }
  }

  /* ---------------- artifact ---------------- */
  if (request.name && request.name.trim()) title = request.name.trim();

  const artifact: Artifact = {
    type: 'chart',
    title,
    chartType,
    ...(xKey ? { xKey } : {}),
    series,
    data,
  };

  const columns: string[] = [];
  if (xKey) columns.push(xKey);
  for (const s of series) {
    if (!columns.includes(s.key)) columns.push(s.key);
  }
  for (const row of data) {
    for (const k of Object.keys(row)) {
      if (!columns.includes(k)) columns.push(k);
    }
  }

  const durationMs = Date.now() - started;
  return {
    artifact,
    rows: data,
    columns,
    rowCount: data.length,
    durationMs,
    sql: sqlLog.join(' | '),
  };
}

/** Build the chart Artifact for a VizRequest (the heart of the engine). */
export async function buildViz(request: VizRequest): Promise<Artifact> {
  const exec = await executeViz(request);
  return exec.artifact;
}

/** Underlying aggregated rows + columns (studio data grid + export). */
export async function previewData(request: VizRequest): Promise<VizPreview> {
  const exec = await executeViz(request);
  return {
    rows: exec.rows,
    columns: exec.columns,
    rowCount: exec.rowCount,
    durationMs: exec.durationMs,
    sql: exec.sql,
  };
}
