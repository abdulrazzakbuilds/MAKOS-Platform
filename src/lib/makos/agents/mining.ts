/**
 * MAKOS Agents layer - the complete data-mining algorithm library.
 * Pure TypeScript implementations, no LLM, no external packages. Every
 * algorithm loads rows through the guarded Mercury data plane (read-only
 * SELECT, row cap 8000) and returns a structured result usable both for
 * artifact rendering and LLM synthesis.
 *
 * Contents:
 *   descriptiveStats, correlationMatrix (Pearson + Spearman + p approx),
 *   linearRegression (multiple OLS, normal equations, Gauss-Jordan),
 *   logisticRegression (gradient descent + ROC AUC), kmeansAnalysis
 *   (k-means++ + silhouette), hierarchicalClustering (Ward + dendrogram),
 *   dbscanAnalysis, decisionTreeCART (Gini + importances), knnClassifier,
 *   gaussianNaiveBayes, aprioriRules, pcaAnalysis (Jacobi eigen),
 *   outlierAnalysis (z / IQR / LOF), forecastAnalysis (linear / Holt-Winters /
 *   moving average), hypothesisTesting (t / Welch / ANOVA / chi-square),
 *   timeSeriesDecomposition (classical additive).
 */
import type { Artifact } from '@/types/makos';
import { runQuery } from '../mercury/engine';
import { assertDatasetTable } from '../mercury/schema';

/* ------------------------------ shared shapes ------------------------------ */

export type Row = Record<string, string | number | null>;

export interface MiningMetric {
  label: string;
  value: string | number;
  hint?: string;
}

export interface MiningChart {
  chartType:
    | 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'radar' | 'composed'
    | 'stacked-bar' | 'grouped-bar' | 'donut' | 'bubble' | 'treemap' | 'funnel'
    | 'gauge' | 'waterfall' | 'heatmap' | 'histogram' | 'boxplot' | 'kpi';
  xKey?: string;
  series: { key: string; label: string }[];
  data: Record<string, string | number>[];
}

export interface MiningResult {
  summary: string; // compact human-readable view, feeds LLM synthesis
  data?: unknown; // full structured result for downstream stages
  columns?: string[];
  rows?: Row[]; // table-shaped rows for table artifacts
  chart?: MiningChart; // primary chart
  charts?: MiningChart[]; // supplementary charts
  metrics?: MiningMetric[];
  model?: {
    algorithm: string;
    params: Record<string, unknown>;
    metrics: Record<string, number | string>;
  };
}

export interface TableData {
  table: string;
  columns: string[];
  rows: Row[];
}

const ROW_CAP = 8000;

export async function loadTable(table: string, cap = ROW_CAP): Promise<TableData> {
  const name = assertDatasetTable(String(table));
  const result = await runQuery(`SELECT * FROM "${name}" LIMIT ${cap}`, { log: false });
  return { table: name, columns: result.columns, rows: result.rows };
}

