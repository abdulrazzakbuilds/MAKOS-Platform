/**
 * MDRC task detail - GET returns the task, its plan graph, execution steps,
 * checkpoints, verifications and decision records (operator inspectability).
 */
import { db } from '@/lib/db';
import { getTaskView } from '@/lib/makos/mdrc/api';
import { getTaskTrace, verifyTraceChain } from '@/lib/makos/mdrc/trace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const task = await getTaskView(id);
    const executionRow = await db.mdrcExecution.findFirst({
      where: { taskId: id },
      orderBy: { startedAt: 'desc' },
    });
    const taskRow = await db.mdrcTask.findUniqueOrThrow({ where: { id } });
    const executionId = executionRow?.id ?? 'none';
    const [planRow, steps, checkpoints, verifications, decisions, traceEvents, chain] =
      await Promise.all([
        db.mdrcPlan.findFirst({ where: { id: task.planId } }),
        db.mdrcExecutionStep.findMany({ where: { executionId }, orderBy: { startedAt: 'asc' } }),
        db.mdrcCheckpoint.count({ where: { executionId } }),
        db.mdrcVerification.findMany({ where: { taskId: id }, orderBy: { verifiedAt: 'desc' } }),
        db.mdrcDecisionRequest.findMany({ where: { taskId: id }, orderBy: { createdAt: 'desc' } }),
        getTaskTrace(id, taskRow.workspaceId),
        verifyTraceChain(id),
      ]);
    const execution = executionRow;
    return Response.json({
      ok: true,
      data: {
        task,
        plan: planRow
          ? {
              id: planRow.id,
              valid: planRow.valid,
              methodId: planRow.methodId,
              nodes: JSON.parse(planRow.nodesJson),
              edges: JSON.parse(planRow.edgesJson),
              validation: JSON.parse(planRow.validationJson),
            }
          : null,
        execution: execution
          ? {
              id: execution.id,
              status: execution.status,
              stepsDone: execution.stepsDone,
              stepsTotal: execution.stepsTotal,
              resumeCount: execution.resumeCount,
              lastError: execution.lastError,
            }
          : null,
        steps: steps.map((s) => ({
          id: s.id,
          nodeKey: s.nodeKey,
          capability: s.capabilityId,
          status: s.status,
          attempt: s.attempt,
          verified: s.verified,
          error: s.error,
        })),
        checkpoints,
        verifications: verifications.map((v) => ({
          id: v.id,
          nodeKey: v.nodeKey,
          status: v.status,
          detail: JSON.parse(v.detailJson),
        })),
        decisions: decisions.map((d) => ({
          id: d.id,
          provider: d.providerId,
          type: d.decisionType,
          status: d.status,
          question: d.question,
        })),
        trace: traceEvents,
        traceIntegrity: chain,
      },
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'task fetch failed' },
      { status: 404 },
    );
  }
}
