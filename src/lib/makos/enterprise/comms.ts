// ═══════════════════════════════════════════════════════════════════════════
// enterprise/comms.ts — the Communication Centre + Work services: channels,
// typed messages, case-linked cards and cross-department tasks. Membership
// and permissions are evaluated server-side on every read and write
// (PRD §4, §13.4).
// ═══════════════════════════════════════════════════════════════════════════

import { db, appendAudit } from './db';
import { CHANNELS, PERSONAS, personaByCode } from './types';

export interface MessageCard {
  messageType: string;
  body: string;
  meta?: Record<string, unknown>;
  /** Delay in minutes from the case-open moment, for seeded history. */
  at?: Date;
}

// ── Channel resolution ──────────────────────────────────────────────────────

export async function findChannel(name: string) {
  return db.entChannel.findUnique({ where: { tenantId_name: { tenantId: (await requireTenantId()).tenantId, name } } });
}

let tenantIdCache: string | null = null;
export async function requireTenantId(): Promise<{ tenantId: string }> {
  if (tenantIdCache) return { tenantId: tenantIdCache };
  const t = await db.entTenant.findUnique({ where: { key: 'coatings-group' } });
  if (!t) throw new Error('ENTERPRISE_NOT_BOOTED');
  tenantIdCache = t.id;
  return { tenantId: t.id };
}

/** Case channel name: CASE-2019-0001 → #case-2019-0001 */
export function caseChannelName(caseCode: string): string {
  return `#${caseCode.toLowerCase()}`;
}

export async function ensureCaseChannel(caseCode: string) {
  const { tenantId } = await requireTenantId();
  const name = caseChannelName(caseCode);
  const existing = await db.entChannel.findUnique({ where: { tenantId_name: { tenantId, name } } });
  if (existing) return existing;
  const channel = await db.entChannel.create({
    data: {
      tenantId,
      name,
      channelType: 'case',
      description: `Cross-department coordination for ${caseCode}`,
      linkedCaseId: caseCode,
      visibility: 'members',
      originType: 'SYNTHETIC_DEMO',
      sortOrder: 90,
    },
  });
  // Case participants: procurement owner + receiving + finance + compliance
  const members = PERSONAS.filter((p) =>
    p.departmentCode === 'procurement' ||
    (p.departmentCode === 'receiving' && p.demoCode === 'DEMO-EMP-005') ||
    (p.departmentCode === 'finance' && ['DEMO-EMP-003', 'DEMO-EMP-004'].includes(p.demoCode)) ||
    (p.departmentCode === 'compliance' && ['DEMO-EMP-008', 'DEMO-EMP-009'].includes(p.demoCode)) ||
    p.role === 'facilitator'
  );
  for (const m of members) {
    await db.entChannelMember.create({
      data: { channelId: channel.id, employeeCode: m.demoCode, memberRole: m.departmentCode === 'procurement' ? 'owner' : 'member' },
    });
  }
  return channel;
}

/** Server-side membership evaluation for every read/write. */
export async function canAccessChannel(employeeCode: string, channelName: string): Promise<boolean> {
  const persona = personaByCode(employeeCode);
  if (!persona) return false;
  const { tenantId } = await requireTenantId();
  const channel = await db.entChannel.findUnique({ where: { tenantId_name: { tenantId, name: channelName } } });
  if (!channel) return false;
  // Case channels: explicit membership list (assignment-derived)
  if (channel.channelType === 'case') {
    const member = await db.entChannelMember.findUnique({
      where: { channelId_employeeCode: { channelId: channel.id, employeeCode } },
    });
    return !!member || persona.role === 'facilitator';
  }
  const spec = CHANNELS.find((c) => c.name === channelName);
  if (!spec) return false;
  if (spec.visibility === 'open') return true;
  return spec.memberDepartments.includes(persona.departmentCode);
}

export async function postMessage(params: {
  channelName: string;
  senderType: 'employee' | 'system' | 'agent';
  senderCode?: string;
  senderName: string;
  messageType: string;
  body: string;
  meta?: Record<string, unknown>;
  at?: Date;
}) {
  const { tenantId } = await requireTenantId();
  const channel = await db.entChannel.findUnique({ where: { tenantId_name: { tenantId, name: params.channelName } } });
  if (!channel) throw new Error('CHANNEL_NOT_FOUND:' + params.channelName);
  const msg = await db.entMessage.create({
    data: {
      channelId: channel.id,
      senderType: params.senderType,
      senderCode: params.senderCode ?? null,
      senderName: params.senderName,
      messageType: params.messageType,
      body: params.body,
      metaJson: JSON.stringify(params.meta ?? {}),
      originType: params.senderType === 'employee' ? 'SYNTHETIC_DEMO' : params.senderType === 'agent' ? 'DERIVED' : 'SYNTHETIC_DEMO',
      createdAt: params.at ?? new Date(),
    },
  });
  if (params.senderType === 'employee') {
    await appendAudit({
      actorType: 'employee',
      actorCode: params.senderCode ?? 'unknown',
      eventType: 'message_posted',
      payload: { channel: params.channelName, messageId: msg.id },
      originType: 'SYNTHETIC_DEMO',
    });
  }
  return msg;
}

