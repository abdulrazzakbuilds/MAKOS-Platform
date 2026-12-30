/**
 * MAKOS MCTX API - GET /api/makos/mctx/sources
 * The compiled source registry: logical URIs, visibility labels, revision
 * pointers, unit/chunk counts, MAKOS doc-id mapping.
 */
import { listSources } from '@/lib/makos/mctx/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') ?? 200)));
    return Response.json({ ok: true, data: { sources: listSources(limit) } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MCTX sources failed' },
      { status: 500 }
    );
  }
}