export function numericColumns(data: TableData): string[] {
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

export function textColumns(data: TableData, minDistinct = 2, maxDistinct = 12): string[] {
  return data.columns.filter((col) => {
    const distinct = new Set<string>();
    let nulls = 0;
    for (const row of data.rows) {
      const v = row[col];
      if (v === null) {
        nulls++;
        continue;
      }
      if (typeof v === 'number') return false; // numeric column
      distinct.add(String(v));
    }
    return distinct.size >= minDistinct && distinct.size <= maxDistinct && nulls < data.rows.length;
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

function round(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function fmtP(p: number): string {
  if (p < 0.0001) return '<0.0001';
  return String(round(p, 4));
}

function labelize(key: string): string {
  return key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Deterministic RNG (reproducible splits / sampling). */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ------------------------------ statistics core ------------------------------ */

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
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

export function median(xs: number[]): number {
  return quantile(xs, 0.5);
}

export function sampleStd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((acc, x) => acc + (x - m) ** 2, 0) / (xs.length - 1));
}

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
  return (Math.sqrt(n * (n - 1)) / (n - 2)) * (m3 / m2 ** 1.5);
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

function rankArray(xs: number[]): number[] {
  const idx = xs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(xs.length).fill(0);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
    const avg = (i + j) / 2 + 1; // 1-based average rank for ties
    for (let k = i; k <= j; k++) ranks[idx[k].i] = avg;
    i = j + 1;
  }
  return ranks;
}

/** Spearman rank correlation with tie handling. */
export function spearman(xs: number[], ys: number[]): number {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  return pearson(rankArray(xs), rankArray(ys));
}

/* ------------------------------ special functions ------------------------------ */

/** Abramowitz & Stegun 7.1.26 error-function approximation (|err| < 1.5e-7). */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

/** Standard normal CDF via erf. */
export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** Two-sided p-value under the standard normal. */
export function normalTwoSidedP(z: number): number {
  return 2 * (1 - normalCdf(Math.abs(z)));
}

function logGamma(x: number): number {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/** Continued fraction for the regularized incomplete beta (Numerical Recipes). */
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
function betai(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const lnBeta = logGamma(a + b) - logGamma(a) - logGamma(b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) + lnBeta);
  if (x < (a + 1) / (a + b + 2)) return (front * betacf(a, b, x)) / a;
  return 1 - (front * betacf(b, a, 1 - x)) / b;
}

/** Two-sided p-value for a Student-t statistic with df degrees of freedom. */
export function tTwoSidedP(t: number, df: number): number {
  if (df <= 0 || !Number.isFinite(t)) return 1;
  const x = df / (df + t * t);
  return betai(df / 2, 0.5, x);
}

/** Upper-tail p-value P(F >= f) for the F distribution. */
export function fSurvival(f: number, d1: number, d2: number): number {
  if (f <= 0 || d1 <= 0 || d2 <= 0) return 1;
  const x = d2 / (d2 + d1 * f);
  return betai(d2 / 2, d1 / 2, x);
}

/** Upper-tail p-value P(X >= x) for the chi-square distribution. */
export function chiSquareSurvival(x: number, df: number): number {
  if (x <= 0 || df <= 0) return 1;
  // P(X >= x) = Q(df/2, x/2) - regularized upper incomplete gamma.
  return upperGammaQ(df / 2, x / 2);
}

function upperGammaQ(a: number, x: number): number {
  if (x < 0 || a <= 0) return 1;
  if (x === 0) return 1;
  if (x < a + 1) {
    // Series for P, then Q = 1 - P.
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n < 500; n++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
    }
    const p = sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
    return Math.max(0, Math.min(1, 1 - p));
  }
  // Continued fraction for Q directly.
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  return Math.max(0, Math.min(1, q));
}

/* ------------------------------ linear algebra ------------------------------ */

/** Solve A·x = b by Gauss-Jordan elimination with partial pivoting. */
export function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  if (n === 0 || b.length !== n) throw new Error('Malformed linear system.');
  const m = A.map((row, i) => [...row, b[i]]); // augmented matrix
  for (let col = 0; col < n; col++) {
    // Pivot selection.
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) {
      throw new Error('Singular normal-equation matrix - predictors are collinear.');
    }
    if (pivot !== col) {
      const tmp = m[pivot];
      m[pivot] = m[col];
      m[col] = tmp;
    }
    const div = m[col][col];
    for (let c = col; c <= n; c++) m[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = m[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  return m.map((row) => row[n]);
}

/** Invert a square matrix via Gauss-Jordan (small matrices only). */
function invertMatrix(A: number[][]): number[][] {
  const n = A.length;
  const m = A.map((row, i) => {
    const aug = [...row];
    for (let j = 0; j < n; j++) aug.push(i === j ? 1 : 0);
    return aug;
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) throw new Error('Matrix is singular.');
    if (pivot !== col) {
      const tmp = m[pivot];
      m[pivot] = m[col];
      m[col] = tmp;
    }
    const div = m[col][col];
    for (let c = col; c < 2 * n; c++) m[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = m[r][col];
      if (factor === 0) continue;
      for (let c = col; c < 2 * n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  return m.map((row) => row.slice(n));
}

/* ============================== 1. descriptive stats ============================== */

export async function descriptiveStats(
  table: string,
  opts: { columns?: string[] } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  let numeric = numericColumns(data);
  if (opts.columns && opts.columns.length > 0) {
    const available = new Set(numeric);
    const missing = opts.columns.filter((c) => !available.has(c));
    numeric = opts.columns.filter((c) => available.has(c));
    if (missing.length > 0) {
      throw new Error(
        `Columns not numeric/found: ${missing.join(', ')} (numeric: ${[...available].join(', ') || 'none'})`
      );
    }
  }
  if (numeric.length === 0) throw new Error('No numeric columns in this dataset.');

  const stats = numeric.map((col) => {
    const xs = columnValues(data, col);
    const q1 = quantile(xs, 0.25);
    const q3 = quantile(xs, 0.75);
    // Mode: most frequent rounded value (only when it repeats).
    const counts = new Map<number, number>();
    for (const v of xs) counts.set(v, (counts.get(v) ?? 0) + 1);
    let mode: number | null = null;
    let bestCount = 1;
    for (const [v, c] of counts) if (c > bestCount) { bestCount = c; mode = v; }
    return {
      column: col,
      count: xs.length,
      mean: round(mean(xs), 4),
      median: round(median(xs), 4),
      mode: mode === null ? ' - ' : round(mode, 4),
      min: round(Math.min(...xs), 4),
      max: round(Math.max(...xs), 4),
      std: round(sampleStd(xs), 4),
      q1: round(q1, 4),
      q3: round(q3, 4),
      iqr: round(q3 - q1, 4),
      skewness: round(skewness(xs), 4),
    };
  });

  return {
    summary: `Descriptive statistics for ${data.table} (${data.rows.length} rows):\n${stats
      .map(
        (s) =>
          `${s.column}: n=${s.count}, mean=${s.mean}, median=${s.median}, mode=${s.mode}, std=${s.std}, ` +
          `min=${s.min}, max=${s.max}, q1=${s.q1}, q3=${s.q3}, IQR=${s.iqr}, skew=${s.skewness}`
      )
      .join('\n')}`,
    data: stats,
    columns: Object.keys(stats[0]),
    rows: stats,
  };
}

/* ============================== 2. correlation matrix ============================== */

export async function correlationMatrix(
  table: string,
  opts: { columns?: string[]; method?: 'pearson' | 'spearman' } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const allNumeric = numericColumns(data);
  const cols =
    opts.columns && opts.columns.length >= 2
      ? opts.columns.filter((c) => allNumeric.includes(c))
      : allNumeric;
  if (cols.length < 2) throw new Error('Correlation needs at least two numeric columns.');

  const series = cols.map((c) => columnValues(data, c));
  const n = Math.min(...series.map((s) => s.length));
  const method = opts.method === 'spearman' ? spearman : pearson;

  // Pairwise detail rows.
  const pairRows: Row[] = [];
  for (let i = 0; i < cols.length; i++) {
    for (let j = i + 1; j < cols.length; j++) {
      const xs = series[i].slice(0, n);
      const ys = series[j].slice(0, n);
      const r = method(xs, ys);
      const rho = i === j ? r : spearman(xs, ys);
      const t = Math.abs(r) < 1 ? (r * Math.sqrt((n - 2) / (1 - r * r))) : Infinity;
      const p = Number.isFinite(t) ? tTwoSidedP(t, n - 2) : 0;
      pairRows.push({
        variable_a: cols[i],
        variable_b: cols[j],
        pearson: round(r, 3),
        spearman: round(rho, 3),
        n,
        t_stat: Number.isFinite(t) ? round(t, 3) : '∞',
        p_value: fmtP(p),
        significance: p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : 'ns',
      });
    }
  }
  pairRows.sort((a, b) => Math.abs(Number(b.pearson)) - Math.abs(Number(a.pearson)));

  // Matrix (Pearson) as a table.
  const matrixRows: Row[] = cols.map((rowCol, i) => {
    const row: Row = { variable: rowCol };
    for (let j = 0; j < cols.length; j++) {
      row[cols[j]] = round(method(series[i].slice(0, n), series[j].slice(0, n)), 3);
    }
    return row;
  });

  const top = pairRows.slice(0, 8).map((r) => ({
    pair: `${r.variable_a} / ${r.variable_b}`,
    pearson: Number(r.pearson),
  }));
  const chart: MiningChart = {
    chartType: 'bar',
    xKey: 'pair',
    series: [{ key: 'pearson', label: 'Pearson r' }],
    data: top,
  };

  const strongest = pairRows[0];
  return {
    summary:
      `Correlation analysis on ${data.table} (n=${n}, ${cols.length} numeric columns). ` +
      `Strongest pair: ${strongest.variable_a} vs ${strongest.variable_b}: ` +
      `Pearson r=${strongest.pearson} (p=${strongest.p_value}${strongest.significance === 'ns' ? '' : ` ${strongest.significance}`}), ` +
      `Spearman rho=${strongest.spearman}. Pairs:\n${pairRows
        .map(
          (r) =>
            `${r.variable_a} vs ${r.variable_b}: r=${r.pearson}, rho=${r.spearman}, p=${r.p_value} (${r.significance})`
        )
        .join('\n')}`,
    data: { pairs: pairRows, matrix: matrixRows, n },
    columns: Object.keys(pairRows[0]),
    rows: pairRows,
    chart,
    metrics: [
      { label: 'Variables', value: cols.length },
      { label: 'Pairs', value: pairRows.length },
      { label: 'Strongest |r|', value: Math.abs(Number(strongest.pearson)), hint: `${strongest.variable_a} / ${strongest.variable_b}` },
      {
        label: 'Significant pairs (p<0.05)',
        value: pairRows.filter((r) => r.significance !== 'ns').length,
      },
    ],
  };
}

/* ============================== 3. linear regression ============================== */

export async function linearRegression(
  table: string,
  opts: { y?: string; x?: string; predictors?: string[] } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const numeric = numericColumns(data);
  const yCol = opts.y;
  if (!yCol || !numeric.includes(yCol)) {
    throw new Error(`"y" must be a numeric column. Numeric columns: ${numeric.join(', ') || 'none'}.`);
  }
  let predictors: string[] = [];
  if (opts.predictors && opts.predictors.length >= 1) {
    predictors = opts.predictors.filter((c) => numeric.includes(c) && c !== yCol);
  } else if (opts.x) {
    predictors = [opts.x].filter((c) => numeric.includes(c) && c !== yCol);
  } else {
    predictors = numeric.filter((c) => c !== yCol).slice(0, 3);
  }
  if (predictors.length === 0) {
    throw new Error('No usable predictor columns (numeric, different from y).');
  }

  // Complete rows only.
  const obs = data.rows
    .map((r) => ({ y: r[yCol], xs: predictors.map((p) => r[p]) }))
    .filter((o) => typeof o.y === 'number' && o.xs.every((v) => typeof v === 'number'))
    .map((o) => ({ y: o.y as number, xs: o.xs as number[] }));
  const n = obs.length;
  const p = predictors.length;
  if (n < p + 2) throw new Error(`Need at least ${p + 2} complete rows for ${p} predictor(s); found ${n}.`);

  // Normal equations: (X'X) beta = X'y with intercept column.
  const X: number[][] = obs.map((o) => [1, ...o.xs]);
  const xtx = Array.from({ length: p + 1 }, (_, i) =>
    Array.from({ length: p + 1 }, (_, j) => X.reduce((acc, row) => acc + row[i] * row[j], 0))
  );
  const xty = Array.from({ length: p + 1 }, (_, i) =>
    X.reduce((acc, row, r) => acc + row[i] * obs[r].y, 0)
  );
  const beta = solveLinearSystem(xtx, xty);
  const xtxInv = invertMatrix(xtx);

  const yHat = X.map((row) => row.reduce((acc, v, i) => acc + v * beta[i], 0));
  const yMean = mean(obs.map((o) => o.y));
  let sse = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    sse += (obs[i].y - yHat[i]) ** 2;
    sst += (obs[i].y - yMean) ** 2;
  }
  const r2 = sst > 0 ? 1 - sse / sst : 0;
  const adjR2 = n - p - 1 > 0 ? 1 - ((1 - r2) * (n - 1)) / (n - p - 1) : r2;
  const rmse = Math.sqrt(sse / n);
  const fStat = r2 < 1 && p > 0 ? (r2 / p) / ((1 - r2) / (n - p - 1)) : 0;
  const fP = fStat > 0 ? fSurvival(fStat, p, n - p - 1) : 1;
  const sigma2 = n - p - 1 > 0 ? sse / (n - p - 1) : 0;

  const coefRows: Row[] = beta.map((b, i) => {
    const se = Math.sqrt(Math.max(0, sigma2 * xtxInv[i][i]));
    const t = se > 0 ? b / se : 0;
    return {
      term: i === 0 ? '(intercept)' : predictors[i - 1],
      coefficient: round(b, 5),
      std_error: round(se, 5),
      t_stat: round(t, 3),
      p_value: tTwoSidedP(t, n - p - 1) < 0.0001 ? '<0.0001' : round(tTwoSidedP(t, n - p - 1), 4),
    };
  });

  // Chart: single predictor → scatter with fit; multiple → observed vs predicted.
  let chart: MiningChart;
  if (p === 1) {
    const pts = obs
      .map((o) => ({ x: o.xs[0], y: o.y }))
      .sort((a, b) => a.x - b.x)
      .slice(0, 400);
    chart = {
      chartType: 'scatter',
      xKey: 'x',
      series: [
        { key: 'y', label: yCol },
        { key: 'fit', label: 'Fitted' },
      ],
      data: pts.map((pt) => ({
        x: round(pt.x, 4),
        y: round(pt.y, 4),
        fit: round(beta[0] + beta[1] * pt.x, 4),
      })),
    };
  } else {
    const pts = obs.slice(0, 300);
    chart = {
      chartType: 'scatter',
      xKey: 'idx',
      series: [
        { key: 'observed', label: yCol },
        { key: 'predicted', label: 'Predicted' },
      ],
      data: pts.map((o, i) => ({
        idx: i + 1,
        observed: round(o.y, 4),
        predicted: round(yHat[i], 4),
      })),
    };
  }

  const equation =
    `${yCol} = ${round(beta[0], 4)}` +
    predictors.map((c, i) => ` ${beta[i + 1] >= 0 ? '+' : '−'} ${round(Math.abs(beta[i + 1]), 4)}·${c}`).join('');

  return {
    summary:
      `Multiple OLS regression on ${data.table}: ${equation}. n=${n}, predictors=${p} ` +
      `[${predictors.join(', ')}]. R²=${round(r2, 4)}, adjusted R²=${round(adjR2, 4)}, ` +
      `F=${round(fStat, 3)} (p=${fmtP(fP)}), RMSE=${round(rmse, 4)}. Coefficients: ` +
      coefRows.map((r) => `${r.term}=${r.coefficient} (t=${r.t_stat}, p=${r.p_value})`).join('; ') + '.',
    data: { coefficients: beta, predictors, r2, adjR2, fStat, fP, rmse, n, equation },
    columns: Object.keys(coefRows[0]),
    rows: coefRows,
    chart,
    metrics: [
      { label: 'R²', value: round(r2, 4), hint: 'Variance explained' },
      { label: 'Adjusted R²', value: round(adjR2, 4), hint: `Penalizes ${p} predictor(s)` },
      { label: 'F statistic', value: round(fStat, 3), hint: `p=${fmtP(fP)}` },
      { label: 'RMSE', value: round(rmse, 4) },
      { label: 'Observations', value: n },
    ],
    model: {
      algorithm: 'Multiple OLS regression',
      params: { y: yCol, predictors },
      metrics: { r2: round(r2, 4), adjR2: round(adjR2, 4), rmse: round(rmse, 4), f: round(fStat, 3), n },
    },
  };
}

/* ============================== 4. logistic regression ============================== */

interface ClassificationMetrics {
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  confusion: number[][];
  perClass: { cls: string; support: number; precision: number; recall: number; f1: number }[];
  rocAuc?: number;
}

function classificationReport(
  actual: string[],
  predicted: string[],
  classes: string[]
): ClassificationMetrics {
  const k = classes.length;
  const idx = new Map(classes.map((c, i) => [c, i]));
  const confusion = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < actual.length; i++) {
    confusion[idx.get(actual[i]) ?? 0][idx.get(predicted[i]) ?? 0]++;
  }
  const perClass = classes.map((cls, c) => {
    const tp = confusion[c][c];
    const fp = confusion.reduce((acc, row, r) => acc + (r === c ? 0 : row[c]), 0);
    const fn = confusion[c].reduce((acc, v, j) => acc + (j === c ? 0 : v), 0);
    const support = confusion[c].reduce((a, b) => a + b, 0);
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return { cls, support, precision, recall, f1 };
  });
  const total = actual.length;
  const correct = confusion.reduce((acc, row, r) => acc + row[r], 0);
  const macro = perClass.reduce(
    (acc, c) => ({ p: acc.p + c.precision, r: acc.r + c.recall, f: acc.f + c.f1 }),
    { p: 0, r: 0, f: 0 }
  );
  return {
    accuracy: total > 0 ? correct / total : 0,
    precision: k > 0 ? macro.p / k : 0,
    recall: k > 0 ? macro.r / k : 0,
    f1: k > 0 ? macro.f / k : 0,
    confusion,
    perClass,
  };
}

/** ROC AUC via the rank (Mann-Whitney) statistic; binary scores in [0,1]. */
function rocAucBinary(scores: number[], labels: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  const all = scores.map((s, i) => ({ s, y: labels[i] })).sort((a, b) => a.s - b.s);
  const ranks = new Array<number>(all.length).fill(0);
  let i = 0;
  while (i < all.length) {
    let j = i;
    while (j + 1 < all.length && all[j + 1].s === all[i].s) j++;
    const avg = (i + j) / 2 + 1;
    for (let t = i; t <= j; t++) ranks[t] = avg;
    i = j + 1;
  }
  let rankSumPos = 0;
  all.forEach((item, idx) => {
    if (item.y === 1) rankSumPos += ranks[idx];
  });
  return (rankSumPos - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

export async function logisticRegression(
  table: string,
  opts: {
    target?: string;
    features?: string[];
    learningRate?: number;
    iterations?: number;
    positiveClass?: string;
  } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const targetCol = opts.target;
  if (!targetCol || !data.columns.includes(targetCol)) {
    throw new Error(`logistic_regression needs a valid "target" column (got "${targetCol ?? ''}").`);
  }
  // Binary target: numeric 0/1 column or categorical with exactly 2 classes.
  const targetValues = data.rows.map((r) => r[targetCol]).filter((v) => v !== null);
  const distinct = [...new Set(targetValues.map(String))];
  let encode: (v: string | number | null) => number;
  let positiveLabel: string;
  if (distinct.length === 2) {
    const [a, b] = distinct;
    const desired = opts.positiveClass && distinct.includes(opts.positiveClass) ? opts.positiveClass : b;
    positiveLabel = desired;
    encode = (v) => (String(v) === desired ? 1 : 0);
  } else if (
    distinct.length > 0 &&
    targetValues.every((v) => typeof v === 'number' && (v === 0 || v === 1))
  ) {
    positiveLabel = '1';
    encode = (v) => (v === 1 ? 1 : 0);
  } else {
    throw new Error(
      `Target "${targetCol}" must be binary (two classes or 0/1). Found ${distinct.length} distinct values.`
    );
  }

  const numeric = numericColumns(data).filter((c) => c !== targetCol);
  const features = (opts.features && opts.features.length > 0
    ? opts.features.filter((c) => numeric.includes(c))
    : numeric
  ).slice(0, 8);
  if (features.length === 0) throw new Error('No numeric feature columns available.');

  const rows = data.rows.filter(
    (r) => r[targetCol] !== null && features.every((f) => typeof r[f] === 'number')
  );
  if (rows.length < 10) throw new Error(`Need ≥10 complete rows; found ${rows.length}.`);

  // 80/20 deterministic split.
  const rng = seededRandom(rows.length * 31 + features.length * 7 + 17);
  const shuffled = [...rows];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const cut = Math.max(1, Math.floor(shuffled.length * 0.8));
  const train = shuffled.slice(0, cut);
  const test = shuffled.slice(cut);

  // Standardize features on train statistics.
  const mus = features.map((f) => mean(train.map((r) => r[f] as number)));
  const sds = features.map((f) => sampleStd(train.map((r) => r[f] as number)) || 1);
  const zRow = (r: Row) => features.map((f, i) => ((r[f] as number) - mus[i]) / sds[i]);

  const lr = Math.min(1, Math.max(0.001, opts.learningRate ?? 0.1));
  const iterations = Math.min(2000, Math.max(50, Math.floor(opts.iterations ?? 500)));
  const w = new Array<number>(features.length + 1).fill(0); // [intercept, ...weights]
  const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-500, Math.min(500, z))));

  for (let iter = 0; iter < iterations; iter++) {
    const grad = new Array<number>(w.length).fill(0);
    for (const r of train) {
      const zs = zRow(r);
      const z = w[0] + zs.reduce((acc, v, i) => acc + v * w[i + 1], 0);
      const err = sigmoid(z) - encode(r[targetCol]);
      grad[0] += err;
      for (let i = 0; i < zs.length; i++) grad[i + 1] += err * zs[i];
    }
    for (let i = 0; i < w.length; i++) w[i] -= (lr * grad[i]) / train.length;
  }

  const predict = (r: Row) => sigmoid(w[0] + zRow(r).reduce((acc, v, i) => acc + v * w[i + 1], 0));

  // Test metrics.
  const yTest = test.map((r) => encode(r[targetCol]));
  const pTest = test.map(predict);
  const yHat = pTest.map((p) => (p >= 0.5 ? 1 : 0));
  const tp = yTest.reduce((acc, y, i) => acc + (y === 1 && yHat[i] === 1 ? 1 : 0), 0);
  const fp = yTest.reduce((acc, y, i) => acc + (y === 0 && yHat[i] === 1 ? 1 : 0), 0);
  const tn = yTest.reduce((acc, y, i) => acc + (y === 0 && yHat[i] === 0 ? 1 : 0), 0);
  const fn = yTest.reduce((acc, y, i) => acc + (y === 1 && yHat[i] === 0 ? 1 : 0), 0);
  const accuracy = test.length ? (tp + tn) / test.length : 0;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const auc = rocAucBinary(pTest, yTest);

  // Back-transform standardized weights to original feature scale.
  const coefs = features.map((f, i) => ({ feature: f, coefficient: round(w[i + 1] / sds[i], 5) }));
  const intercept = round(w[0] - features.reduce((acc, f, i) => acc + (w[i + 1] * mus[i]) / sds[i], 0), 5);

  // ROC curve points.
  const thresholds = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0];
  const rocPoints = thresholds.map((th) => {
    const tpR = yTest.reduce((acc, y, i) => acc + (y === 1 && pTest[i] >= th ? 1 : 0), 0);
    const fpR = yTest.reduce((acc, y, i) => acc + (y === 0 && pTest[i] >= th ? 1 : 0), 0);
    const tnR = yTest.reduce((acc, y, i) => acc + (y === 0 && pTest[i] < th ? 1 : 0), 0);
    const fnR = yTest.reduce((acc, y, i) => acc + (y === 1 && pTest[i] < th ? 1 : 0), 0);
    return {
      fpr: round(fpR / Math.max(1, fpR + tnR), 4),
      tpr: round(tpR / Math.max(1, tpR + fnR), 4),
    };
  });
  rocPoints.push({ fpr: 0, tpr: 0 });

  const confusionRows: Row[] = [
    { outcome: `Actual ${positiveLabel}`, predicted_positive: tp, predicted_negative: fn },
    { outcome: 'Actual negative', predicted_positive: fp, predicted_negative: tn },
  ];

  return {
    summary:
      `Logistic regression (gradient descent, ${iterations} iterations, lr=${lr}) on ${data.table}: ` +
      `target=${targetCol} (positive="${positiveLabel}"), features=[${features.join(', ')}]. ` +
      `Test (20% holdout, n=${test.length}): accuracy=${round(accuracy, 4)}, precision=${round(precision, 4)}, ` +
      `recall=${round(recall, 4)}, F1=${round(f1, 4)}, ROC AUC=${round(auc, 4)}. ` +
      `Confusion TP=${tp} FP=${fp} TN=${tn} FN=${fn}. ` +
      `Log-odds = ${intercept}` + coefs.map((c) => ` ${c.coefficient >= 0 ? '+' : '−'}${Math.abs(c.coefficient)}·${c.feature}`).join('') + '.',
    data: {
      intercept,
      coefficients: coefs,
      accuracy,
      precision,
      recall,
      f1,
      auc,
      confusion: { tp, fp, tn, fn },
      trainSize: train.length,
      testSize: test.length,
    },
    columns: ['outcome', 'predicted_positive', 'predicted_negative'],
    rows: confusionRows,
    chart: {
      chartType: 'line',
      xKey: 'fpr',
      series: [{ key: 'tpr', label: 'True positive rate' }],
      data: rocPoints,
    },
    metrics: [
      { label: 'Accuracy', value: round(accuracy, 4), hint: `Test n=${test.length}` },
      { label: 'Precision', value: round(precision, 4) },
      { label: 'Recall', value: round(recall, 4) },
      { label: 'F1', value: round(f1, 4) },
      { label: 'ROC AUC', value: round(auc, 4), hint: auc > 0.8 ? 'Strong separation' : auc > 0.6 ? 'Fair' : 'Weak' },
      { label: 'Positive class', value: positiveLabel },
    ],
    model: {
      algorithm: 'Logistic regression (GD)',
      params: { target: targetCol, features, iterations, learningRate: lr, positiveClass: positiveLabel },
      metrics: { accuracy: round(accuracy, 4), precision: round(precision, 4), recall: round(recall, 4), f1: round(f1, 4), rocAuc: round(auc, 4) },
    },
  };
}

/* ============================== 5. k-means clustering ============================== */

function distance2(a: number[], b: number[]): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += (a[i] - b[i]) ** 2;
  return d;
}

interface KmeansOutcome {
  assignments: number[];
  centroids: number[][];
  sizes: number[];
  inertia: number;
  iterations: number;
}

/** k-means++ initialization + Lloyd iterations. */
export function kmeans(points: number[][], k: number, maxIterations: number): KmeansOutcome {
  const n = points.length;
  if (n === 0) throw new Error('No numeric points to cluster.');
  if (k < 2) throw new Error('k must be at least 2.');
  if (n < k) throw new Error(`Only ${n} points available - cannot form ${k} clusters.`);
  const dims = points[0].length;
  const rng = seededRandom(points.reduce((acc, p) => acc + Math.round(Math.abs(p[0] ?? 0) * 100) + 7, 11));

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

/** Mean silhouette score with sampling for large n. */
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

export async function kmeansAnalysis(
  table: string,
  opts: { columns?: string[]; k?: number; iterations?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const numeric = numericColumns(data);
  const dims = (opts.columns && opts.columns.length > 0
    ? opts.columns.filter((c) => numeric.includes(c))
    : numeric.slice(0, 2)
  ).slice(0, 6);
  if (dims.length < 1) throw new Error('kmeans needs at least one numeric column.');
  const k = Math.max(2, Math.min(8, Math.floor(opts.k ?? 3)));
  const iterations = Math.max(1, Math.min(100, Math.floor(opts.iterations ?? 20)));

  const points = data.rows
    .map((r) => dims.map((c) => r[c]))
    .filter((p) => p.every((v): v is number => typeof v === 'number'));
  if (points.length < k) {
    throw new Error(`Only ${points.length} complete numeric rows - cannot form ${k} clusters.`);
  }

  const result = kmeans(points, k, iterations);
  const sil = silhouetteScore(points, result.assignments, k);

  const clusterRows: Row[] = result.centroids.map((centroid, c) => {
    const row: Row = { cluster: `C${c + 1}`, size: result.sizes[c] };
    dims.forEach((d, i) => {
      row[`${d}_centroid`] = round(centroid[i], 3);
    });
    return row;
  });

  const xDim = dims[0];
  const yDim = dims[1] ?? dims[0];
  const series = result.centroids.map((_, c) => ({ key: `c${c}`, label: `Cluster ${c + 1}` }));
  const chartData = points.slice(0, 400).map((p, i) => {
    const row: Record<string, string | number> = { x: round(p[0], 4), y: round(dims.length > 1 ? p[1] : p[0], 4) };
    row[`c${result.assignments[i]}`] = row.y;
    return row;
  });

  const centroidText = result.centroids
    .map((c, i) => `C${i + 1}(${result.sizes[i]} pts): ${dims.map((d, j) => `${d}=${round(c[j], 2)}`).join(', ')}`)
    .join(' | ');

  return {
    summary:
      `k-means++ (k=${k}, ${result.iterations} iters) on [${dims.join(', ')}] over ${points.length} points of ${data.table}. ` +
      `Inertia=${round(result.inertia, 2)}, silhouette=${round(sil, 4)} ` +
      `(${sil > 0.5 ? 'strong' : sil > 0.25 ? 'reasonable' : 'weak'} structure). Centroids → ${centroidText}.`,
    data: { ...result, silhouette: round(sil, 4), dims, points: points.slice(0, 400) },
    columns: Object.keys(clusterRows[0]),
    rows: clusterRows,
    chart: {
      chartType: 'scatter',
      xKey: 'x',
      series: series.length > 1 ? series : [{ key: 'y', label: yDim }],
      data: chartData,
    },
    metrics: [
      { label: 'Clusters', value: k },
      { label: 'Points', value: points.length },
      { label: 'Inertia', value: round(result.inertia, 2), hint: 'Within-cluster Σd²' },
      { label: 'Silhouette', value: round(sil, 4), hint: sil > 0.5 ? 'Strong structure' : sil > 0.25 ? 'Reasonable structure' : 'Weak structure' },
      { label: 'Iterations', value: result.iterations },
    ],
    model: {
      algorithm: 'k-means++',
      params: { k, columns: dims, iterations },
      metrics: { inertia: round(result.inertia, 2), silhouette: round(sil, 4), points: points.length },
    },
  };
}

/* ============================== 6. hierarchical clustering ============================== */

export async function hierarchicalClustering(
  table: string,
  opts: { columns?: string[]; k?: number; maxPoints?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const numeric = numericColumns(data);
  const dims = (opts.columns && opts.columns.length > 0
    ? opts.columns.filter((c) => numeric.includes(c))
    : numeric.slice(0, 2)
  ).slice(0, 4);
  if (dims.length < 1) throw new Error('hierarchical_clustering needs at least one numeric column.');

  let points = data.rows
    .map((r) => dims.map((c) => r[c]))
    .filter((p) => p.every((v): v is number => typeof v === 'number'));
  const cap = Math.max(50, Math.min(600, Math.floor(opts.maxPoints ?? 600)));
  let sampled = false;
  if (points.length > cap) {
    const rng = seededRandom(points.length);
    points = points.filter(() => rng() < cap / points.length).slice(0, cap);
    sampled = true;
  }
  const n = points.length;
  if (n < 3) throw new Error(`Need at least 3 points for hierarchical clustering; found ${n}.`);
  const k = Math.max(2, Math.min(10, Math.floor(opts.k ?? Math.max(2, Math.round(Math.sqrt(n / 2))))));

  // Agglomerative Ward linkage, single pass with union-find membership tracking.
  const centroids = points.map((p) => p.slice());
  const sizes = new Array<number>(n).fill(1);
  const active = new Array<boolean>(n).fill(true);
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  // Squared Ward distance between clusters a and b.
  const ward2 = (a: number, b: number) =>
    ((sizes[a] * sizes[b]) / (sizes[a] + sizes[b])) * distance2(centroids[a], centroids[b]);
  const dist: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(Infinity));

  interface Merge {
    step: number;
    clusterA: string;
    clusterB: string;
    height: number;
    size: number;
  }
  const merges: Merge[] = [];
  let remaining = n;

  while (remaining > k) {
    // Find the closest active pair (Ward criterion).
    let bestA = -1;
    let bestB = -1;
    let bestD = Infinity;
    for (let a = 0; a < n; a++) {
      if (!active[a]) continue;
      for (let b = a + 1; b < n; b++) {
        if (!active[b]) continue;
        let d = dist[a][b];
        if (!Number.isFinite(d)) {
          d = ward2(a, b);
          dist[a][b] = d;
          dist[b][a] = d;
        }
        if (d < bestD) {
          bestD = d;
          bestA = a;
          bestB = b;
        }
      }
    }
    if (bestA < 0) break;
    // Merge bestB into bestA (weighted centroid, membership union).
    const na = sizes[bestA];
    const nb = sizes[bestB];
    centroids[bestA] = centroids[bestA].map(
      (v, i) => (v * na + centroids[bestB][i] * nb) / (na + nb)
    );
    sizes[bestA] = na + nb;
    active[bestB] = false;
    parent[bestB] = bestA;
    for (let c = 0; c < n; c++) {
      dist[bestA][c] = Infinity;
      dist[c][bestA] = Infinity;
    }
    merges.push({
      step: merges.length + 1,
      clusterA: `L${bestA}`,
      clusterB: `L${bestB}`,
      height: round(Math.sqrt(bestD), 4),
      size: sizes[bestA],
    });
    remaining--;
  }

  // Map each point to a surviving root, then label roots 0..k-1.
  const rootLabel = new Map<number, number>();
  const assign = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!rootLabel.has(root)) rootLabel.set(root, rootLabel.size);
    assign[i] = rootLabel.get(root)!;
  }
  const clusterCount = rootLabel.size;
  const sizesFinal = new Array<number>(clusterCount).fill(0);
  const sums = Array.from({ length: clusterCount }, () => new Array<number>(dims.length).fill(0));
  for (let i = 0; i < n; i++) {
    sizesFinal[assign[i]]++;
    for (let d = 0; d < dims.length; d++) sums[assign[i]][d] += points[i][d] ?? 0;
  }
  const centroidsFinal = sums.map((s, c) => s.map((v) => v / Math.max(1, sizesFinal[c])));

  const clusterRows: Row[] = centroidsFinal.map((centroid, c) => {
    const row: Row = { cluster: `H${c + 1}`, size: sizesFinal[c] };
    dims.forEach((d, i) => {
      row[`${d}_mean`] = round(centroid[i], 3);
    });
    return row;
  });
  const sil = silhouetteScore(points, assign, clusterCount);

  const series = Array.from({ length: clusterCount }, (_, c) => ({
    key: `h${c}`,
    label: `Cluster ${c + 1}`,
  }));
  const chartData = points.slice(0, 400).map((p, i) => {
    const row: Record<string, string | number> = {
      x: round(p[0], 4),
      y: round(dims.length > 1 ? p[1] : p[0], 4),
    };
    row[`h${assign[i]}`] = row.y;
    return row;
  });
  const dendroChart: MiningChart = {
    chartType: 'line',
    xKey: 'step',
    series: [{ key: 'height', label: 'Merge height' }],
    data: merges.map((m) => ({ step: m.step, height: m.height })),
  };

  const heights = merges.map((m) => m.height);
  const biggestGap = merges.reduce(
    (acc, m, i) => {
      const prev = i > 0 ? heights[i - 1] : 0;
      const gap = m.height - prev;
      return gap > acc.gap ? { gap, after: i } : acc;
    },
    { gap: -1, after: 0 }
  );

  return {
    summary:
      `Agglomerative hierarchical clustering (Ward linkage) on ${data.table} over [${dims.join(', ')}], ` +
      `n=${n}${sampled ? ` (sampled from ${data.rows.length} rows - dendrogram cap ${cap})` : ''}. ` +
      `Cut at k=${clusterCount}: sizes ${sizesFinal.join('/')}, silhouette=${round(sil, 4)}. ` +
      `Dendrogram recorded ${merges.length} merges; largest merge-height jump ` +
      `${round(biggestGap.gap, 3)} after merge ${biggestGap.after + 1} ` +
      `(natural-cut suggestion: ${biggestGap.after + 2} clusters). Cluster means → ` +
      clusterRows.map((r) => `${r.cluster}: ${dims.map((d) => `${d}=${r[`${d}_mean`]}`).join(', ')}`).join(' | ') + '.',
    data: {
      merges,
      cut: { k: clusterCount, sizes: sizesFinal, silhouette: round(sil, 4) },
      sampled,
      dims,
    },
    columns: Object.keys(clusterRows[0]),
    rows: clusterRows,
    chart: {
      chartType: 'scatter',
      xKey: 'x',
      series,
      data: chartData,
    },
    charts: [dendroChart],
    metrics: [
      { label: 'Method', value: 'Ward (agglomerative)' },
      { label: 'Points', value: n, hint: sampled ? `sampled from ${data.rows.length}` : undefined },
      { label: 'Clusters (cut)', value: clusterCount },
      { label: 'Silhouette', value: round(sil, 4) },
      { label: 'Merges', value: merges.length },
    ],
    model: {
      algorithm: 'Hierarchical (Ward)',
      params: { k: clusterCount, columns: dims, linkage: 'ward', points: n },
      metrics: { silhouette: round(sil, 4), merges: merges.length },
    },
  };
}

/* ============================== 7. DBSCAN ============================== */

export async function dbscanAnalysis(
  table: string,
  opts: { columns?: string[]; eps?: number; minPts?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const numeric = numericColumns(data);
  const dims = (opts.columns && opts.columns.length > 0
    ? opts.columns.filter((c) => numeric.includes(c))
    : numeric.slice(0, 2)
  ).slice(0, 4);
  if (dims.length < 1) throw new Error('DBSCAN needs at least one numeric column.');

  const points = data.rows
    .map((r) => dims.map((c) => r[c]))
    .filter((p) => p.every((v): v is number => typeof v === 'number'));
  if (points.length < 5) throw new Error(`Need at least 5 points for DBSCAN; found ${points.length}.`);
  const minPts = Math.max(2, Math.min(50, Math.floor(opts.minPts ?? 4)));

  let eps = opts.eps;
  let epsEstimated = false;
  if (eps === undefined || !Number.isFinite(eps) || eps <= 0) {
    // Heuristic: median k-distance (k = minPts) across all points.
    const kdists: number[] = points.map((p) => {
      const ds = points
        .map((q) => Math.sqrt(distance2(p, q)))
        .sort((a, b) => a - b);
      return ds[Math.min(minPts, ds.length - 1)];
    });
    eps = median(kdists);
    epsEstimated = true;
  }

  const n = points.length;
  const labels = new Array<number>(n).fill(-2); // -2 unvisited, -1 noise, ≥0 cluster id
  const neighborsOf = (i: number) => {
    const out: number[] = [];
    for (let j = 0; j < n; j++) {
      if (Math.sqrt(distance2(points[i], points[j])) <= eps!) out.push(j);
    }
    return out;
  };
  let cluster = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] !== -2) continue;
    const neighbors = neighborsOf(i);
    if (neighbors.length < minPts) {
      labels[i] = -1; // noise (may be claimed later)
      continue;
    }
    labels[i] = cluster;
    // Seed set expansion.
    const queue = [...neighbors];
    for (let q = 0; q < queue.length; q++) {
      const j = queue[q];
      if (labels[j] === -1) labels[j] = cluster; // noise becomes border point
      if (labels[j] !== -2) continue;
      labels[j] = cluster;
      const nbrs = neighborsOf(j);
      if (nbrs.length >= minPts) queue.push(...nbrs);
    }
    cluster++;
  }

  const noiseCount = labels.filter((l) => l === -1).length;
  const clusterSizes = new Array<number>(Math.max(0, cluster)).fill(0);
  for (const l of labels) if (l >= 0) clusterSizes[l]++;

  const clusterRows: Row[] = clusterSizes
    .map((size, c) => ({ cluster: `DB-${c + 1}`, size, share: round((size / n) * 100, 1) }))
    .filter((r) => r.size > 0)
    .sort((a, b) => b.size - a.size);

  // Chart: first two dims, one series per cluster + noise.
  const series: { key: string; label: string }[] = [];
  for (let c = 0; c < cluster; c++) series.push({ key: `db${c}`, label: `Cluster ${c + 1}` });
  series.push({ key: 'noise', label: 'Noise' });
  const chartData = points.slice(0, 500).map((p, i) => {
    const row: Record<string, string | number> = {
      x: round(p[0], 4),
      y: round(dims.length > 1 ? p[1] : p[0], 4),
    };
    const key = labels[i] >= 0 ? `db${labels[i]}` : 'noise';
    row[key] = row.y;
    return row;
  });

  const sizesText = clusterRows.map((r) => `${r.cluster}: ${r.size}`).join(', ');

  return {
    summary:
      `DBSCAN on ${data.table} over [${dims.join(', ')}] with ${n} points: eps=${round(eps!, 4)}${epsEstimated ? ' (estimated from median k-distance)' : ''}, ` +
      `minPts=${minPts}. Found ${clusterRows.length} clusters (${sizesText}) and ${noiseCount} noise points ` +
      `(${round((noiseCount / n) * 100, 1)}%). ${noiseCount > 0.3 * n ? 'High noise share - consider a larger eps.' : 'Density structure is recoverable at this radius.'}`,
    data: { labels: labels.slice(0, 800), eps: round(eps!, 4), minPts, clusterCount: clusterRows.length, noiseCount, dims },
    columns: ['cluster', 'size', 'share'],
    rows: clusterRows,
    chart: {
      chartType: 'scatter',
      xKey: 'x',
      series,
      data: chartData,
    },
    metrics: [
      { label: 'Clusters', value: clusterRows.length },
      { label: 'Noise points', value: noiseCount, hint: `${round((noiseCount / n) * 100, 1)}% of ${n}` },
      { label: 'eps', value: round(eps!, 4), hint: epsEstimated ? 'auto-estimated' : 'user-set' },
      { label: 'minPts', value: minPts },
      { label: 'Largest cluster', value: clusterRows[0]?.size ?? 0 },
    ],
  };
}

