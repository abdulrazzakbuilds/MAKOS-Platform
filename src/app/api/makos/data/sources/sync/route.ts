/**
 * MAKOS API — POST /api/makos/data/sources/sync
 * Body {id} (or query param ?id=) → SyncResult.
 * Internal sources re-introspect; external sources attempt a real connection
 * and fall back to a schema-faithful bridge mirror when unreachable.
 */
import { syncSource } from '@/lib/makos/mercury/connectors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const url = new URL(request.url);
  let id = url.searchParams.get('id') ?? '';

  if (!id) {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (typeof body.id === 'string') id = body.id;
    } catch {
      // No usable body — the missing-id error below covers it.
    }
  }

  if (!id || !id.trim()) {
    return Response.json(
      { error: 'Field "id" is required (query param or JSON body).' },
      { status: 400 }
    );
  }

  try {
    const result = await syncSource(id.trim());
    return Response.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed';
    if (message.toLowerCase().includes('not found')) {
      return Response.json({ error: message }, { status: 404 });
    }
    console.error('[makos:data/sources/sync] failed:', err);
    return Response.json({ error: message }, { status: 400 });
  }
}
