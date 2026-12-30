// MAKOS workflows - schedule automation (set / clear a workflow's cadence).
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { setWorkflowSchedule, schedulerTick, schedulerStatus } from '@/lib/makos/mercury/scheduler';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJson<{ enabled?: boolean; intervalMinutes?: number; action?: string }>(req);
  return withMakos(req, async () => {
    const workflow = await db.workflow.findUnique({ where: { id } });
    if (!workflow) throw new Error('Workflow not found.');

    if (body.action === 'tick') {
      const result = await schedulerTick();
      return { ticked: true, ...result, heartbeat: schedulerStatus() };
    }

    const enabled = body.enabled ?? true;
    const intervalMinutes = Math.max(1, Math.floor(Number(body.intervalMinutes ?? 30)));
    if (enabled && workflow.status !== 'active') {
      // Scheduling activates the workflow.
      await db.workflow.update({ where: { id }, data: { status: 'active' } });
    }
    const { schedule, nextRunAt } = await setWorkflowSchedule(id, { enabled, intervalMinutes });
    return {
      id,
      schedule,
      nextRunAt: nextRunAt?.toISOString() ?? null,
      heartbeat: schedulerStatus(),
    };
  });
}

export const dynamic = 'force-dynamic';