/* ============================== 8. decision tree (CART) ============================== */

interface TreeNode {
  id: number;
  kind: 'internal' | 'leaf';
  depth: number;
  samples: number;
  feature?: string;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
  class?: string;
  probabilities?: Record<string, number>;
  gini?: number;
}

function gini(counts: number[]): number {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  return 1 - counts.reduce((acc, c) => acc + (c / total) ** 2, 0);
}

function buildTree(
  rows: number[],
  X: number[][],
  y: number[],
  classes: string[],
  features: string[],
  depth: number,
  maxDepth: number,
  minLeaf: number,
  importances: number[],
  nodeCounter: { id: number }
): TreeNode {
  const classCounts = classes.map((_c, ci) => rows.filter((r) => y[r] === ci).length);
  const probs: Record<string, number> = {};
  classes.forEach((c, i) => {
    probs[c] = rows.length > 0 ? round(classCounts[i] / rows.length, 4) : 0;
  });
  const majority = classes[classCounts.indexOf(Math.max(...classCounts))];
  const nodeGini = gini(classCounts);

  if (depth >= maxDepth || rows.length < 2 * minLeaf || nodeGini === 0) {
    return { id: nodeCounter.id++, kind: 'leaf', depth, samples: rows.length, class: majority, probabilities: probs, gini: round(nodeGini, 4) };
  }

  // Best split: feature + threshold minimizing weighted Gini.
  let best: { feature: number; threshold: number; gain: number; leftRows: number[]; rightRows: number[] } | null = null;
  for (let f = 0; f < features.length; f++) {
    const values = [...new Set(rows.map((r) => X[r][f]))].sort((a, b) => a - b);
    for (let v = 0; v < values.length - 1; v++) {
      const threshold = (values[v] + values[v + 1]) / 2;
      const leftRows: number[] = [];
      const rightRows: number[] = [];
      for (const r of rows) (X[r][f] <= threshold ? leftRows : rightRows).push(r);
      if (leftRows.length < minLeaf || rightRows.length < minLeaf) continue;
      const leftCounts = classes.map((_c, ci) => leftRows.filter((r) => y[r] === ci).length);
      const rightCounts = classes.map((_c, ci) => rightRows.filter((r) => y[r] === ci).length);
      const weighted =
        (leftRows.length / rows.length) * gini(leftCounts) +
        (rightRows.length / rows.length) * gini(rightCounts);
      const gain = nodeGini - weighted;
      if (gain > 1e-10 && (!best || gain > best.gain)) {
        best = { feature: f, threshold, gain, leftRows, rightRows };
      }
    }
  }
  if (!best) {
    return { id: nodeCounter.id++, kind: 'leaf', depth, samples: rows.length, class: majority, probabilities: probs, gini: round(nodeGini, 4) };
  }

  // Weighted impurity decrease → feature importance.
  importances[best.feature] += (rows.length / X.length) * best.gain;

  const left = buildTree(best.leftRows, X, y, classes, features, depth + 1, maxDepth, minLeaf, importances, nodeCounter);
  const right = buildTree(best.rightRows, X, y, classes, features, depth + 1, maxDepth, minLeaf, importances, nodeCounter);
  return {
    id: nodeCounter.id++,
    kind: 'internal',
    depth,
    samples: rows.length,
    feature: features[best.feature],
    threshold: round(best.threshold, 4),
    gini: round(nodeGini, 4),
    left,
    right,
  };
}

