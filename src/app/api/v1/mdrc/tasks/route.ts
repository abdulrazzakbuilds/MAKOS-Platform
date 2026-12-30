/**
 * MDRC tasks - POST creates a task (goal compiler intake); GET lists tasks.
 * POST body: { title, domainKey, goalPredicate, goalArgs, run?: boolean }
 * When run=true, immediately plans + executes + verifies the governed pipeline.
 */
import { db } from '@/lib/db';
import { createTask, runTask, planTask } from '@/lib/makos/mdrc/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 180;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      title?: string;
      domainKey?: string;
      goalPredicate?: string;
      goalArgs?: Record<string, string>;
      requiredVerification?: string[];
      constraints?: { autonomyLevel?: 'A0' | 'A1' | 'A2' | 'A3' | 'A4'; deadline?: string };
      run?: boolean;
    };
    const task = await createTask({
      title: body.title ?? '',
      domainKey: body.domainKey ?? 'procurement',
      goalPredicate: body.goalPredicate ?? 'audit.completed',
      goalArgs: body.goalArgs ?? {},
      requiredVerification: body.requiredVerification ?? [
        'all_records_accounted_for',
        'report_reconciles_to_findings',
      ],
      constraints: body.constraints,
    });
    if (body.run) {
      const result = await runTask(task.id);
      return Response.json({ ok: true, data: result }, { status: 201 });
    }
    const plan = await planTask(task.id).catch(() => null);
    return Response.json({ ok: true, data: { task, plan } }, { status: 201 });
  } catch (err) {
    const status = err instanceof Error && err.name === 'MdrcError' ? 400 : 500;
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'task creation failed' },
      { status },
    );
  }
}

export async function GET() {
  const tasks = await db.mdrcTask.findMany({ orderBy: { updatedAt: 'desc' }, take: 50 });
  return Response.json({
    ok: true,
    data: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      taskClass: t.taskClass,
      goalPredicate: t.goalPredicate,
      goalArgs: JSON.parse(t.goalArgsJson),
      domainId: t.domainId,
      planId: t.planId,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
  });
}
