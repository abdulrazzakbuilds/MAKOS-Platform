/**
 * MDRC → AI HQ bridge. PRD §4.5/§15.1: MDRC owns semantic decomposition; the
 * organization layer owns agent assignment/execution. The bridge creates an
 * organizational task, assigns an employee and runs the governed pipeline —
 * no dual writers: MDRC records reference the HqRun id.
 */

import { db } from '@/lib/db';
import { executeTask } from '../../hq/engine';
import { trace } from '../trace';

export interface DelegationResult {
  hqTaskId: string;
  runId: string;
  runStatus: string;
  summary: string;
}

/** Delegate a bounded specialist instruction to an organization AI employee. */
export async function delegateResearch(args: {
  instruction: string;
  employeeName: string;
  taskId?: string;
  workspaceId?: string;
}): Promise<string> {
  const result = await delegateTask(args);
  return result.summary;
}

export async function delegateTask(args: {
  instruction: string;
  employeeName: string;
  taskId?: string;
  workspaceId?: string;
}): Promise<DelegationResult> {
  // Find the employee by name (case-insensitive; fall back to any active member).
  const byName = await db.hqEmployee.findFirst({
    where: { name: { contains: args.employeeName } , status: { not: 'offboarded' } },
    orderBy: { updatedAt: 'desc' },
  });
  const employee =
    byName ??
    (await db.hqEmployee.findFirst({ where: { status: { not: 'offboarded' } } }));
  if (!employee) throw new Error('no active AI employee available — hire one in AI HQ first');

  const hqTask = await db.hqTask.create({
    data: {
      title: `MDRC delegation — ${args.instruction.slice(0, 60)}`,
      description: args.instruction,
      status: 'queued',
      assigneeId: employee.id,
      tagsJson: JSON.stringify(['mdrc', 'delegation']),
    },
  });

  const exec = await executeTask({ taskId: hqTask.id, employeeId: employee.id, trigger: 'delegation' });
  const run = exec.run as unknown as { id: string; status: string; result: string };

  await trace({
    taskId: args.taskId,
    layer: 'capability',
    eventType: 'bridge.hq.delegated',
    payload: {
      hqTaskId: hqTask.id,
      runId: run.id,
      employee: employee.name,
      status: run.status,
    },
  });

  return {
    hqTaskId: hqTask.id,
    runId: run.id,
    runStatus: run.status,
    summary: (run.result ?? '').slice(0, 800) || `delegated to ${employee.name} (${run.status})`,
  };
}
