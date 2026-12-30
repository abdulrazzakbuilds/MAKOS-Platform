// MAKOS mercury/query — Guarded SQL execution.
import { NextRequest, NextResponse } from 'next/server';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { mercuryEngine } from '@/lib/makos/mercury/engine';
import { guardSql } from '@/lib/makos/mercury/sql-guard';

export async function POST(req: NextRequest) {
  const body = await readJson<{ sourceId?: string; sql?: string; chartType?: string }>(req);
  return withMakos(req, async (ctx) => {
    if (!body.sourceId || !body.sql?.trim()) throw new Error('Provide sourceId and sql.');
    const guard = guardSql(body.sql);
    if (!guard.allowed) throw new Error(guard.reason);
    const result = await mercuryEngine.query(body.sourceId, body.sql);
    // Optional chart piggyback (the data-plane display flow)
    let chart: import('@/lib/makos/core/types').ChartSpec | null = null;
    if (body.chartType && body.chartType !== 'table') {
      const { buildChartSpec } = await import('@/lib/makos/mercury/analytics');
      chart = buildChartSpec(result, body.chartType as never, 'Query visualization');
    }
    return {
      columns: result.columns,
      rows: result.rows.slice(0, 200),
      rowCount: result.rowCount,
      durationMs: result.durationMs,
      truncated: result.truncated,
      sql: result.sql,
      chart,
    };
  });
}

export const dynamic = 'force-dynamic';
