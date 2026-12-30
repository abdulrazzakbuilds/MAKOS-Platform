/**
 * MAKOS API - POST /api/makos/viz/query
 * Body: VizRequest → { artifact, rows, columns, rowCount, durationMs, sql }.
 * Preview + build in one call (the studio calls this on every control change).
 */
import type { VizRequest } from '@/types/makos';
import { executeViz } from '@/lib/makos/viz/engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as VizRequest | { request?: VizRequest };
    const vizRequest = (body && (body as { request?: VizRequest }).request) ?? body;
    const exec = await executeViz(vizRequest as VizRequest);
    return Response.json({
      artifact: exec.artifact,
      rows: exec.rows,
      columns: exec.columns,
      rowCount: exec.rowCount,
      durationMs: exec.durationMs,
      sql: exec.sql,
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Viz query failed' },
      { status: 400 }
    );
  }
}
