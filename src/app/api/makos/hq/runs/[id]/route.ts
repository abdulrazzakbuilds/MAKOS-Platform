/**
 * MAKOS AI HQ API — GET one run with the full step trace.
 */
import { db } from '@/lib/db';
import type { HqStep } from '@/lib/makos/hq/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const run = await db.hqRun.findUnique({
    where: { id },
    include: { employee: { select: { name: true, avatarColor: true } }, task: { select: { title: true } } },
  });
  if (!run) return Response.json({ ok: false, error: 'Run not found' }, { status: 404 });
  return Response.json({
    ok: true,
    data: {
      id: run.id,
      taskId: run.taskId,
      taskTitle: run.task.title,
      employeeId: run.employeeId,
      employeeName: run.employee.name,
      employeeColor: run.employee.avatarColor,
      status: run.status,
      trigger: run.trigger,
      steps: (JSON.parse(run.stepsJson || '[]') as HqStep[]).map((st) => ({
        ...st,
        args: typeof st.args === 'string' ? (JSON.parse(st.args) as Record<string, unknown>) : st.args,
      })),
      result: run.result,
      model: run.model,
      costCents: run.costCents,
      tokensUsed: run.tokensUsed,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
    },
  });
}
