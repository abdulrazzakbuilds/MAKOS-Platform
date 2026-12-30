/** MDRC verifications run - POST runs a task's required verification entries
 *  against recorded outputs; GET lists verification records. */
import { db } from '@/lib/db';
import { runTaskVerification } from '@/lib/makos/mdrc/execution/verify';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { taskId?: string };
    if (!body.taskId) return Response.json({ ok: false, error: 'taskId required' }, { status: 400 });
    const task = await db.mdrcTask.findUnique({ where: { id: body.taskId } });
    if (!task) return Response.json({ ok: false, error: 'task not found' }, { status: 404 });
    const exec = await db.mdrcExecution.findFirst({ where: { taskId: body.taskId }, orderBy: { startedAt: 'desc' } });
    if (!exec) return Response.json({ ok: false, error: 'no execution for task' }, { status: 404 });
    const steps = await db.mdrcExecutionStep.findMany({ where: { executionId: exec.id } });
    const outputs: Record<string, Record<string, unknown>> = {};
    for (const s of steps) {
      if (s.status === 'SUCCEEDED') outputs[s.nodeKey] = JSON.parse(s.outputJson) as Record<string, unknown>;
    }
    const required = JSON.parse(task.requiredVerificationJson) as string[];
    const result = await runTaskVerification({ taskId: body.taskId, required, outputs });
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'verification failed' },
      { status: 400 },
    );
  }
}

export async function GET() {
  const rows = await db.mdrcVerification.findMany({ orderBy: { verifiedAt: 'desc' }, take: 100 });
  return Response.json({
    ok: true,
    data: rows.map((v) => ({
      id: v.id,
      taskId: v.taskId,
      nodeKey: v.nodeKey,
      status: v.status,
      detail: JSON.parse(v.detailJson),
      verifiedAt: v.verifiedAt.toISOString(),
    })),
  });
}
