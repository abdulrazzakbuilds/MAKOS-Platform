/** MDRC traces — GET the full decision/execution trace for a task, with the
 *  hash-chain integrity verdict (PRD §20.1 operator inspectability). */
import { db } from '@/lib/db';
import { getTaskTrace, verifyTraceChain } from '@/lib/makos/mdrc/trace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const task = await db.mdrcTask.findUnique({ where: { id } });
    if (!task) return Response.json({ ok: false, error: 'task not found' }, { status: 404 });
    const [events, integrity] = await Promise.all([
      getTaskTrace(id, task.workspaceId),
      verifyTraceChain(id),
    ]);
    return Response.json({
      ok: true,
      data: {
        taskId: id,
        integrity,
        layers: integrity.events,
        events,
      },
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'trace fetch failed' },
      { status: 400 },
    );
  }
}
