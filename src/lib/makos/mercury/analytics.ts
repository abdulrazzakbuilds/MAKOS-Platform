// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mercury/analytics.ts — Analytics & visualization engine.
// Port of the data-plane's `chat_dashboard` scene: turning query results into chart
// specifications (their ECharts payload → MAKOS chart spec) with automatic
// dimension/measure detection and display-type-aware rendering.
// ═══════════════════════════════════════════════════════════════════════════

import type { ChartSpec, QueryResult } from '../core/types';
import { displayTypeToChartType, type DisplayType } from './sql-generator';

/**
 * Auto-build a chart spec from a query result:
 *   • dimension = first low-cardinality text/date column (or the smallest
 *     cardinality column when all numeric)
 *   • measures   = numeric columns (up to 3 for readability)
 *   • pie needs exactly one measure; scatter needs two numerics
 */
export function buildChartSpec(
  result: QueryResult,
  displayType: DisplayType = 'Bar Chart',
  title = 'Query visualization'
): ChartSpec | null {
  if (result.rows.length < 2 || result.columns.length < 2) return null;

  const sample = result.rows.slice(0, 50);
  const cardinality = new Map<string, number>();
  for (const col of result.columns) {
    cardinality.set(col, new Set(sample.map((r) => String(r[col]))).size);
  }

  const numericCols = result.columns.filter((col) =>
    sample.some((r) => typeof r[col] === 'number')
  );
  const textCols = result.columns.filter((col) => !numericCols.includes(col));

  let xKey: string | undefined;
  if (textCols.length > 0) {
    // Prefer the text column with moderate cardinality (2..~40 distinct)
    xKey =
      textCols.find((c) => {
        const card = cardinality.get(c) ?? 0;
        return card >= 1 && card <= Math.max(8, sample.length);
      }) ?? textCols[0];
  } else if (result.columns.length >= 2) {
    // All numeric — use the lowest-cardinality column as the dimension
    xKey = [...result.columns].sort(
      (a, b) => (cardinality.get(a) ?? 0) - (cardinality.get(b) ?? 0)
    )[0];
  }
  if (!xKey) return null;

  let yKeys = numericCols.filter((c) => c !== xKey).slice(0, 3);
  if (yKeys.length === 0) {
    // No measures — count occurrences per dimension (bar of frequencies)
    const counts = new Map<string, number>();
    for (const row of result.rows) {
      const key = String(row[xKey]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return {
      chartType: displayTypeToChartType(displayType),
      title,
      xKey,
      yKeys: ['count'],
      data: [...counts.entries()]
        .slice(0, 30)
        .map(([k, count]) => ({ [xKey]: k, count })),
      xLabel: xKey,
      yLabel: 'count',
    };
  }

  const chartType = displayTypeToChartType(displayType);
  if (chartType === 'pie') yKeys = yKeys.slice(0, 1);
  if (chartType === 'scatter' && numericCols.length >= 2) {
    const [a, b] = numericCols.slice(0, 2);
    return {
      chartType,
      title,
      xKey: a,
      yKeys: [b],
      data: result.rows.slice(0, 200) as Record<string, unknown>[],
      xLabel: a,
      yLabel: b,
    };
  }

  return {
    chartType,
    title,
    xKey,
    yKeys,
    data: result.rows.slice(0, 50) as Record<string, unknown>[],
    xLabel: xKey,
    yLabel: yKeys.join(', '),
  };
}

/** Render a query result as a markdown table artifact (report building block). */
export function resultToMarkdownTable(result: QueryResult, title: string): string {
  const head = `| ${result.columns.join(' | ')} |`;
  const sep = `| ${result.columns.map(() => '---').join(' | ')} |`;
  const rows = result.rows
    .slice(0, 25)
    .map((r) => `| ${result.columns.map((c) => formatCell(r[c])).join(' | ')} |`);
  return [`### ${title}`, '', head, sep, ...rows].join('\n');
}

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') {
    return Number.isInteger(v) ? String(v) : v.toFixed(2);
  }
  return String(v).slice(0, 60);
}

/** Export result to CSV (download artifact). */
export function resultToCsv(result: QueryResult): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [
    result.columns.map(esc).join(','),
    ...result.rows.map((r) => result.columns.map((c) => esc(r[c])).join(',')),
  ].join('\n');
}
