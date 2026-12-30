/**
 * MAKOS API — GET/POST/DELETE /api/makos/humain/memory
 * The master agent's long-term memory store (operator/company/fleet/mission).
 */
import { listMemories, saveMemory, deleteMemory } from '@/lib/makos/humain/memory';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scope = searchParams.get('scope') ?? undefined;
  try {
    return Response.json(await listMemories(scope ?? undefined));
  } catch (err) {
    console.error('[makos:humain:memory] list failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Memory store unavailable' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) return Response.json({ error: 'Field "content" is required' }, { status: 400 });
  try {
    const entry = await saveMemory({
      content,
      scope: typeof body.scope === 'string' ? body.scope : undefined,
      kind: typeof body.kind === 'string' ? body.kind : undefined,
      tags: Array.isArray(body.tags) ? (body.tags as unknown[]).map(String) : undefined,
      importance: typeof body.importance === 'number' ? body.importance : undefined,
    });
    return Response.json(entry);
  } catch (err) {
    console.error('[makos:humain:memory] save failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Save failed' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) return Response.json({ error: 'Query param "id" is required' }, { status: 400 });
  try {
    const ok = await deleteMemory(id);
    if (!ok) return Response.json({ error: 'Memory not found' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    console.error('[makos:humain:memory] delete failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Delete failed' }, { status: 500 });
  }
}
