/**
 * MDRC trace ledger — append-only, hash-chained event records.
 * PRD §16.5: events are immutable; corrections are new events.
 * PRD §20.1: one trace spans intake → knowledge → rules → planner →
 * policy → capability → execution → verification.
 */

import { db } from '@/lib/db';
import {
  canonicalJson,
  contentHash,
  traceId,
  type TraceLayer,
} from './kernel';

export interface TraceInput {
  taskId?: string;
  workspaceId?: string;
  layer: TraceLayer;
  eventType: string;
  payload?: Record<string, unknown>;
  correlationId?: string;
  causationId?: string;
}

/**
 * Append one trace event. The hash chain: payloadHash = sha256(canonical payload),
 * prevEventHash = payloadHash of this task's previous event (integrity chain).
 */
export async function trace(input: TraceInput): Promise<string> {
  const workspaceId = input.workspaceId ?? (await defaultWorkspaceId());
  const payload = input.payload ?? {};
  const payloadHash = contentHash(payload);

  let prevEventHash = '';
  if (input.taskId) {
    const prev = await db.mdrcTraceEvent.findFirst({
      where: { taskId: input.taskId },
      orderBy: { createdAt: 'desc' },
      select: { payloadHash: true },
    });
    prevEventHash = prev?.payloadHash ?? '';
  }

  const id = traceId();
  await db.mdrcTraceEvent.create({
    data: {
      id,
      taskId: input.taskId ?? '',
      workspaceId,
      layer: input.layer,
      eventType: input.eventType,
      payloadJson: JSON.stringify(payload),
      payloadHash,
      prevEventHash,
      correlationId: input.correlationId ?? id,
      causationId: input.causationId ?? '',
    },
  });
  return id;
}

/** Verify the hash chain of a task's ledger (audit integrity, PRD §19.6). */
export async function verifyTraceChain(taskId: string): Promise<{
  intact: boolean;
  events: number;
  brokenAt: string | null;
}> {
  const events = await db.mdrcTraceEvent.findMany({
    where: { taskId },
    orderBy: { createdAt: 'asc' },
  });
  let prev = '';
  for (const e of events) {
    const expected = contentHash(JSON.parse(e.payloadJson));
    if (e.payloadHash !== expected) return { intact: false, events: events.length, brokenAt: e.id };
    if (e.prevEventHash !== prev) return { intact: false, events: events.length, brokenAt: e.id };
    prev = e.payloadHash;
  }
  return { intact: true, events: events.length, brokenAt: null };
}

/** Tenant-safe trace fetch for the UI/API. */
export async function getTaskTrace(taskId: string, workspaceId: string) {
  const events = await db.mdrcTraceEvent.findMany({
    where: { taskId },
    orderBy: { createdAt: 'asc' },
  });
  // Tenant isolation: never leak another workspace's trace rows.
  return events.filter((e) => e.workspaceId === workspaceId).map(deserializeEvent);
}

export function deserializeEvent(e: {
  id: string;
  layer: string;
  eventType: string;
  payloadJson: string;
  payloadHash: string;
  prevEventHash: string;
  createdAt: Date;
  taskId: string;
  correlationId: string;
}) {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(e.payloadJson) as Record<string, unknown>;
  } catch {
    payload = { raw: e.payloadJson };
  }
  return {
    id: e.id,
    taskId: e.taskId,
    layer: e.layer,
    eventType: e.eventType,
    payload,
    payloadHash: e.payloadHash,
    prevEventHash: e.prevEventHash,
    correlationId: e.correlationId,
    at: e.createdAt.toISOString(),
  };
}

/** Cached workspace id — the single MAKOS workspace is the MDRC tenant. */
let cachedWorkspaceId: string | null = null;
export async function defaultWorkspaceId(): Promise<string> {
  if (cachedWorkspaceId) return cachedWorkspaceId;
  const ws = await db.workspace.findFirst({ select: { id: true } });
  if (!ws) throw new Error('MDRC: no workspace exists — bootstrap MAKOS first');
  cachedWorkspaceId = ws.id;
  return cachedWorkspaceId;
}

export function invalidateWorkspaceCache(): void {
  cachedWorkspaceId = null;
}
