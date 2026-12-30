/**
 * MAKOS AI HQ API - POST /api/makos/hq/tasks/[id]/resume
 *
 * Memory Core: resume an interrupted long task from its durable checkpoint
 * with the same employee - or hand it to a NEW AI (any employeeId) - and
 * continue from exactly step N without loss.
 */
import { resumeTask, forceCheckpoint } from '@/lib/makos/hq/engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 240;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let employeeId: string | undefined;
  let action: string | undefined;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.employeeId === 'string') employeeId = body.employeeId;
    if (typeof body.action === 'string') action = body.action;
  } catch {
    /* empty body is fine */
  }

  try {
    if (action === 'checkpoint') {
      const result = await forceCheckpoint(id);
      return Response.json({ ok: true, data: result });
    }
    const { run } = await resumeTask(id, employeeId);
    return Response.json({ ok: true, data: run });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Resume failed' },
      { status: 400 }
    );
  }
}