function treePredict(node: TreeNode, x: Record<string, number>): string {
  let cur = node;
  while (cur.kind === 'internal') {
    const v = x[cur.feature ?? ''] ?? 0;
    cur = v <= (cur.threshold ?? 0) ? (cur.left as TreeNode) : (cur.right as TreeNode);
  }
  return cur.class ?? '';
}

function treeDepth(node: TreeNode): number {
  if (node.kind === 'leaf') return node.depth;
  return Math.max(treeDepth(node.left as TreeNode), treeDepth(node.right as TreeNode));
}
function treeLeaves(node: TreeNode): TreeNode[] {
  if (node.kind === 'leaf') return [node];
  return [...treeLeaves(node.left as TreeNode), ...treeLeaves(node.right as TreeNode)];
}

export async function decisionTreeCART(
  table: string,
  opts: { target?: string; features?: string[]; maxDepth?: number; minSamplesLeaf?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const targetCol = opts.target;
  if (!targetCol || !data.columns.includes(targetCol)) {
    throw new Error(`decision_tree needs a valid "target" column (got "${targetCol ?? ''}").`);
  }
  const targetValues = data.rows.map((r) => r[targetCol]).filter((v) => v !== null);
  const classes = [...new Set(targetValues.map(String))];
  if (classes.length < 2) throw new Error(`Target "${targetCol}" needs ≥2 classes; found ${classes.length}.`);
  if (classes.length > 12) throw new Error(`Target "${targetCol}" has ${classes.length} classes - too many for a classification tree.`);

  const numeric = numericColumns(data).filter((c) => c !== targetCol);
  const features = (opts.features && opts.features.length > 0
    ? opts.features.filter((c) => numeric.includes(c))
    : numeric
  ).slice(0, 8);
  if (features.length === 0) throw new Error('No numeric feature columns available.');

  const rows = data.rows.filter(
    (r) => r[targetCol] !== null && features.every((f) => typeof r[f] === 'number')
  );
  if (rows.length < 10) throw new Error(`Need ≥10 complete rows; found ${rows.length}.`);

  const maxDepth = Math.max(1, Math.min(10, Math.floor(opts.maxDepth ?? 4)));
  const minLeaf = Math.max(1, Math.min(20, Math.floor(opts.minSamplesLeaf ?? 5)));

  // 80/20 split (deterministic).
  const rng = seededRandom(rows.length * 13 + features.length * 3 + 5);
  const order = rows.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const cut = Math.max(1, Math.floor(order.length * 0.8));
  const trainIdx = order.slice(0, cut);
  const testIdx = order.slice(cut);

  const X = rows.map((r) => features.map((f) => r[f] as number));
  const y = rows.map((r) => classes.indexOf(String(r[targetCol])));

  const importances = new Array<number>(features.length).fill(0);
  const counter = { id: 1 };
  const tree = buildTree(
    trainIdx, X, y, classes, features, 0, maxDepth, minLeaf, importances, counter
  );

  // Test metrics.
  const actual = testIdx.map((i) => classes[y[i]]);
  const xTest = testIdx.map((i) => {
    const rec: Record<string, number> = {};
    features.forEach((f, j) => {
      rec[f] = X[i][j];
    });
    return rec;
  });
  const predicted = xTest.map((x) => treePredict(tree, x));
  const report = classificationReport(actual, predicted, classes);
  const trainPred = trainIdx.map((i) =>
    treePredict(tree, Object.fromEntries(features.map((f, j) => [f, X[i][j]])))
  );
  const trainAcc =
    trainPred.reduce((acc, p, i) => acc + (p === classes[y[trainIdx[i]]] ? 1 : 0), 0) / Math.max(1, trainIdx.length);

  const totalImp = importances.reduce((a, b) => a + b, 0) || 1;
  const impRows: Row[] = features
    .map((f, i) => ({ feature: f, importance: round(importances[i] / totalImp, 4) }))
    .filter((r) => r.importance > 0)
    .sort((a, b) => b.importance - a.importance);

  const confusionRows: Row[] = report.confusion.map((row, i) => {
    const rec: Row = { actual: classes[i] };
    classes.forEach((c, j) => {
      rec[`pred_${c}`] = row[j];
    });
    return rec;
  });

  // Compact tree text description.
  const describe = (node: TreeNode, indent: string, lines: string[]): void => {
    if (node.kind === 'leaf') {
      const probs = Object.values(node.probabilities ?? {}).join('/');
      lines.push(`${indent}→ ${node.class} (n=${node.samples}, p=${probs})`);
      return;
    }
    lines.push(`${indent}${node.feature} ≤ ${node.threshold} (n=${node.samples})`);
    describe(node.left as TreeNode, `${indent}  `, lines);
    lines.push(`${indent}${node.feature} > ${node.threshold}`);
    describe(node.right as TreeNode, `${indent}  `, lines);
  };
  const treeLines: string[] = [];
  describe(tree, '', treeLines);

  const leaves = treeLeaves(tree);
  return {
    summary:
      `CART decision tree (Gini) on ${data.table}: target=${targetCol} (${classes.length} classes), ` +
      `features=[${features.join(', ')}], maxDepth=${maxDepth}, minSamplesLeaf=${minLeaf}. ` +
      `Tree depth=${treeDepth(tree)}, leaves=${leaves.length}. Test accuracy=${round(report.accuracy, 4)} ` +
      `(train ${round(trainAcc, 4)}), macro F1=${round(report.f1, 4)}. ` +
      `Feature importances: ${impRows.map((r) => `${r.feature}=${r.importance}`).join(', ')}. ` +
      `Tree:\n${treeLines.join('\n')}`,
    data: {
      tree,
      treeText: treeLines,
      importances: impRows,
      classes,
      test: report,
      trainAccuracy: round(trainAcc, 4),
    },
    columns: ['feature', 'importance'],
    rows: impRows.length > 0 ? impRows : [{ feature: '(none)', importance: 0 }],
    chart: impRows.length > 0
      ? {
          chartType: 'bar',
          xKey: 'feature',
          series: [{ key: 'importance', label: 'Importance' }],
          data: impRows.map((r) => ({ feature: String(r.feature), importance: Number(r.importance) })),
        }
      : undefined,
    charts: [
      {
        chartType: 'heatmap',
        xKey: 'actual',
        series: classes.map((c) => ({ key: `pred_${c}`, label: `pred ${c}` })),
        data: confusionRows.map((r) => {
          const out: Record<string, string | number> = { actual: String(r.actual) };
          classes.forEach((c) => {
            out[`pred_${c}`] = Number(r[`pred_${c}`] ?? 0);
          });
          return out;
        }),
      },
    ],
    metrics: [
      { label: 'Test accuracy', value: round(report.accuracy, 4), hint: `n=${testIdx.length}` },
      { label: 'Macro F1', value: round(report.f1, 4) },
      { label: 'Macro precision', value: round(report.precision, 4) },
      { label: 'Macro recall', value: round(report.recall, 4) },
      { label: 'Train accuracy', value: round(trainAcc, 4), hint: 'overfit gap check' },
      { label: 'Depth / leaves', value: `${treeDepth(tree)} / ${leaves.length}` },
      ...(impRows[0] ? [{ label: 'Top feature', value: String(impRows[0].feature), hint: `importance ${impRows[0].importance}` }] : []),
    ],
    model: {
      algorithm: 'Decision tree (CART, Gini)',
      params: { target: targetCol, features, maxDepth, minSamplesLeaf: minLeaf },
      metrics: { accuracy: round(report.accuracy, 4), macroF1: round(report.f1, 4), trainAccuracy: round(trainAcc, 4), depth: treeDepth(tree), leaves: leaves.length },
    },
  };
}

/* ============================== 9. k-NN classifier ============================== */

export async function knnClassifier(
  table: string,
  opts: { target?: string; features?: string[]; k?: number; testSplit?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const targetCol = opts.target;
  if (!targetCol || !data.columns.includes(targetCol)) {
    throw new Error(`knn_classifier needs a valid "target" column (got "${targetCol ?? ''}").`);
  }
  const classes = [...new Set(data.rows.map((r) => r[targetCol]).filter((v) => v !== null).map(String))];
  if (classes.length < 2) throw new Error('Target needs ≥2 classes.');

  const numeric = numericColumns(data).filter((c) => c !== targetCol);
  const features = (opts.features && opts.features.length > 0
    ? opts.features.filter((c) => numeric.includes(c))
    : numeric
  ).slice(0, 6);
  if (features.length === 0) throw new Error('No numeric feature columns available.');

  const rows = data.rows.filter(
    (r) => r[targetCol] !== null && features.every((f) => typeof r[f] === 'number')
  );
  if (rows.length < 10) throw new Error(`Need ≥10 complete rows; found ${rows.length}.`);

  const X = rows.map((r) => features.map((f) => r[f] as number));
  const y = rows.map((r) => String(r[targetCol]));
  const n = rows.length;

  const rng = seededRandom(n * 7 + features.length * 11);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const testSplit = Math.min(0.5, Math.max(0.1, opts.testSplit ?? 0.2));
  const cut = Math.max(1, Math.floor(n * (1 - testSplit)));
  const trainIdx = order.slice(0, cut);
  const testIdx = order.slice(cut);

  // Normalize on train stats.
  const mus = features.map((f, j) => mean(trainIdx.map((i) => X[i][j])));
  const sds = features.map((f, j) => sampleStd(trainIdx.map((i) => X[i][j])) || 1);
  const zs = (i: number) => X[i].map((v, j) => (v - mus[j]) / sds[j]);
  const trainZ = trainIdx.map(zs);

  const kUser = Math.max(1, Math.min(50, Math.floor(opts.k ?? 5)));
  const knnPredict = (testPoint: number[], k: number): string => {
    const scored = trainZ.map((tz, ti) => ({ d: Math.sqrt(distance2(tz, testPoint)), cls: y[trainIdx[ti]] }));
    scored.sort((a, b) => a.d - b.d);
    const votes = new Map<string, number>();
    for (const s of scored.slice(0, k)) votes.set(s.cls, (votes.get(s.cls) ?? 0) + 1);
    let best = '';
    let bestV = -1;
    for (const [c, v] of votes) {
      if (v > bestV || (v === bestV && c < best)) {
        best = c;
        bestV = v;
      }
    }
    return best;
  };

  const yActual = testIdx.map((i) => y[i]);
  const yPred = testIdx.map((i) => knnPredict(zs(i), kUser));
  const report = classificationReport(yActual, yPred, classes);

  // Accuracy vs k curve (small extra compute, high signal).
  const kMax = Math.min(15, Math.max(1, trainIdx.length));
  const kCurve: { k: number; accuracy: number }[] = [];
  for (let k = 1; k <= kMax; k++) {
    const preds = testIdx.map((i) => knnPredict(zs(i), k));
    const acc = preds.reduce((acc, p, i) => acc + (p === yActual[i] ? 1 : 0), 0) / Math.max(1, testIdx.length);
    kCurve.push({ k, accuracy: round(acc, 4) });
  }
  const bestK = kCurve.reduce((acc, cur) => (cur.accuracy > acc.accuracy ? cur : acc), kCurve[0]);

  const confusionRows: Row[] = report.confusion.map((row, i) => {
    const rec: Row = { actual: classes[i] };
    classes.forEach((c, j) => {
      rec[`pred_${c}`] = row[j];
    });
    return rec;
  });

  return {
    summary:
      `k-NN classifier (k=${kUser}, Euclidean on z-scored features) on ${data.table}: target=${targetCol}, ` +
      `features=[${features.join(', ')}], train=${trainIdx.length}, test=${testIdx.length}. ` +
      `Test accuracy=${round(report.accuracy, 4)}, macro precision=${round(report.precision, 4)}, ` +
      `macro recall=${round(report.recall, 4)}, macro F1=${round(report.f1, 4)}. ` +
      `Best k on this split: ${bestK.k} (accuracy ${bestK.accuracy}).`,
    data: { k: kUser, features, classes, report, kCurve, bestK },
    columns: Object.keys(confusionRows[0]),
    rows: confusionRows,
    chart: {
      chartType: 'line',
      xKey: 'k',
      series: [{ key: 'accuracy', label: 'Test accuracy' }],
      data: kCurve,
    },
    metrics: [
      { label: 'k', value: kUser },
      { label: 'Test accuracy', value: round(report.accuracy, 4), hint: `n=${testIdx.length}` },
      { label: 'Macro F1', value: round(report.f1, 4) },
      { label: 'Macro precision', value: round(report.precision, 4) },
      { label: 'Macro recall', value: round(report.recall, 4) },
      { label: 'Best k (sweep)', value: bestK.k, hint: `accuracy ${bestK.accuracy}` },
    ],
    model: {
      algorithm: 'k-nearest neighbors',
      params: { target: targetCol, features, k: kUser, testSplit },
      metrics: { accuracy: round(report.accuracy, 4), macroF1: round(report.f1, 4), bestK: bestK.k },
    },
  };
}

/* ============================== 10. Gaussian Naive Bayes ============================== */

export async function gaussianNaiveBayes(
  table: string,
  opts: { target?: string; features?: string[] } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const targetCol = opts.target;
  if (!targetCol || !data.columns.includes(targetCol)) {
    throw new Error(`naive_bayes needs a valid "target" column (got "${targetCol ?? ''}").`);
  }
  const classes = [...new Set(data.rows.map((r) => r[targetCol]).filter((v) => v !== null).map(String))];
  if (classes.length < 2) throw new Error('Target needs ≥2 classes.');

  const numeric = numericColumns(data).filter((c) => c !== targetCol);
  const features = (opts.features && opts.features.length > 0
    ? opts.features.filter((c) => numeric.includes(c))
    : numeric
  ).slice(0, 8);
  if (features.length === 0) throw new Error('No numeric feature columns available.');

  const rows = data.rows.filter(
    (r) => r[targetCol] !== null && features.every((f) => typeof r[f] === 'number')
  );
  if (rows.length < 10) throw new Error(`Need ≥10 complete rows; found ${rows.length}.`);

  const X = rows.map((r) => features.map((f) => r[f] as number));
  const y = rows.map((r) => String(r[targetCol]));
  const n = rows.length;

  const rng = seededRandom(n * 3 + features.length * 29);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const cut = Math.max(1, Math.floor(n * 0.8));
  const trainIdx = order.slice(0, cut);
  const testIdx = order.slice(cut);

  // Fit Gaussian per class / feature.
  const model = classes.map((cls) => {
    const idx = trainIdx.filter((i) => y[i] === cls);
    const prior = idx.length / Math.max(1, trainIdx.length);
    const gauss = features.map((_, j) => {
      const xs = idx.map((i) => X[i][j]);
      return { mu: mean(xs), var: Math.max(1e-9, sampleStd(xs) ** 2) };
    });
    return { cls, prior, gauss };
  });
  const logGaussian = (v: number, mu: number, variance: number) =>
    -0.5 * Math.log(2 * Math.PI * variance) - ((v - mu) ** 2) / (2 * variance);
  const predict = (x: number[]): string => {
    let best = classes[0];
    let bestScore = -Infinity;
    for (const m of model) {
      const score =
        Math.log(Math.max(1e-12, m.prior)) +
        m.gauss.reduce((acc, g, j) => acc + logGaussian(x[j], g.mu, g.var), 0);
      if (score > bestScore) {
        bestScore = score;
        best = m.cls;
      }
    }
    return best;
  };

  const yActual = testIdx.map((i) => y[i]);
  const yPred = testIdx.map((i) => predict(X[i]));
  const report = classificationReport(yActual, yPred, classes);

  const confusionRows: Row[] = report.confusion.map((row, i) => {
    const rec: Row = { actual: classes[i] };
    classes.forEach((c, j) => {
      rec[`pred_${c}`] = row[j];
    });
    return rec;
  });

  const classRows: Row[] = model.map((m) => {
    const rec: Row = { class: m.cls, train_count: trainIdx.filter((i) => y[i] === m.cls).length, prior: round(m.prior, 4) };
    features.forEach((f, j) => {
      rec[`${f}_mean`] = round(m.gauss[j].mu, 3);
      rec[`${f}_std`] = round(Math.sqrt(m.gauss[j].var), 3);
    });
    return rec;
  });

  return {
    summary:
      `Gaussian Naive Bayes on ${data.table}: target=${targetCol}, features=[${features.join(', ')}], ` +
      `train=${trainIdx.length}, test=${testIdx.length}. Test accuracy=${round(report.accuracy, 4)}, ` +
      `macro precision=${round(report.precision, 4)}, macro recall=${round(report.recall, 4)}, macro F1=${round(report.f1, 4)}. ` +
      `Class priors: ${model.map((m) => `${m.cls}=${round(m.prior, 3)}`).join(', ')}. ` +
      `Per-class F1: ${report.perClass.map((c) => `${c.cls}=${round(c.f1, 3)}`).join(', ')}.`,
    data: { features, classes, report, priors: model.map((m) => ({ cls: m.cls, prior: round(m.prior, 4) })) },
    columns: Object.keys(classRows[0]),
    rows: classRows,
    charts: [
      {
        chartType: 'heatmap',
        xKey: 'actual',
        series: classes.map((c) => ({ key: `pred_${c}`, label: `pred ${c}` })),
        data: confusionRows.map((r) => {
          const out: Record<string, string | number> = { actual: String(r.actual) };
          classes.forEach((c) => {
            out[`pred_${c}`] = Number(r[`pred_${c}`] ?? 0);
          });
          return out;
        }),
      },
    ],
    metrics: [
      { label: 'Test accuracy', value: round(report.accuracy, 4), hint: `n=${testIdx.length}` },
      { label: 'Macro F1', value: round(report.f1, 4) },
      { label: 'Macro precision', value: round(report.precision, 4) },
      { label: 'Macro recall', value: round(report.recall, 4) },
      { label: 'Classes', value: classes.length },
    ],
    model: {
      algorithm: 'Gaussian Naive Bayes',
      params: { target: targetCol, features },
      metrics: { accuracy: round(report.accuracy, 4), macroF1: round(report.f1, 4) },
    },
  };
}

/* ============================== 11. Apriori association rules ============================== */

export async function aprioriRules(
  table: string,
  opts: { minSupport?: number; minConfidence?: number; columns?: string[]; maxItemsetSize?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const minSupport = Math.min(1, Math.max(0.01, opts.minSupport ?? 0.1));
  const minConfidence = Math.min(1, Math.max(0.05, opts.minConfidence ?? 0.5));
  const maxItem = Math.min(3, Math.max(1, Math.floor(opts.maxItemsetSize ?? 3)));

  // Auto-binarize low-cardinality categorical columns.
  let catCols = textColumns(data, 2, 10);
  if (opts.columns && opts.columns.length > 0) {
    catCols = catCols.filter((c) => opts.columns!.includes(c));
  }
  if (catCols.length < 1) {
    throw new Error('No low-cardinality categorical columns found for association-rule mining.');
  }

  // Item encoding: "col=value" strings per transaction (row).
  const valueSets = catCols.map((c) => {
    const s = new Set<string>();
    for (const row of data.rows) {
      const v = row[c];
      if (v !== null) s.add(String(v));
    }
    return s;
  });
  const items: string[] = [];
  catCols.forEach((c, i) => {
    for (const v of valueSets[i]) items.push(`${c}=${v}`);
  });
  const itemIndex = new Map(items.map((it, i) => [it, i]));

  const nTx = data.rows.length;
  const transactions: number[][] = data.rows.map((row) => {
    const tx: number[] = [];
    catCols.forEach((c, ci) => {
      const v = row[c];
      if (v === null) return;
      const item = `${c}=${String(v)}`;
      const idx = itemIndex.get(item);
      if (idx !== undefined) tx.push(idx);
    });
    return tx.sort((a, b) => a - b);
  });

  const keyOf = (itemset: number[]) => itemset.join(',');
  const supportOf = (itemset: number[]): number => {
    const s = new Set(itemset);
    let count = 0;
    for (const tx of transactions) {
      let ok = true;
      for (const it of s) {
        if (!tx.includes(it)) {
          ok = false;
          break;
        }
      }
      if (ok) count++;
    }
    return count / nTx;
  };

  // L1.
  const level: number[][][] = [];
  const frequent: Map<string, { itemset: number[]; support: number }> = new Map();
  const l1 = items.map((_, i) => [i]).filter((iset) => supportOf(iset) >= minSupport);
  for (const iset of l1) frequent.set(keyOf(iset), { itemset: iset, support: supportOf(iset) });
  level.push(l1);

  // Lk from L(k-1) - classic Apriori join + prune, capped at maxItem.
  for (let size = 2; size <= maxItem; size++) {
    const prev = level[level.length - 1];
    const candidates: number[][] = [];
    const prevKeys = new Set(prev.map(keyOf));
    for (let a = 0; a < prev.length; a++) {
      for (let b = a + 1; b < prev.length; b++) {
        // Join sets sharing the first size-2 items (standard lexicographic join).
        const A = prev[a];
        const B = prev[b];
        if (A.slice(0, size - 2).join(',') !== B.slice(0, size - 2).join(',')) continue;
        const joined = [...A, B[B.length - 1]];
        // Apriori prune: every (size-1) subset must be frequent.
        let allFreq = true;
        for (let drop = 0; drop < joined.length && allFreq; drop++) {
          const sub = joined.filter((_, i) => i !== drop);
          if (!prevKeys.has(keyOf(sub))) allFreq = false;
        }
        if (allFreq && !candidates.some((c) => keyOf(c) === keyOf(joined))) candidates.push(joined);
      }
    }
    const lk = candidates.filter((iset) => supportOf(iset) >= minSupport);
    for (const iset of lk) frequent.set(keyOf(iset), { itemset: iset, support: supportOf(iset) });
    level.push(lk);
    if (lk.length === 0) break;
  }

  // Rules from frequent itemsets: antecedent → consequent (consequent single item).
  interface RuleRow {
    antecedent: string;
    consequent: string;
    support: number;
    confidence: number;
    lift: number;
  }
  const rules: RuleRow[] = [];
  for (const { itemset, support } of frequent.values()) {
    if (itemset.length < 2) continue;
    for (let ci = 0; ci < itemset.length; ci++) {
      const consequent = [itemset[ci]];
      const antecedent = itemset.filter((_, i) => i !== ci);
      const antSupport = frequent.get(keyOf(antecedent))?.support;
      if (antSupport === undefined) continue;
      const confidence = support / antSupport;
      const conSupport = frequent.get(keyOf(consequent))?.support;
      if (conSupport === undefined || conSupport === 0) continue;
      const lift = confidence / conSupport;
      if (confidence >= minConfidence) {
        rules.push({
          antecedent: antecedent.map((i) => items[i]).join(' + '),
          consequent: items[consequent[0]],
          support: round(support, 4),
          confidence: round(confidence, 4),
          lift: round(lift, 4),
        });
      }
    }
  }
  rules.sort((a, b) => b.lift - a.lift || b.confidence - a.confidence);

  const rowsOut: Row[] = rules.slice(0, 50).map((r) => ({
    antecedent: r.antecedent,
    consequent: `→ ${r.consequent}`,
    support: r.support,
    confidence: r.confidence,
    lift: r.lift,
  }));

  const topChart = rules.slice(0, 10).map((r, i) => ({
    rule: `R${i + 1}: ${truncate(r.antecedent.replace(/[^=]+=/g, ''), 18)} → ${r.consequent.replace(/[^=]+=/g, '')}`,
    lift: r.lift,
  }));

  return {
    summary:
      `Apriori association-rule mining on ${data.table}: ${nTx} transactions, ${items.length} binarized items ` +
      `from ${catCols.length} categorical columns (${catCols.join(', ')}), minSupport=${minSupport}, minConfidence=${minConfidence}, ` +
      `max itemset size ${maxItem}. ${frequent.size} frequent itemsets → ${rules.length} rules. ` +
      (rules.length > 0
        ? `Top rules: ${rules
            .slice(0, 5)
            .map((r) => `${r.antecedent} → ${r.consequent} (sup=${r.support}, conf=${r.confidence}, lift=${r.lift})`)
            .join('; ')}.`
        : 'No rules met the thresholds - lower minSupport/minConfidence for sparser data.'),
    data: { rules, itemCount: items.length, frequentCount: frequent.size, catCols },
    columns: ['antecedent', 'consequent', 'support', 'confidence', 'lift'],
    rows: rowsOut.length > 0 ? rowsOut : [{ antecedent: '(none)', consequent: '(none)', support: 0, confidence: 0, lift: 0 }],
    chart: topChart.length > 0
      ? {
          chartType: 'bar',
          xKey: 'rule',
          series: [{ key: 'lift', label: 'Lift' }],
          data: topChart,
        }
      : undefined,
    metrics: [
      { label: 'Transactions', value: nTx },
      { label: 'Items', value: items.length },
      { label: 'Frequent itemsets', value: frequent.size },
      { label: 'Rules', value: rules.length },
      ...(rules[0]
        ? [
            { label: 'Best lift', value: rules[0].lift, hint: `${rules[0].antecedent} → ${rules[0].consequent}` },
            { label: 'Best confidence', value: rules.reduce((a, r) => Math.max(a, r.confidence), 0) },
          ]
        : []),
    ],
  };
}

/* ============================== 12. PCA ============================== */

/** Jacobi eigenvalue iteration for a real symmetric matrix. */
export function jacobiEigen(input: number[][]): { eigenvalues: number[]; eigenvectors: number[][] } {
  const n = input.length;
  const a = input.map((r) => r.slice());
  const v: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))
  );
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) off += a[i][j] ** 2;
    }
    if (off < 1e-12) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-14) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let i = 0; i < n; i++) {
          const aip = a[i][p];
          const aiq = a[i][q];
          a[i][p] = c * aip - s * aiq;
          a[i][q] = s * aip + c * aiq;
        }
        for (let i = 0; i < n; i++) {
          const api = a[p][i];
          const aqi = a[q][i];
          a[p][i] = c * api - s * aqi;
          a[q][i] = s * api + c * aqi;
        }
        for (let i = 0; i < n; i++) {
          const vip = v[i][p];
          const viq = v[i][q];
          v[i][p] = c * vip - s * viq;
          v[i][q] = s * vip + c * viq;
        }
      }
    }
  }
  const eigenvalues = a.map((row, i) => row[i]);
  // Sort descending; eigenvectors are columns of v.
  const order = eigenvalues.map((ev, i) => ({ ev, i })).sort((x, y) => y.ev - x.ev);
  return {
    eigenvalues: order.map((o) => o.ev),
    eigenvectors: order.map((o) => v.map((row) => row[o.i])),
  };
}

