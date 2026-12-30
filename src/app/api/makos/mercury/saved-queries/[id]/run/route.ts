// MAKOS mercury/saved-queries/[id]/run — re-execute a saved query, bumping
// runCount + lastRunAt. Returns the same shape as `mercury/query` so the
// Data Studio can drop the result straight into its existing renderer.
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';
import { mercuryEngine } from '@/lib/makos/mercury/engine';
import { guardSql } from '@/lib/makos/mercury/sql-guard';

interface RunBody {
  chartType?: string;
  /** Optional bind-params for parameterized queries. */
  params?: Record<string, string | number>;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const body = await readJson<RunBody>(req);
    const sq = await db.savedQuery.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!sq) throw new Error('Saved query not found.');

    const guard = guardSql(sq.sqlText);
    if (!guard.allowed) throw new Error(`SQL rejected: ${guard.reason}`);

    const sourceId = sq.dataSourceId ?? ctx.datasourceId ?? undefined;
    if (!sourceId) throw new Error('No datasource bound to this saved query.');

    const result = await mercuryEngine.query(sourceId, sq.sqlText);

    let chart: import('@/lib/makos/core/types').ChartSpec | null = null;
    if (body.chartType && body.chartType !== 'table') {
      const { buildChartSpec } = await import('@/lib/makos/mercury/analytics');
      chart = buildChartSpec(result, body.chartType as never, sq.name);
    }

    await db.savedQuery.update({
      where: { id },
      data: {
        runCount: { increment: 1 },
        lastRunAt: new Date(),
      },
    });
    await audit({
      plane: 'mercury',
      action: 'saved_query.run',
      resourceType: 'SavedQuery',
      resourceId: id,
      status: 'ok',
      details: { name: sq.name, rowCount: result.rowCount, durationMs: result.durationMs },
    });

    return {
      columns: result.columns,
      rows: result.rows.slice(0, 200),
      rowCount: result.rowCount,
      durationMs: result.durationMs,
      truncated: result.truncated,
      sql: result.sql,
      chart,
      savedQueryId: id,
      savedQueryName: sq.name,
    };
  });
}

export const dynamic = 'force-dynamic';
