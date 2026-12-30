/**
 * MAKOS API — POST /api/makos/data/query → QueryResult
 * Read-only enforced by the Mercury SQL guard; access control enforced by the
 * Organization Core policy engine (every datasource query passes decide()).
 */
import { runQuery, SqlGuardError } from '@/lib/makos/mercury/engine';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { decide } from '@/lib/makos/org/policy-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const sql = typeof body.sql === 'string' ? body.sql : '';
  if (!sql.trim()) return Response.json({ error: 'Field "sql" is required' }, { status: 400 });
  const sourceId = typeof body.sourceId === 'string' ? body.sourceId : undefined;

  // ── Organization Core access gate ──
  try {
    const acting = await getActingEmployee(request);
    const decision = await decide({
      companyId: acting.companyId,
      employeeId: acting.employeeId,
      action: 'data.source.read',
      resourceType: 'datasource',
      resourceKey: sourceId ?? 'ad-hoc',
      classification: 'internal',
    });
    if (decision.decision !== 'allow' && decision.decision !== 'allow_with_obligations') {
      return Response.json({ error: `AUTHZ_DENIED: ${decision.reason}` }, { status: 403 });
    }
  } catch (authzErr) {
    const gateErr = authzError(authzErr);
    if (gateErr) return gateErr;
    console.error('[org:gate] data query gate error:', authzErr);
  }

  try {
    const result = await runQuery(sql, { sourceId, sourceName: sourceId ? 'source' : 'ad-hoc' });
    return Response.json(result);
  } catch (err) {
    if (err instanceof SqlGuardError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    console.error('[makos:data/query] failed:', err);
    return Response.json(
      { error: err instanceof Error ? err.message : 'Query failed' },
      { status: 500 }
    );
  }
}