export async function pcaAnalysis(
  table: string,
  opts: { columns?: string[]; components?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const numeric = numericColumns(data).filter((c) => !['id'].includes(c.toLowerCase()));
  const cols = (opts.columns && opts.columns.length >= 2
    ? opts.columns.filter((c) => numeric.includes(c))
    : numeric
  ).slice(0, 12);
  if (cols.length < 2) throw new Error('PCA needs at least two numeric columns.');

  const rowsUsed = data.rows.filter((r) => cols.every((c) => typeof r[c] === 'number'));
  const n = rowsUsed.length;
  if (n < cols.length + 2) throw new Error(`Need more rows (${n}) than columns (${cols.length}) for PCA.`);

  // Standardize.
  const raw = cols.map((c) => rowsUsed.map((r) => r[c] as number));
  const mus = raw.map(mean);
  const sds = raw.map((xs) => sampleStd(xs) || 1);
  const Z = raw.map((xs, j) => xs.map((v) => (v - mus[j]) / sds[j]));

  // Covariance matrix of standardized data (= correlation matrix).
  const d = cols.length;
  const cov: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (_, j) => {
      let acc = 0;
      for (let r = 0; r < n; r++) acc += Z[i][r] * Z[j][r];
      return acc / (n - 1);
    })
  );

  const { eigenvalues, eigenvectors } = jacobiEigen(cov);
  const totalVar = eigenvalues.reduce((a, b) => a + Math.max(0, b), 0) || 1;
  const explained = eigenvalues.map((ev) => Math.max(0, ev) / totalVar);
  const cumulative = explained.map((_, i) => explained.slice(0, i + 1).reduce((a, b) => a + b, 0));
  const nComp = Math.max(1, Math.min(3, Math.floor(opts.components ?? 2), d));
  const kaiser = eigenvalues.filter((ev) => ev > 1).length;

  // Loadings: eigenvector * sqrt(eigenvalue) (correlation-scale).
  const loadingRows: Row[] = cols.map((col, j) => {
    const row: Row = { variable: col };
    for (let c = 0; c < nComp; c++) {
      row[`PC${c + 1}`] = round(eigenvectors[c][j] * Math.sqrt(Math.max(0, eigenvalues[c])), 4);
    }
    return row;
  });

  // Scores (transformed components) for charting.
  const scores: Record<string, string | number>[] = rowsUsed.slice(0, 400).map((_, r) => {
    const out: Record<string, string | number> = {};
    for (let c = 0; c < nComp; c++) {
      out[`PC${c + 1}`] = round(
        eigenvectors[c].reduce((acc, comp, j) => acc + comp * Z[j][r], 0),
        4
      );
    }
    return out;
  });

  const scree: MiningChart = {
    chartType: 'bar',
    xKey: 'component',
    series: [
      { key: 'variance', label: 'Explained variance' },
      { key: 'cumulative', label: 'Cumulative' },
    ],
    data: explained.slice(0, Math.min(8, d)).map((ev, i) => ({
      component: `PC${i + 1}`,
      variance: round(ev, 4),
      cumulative: round(cumulative[i], 4),
    })),
  };
  const biplot: MiningChart = {
    chartType: 'scatter',
    xKey: 'PC1',
    series: [{ key: 'PC2', label: 'PC2' }],
    data: scores,
  };

  return {
    summary:
      `PCA on ${data.table} (n=${n}, ${d} standardized variables [${cols.join(', ')}]). ` +
      `Eigenvalues: ${explained.slice(0, nComp + 1).map((ev, i) => `PC${i + 1}=${round(ev * 100, 2)}%`).join(', ')}. ` +
      `PC1+PC2 explain ${round((cumulative[Math.min(1, nComp - 1)] ?? cumulative[0]) * 100, 2)}% of variance ` +
      `(PC1 alone ${round(explained[0] * 100, 2)}%). Kaiser criterion (λ>1) retains ${kaiser} component(s). ` +
      `PC1 loadings: ${loadingRows.map((r) => `${r.variable}=${r.PC1}`).join(', ')}.`,
    data: {
      eigenvalues: eigenvalues.map((ev) => round(ev, 4)),
      explained: explained.map((ev) => round(ev, 4)),
      cumulative: cumulative.map((c) => round(c, 4)),
      loadings: loadingRows,
      kaiser,
    },
    columns: Object.keys(loadingRows[0]),
    rows: loadingRows,
    chart: scree,
    charts: [biplot],
    metrics: [
      { label: 'Components computed', value: d },
      { label: 'PC1 variance', value: `${round(explained[0] * 100, 2)}%` },
      { label: 'PC1+PC2 cumulative', value: `${round((cumulative[1] ?? cumulative[0]) * 100, 2)}%` },
      { label: 'Kaiser components', value: kaiser, hint: 'λ > 1' },
      { label: 'Rows', value: n },
    ],
    model: {
      algorithm: 'PCA (Jacobi eigen)',
      params: { columns: cols, components: nComp },
      metrics: { pc1Variance: round(explained[0], 4), pc2Variance: round(explained[1] ?? 0, 4), cumulative2: round(cumulative[1] ?? cumulative[0], 4) },
    },
  };
}

