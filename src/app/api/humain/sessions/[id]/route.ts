/**
 * HUMAIN API — GET /api/humain/sessions/[id] → full replayable session
 *               DELETE /api/humain/sessions/[id] → remove session
 */
import { getSessionDetail, deleteSession } from '@/lib/humain/sessions';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const detail = await getSessionDetail(id);
    if (!detail) return Response.json({ error: 'Session not found' }, { status: 404 });
    return Response.json(detail);
  } catch (err) {
    console.error('[humain:sessions] detail failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Failed to load session' }, { status: 500 });
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const ok = await deleteSession(id);
    if (!ok) return Response.json({ error: 'Session not found' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    console.error('[humain:sessions] delete failed:', err instanceof Error ? err.message : err);
    return Response.json({ error: 'Failed to delete session' }, { status: 500 });
  }
}
