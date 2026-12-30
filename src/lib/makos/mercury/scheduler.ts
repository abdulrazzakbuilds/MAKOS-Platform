/**
 * MAKOS Workflow Scheduler — the automation heartbeat.
 *
 * Stitched from the proven agent-platform scheduler pattern:
 *   · a single in-process 60s tick (guarded by a module-level lock so
 *     hot-reload never double-fires)
 *   · at-most-once semantics: `nextRunAt` is advanced BEFORE the workflow
 *     dispatches, so a crash mid-run never re-fires the same occurrence
 *   · due workflows run through the full AWEL engine with real nodes —
 *     including AI employees and governed tools
 *   · every fired occurrence lands in the normal WorkflowRun history
 */

import { db } from '@/lib/db';
import { mercuryEngine } from './engine';
import type { AwelRunState } from '../core/types';

export interface ScheduleSpec {
  enabled: boolean;
  /** Fixed interval between runs, in minutes (>= 1). */
  intervalMinutes: number;
}

const TICK_MS = 60_000;
const MIN_INTERVAL_MINUTES = 1;

let tickTimer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export function parseSchedule(json: string | null | undefined): ScheduleSpec | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as { enabled?: boolean; intervalMinutes?: number };
    const intervalMinutes = Number(raw.intervalMinutes);
    if (!raw.enabled || !Number.isFinite(intervalMinutes) || intervalMinutes < MIN_INTERVAL_MINUTES) {
      return null;
    }
    return { enabled: true, intervalMinutes: Math.floor(intervalMinutes) };
  } catch {
    return null;
  }
}

function computeNextRun(intervalMinutes: number, from = new Date()): Date {
  return new Date(from.getTime() + intervalMinutes * 60_000);
}

/** Set (or clear) a workflow's automation schedule. */
export async function setWorkflowSchedule(
  workflowId: string,
  spec: { enabled: boolean; intervalMinutes: number }
): Promise<{ schedule: ScheduleSpec | null; nextRunAt: Date | null }> {
  const schedule = parseSchedule(JSON.stringify(spec));
  const wf = await db.workflow.update({
    where: { id: workflowId },
    data: schedule
      ? { scheduleJson: JSON.stringify(schedule), nextRunAt: computeNextRun(schedule.intervalMinutes) }
      : { scheduleJson: null, nextRunAt: null },
  });
  return { schedule, nextRunAt: wf.nextRunAt };
}

/** Run one scheduled occurrence of a workflow (full AWEL execution). */
async function fireWorkflow(workflowId: string): Promise<void> {
  const workflow = await db.workflow.findUnique({ where: { id: workflowId } });
  if (!workflow || workflow.status !== 'active') return;
  const dag = JSON.parse(workflow.dagJson || '{}');
  const run = await db.workflowRun.create({
    data: { workflowId: workflow.id, status: 'running', threadId: null },
  });
  const t0 = Date.now();
  let status = 'failed';
  try {
    const state = (await mercuryEngine.runWorkflow({
      workflowId: workflow.id,
      runId: run.id,
      graph: dag,
    })) as AwelRunState;
    status = state.status === 'succeeded' ? 'succeeded' : 'failed';
  } catch (err) {
    console.error(`[makos:scheduler] workflow ${workflow.name} failed:`, err instanceof Error ? err.message : err);
  } finally {
    await db.workflowRun.update({
      where: { id: run.id },
      data: { status, durationMs: Date.now() - t0 },
    });
    await db.workflow.update({
      where: { id: workflow.id },
      data: { lastRunAt: new Date(), lastRunStatus: status },
    });
  }
}

/**
 * One scheduler tick: claim every due workflow, advance its nextRunAt first
 * (at-most-once), then dispatch. Never throws — a bad workflow never kills
 * the heartbeat.
 */
export async function schedulerTick(): Promise<{ fired: string[] }> {
  if (ticking) return { fired: [] };
  ticking = true;
  const fired: string[] = [];
  try {
    const due = await db.workflow.findMany({
      where: { scheduleJson: { not: null }, nextRunAt: { lte: new Date() }, status: 'active' },
      take: 5,
    });
    for (const wf of due) {
      const schedule = parseSchedule(wf.scheduleJson);
      if (!schedule) continue;
      // Claim the occurrence BEFORE dispatching — crash-safe, at-most-once.
      const next = computeNextRun(schedule.intervalMinutes);
      await db.workflow.update({ where: { id: wf.id }, data: { nextRunAt: next } });
      fired.push(wf.name);
      try {
        await fireWorkflow(wf.id);
      } catch (err) {
        console.error('[makos:scheduler] fire failed:', err instanceof Error ? err.message : err);
      }
    }
  } catch (err) {
    console.error('[makos:scheduler] tick failed:', err instanceof Error ? err.message : err);
  } finally {
    ticking = false;
  }
  return { fired };
}

/** Start the heartbeat (idempotent — safe to call on every boot). */
export function startScheduler(): void {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    void schedulerTick();
  }, TICK_MS);
  // First tick shortly after boot so freshly-scheduled automations fire soon.
  setTimeout(() => void schedulerTick(), 5_000);
  console.log('[makos:scheduler] automation heartbeat online (60s tick)');
}

export function schedulerStatus(): { online: boolean; tickSeconds: number } {
  return { online: !!tickTimer, tickSeconds: TICK_MS / 1000 };
}
