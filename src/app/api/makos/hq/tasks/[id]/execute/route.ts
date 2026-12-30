/**
 * MAKOS AI HQ API — POST /api/makos/hq/tasks/[id]/execute
 * The heartbeat: checkout → plan → real tool loop → metered report.
 * Returns the finished run with the full step trace.
 */
import { executeTask } from '@/lib/makos/hq/engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 240;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let employeeId: string | undefined;
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.employeeId === 'string') employeeId = body.employeeId;
  } catch {
    /* empty body is fine */
  }

  try {
    const { run } = await executeTask({
      taskId: id,
      employeeId,
      trigger: 'manual',
    });
    return Response.json({ ok: true, data: run });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Heartbeat failed' },
      { status: 400 }
    );
  }
}