/* ============================== 13. outlier detection ============================== */

export async function outlierAnalysis(
  table: string,
  opts: { column?: string; columns?: string[]; method?: 'zscore' | 'iqr' | 'lof'; k?: number; threshold?: number } = {}
): Promise<MiningResult> {
  const method = opts.method ?? 'zscore';
  const data = await loadTable(table);
  const numeric = numericColumns(data);

  if (method === 'lof') {
    // Local Outlier Factor across numeric dimensions.
    const dims = (opts.columns && opts.columns.length > 0
      ? opts.columns.filter((c) => numeric.includes(c))
      : numeric.slice(0, 3)
    ).slice(0, 5);
    if (dims.length < 1) throw new Error('LOF needs at least one numeric column.');
    const points = data.rows
      .map((r) => dims.map((c) => r[c]))
      .filter((p) => p.every((v): v is number => typeof v === 'number'));
    const n = points.length;
    if (n < 10) throw new Error(`LOF needs ≥10 points; found ${n}.`);
    const k = Math.max(2, Math.min(Math.floor(n / 2), Math.floor(opts.k ?? 20)));

    // k-distance neighborhoods (brute force, capped rows).
    const neighbors: number[][] = points.map((p, i) => {
      const ds = points.map((q, j) => ({ j, d: i === j ? Infinity : Math.sqrt(distance2(p, q)) }));
      ds.sort((a, b) => a.d - b.d);
      return ds.slice(0, k).map((x) => x.j);
    });
    const kDist = points.map((p, i) => {
      const last = neighbors[i][neighbors[i].length - 1];
      return Math.sqrt(distance2(p, points[last]));
    });
    // Local reachability density.
    const lrd = points.map((_, i) => {
      const reach = neighbors[i].map((j) => Math.max(kDist[j], Math.sqrt(distance2(points[i], points[j]))));
      const meanReach = reach.length > 0 ? reach.reduce((a, b) => a + b, 0) / reach.length : Infinity;
      return meanReach > 0 ? 1 / meanReach : Infinity;
    });
    const lofs = points.map((_, i) => {
      const ratio = neighbors[i].map((j) => lrd[j] / Math.max(1e-12, lrd[i]));
      const m = ratio.length > 0 ? ratio.reduce((a, b) => a + b, 0) / ratio.length : 1;
      return Number.isFinite(m) ? m : 1;
    });
    const threshold = opts.threshold ?? 1.5;
    const outlierIdx = lofs.map((l, i) => ({ l, i })).filter((x) => x.l > threshold).sort((a, b) => b.l - a.l);

    const outlierRows: Row[] = outlierIdx.slice(0, 60).map((o) => {
      const row: Row = { ...data.rows[o.i] };
      row.lof = round(o.l, 3);
      return row;
    });

    const xDim = dims[0];
    const yDim = dims[1] ?? dims[0];
    const chartData = points.slice(0, 400).map((p, i) => ({
      x: round(p[0], 4),
      y: round(dims.length > 1 ? p[1] : p[0], 4),
      normal: lofs[i] <= threshold ? round(dims.length > 1 ? p[1] : p[0], 4) : NaN,
      outlier: lofs[i] > threshold ? round(dims.length > 1 ? p[1] : p[0], 4) : NaN,
    }));
    // Strip NaN → leave undefined keys out of the row.
    const chartDataClean = chartData.map((r) => {
      const out: Record<string, string | number> = { x: r.x, y: r.y };
      if (Number.isFinite(r.normal)) out.normal = r.normal;
      if (Number.isFinite(r.outlier)) out.outlier = r.outlier;
      return out;
    });

    return {
      summary:
        `Local Outlier Factor on ${data.table} over [${dims.join(', ')}] with k=${k} neighbors, ${n} points. ` +
        `${outlierIdx.length} points exceed LOF ${threshold} (${round((outlierIdx.length / n) * 100, 1)}%). ` +
        `Top outliers: ${outlierIdx.slice(0, 5).map((o) => `row#${o.i + 1} LOF=${round(o.l, 2)}`).join('; ') || 'none'}.`,
      data: { lofs: lofs.map((l) => round(l, 4)), threshold, k, dims, outlierCount: outlierIdx.length },
      columns: outlierRows[0] ? Object.keys(outlierRows[0]) : ['lof'],
      rows: outlierRows.length > 0 ? outlierRows : [{ lof: ' - ', note: 'no outliers above threshold' }],
      chart: {
        chartType: 'scatter',
        xKey: 'x',
        series: [
          { key: 'normal', label: 'Inlier' },
          { key: 'outlier', label: `Outlier (LOF>${threshold})` },
        ],
        data: chartDataClean,
      },
      metrics: [
        { label: 'Method', value: `LOF (k=${k})` },
        { label: 'Points', value: n },
        { label: 'Outliers', value: outlierIdx.length, hint: `LOF > ${threshold}` },
        { label: 'Outlier share', value: `${round((outlierIdx.length / n) * 100, 1)}%` },
        { label: 'Max LOF', value: round(outlierIdx[0]?.l ?? Math.max(...lofs), 3) },
      ],
    };
  }

  // z-score / IQR on a single column (existing behavior, kept).
  const column = opts.column ?? numeric[0];
  if (!column || !numeric.includes(column)) {
    throw new Error(`outlier_detection needs a numeric "column". Numeric columns: ${numeric.join(', ') || 'none'}.`);
  }
  const xs = columnValues(data, column);
  const m = mean(xs);
  const sd = sampleStd(xs);
  const q1 = quantile(xs, 0.25);
  const q3 = quantile(xs, 0.75);
  const iqr = q3 - q1;
  const lo = q1 - 1.5 * iqr;
  const hi = q3 + 1.5 * iqr;

  const outliers = data.rows
    .map((row) => {
      const v = row[column];
      if (typeof v !== 'number') return null;
      if (method === 'zscore') {
        const z = sd > 0 ? (v - m) / sd : 0;
        return Math.abs(z) > 3 ? { row, score: round(z, 3), kind: `z=${round(z, 2)}` } : null;
      }
      if (v < lo) return { row, score: round((lo - v) / (iqr || 1), 3), kind: 'below fence' };
      if (v > hi) return { row, score: round((v - hi) / (iqr || 1), 3), kind: 'above fence' };
      return null;
    })
    .filter((o): o is { row: Row; score: number; kind: string } => o !== null)
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score));

  const outlierRows = outliers.slice(0, 100).map((o) => ({
    ...o.row,
    score: o.score,
    direction: o.kind,
  }));

  const detail =
    method === 'zscore'
      ? `mean=${round(m, 3)}, std=${round(sd, 3)}, flag |z|>3`
      : `q1=${round(q1, 3)}, q3=${round(q3, 3)}, IQR fences=[${round(lo, 3)}, ${round(hi, 3)}]`;

  return {
    summary:
      `${outliers.length} outliers in ${column} of ${data.table} using ${method} (${detail}). Top: ` +
      (outliers.slice(0, 5).map((o) => `${column}=${o.row[column]} (${o.kind}, score=${o.score})`).join('; ') || 'none') +
      '.',
    data: { method, count: outliers.length, outliers: outlierRows },
    columns: outlierRows[0] ? Object.keys(outlierRows[0]) : ['score', 'direction'],
    rows: outlierRows.length > 0 ? outlierRows : [{ score: 0, direction: 'no outliers' }],
    metrics: [
      { label: 'Method', value: method },
      { label: 'Outliers', value: outliers.length },
      { label: 'Mean', value: round(m, 3) },
      { label: 'Std dev', value: round(sd, 3) },
    ],
  };
}

