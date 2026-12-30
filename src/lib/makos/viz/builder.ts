/**
 * MAKOS Viz builder — pure computation kernels for the visualization engine.
 *
 * Everything here is hand-rolled TypeScript: a recursive-descent expression
 * parser for calculated fields (NO eval / new Function anywhere), descriptive
 * statistics (quantiles, five-number summaries), Sturges-rule binning, OLS
 * trend fitting, Holt-Winters additive forecasting and time-bucket utilities.
 */
import type { VizCalculated } from '@/types/makos';

/* ------------------------------ expression parser ------------------------------ */

export type RowEnv = Record<string, string | number | null>;

export interface CompiledExpr {
  /** Evaluate against one row; null when non-finite or missing inputs. */
  eval: (env: RowEnv) => number | null;
  /** Every column identifier referenced by the expression. */
  columns: string[];
}

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j] as string)) j++;
      const text = src.slice(i, j);
      const v = Number(text);
      if (!Number.isFinite(v)) throw new Error(`Invalid number "${text}" in expression.`);
      toks.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j] as string)) j++;
      toks.push({ t: 'id', v: src.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/(),'.includes(ch)) {
      toks.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}" in expression.`);
  }
  if (toks.length === 0) throw new Error('Empty expression.');
  return toks;
}

type Node = (env: RowEnv) => number | null;

function toNum(v: string | number | null | undefined): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v);
  return NaN;
}

/** Function table (names matched case-insensitively). */
const FUNCTIONS: Record<string, { minArgs: number; maxArgs: number; fn: (xs: number[]) => number }> = {
  abs: { minArgs: 1, maxArgs: 1, fn: (xs) => Math.abs(xs[0] as number) },
  sqrt: { minArgs: 1, maxArgs: 1, fn: (xs) => Math.sqrt(xs[0] as number) },
  round: {
    minArgs: 1,
    maxArgs: 2,
    fn: (xs) => {
      const digits = xs.length > 1 ? Math.round(xs[1] as number) : 0;
      const f = 10 ** digits;
      return Math.round((xs[0] as number) * f) / f;
    },
  },
  min: { minArgs: 2, maxArgs: 8, fn: (xs) => Math.min(...xs) },
  max: { minArgs: 2, maxArgs: 8, fn: (xs) => Math.max(...xs) },
  pow: { minArgs: 2, maxArgs: 2, fn: (xs) => (xs[0] as number) ** (xs[1] as number) },
  log10: { minArgs: 1, maxArgs: 1, fn: (xs) => Math.log10(xs[0] as number) },
};

/**
 * Compile an arithmetic expression over row columns into a closure.
 * Grammar: expr := term (('+'|'-') term)* ; term := unary (('*'|'/') unary)* ;
 * unary := '-'? primary ; primary := NUMBER | IDENT | IDENT '(' args ')' | '(' expr ')'.
 * Supported functions: ABS SQRT ROUND MIN MAX POW LOG10.
 */
