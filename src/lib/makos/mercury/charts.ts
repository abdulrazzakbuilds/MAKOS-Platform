/**
 * MAKOS Mercury (data plane) - chart recommendation heuristics.
 */
import type { QueryResult } from '@/types/makos';

export interface ChartRecommendation {
  chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'radar' | 'composed' | 'table';
  xKey: string;
  series: { key: string; label: string }[];
}

function isNumber(v: string | number | null): v is number {
  return typeof v === 'number';
}

function numericColumns(result: QueryResult): string[] {
  return result.columns.filter((col) =>
    result.rows.some((r) => isNumber(r[col]))
  );
}

function textColumns(result: QueryResult): string[] {
  const numeric = new Set(numericColumns(result));
  return result.columns.filter((c) => !numeric.has(c));
}

const DATE_NAME_RE = /(date|month|year|week|day|time|quarter)/i;
const DATE_VALUE_RE = /^\d{4}[-/]\d{1,2}([-/]\d{1,2})?([ T].*)?$/;

function columnLooksTemporal(result: QueryResult, col: string): boolean {
  if (DATE_NAME_RE.test(col)) return true;
  const samples = result.rows.slice(0, 12).map((r) => r[col]);
  const nonNull = samples.filter((v) => v !== null);
  if (nonNull.length === 0) return false;
  const matches = nonNull.filter((v) => typeof v === 'string' && DATE_VALUE_RE.test(v.trim()));
  return matches.length / nonNull.length >= 0.7;
}

function labelize(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/**
 * Heuristic chart picker from a query result + the originating question.
 * Defaults to 'table' when nothing conclusive matches.
 */
export function recommendChart(question: string, result: QueryResult): ChartRecommendation {
  const numeric = numericColumns(result);
  const text = textColumns(result);
  const q = question.toLowerCase();

  if (result.rows.length < 2 || numeric.length === 0) {
    return { chartType: 'table', xKey: '', series: [] };
  }

  const temporal = result.columns.find(
    (c) => text.includes(c) && columnLooksTemporal(result, c)
  );

  // Time series → line (or area).
  if (temporal && numeric.length >= 1) {
    const chartType: 'line' | 'area' = /area/.test(q) ? 'area' : 'line';
    return {
      chartType,
      xKey: temporal,
      series: numeric.slice(0, 3).map((k) => ({ key: k, label: labelize(k) })),
    };
  }

  // 2 numeric + 1 text (or scatter asked explicitly) → scatter.
  const scatterAsk = /scatter|correlat|relationship|cluster/.test(q);
  if ((numeric.length >= 2 && text.length >= 1) || (scatterAsk && numeric.length >= 2)) {
    const x = text[0] ?? numeric[0];
    return {
      chartType: 'scatter',
      xKey: x,
      series: numeric.slice(0, 3).map((k) => ({ key: k, label: labelize(k) })),
    };
  }

  // One numeric + few categories ≤ 8 → pie (or bar if asked).
  const firstText = text[0];
  if (firstText && numeric.length >= 1) {
    const distinct = new Set(result.rows.map((r) => String(r[firstText])));
    if (distinct.size <= 8 && result.rows.length <= 60) {
      if (/pie|share|proportion|percent/.test(q) || distinct.size <= 5) {
        if (!/bar/.test(q)) {
          return {
            chartType: 'pie',
            xKey: firstText,
            series: [{ key: numeric[0], label: labelize(numeric[0]) }],
          };
        }
      }
      return {
        chartType: 'bar',
        xKey: firstText,
        series: numeric.slice(0, 3).map((k) => ({ key: k, label: labelize(k) })),
      };
    }
    return {
      chartType: 'bar',
      xKey: firstText,
      series: numeric.slice(0, 3).map((k) => ({ key: k, label: labelize(k) })),
    };
  }

  return { chartType: 'table', xKey: '', series: [] };
}