/* ============================== 14. forecast (linear / Holt-Winters / MA) ============================== */

const DATE_VALUE_RE = /^\d{4}[-/]\d{1,2}([-/]\d{1,2})?$/;
function isDateLike(value: string | number | null): value is string {
  return typeof value === 'string' && DATE_VALUE_RE.test(value.trim());
}

/** Simple OLS on index → values. */
function olsTrend(ys: number[]): { intercept: number; slope: number; r2: number; rmse: number } {
  const ts = ys.map((_, i) => i);
  const n = ys.length;
  const mt = mean(ts);
  const my = mean(ys);
  let cov = 0;
  let vx = 0;
  for (let i = 0; i < n; i++) {
    cov += (ts[i] - mt) * (ys[i] - my);
    vx += (ts[i] - mt) ** 2;
  }
  const slope = vx > 0 ? cov / vx : 0;
  const intercept = my - slope * mt;
  let sse = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    sse += (ys[i] - (intercept + slope * i)) ** 2;
    sst += (ys[i] - my) ** 2;
  }
  return { intercept, slope, r2: sst > 0 ? 1 - sse / sst : 0, rmse: Math.sqrt(sse / n) };
}

export async function forecastAnalysis(
  table: string,
  opts: {
    x?: string;
    y?: string;
    periods?: number;
    method?: 'linear' | 'holtwinters' | 'movingavg';
    period?: number;
    window?: number;
    alpha?: number;
    beta?: number;
    gamma?: number;
  } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const xCol = opts.x;
  const yCol = opts.y;
  if (!xCol || !yCol) throw new Error('forecast_trend needs "x" and "y" arguments.');
  const periods = Math.max(1, Math.min(24, Math.floor(opts.periods ?? 5)));
  const method = opts.method ?? 'linear';
  const numeric = numericColumns(data);
  if (!numeric.includes(yCol)) {
    throw new Error(`"${yCol}" is not numeric. Numeric columns: ${numeric.join(', ') || 'none'}.`);
  }

  const raw = data.rows
    .map((r) => ({ x: r[xCol], y: r[yCol] }))
    .filter((p): p is { x: string | number; y: number } => typeof p.y === 'number' && p.x !== null);

  let labels: string[] = [];
  let ys: number[] = [];
  const dateLike = raw.length > 0 && isDateLike(raw[0].x);
  if (dateLike) {
    const dated = (raw as { x: string; y: number }[])
      .map((p) => ({ x: p.x.trim(), y: p.y }))
      .sort((a, b) => a.x.localeCompare(b.x));
    labels = dated.map((p) => p.x);
    ys = dated.map((p) => p.y);
  } else if (numeric.includes(xCol)) {
    const sorted = [...(raw as { x: number; y: number }[])].sort((a, b) => a.x - b.x);
    labels = sorted.map((p) => String(p.x));
    ys = sorted.map((p) => p.y);
  } else {
    labels = raw.map((p) => String(p.x));
    ys = raw.map((p) => p.y);
  }
  if (ys.length < 4) throw new Error('Need at least 4 points for a forecast.');

  const futureLabel = (i: number): string => {
    if (dateLike) {
      const last = new Date(`${labels[labels.length - 1]}T00:00:00Z`);
      if (!Number.isNaN(last.getTime())) {
        const next = new Date(last.getTime() + (i - ys.length + 1) * 86400000);
        return next.toISOString().slice(0, 10);
      }
    }
    return `+${i - ys.length + 1}`;
  };

  let fitted: number[] = [];
  let projections: { label: string; value: number }[] = [];
  let mae = 0;
  let rmse = 0;
  let paramsText = '';

  if (method === 'movingavg') {
    const window = Math.max(2, Math.min(Math.floor(ys.length / 2), Math.floor(opts.window ?? 3)));
    const smooth = ys.map((_, i) => {
      const from = Math.max(0, i - window + 1);
      const slice = ys.slice(from, i + 1);
      return mean(slice);
    });
    fitted = smooth;
    const lastWindow = ys.slice(-window);
    const base = mean(lastWindow);
    for (let i = ys.length; i < ys.length + periods; i++) {
      projections.push({ label: futureLabel(i), value: round(base, 3) });
    }
    paramsText = `moving average window=${window}`;
    mae = mean(ys.map((v, i) => Math.abs(v - smooth[i])));
    rmse = Math.sqrt(mean(ys.map((v, i) => (v - smooth[i]) ** 2)));
  } else if (method === 'holtwinters') {
    const period = Math.max(2, Math.min(Math.floor(ys.length / 2), Math.floor(opts.period ?? 12)));
    const alpha = Math.min(1, Math.max(0.05, opts.alpha ?? 0.5));
    const beta = Math.min(1, Math.max(0.01, opts.beta ?? 0.3));
    const gamma = Math.min(1, Math.max(0.05, opts.gamma ?? 0.3));
    if (ys.length < 2 * period) {
      throw new Error(`Holt-Winters needs ≥ ${2 * period} points for period=${period}; found ${ys.length}.`);
    }
    // Initialize: level/trend from first two seasons, seasonal from first cycle.
    const season1 = mean(ys.slice(0, period));
    const season2 = mean(ys.slice(period, 2 * period));
    let level = season1;
    let trend = (season2 - season1) / period;
    const seasonal = ys.slice(0, period).map((v) => v - season1);
    fitted = new Array<number>(ys.length).fill(0);
    for (let i = 0; i < ys.length; i++) {
      const s = seasonal[i % period];
      fitted[i] = level + trend + s;
      const prevLevel = level;
      level = alpha * (ys[i] - s) + (1 - alpha) * (level + trend);
      trend = beta * (level - prevLevel) + (1 - beta) * trend;
      seasonal[i % period] = gamma * (ys[i] - level) + (1 - gamma) * s;
    }
    for (let m = 1; m <= periods; m++) {
      const i = ys.length + m - 1;
      projections.push({
        label: futureLabel(i),
        value: round(level + m * trend + seasonal[(ys.length + m - 1) % period], 3),
      });
    }
    paramsText = `Holt-Winters additive (period=${period}, α=${alpha}, β=${beta}, γ=${gamma})`;
    mae = mean(ys.map((v, i) => Math.abs(v - fitted[i])));
    rmse = Math.sqrt(mean(ys.map((v, i) => (v - fitted[i]) ** 2)));
  } else {
    const fit = olsTrend(ys);
    fitted = ys.map((_, i) => fit.intercept + fit.slope * i);
    for (let i = ys.length; i < ys.length + periods; i++) {
      projections.push({ label: futureLabel(i), value: round(fit.intercept + fit.slope * i, 3) });
    }
    paramsText = `linear trend (slope=${round(fit.slope, 4)}/period, R²=${round(fit.r2, 4)})`;
    mae = mean(ys.map((v, i) => Math.abs(v - fitted[i])));
    rmse = fit.rmse;
  }

  const chartData: Record<string, string | number>[] = [];
  for (let i = 0; i < ys.length; i++) {
    chartData.push({ label: labels[i], actual: round(ys[i], 3), fitted: round(fitted[i], 3) });
  }
  for (const p of projections) {
    chartData.push({ label: p.label, forecast: p.value });
  }

  return {
    summary:
      `Forecast of ${yCol} in ${table} (${method}, ${paramsText}) from ${ys.length} history points. ` +
      `Fit quality: MAE=${round(mae, 3)}, RMSE=${round(rmse, 3)}. ` +
      `Projections: ${projections.map((p) => `${p.label}=${p.value}`).join(', ')}.`,
    data: { method, projections, fitted: fitted.map((f) => round(f, 3)), mae: round(mae, 3), rmse: round(rmse, 3) },
    chart: {
      chartType: 'line',
      xKey: 'label',
      series: [
        { key: 'actual', label: yCol },
        { key: 'fitted', label: 'Fitted' },
        { key: 'forecast', label: 'Forecast' },
      ],
      data: chartData,
    },
    metrics: [
      { label: 'Method', value: method },
      { label: 'History points', value: ys.length },
      { label: 'MAE', value: round(mae, 3) },
      { label: 'RMSE', value: round(rmse, 3) },
      { label: `Next ${periods}`, value: projections.map((p) => p.value).join(' → '), hint: projections.map((p) => p.label).join(', ') },
    ],
  };
}

/* ============================== 15. hypothesis testing ============================== */