export function compileExpr(source: string): CompiledExpr {
  if (typeof source !== 'string' || source.trim().length === 0) {
    throw new Error('Calculated field expression must be a non-empty string.');
  }
  if (source.length > 500) throw new Error('Calculated field expression too long (max 500 chars).');
  const toks = tokenize(source);
  const columns = new Set<string>();
  let pos = 0;

  const eat = (v: string): boolean => {
    const t = toks[pos];
    if (t && t.t === 'op' && t.v === v) {
      pos++;
      return true;
    }
    return false;
  };
  const expect = (v: string): void => {
    if (!eat(v)) throw new Error(`Expected "${v}" in expression near token ${pos}.`);
  };

  const parsePrimary = (): Node => {
    const t = toks[pos];
    if (!t) throw new Error('Unexpected end of expression.');
    if (t.t === 'num') {
      pos++;
      const v = t.v;
      return () => v;
    }
    if (t.t === 'id') {
      pos++;
      const name = t.v;
      const fnSpec = FUNCTIONS[name.toLowerCase()];
      if (fnSpec && eat('(')) {
        const args: Node[] = [];
        if (!eat(')')) {
          args.push(parseExpr());
          while (eat(',')) args.push(parseExpr());
          expect(')');
        }
        if (args.length < fnSpec.minArgs || args.length > fnSpec.maxArgs) {
          throw new Error(
            `Function ${name.toUpperCase()} expects ${fnSpec.minArgs}-${fnSpec.maxArgs} argument(s), got ${args.length}.`
          );
        }
        const fn = fnSpec.fn;
        return (env) => {
          const xs: number[] = [];
          for (const a of args) {
            const v = a(env);
            if (v === null || !Number.isFinite(v)) return null;
            xs.push(v);
          }
          return fn(xs);
        };
      }
      if (!IDENT_RE.test(name)) throw new Error(`Invalid identifier "${name}".`);
      columns.add(name);
      return (env) => {
        const v = toNum(env[name]);
        return Number.isFinite(v) ? v : null;
      };
    }
    if (eat('(')) {
      const inner = parseExpr();
      expect(')');
      return inner;
    }
    throw new Error(`Unexpected token "${t.v}" in expression.`);
  };

  const parseUnary = (): Node => {
    if (eat('-')) {
      const inner = parseUnary();
      return (env) => {
        const v = inner(env);
        return v === null ? null : -v;
      };
    }
    if (eat('+')) return parseUnary();
    return parsePrimary();
  };

  const parseTerm = (): Node => {
    let left = parseUnary();
    while (eat('*') || eat('/')) {
      const op = (toks[pos - 1] as Tok).v;
      const right = parseUnary();
      const l = left;
      if (op === '*') {
        left = (env) => {
          const a = l(env);
          const b = right(env);
          if (a === null || b === null) return null;
          return a * b;
        };
      } else {
        left = (env) => {
          const a = l(env);
          const b = right(env);
          if (a === null || b === null) return null;
          return b === 0 ? null : a / b;
        };
      }
    }
    return left;
  };

  function parseExpr(): Node {
    let left = parseTerm();
    while (eat('+') || eat('-')) {
      const op = (toks[pos - 1] as Tok).v;
      const right = parseTerm();
      const l = left;
      if (op === '+') {
        left = (env) => {
          const a = l(env);
          const b = right(env);
          if (a === null || b === null) return null;
          return a + b;
        };
      } else {
        left = (env) => {
          const a = l(env);
          const b = right(env);
          if (a === null || b === null) return null;
          return a - b;
        };
      }
    }
    return left;
  }

  const root = parseExpr();
  if (pos !== toks.length) throw new Error('Trailing tokens after expression.');
  return {
    eval: (env) => {
      const v = root(env);
      return v === null || !Number.isFinite(v) ? null : v;
    },
    columns: [...columns],
  };
}

/** Compile every calculated field (chained references allowed in declaration order). */
export function compileCalculated(
  calculated: VizCalculated[]
): { name: string; eval: (env: RowEnv) => number | null }[] {
  const compiled: { name: string; eval: (env: RowEnv) => number | null }[] = [];
  for (const c of calculated) {
    if (typeof c.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(c.name)) {
      throw new Error(`Invalid calculated column name "${String(c.name)}".`);
    }
    const expr = compileExpr(c.expr);
    compiled.push({ name: c.name, eval: expr.eval });
  }
  return compiled;
}

/* ------------------------------ statistics ------------------------------ */

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

/** Linear-interpolated quantile (q in [0,1]). */
export function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[Math.min(base + 1, sorted.length - 1)] as number;
  return (sorted[base] as number) + rest * (next - (sorted[base] as number));
}

export interface BoxStats {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  whiskerLow: number;
  whiskerHigh: number;
  outliers: number;
}