export async function channelMessages(channelName: string, limit = 80) {
  const { tenantId } = await requireTenantId();
  const channel = await db.entChannel.findUnique({ where: { tenantId_name: { tenantId, name: channelName } } });
  if (!channel) return null;
  const messages = await db.entMessage.findMany({
    where: { channelId: channel.id },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  return { channel, messages };
}

// ── Cross-department tasks (PRD §4.5) ───────────────────────────────────────

export async function createTask(params: {
  caseCode: string;
  stepKey: string;
  title: string;
  description: string;
  requesterCode: string;
  requestDeptCode: string;
  targetDeptCode: string;
  assigneeCode: string | null;
  requiredRole: string;
  priority: string;
  dueAt?: Date | null;
  acceptanceCriteria: string;
  evidence?: unknown[];
  at?: Date;
}) {
  const task = await db.entTask.create({
    data: {
      caseCode: params.caseCode,
      stepKey: params.stepKey,
      title: params.title,
      description: params.description,
      requesterCode: params.requesterCode,
      requestDeptCode: params.requestDeptCode,
      targetDeptCode: params.targetDeptCode,
      assigneeCode: params.assigneeCode,
      requiredRole: params.requiredRole,
      status: params.assigneeCode ? 'ASSIGNED' : 'OPEN',
      priority: params.priority,
      dueAt: params.dueAt ?? null,
      acceptanceCriteria: params.acceptanceCriteria,
      evidenceJson: JSON.stringify(params.evidence ?? []),
      originType: 'SYNTHETIC_DEMO',
      createdAt: params.at ?? new Date(),
    },
  });
  await db.entTaskEvent.create({
    data: {
      taskId: task.id,
      eventType: params.assigneeCode ? 'assigned' : 'created',
      actorCode: params.requesterCode,
      payloadJson: JSON.stringify({ to: params.assigneeCode }),
      createdAt: params.at ?? new Date(),
    },
  });
  return task;
}

export async function taskAction(params: {
  taskId: string;
  actorCode: string;
  action: 'accept' | 'start' | 'complete' | 'comment' | 'reassign' | 'reject';
  note?: string;
  assigneeCode?: string;
}) {
  const task = await db.entTask.findUnique({ where: { id: params.taskId } });
  if (!task) throw new Error('TASK_NOT_FOUND');
  const persona = personaByCode(params.actorCode);
  if (!persona) throw new Error('ACTOR_UNKNOWN');

  // Permission: work actions require task.work + assignment or same department;
  // reassignment requires task.assign in the requesting department.
  if (params.action === 'reassign') {
    if (!persona.capabilities.includes('task.assign')) throw new Error('FORBIDDEN:task.assign required');
    if (persona.departmentCode !== task.requestDeptCode && persona.role !== 'facilitator') {
      throw new Error('FORBIDDEN:reassignment outside requesting department');
    }
  } else if (!persona.capabilities.includes('task.work')) {
    throw new Error('FORBIDDEN:task.work required');
  } else if (
    params.action !== 'comment' &&
    task.assigneeCode &&
    task.assigneeCode !== params.actorCode &&
    persona.departmentCode !== task.targetDeptCode &&
    persona.role !== 'facilitator'
  ) {
    throw new Error('FORBIDDEN:task belongs to another department');
  }

  const now = new Date();
  const transitions: Record<string, string> = {
    accept: 'ACCEPTED',
    start: 'IN_PROGRESS',
    complete: 'COMPLETED',
    reject: 'REJECTED',
  };
  const data: Record<string, unknown> = {};
  if (transitions[params.action]) data.status = transitions[params.action];
  if (params.action === 'complete') {
    data.completionNote = params.note ?? '';
    data.status = 'COMPLETED';
  }
  if (params.action === 'reassign') {
    data.assigneeCode = params.assigneeCode ?? null;
    data.status = params.assigneeCode ? 'ASSIGNED' : 'OPEN';
  }
  await db.entTask.update({ where: { id: task.id }, data });
  await db.entTaskEvent.create({
    data: {
      taskId: task.id,
      eventType: params.action,
      actorCode: params.actorCode,
      payloadJson: JSON.stringify({ note: params.note ?? '', to: params.assigneeCode ?? null }),
    },
  });
  await appendAudit({
    actorType: 'employee',
    actorCode: params.actorCode,
    eventType: `task_${params.action}`,
    payload: { taskId: task.id, caseCode: task.caseCode, note: params.note ?? '' },
    originType: 'SYNTHETIC_DEMO',
  });

  // TASK_CARD echo to the case channel
  const personaTarget = params.action === 'reassign' ? personaByCode(params.assigneeCode ?? '') : persona;
  const caseChannel = caseChannelName(task.caseCode);
  const labels: Record<string, string> = {
    accept: 'accepted', start: 'started', complete: 'completed', comment: 'commented on', reassign: 'reassigned', reject: 'rejected',
  };
  await postMessage({
    channelName: caseChannel,
    senderType: 'system',
    senderName: 'MAKOS Workflow',
    messageType: 'TASK_CARD',
    body: `${persona.displayName} ${labels[params.action]} the task “${task.title}”${params.note ? ` — “${params.note}”` : ''}.`,
    meta: {
      taskCard: {
        taskId: task.id,
        title: task.title,
        caseCode: task.caseCode,
        action: params.action,
        actor: { code: persona.demoCode, name: persona.displayName, title: persona.title },
        target: personaTarget ? { code: personaTarget.demoCode, name: personaTarget.displayName } : undefined,
        note: params.note ?? '',
      },
    },
  }).catch(() => undefined); // case channel may not exist for non-case tasks

  return db.entTask.findUnique({ where: { id: task.id } });
}