export async function hypothesisTesting(
  table: string,
  opts: {
    test?: 'ttest_one' | 'ttest_two' | 'anova' | 'chi2';
    column?: string;
    mu?: number;
    columnA?: string;
    columnB?: string;
    groupColumn?: string;
    alpha?: number;
  } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const numeric = numericColumns(data);
  const alpha = Math.min(0.2, Math.max(0.001, opts.alpha ?? 0.05));
  const test = opts.test ?? 'anova';

  if (test === 'ttest_one') {
    const col = opts.column ?? numeric[0];
    if (!col || !numeric.includes(col)) throw new Error(`One-sample t-test needs a numeric "column".`);
    const xs = columnValues(data, col);
    if (xs.length < 3) throw new Error('Need ≥3 values for a t-test.');
    const mu0 = typeof opts.mu === 'number' ? opts.mu : 0;
    const m = mean(xs);
    const sd = sampleStd(xs);
    const se = sd / Math.sqrt(xs.length);
    const t = se > 0 ? (m - mu0) / se : 0;
    const df = xs.length - 1;
    const p = tTwoSidedP(t, df);
    return {
      summary:
        `One-sample t-test on ${col} of ${data.table}: n=${xs.length}, mean=${round(m, 4)} vs μ₀=${mu0}, ` +
        `sd=${round(sd, 4)}, t=${round(t, 4)}, df=${df}, p=${fmtP(p)} → ` +
        `${p < alpha ? `reject H₀ at α=${alpha} - mean differs from ${mu0}` : `fail to reject H₀ at α=${alpha}`}.`,
      data: { test, column: col, n: xs.length, mean: round(m, 4), mu0, t: round(t, 4), df, p },
      metrics: [
        { label: 't statistic', value: round(t, 4) },
        { label: 'df', value: df },
        { label: 'p-value', value: fmtP(p) },
        { label: 'Mean', value: round(m, 4), hint: `μ₀=${mu0}` },
        { label: 'Conclusion', value: p < alpha ? 'Reject H₀' : 'Fail to reject H₀', hint: `α=${alpha}` },
      ],
    };
  }

  if (test === 'ttest_two') {
    const colA = opts.columnA;
    const colB = opts.columnB;
    if (!colA || !colB || !numeric.includes(colA) || !numeric.includes(colB)) {
      throw new Error(`Two-sample t-test needs two numeric columns "columnA"/"columnB". Numeric: ${numeric.join(', ')}.`);
    }
    const xs = columnValues(data, colA);
    const ys = columnValues(data, colB);
    if (xs.length < 3 || ys.length < 3) throw new Error('Need ≥3 values per group.');
    const mx = mean(xs);
    const my = mean(ys);
    const vx = sampleStd(xs) ** 2 / xs.length;
    const vy = sampleStd(ys) ** 2 / ys.length;
    const t = Math.sqrt(vx + vy) > 0 ? (mx - my) / Math.sqrt(vx + vy) : 0;
    // Welch-Satterthwaite df.
    const df =
      vx + vy > 0
        ? (vx + vy) ** 2 / (vx ** 2 / (xs.length - 1) + vy ** 2 / (ys.length - 1))
        : Math.min(xs.length, ys.length) - 1;
    const p = tTwoSidedP(t, df);
    return {
      summary:
        `Welch two-sample t-test on ${data.table}: ${colA} (n=${xs.length}, mean=${round(mx, 3)}) vs ` +
        `${colB} (n=${ys.length}, mean=${round(my, 3)}). t=${round(t, 4)}, df≈${round(df, 1)}, p=${fmtP(p)} → ` +
        `${p < alpha ? `reject H₀ at α=${alpha} - means differ` : `fail to reject H₀ at α=${alpha}`}.`,
      data: { test, colA, colB, nA: xs.length, nB: ys.length, meanA: round(mx, 4), meanB: round(my, 4), t: round(t, 4), df: round(df, 1), p },
      metrics: [
        { label: 't statistic', value: round(t, 4) },
        { label: 'df (Welch)', value: round(df, 1) },
        { label: 'p-value', value: fmtP(p) },
        { label: `Mean ${colA}`, value: round(mx, 4) },
        { label: `Mean ${colB}`, value: round(my, 4) },
        { label: 'Conclusion', value: p < alpha ? 'Reject H₀' : 'Fail to reject H₀', hint: `α=${alpha}` },
      ],
    };
  }

  if (test === 'anova') {
    const col = opts.column;
    const groupCol = opts.groupColumn;
    if (!col || !numeric.includes(col)) throw new Error(`ANOVA needs a numeric "column". Numeric: ${numeric.join(', ')}.`);
    if (!groupCol || !data.columns.includes(groupCol)) throw new Error('ANOVA needs a categorical "groupColumn".');
    const groups = new Map<string, number[]>();
    for (const row of data.rows) {
      const v = row[col];
      const g = row[groupCol];
      if (typeof v !== 'number' || g === null) continue;
      const key = String(g);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(v);
    }
    const valid = [...groups.entries()].filter(([, xs]) => xs.length >= 2);
    if (valid.length < 2) throw new Error('ANOVA needs ≥2 groups with ≥2 observations each.');
    const all = valid.flatMap(([, xs]) => xs);
    const grand = mean(all);
    const N = all.length;
    const k = valid.length;
    const ssBetween = valid.reduce((acc, [, xs]) => acc + xs.length * (mean(xs) - grand) ** 2, 0);
    const ssWithin = valid.reduce((acc, [, xs]) => {
      const m = mean(xs);
      return acc + xs.reduce((a, x) => a + (x - m) ** 2, 0);
    }, 0);
    const msBetween = ssBetween / (k - 1);
    const msWithin = ssWithin / Math.max(1, N - k);
    const f = msWithin > 0 ? msBetween / msWithin : 0;
    const p = f > 0 ? fSurvival(f, k - 1, N - k) : 1;
    const groupRows: Row[] = valid.map(([g, xs]) => ({
      group: g,
      n: xs.length,
      mean: round(mean(xs), 4),
      std: round(sampleStd(xs), 4),
    }));
    // Eta-squared effect size.
    const eta2 = ssBetween + ssWithin > 0 ? ssBetween / (ssBetween + ssWithin) : 0;
    return {
      summary:
        `One-way ANOVA of ${col} by ${groupCol} on ${data.table}: ${k} groups, N=${N}. ` +
        `F(${k - 1}, ${N - k})=${round(f, 4)}, p=${fmtP(p)}, η²=${round(eta2, 4)}. ` +
        `Group means: ${groupRows.map((r) => `${r.group}=${r.mean} (n=${r.n})`).join(', ')}. ` +
        `${p < alpha ? `Reject H₀ at α=${alpha} - group means differ` : `Fail to reject H₀ at α=${alpha}`}.`,
      data: { test, column: col, groupColumn: groupCol, f: round(f, 4), df1: k - 1, df2: N - k, p, eta2: round(eta2, 4) },
      columns: ['group', 'n', 'mean', 'std'],
      rows: groupRows,
      chart: {
        chartType: 'bar',
        xKey: 'group',
        series: [{ key: 'mean', label: `Mean ${labelize(col)}` }],
        data: groupRows.map((r) => ({ group: String(r.group), mean: Number(r.mean) })),
      },
      metrics: [
        { label: 'F statistic', value: round(f, 4) },
        { label: 'df', value: `${k - 1} / ${N - k}` },
        { label: 'p-value', value: fmtP(p) },
        { label: 'η² effect size', value: round(eta2, 4), hint: eta2 > 0.14 ? 'Large' : eta2 > 0.06 ? 'Medium' : 'Small' },
        { label: 'Groups', value: k },
        { label: 'Conclusion', value: p < alpha ? 'Reject H₀' : 'Fail to reject H₀', hint: `α=${alpha}` },
      ],
    };
  }

  // chi-square independence test on two categorical columns.
  const colA = opts.columnA ?? opts.column;
  const colB = opts.columnB;
  if (!colA || !colB || !data.columns.includes(colA) || !data.columns.includes(colB)) {
    throw new Error('Chi-square test needs two categorical columns "columnA"/"columnB".');
  }
  const rowKeys = [...new Set(data.rows.map((r) => r[colA]).filter((v) => v !== null).map(String))];
  const colKeys = [...new Set(data.rows.map((r) => r[colB]).filter((v) => v !== null).map(String))];
  if (rowKeys.length < 2 || colKeys.length < 2) {
    throw new Error('Chi-square needs two columns each with ≥2 distinct values.');
  }
  const observed = rowKeys.map(() => new Array<number>(colKeys.length).fill(0));
  for (const row of data.rows) {
    const rv = row[colA];
    const cv = row[colB];
    if (rv === null || cv === null) continue;
    const ri = rowKeys.indexOf(String(rv));
    const ci = colKeys.indexOf(String(cv));
    if (ri >= 0 && ci >= 0) observed[ri][ci]++;
  }
  const rowTotals = observed.map((r) => r.reduce((a, b) => a + b, 0));
  const colTotals = colKeys.map((_, j) => observed.reduce((acc, r) => acc + r[j], 0));
  const total = rowTotals.reduce((a, b) => a + b, 0);
  if (total === 0) throw new Error('No paired observations for the chi-square test.');
  const expected = observed.map((_, i) => colKeys.map((_, j) => (rowTotals[i] * colTotals[j]) / total));
  let chi2 = 0;
  for (let i = 0; i < rowKeys.length; i++) {
    for (let j = 0; j < colKeys.length; j++) {
      if (expected[i][j] > 0) chi2 += (observed[i][j] - expected[i][j]) ** 2 / expected[i][j];
    }
  }
  const df = (rowKeys.length - 1) * (colKeys.length - 1);
  const p = chiSquareSurvival(chi2, df);
  const tableRows: Row[] = rowKeys.map((rk, i) => {
    const rec: Row = { [colA]: rk };
    colKeys.forEach((ck, j) => {
      rec[`${ck} (obs)`] = observed[i][j];
      rec[`${ck} (exp)`] = round(expected[i][j], 2);
    });
    return rec;
  });
  const cramersV =
    Math.min(rowKeys.length, colKeys.length) - 1 > 0
      ? Math.sqrt(chi2 / (total * (Math.min(rowKeys.length, colKeys.length) - 1)))
      : 0;

  return {
    summary:
      `Chi-square independence test of ${colA} vs ${colB} on ${data.table} (N=${total}, ` +
      `${rowKeys.length}×${colKeys.length} contingency). χ²=${round(chi2, 4)}, df=${df}, p=${fmtP(p)}, ` +
      `Cramér's V=${round(cramersV, 4)}. ${p < alpha ? `Reject independence at α=${alpha} - the columns are associated` : `Fail to reject independence at α=${alpha}`}.`,
    data: { test: 'chi2', colA, colB, chi2: round(chi2, 4), df, p, cramersV: round(cramersV, 4), rowKeys, colKeys, observed, expected },
    columns: Object.keys(tableRows[0]),
    rows: tableRows,
    chart: {
      chartType: 'heatmap',
      xKey: colA,
      series: colKeys.map((ck) => ({ key: `${ck} (obs)`, label: `${labelize(ck)} (obs)` })),
      data: tableRows.map((r) => {
        const out: Record<string, string | number> = { [colA]: String(r[colA]) };
        colKeys.forEach((ck) => {
          out[`${ck} (obs)`] = Number(r[`${ck} (obs)`] ?? 0);
        });
        return out;
      }),
    },
    metrics: [
      { label: 'χ² statistic', value: round(chi2, 4) },
      { label: 'df', value: df },
      { label: 'p-value', value: fmtP(p) },
      { label: "Cramér's V", value: round(cramersV, 4), hint: cramersV > 0.3 ? 'Strong association' : cramersV > 0.1 ? 'Moderate' : 'Weak' },
      { label: 'N', value: total },
      { label: 'Conclusion', value: p < alpha ? 'Dependent' : 'Independent (no evidence)', hint: `α=${alpha}` },
    ],
  };
}

/* ============================== 16. time series decomposition ============================== */

export async function timeSeriesDecomposition(
  table: string,
  opts: { x?: string; y?: string; period?: number } = {}
): Promise<MiningResult> {
  const data = await loadTable(table);
  const xCol = opts.x;
  const yCol = opts.y;
  if (!xCol || !yCol) throw new Error('time_series_decomposition needs "x" and "y" arguments.');
  const numeric = numericColumns(data);
  if (!numeric.includes(yCol)) {
    throw new Error(`"${yCol}" is not numeric. Numeric columns: ${numeric.join(', ') || 'none'}.`);
  }
  const period = Math.max(2, Math.min(24, Math.floor(opts.period ?? 12)));

  const raw = data.rows
    .map((r) => ({ x: r[xCol], y: r[yCol] }))
    .filter((p): p is { x: string | number; y: number } => typeof p.y === 'number' && p.x !== null);
  const dateLike = raw.length > 0 && isDateLike(raw[0].x);
  let labels: string[] = [];
  let ys: number[] = [];
  if (dateLike) {
    const dated = (raw as { x: string; y: number }[])
      .map((p) => ({ x: p.x.trim(), y: p.y }))
      .sort((a, b) => a.x.localeCompare(b.x));
    labels = dated.map((p) => p.x);
    ys = dated.map((p) => p.y);
  } else {
    labels = raw.map((p) => String(p.x));
    ys = raw.map((p) => p.y);
  }
  const n = ys.length;
  if (n < 2 * period) {
    throw new Error(`Decomposition needs ≥ ${2 * period} points for period=${period}; found ${n}.`);
  }

  // Trend: centered moving average (2×MA for even periods).
  const trend: number[] = new Array<number>(n).fill(NaN);
  const half = Math.floor(period / 2);
  for (let i = half; i < n - half; i++) {
    let window: number[];
    if (period % 2 === 0) {
      window = ys.slice(i - half, i + half + 1);
      // 2×MA: first/last weighted 0.5.
      const first = ys[i - half];
      const last = ys[i + half];
      window = [first / 2, ...ys.slice(i - half + 1, i + half), last / 2];
    } else {
      window = ys.slice(i - half, i + half + 1);
    }
    trend[i] = mean(window);
  }

  // Detrended values (where trend exists) → seasonal indices by phase.
  const phaseSums = new Array<number>(period).fill(0);
  const phaseCounts = new Array<number>(period).fill(0);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(trend[i])) continue;
    phaseSums[i % period] += ys[i] - trend[i];
    phaseCounts[i % period]++;
  }
  let seasonalRaw = phaseSums.map((s, ph) => (phaseCounts[ph] > 0 ? s / phaseCounts[ph] : 0));
  const seasonalMean = mean(seasonalRaw);
  seasonalRaw = seasonalRaw.map((s) => s - seasonalMean); // sum ≈ 0

  const seasonal = ys.map((_, i) => seasonalRaw[i % period]);
  const residual = ys.map((v, i) => (Number.isFinite(trend[i]) ? v - trend[i] - seasonal[i] : NaN));

  const chartData: Record<string, string | number>[] = [];
  for (let i = 0; i < n; i++) {
    const row: Record<string, string | number> = {
      label: labels[i],
      observed: round(ys[i], 3),
      seasonal: round(seasonal[i], 3),
    };
    if (Number.isFinite(trend[i])) row.trend = round(trend[i], 3);
    if (Number.isFinite(residual[i])) row.residual = round(residual[i], 3);
    chartData.push(row);
  }
  const seasonalRows: Row[] = seasonalRaw.map((s, ph) => ({
    phase: `P${ph + 1}`,
    seasonal_index: round(s, 4),
  }));
  const residValid = residual.filter((r) => Number.isFinite(r));
  const residualStd = sampleStd(residValid);

  return {
    summary:
      `Classical additive decomposition of ${yCol} in ${table} (period=${period}, n=${n}). ` +
      `Trend captured by centered moving average; seasonal indices range ` +
      `[${round(Math.min(...seasonalRaw), 3)}, ${round(Math.max(...seasonalRaw), 3)}] ` +
      `(peak phase P${seasonalRaw.indexOf(Math.max(...seasonalRaw)) + 1}, trough P${seasonalRaw.indexOf(Math.min(...seasonalRaw)) + 1}). ` +
      `Residual std=${round(residualStd, 3)} (${round((residualStd / (mean(ys) || 1)) * 100, 1)}% of the mean level).`,
    data: {
      period,
      seasonal: seasonalRaw.map((s) => round(s, 4)),
      residualStd: round(residualStd, 4),
      labels,
    },
    columns: ['phase', 'seasonal_index'],
    rows: seasonalRows,
    chart: {
      chartType: 'composed',
      xKey: 'label',
      series: [
        { key: 'observed', label: 'Observed' },
        { key: 'trend', label: 'Trend' },
        { key: 'seasonal', label: 'Seasonal' },
        { key: 'residual', label: 'Residual' },
      ],
      data: chartData,
    },
    charts: [
      {
        chartType: 'bar',
        xKey: 'phase',
        series: [{ key: 'seasonal_index', label: 'Seasonal index' }],
        data: seasonalRows.map((r) => ({ phase: String(r.phase), seasonal_index: Number(r.seasonal_index) })),
      },
    ],
    metrics: [
      { label: 'Model', value: 'Additive (classical)' },
      { label: 'Period', value: period },
      { label: 'Points', value: n },
      { label: 'Seasonal amplitude', value: round(Math.max(...seasonalRaw) - Math.min(...seasonalRaw), 3) },
      { label: 'Residual std', value: round(residualStd, 3) },
    ],
  };
}

/* ------------------------------ artifact conversion ------------------------------ */

/** Convert a MiningChart to a contract Artifact. */
export function chartArtifact(chart: MiningChart, title: string): Artifact {
  return {
    type: 'chart',
    title,
    chartType: chart.chartType,
    xKey: chart.xKey,
    series: chart.series,
    data: chart.data,
  };
}

/** Convert MiningResult to renderable artifacts (table / chart / metrics). */
export function miningArtifacts(result: MiningResult, titlePrefix: string): Artifact[] {
  const artifacts: Artifact[] = [];
  if (result.chart) {
    artifacts.push(chartArtifact(result.chart, `${titlePrefix} - ${titleizeLabel(result.chart)}`));
  }
  for (const chart of result.charts ?? []) {
    artifacts.push(chartArtifact(chart, `${titlePrefix} - ${titleizeLabel(chart)}`));
  }
  if (result.rows && result.rows.length > 0 && result.columns) {
    artifacts.push({
      type: 'table',
      title: `${titlePrefix}`,
      columns: result.columns,
      rows: result.rows,
      rowCount: result.rows.length,
    });
  }
  if (result.metrics && result.metrics.length > 0) {
    artifacts.push({
      type: 'metrics',
      title: `${titlePrefix} - metrics`,
      items: result.metrics,
    });
  }
  return artifacts;
}

function titleizeLabel(chart: MiningChart): string {
  const first = chart.series[0]?.label ?? '';
  const x = chart.xKey ? ` by ${labelize(chart.xKey)}` : '';
  return `${first}${x}`.trim() || 'chart';
}