/** Five-number summary with Tukey whiskers and outlier count. */
export function boxStats(xs: number[]): BoxStats {
  if (xs.length === 0) {
    return {
      min: 0, q1: 0, median: 0, q3: 0, max: 0, whiskerLow: 0, whiskerHigh: 0, outliers: 0,
    };
  }
  const sorted = [...xs].sort((a, b) => a - b);
  const min = sorted[0] as number;
  const max = sorted[sorted.length - 1] as number;
  const q1 = quantile(xs, 0.25);
  const med = quantile(xs, 0.5);
  const q3 = quantile(xs, 0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;
  let whiskerLow = min;
  let whiskerHigh = max;
  let outliers = 0;
  for (const x of sorted) {
    if (x < lowFence) {
      outliers++;
    } else if (x < whiskerLow) {
      whiskerLow = x;
    }
    if (x > highFence) {
      outliers++;
    } else if (x > whiskerHigh) {
      whiskerHigh = x;
    }
  }
  return {
    min: roundNum(min, 4),
    q1: roundNum(q1, 4),
    median: roundNum(med, 4),
    q3: roundNum(q3, 4),
    max: roundNum(max, 4),
    whiskerLow: roundNum(whiskerLow, 4),
    whiskerHigh: roundNum(whiskerHigh, 4),
    outliers,
  };
}

export function roundNum(v: number, digits = 4): number {
  if (!Number.isFinite(v)) return 0;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/* ------------------------------ OLS trend ------------------------------ */

export interface OlsFit {
  slope: number;
  intercept: number;
  at: (i: number) => number;
}

/** Ordinary least squares over (index, value) pairs. */
export function olsFit(ys: number[]): OlsFit {
  const n = ys.length;
  if (n < 2) throw new Error('Trendline needs at least 2 points.');
  const xs = ys.map((_, i) => i);
  const mx = mean(xs);
  const my = mean(ys);
  let cov = 0;
  let vx = 0;
  for (let i = 0; i < n; i++) {
    cov += (xs[i] - mx) * (ys[i] - my);
    vx += (xs[i] - mx) ** 2;
  }
  if (vx === 0) throw new Error('Zero-variance x — cannot fit a trendline.');
  const slope = cov / vx;
  const intercept = my - slope * mx;
  return { slope, intercept, at: (i) => intercept + slope * i };
}

/* ------------------------------ forecasting ------------------------------ */

export function detectSeasonalPeriod(n: number): number {
  if (n >= 24) return 12;
  if (n >= 14) return 7;
  return 0;
}

/**
 * Holt-Winters additive forecasting. Returns h future values, or null when
 * the series is too short for a seasonal fit (caller falls back to OLS).
 */
export function holtWinters(ys: number[], period: number, h: number): number[] | null {
  const n = ys.length;
  if (period < 2 || n < period * 2) return null;
  const alpha = 0.4;
  const beta = 0.05;
  const gamma = 0.3;
  const firstSeason = ys.slice(0, period);
  const seasonal = firstSeason.map((v) => v - mean(firstSeason));
  let level = mean(firstSeason);
  let trend = (mean(ys.slice(period, period * 2)) - level) / period;
  for (let t = period; t < n; t++) {
    const s = seasonal[t % period] as number;
    const levelNew = alpha * (ys[t] - s) + (1 - alpha) * (level + trend);
    trend = beta * (levelNew - level) + (1 - beta) * trend;
    seasonal[t % period] = gamma * (ys[t] - levelNew) + (1 - gamma) * s;
    level = levelNew;
  }
  const out: number[] = [];
  for (let j = 1; j <= h; j++) {
    out.push(level + j * trend + (seasonal[(n + j - 1) % period] as number));
  }
  return out;
}

/** OLS forecast h steps past the end of the series. */
export function linearForecast(ys: number[], h: number): number[] {
  const fit = olsFit(ys);
  const n = ys.length;
  const out: number[] = [];
  for (let j = 1; j <= h; j++) out.push(fit.at(n + j - 1));
  return out;
}

/* ------------------------------ time buckets ------------------------------ */

export type TimeBucket = 'day' | 'week' | 'month' | 'quarter' | 'year';

export const BUCKET_WORDS: Record<TimeBucket, string> = {
  day: 'daily',
  week: 'weekly',
  month: 'monthly',
  quarter: 'quarterly',
  year: 'yearly',
};

const ISO_RE = /^(\d{4})-(\d{2})(?:-(\d{2}))?/;

export function isIsoDateLike(v: string): boolean {
  return ISO_RE.test(v);
}

/** Derive a bucket label from an ISO-ish date string; null when unparseable. */
export function bucketLabel(value: string, bucket: TimeBucket): string | null {
  const m = ISO_RE.exec(value);
  if (!m) return null;
  const y = m[1] as string;
  const mo = m[2] as string;
  const d = m[3];
  switch (bucket) {
    case 'year':
      return y;
    case 'month':
      return `${y}-${mo}`;
    case 'day':
      return d ? value.slice(0, 10) : `${y}-${mo}-01`;
    case 'quarter': {
      const q = Math.floor((Number(mo) - 1) / 3) + 1;
      return `${y}-Q${q}`;
    }
    case 'week': {
      // %W convention: week of year, Monday first day, 00-53 (matches strftime).
      const date = d ? Date.UTC(Number(y), Number(mo) - 1, Number(d)) : Date.UTC(Number(y), Number(mo) - 1, 1);
      const jan1 = Date.UTC(Number(y), 0, 1);
      const doy = Math.floor((date - jan1) / 86_400_000);
      const jan1Dow = new Date(jan1).getUTCDay();
      const w = Math.floor((doy + ((jan1Dow + 6) % 7)) / 7);
      return `${y}-W${String(w).padStart(2, '0')}`;
    }
    default:
      return null;
  }
}

/** Advance a bucket label by `steps` periods (used for forecast x labels). */
export function nextTimeLabel(label: string, steps: number): string {
  let m = /^(\d{4})-(\d{2})$/.exec(label);
  if (m) {
    const total = Number(m[2]) - 1 + steps;
    const y = Number(m[1]) + Math.floor(total / 12);
    const mo = ((total % 12) + 12) % 12;
    return `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label);
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    d.setUTCDate(d.getUTCDate() + steps);
    return d.toISOString().slice(0, 10);
  }
  m = /^(\d{4})-Q([1-4])$/.exec(label);
  if (m) {
    const total = Number(m[2]) - 1 + steps;
    const y = Number(m[1]) + Math.floor(total / 4);
    const q = ((total % 4) + 4) % 4;
    return `${y}-Q${q + 1}`;
  }
  m = /^(\d{4})-W(\d{2})$/.exec(label);
  if (m) {
    let w = Number(m[2]) + steps;
    let y = Number(m[1]);
    while (w > 52) {
      w -= 52;
      y += 1;
    }
    while (w < 1) {
      w += 52;
      y -= 1;
    }
    return `${y}-W${String(w).padStart(2, '0')}`;
  }
  m = /^(\d{4})$/.exec(label);
  if (m) return String(Number(m[1]) + steps);
  return `${label}+${steps}`;
}

/* ------------------------------ histogram binning ------------------------------ */

export interface HistBin {
  bin: string;
  count: number;
  lo: number;
  hi: number;
}

/** Sturges' rule: k = ceil(1 + log2(n)), clamped to 1..60. */
export function sturgesBins(n: number): number {
  return Math.max(1, Math.min(60, Math.ceil(1 + Math.log2(Math.max(1, n)))));
}

export function histogram(values: number[]): HistBin[] {
  const xs = values.filter((v) => Number.isFinite(v));
  if (xs.length === 0) return [];
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  const k = sturgesBins(xs.length);
  if (min === max) {
    return [{ bin: `${roundNum(min, 4)}`, count: xs.length, lo: min, hi: max }];
  }
  const width = (max - min) / k;
  const counts = new Array<number>(k).fill(0);
  for (const x of xs) {
    let idx = Math.floor((x - min) / width);
    if (idx >= k) idx = k - 1;
    if (idx < 0) idx = 0;
    counts[idx]++;
  }
  const bins: HistBin[] = [];
  for (let i = 0; i < k; i++) {
    const lo = min + i * width;
    const hi = min + (i + 1) * width;
    bins.push({
      bin: `${roundNum(lo, 3)}–${roundNum(hi, 3)}`,
      count: counts[i] as number,
      lo: roundNum(lo, 6),
      hi: roundNum(hi, 6),
    });
  }
  return bins;
}
