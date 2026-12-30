/**
 * MAKOS MCTX API - POST /api/makos/mctx/verify
 *
 * Verify artifact integrity: application id, schema version, SQLite
 * integrity + foreign key checks, active generation validity, FTS coverage,
 * metadata counts - and (deep) sampled chunk-hash recomputation.
 */
import { verifyWorkspaceArtifact } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { deep?: boolean };
    const report = verifyWorkspaceArtifact(body.deep === true);
    return Response.json({ ok: report.ok, data: report });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX verify failed' },
      { status: 500 }
    );
  }
}
