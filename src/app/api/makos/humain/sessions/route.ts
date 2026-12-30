/**
 * MAKOS API — GET/DELETE /api/makos/humain/sessions
 * GET (no id): session summaries. GET ?id=: full session with messages.
 * DELETE ?id=: remove a session (cascades messages).
 */
import { listSessionSummaries, getSessionDetail } from '@/lib/makos/humain/runtime';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  try {
    if (id) {
      const detail = await getSessionDetail(id);
      if (!detail) return Response.json({ error: 'Session not found' }, { status: 404 });
      return Response.json(detail);
    }
    return Response.json(await listSessionSummaries());
  } catch (err) {
    console.error('[makos:humain:sessions] list failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Session registry unavailable' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id) return Response.json({ error: 'Query param "id" is required' }, { status: 400 });
  try {
    const res = await db.humainSession.deleteMany({ where: { id } });
    if (res.count === 0) return Response.json({ error: 'Session not found' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    console.error('[makos:humain:sessions] delete failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Delete failed' }, { status: 500 });
  }
}
