// ═══════════════════════════════════════════════════════════════════════════
// enterprise/facilitator.ts — the lab-only facilitator console: demo reset,
// synthetic event injection (scenario overlay), policy date shifts and
// provider outage simulation. Every action is capability-gated and
// audited (PRD §6.9, §13.6.11).
// ═══════════════════════════════════════════════════════════════════════════

import { db, appendAudit } from './db';
import { invalidateForOverlay } from './ccl';
import { postMessage, caseChannelName } from './comms';
import { personaByCode } from './types';

export async function assertFacilitator(actorCode: string) {
  const persona = personaByCode(actorCode);
  if (!persona || !persona.capabilities.includes('facilitator.control')) {
    await appendAudit({
      actorType: 'employee', actorCode, eventType: 'facilitator_denied',
      payload: { reason: 'facilitator.control capability required' },
    });
    throw Object.assign(new Error('FORBIDDEN: facilitator console requires the facilitator role (DEMO-EMP-012)'), { httpStatus: 403 });
  }
  return persona;
}

/** Demo reset semantics (PRD §22.4): clear task/case/message/approval/action/
 *  CCL/scenario state; preserve the raw import, policy corpus, tenant org. */
export async function demoReset(actorCode: string) {
  await assertFacilitator(actorCode);
  const caseChannels = await db.entChannel.findMany({ where: { channelType: 'case' }, select: { id: true } });
  const caseChannelIds = caseChannels.map((c) => c.id);
  await db.entTaskEvent.deleteMany({});
  await db.entTask.deleteMany({});
  await db.entMessage.deleteMany({});
  if (caseChannelIds.length) {
    await db.entChannelMember.deleteMany({ where: { channelId: { in: caseChannelIds } } });
  }
  await db.entChannel.deleteMany({ where: { channelType: 'case' } });
  await db.entSandboxAction.deleteMany({});
  await db.entApprovalRequest.deleteMany({});
  await db.entRuleResult.deleteMany({});
  await db.entOrchestratorRun.deleteMany({});
  await db.entEvidence.deleteMany({});
  await db.entCclEntry.deleteMany({});
  await db.entScenarioOverlay.deleteMany({});
  await db.entCase.deleteMany({});

  // Re-seed the ambient shell so the workspace looks alive
  const { seedOrgShell } = await import('./seed');
  await db.entAuditEvent.deleteMany({});
  await appendAudit({
    actorType: 'facilitator', actorCode, eventType: 'demo_reset',
    payload: { scope: 'cases|tasks|messages|approvals|actions|ccl|overlays preserved: import|policy|org' },
    originType: 'SYNTHETIC_DEMO',
  });
  await seedOrgShell();
  const chain = await db.entAuditEvent.count({});
  return { reset: true, auditEntries: chain };
}

/** Inject a synthetic goods-receipt event into the scenario overlay (never
 *  into the immutable import). Bumps the overlay version → CCL marks the
 *  dependent subtasks STALE → the next audit partially recomputes. */
export async function injectSyntheticReceipt(actorCode: string, sourceCaseId: string, eventTime?: string) {
  await assertFacilitator(actorCode);
  const item = await db.entPurchaseItem.findUnique({ where: { caseId: sourceCaseId } });
  if (!item) throw Object.assign(new Error('SOURCE_CASE_NOT_FOUND'), { httpStatus: 404 });

  const last = await db.entScenarioOverlay.findFirst({
    where: { caseId: sourceCaseId }, orderBy: { scenarioVersion: 'desc' },
  });
  const version = (last?.scenarioVersion ?? 0) + 1;
  const grEvents = await db.entBpiEvent.findMany({
    where: { caseId: sourceCaseId, activity: 'Record Goods Receipt' },
  });
  const grCum = grEvents.length ? grEvents[grEvents.length - 1].cumNet : item.amount;
  const overlay = await db.entScenarioOverlay.create({
    data: {
      caseId: sourceCaseId,
      overlayType: 'synthetic_goods_receipt',
      payloadJson: JSON.stringify({
        activity: 'Record Goods Receipt',
        eventTime: eventTime ?? new Date().toISOString(),
        actorCode: 'DEMO-EMP-005',
        cumNet: grCum,
        note: 'Synthetic receipt injected by the facilitator for the CCL invalidation demo.',
      }),
      scenarioVersion: version,
      createdBy: actorCode,
      originType: 'SIMULATED_ACTION',
    },
  });
  const affected = await invalidateForOverlay(sourceCaseId);
  await appendAudit({
    actorType: 'facilitator', actorCode, eventType: 'scenario_injected',
    payload: { overlayId: overlay.id, caseId: sourceCaseId, scenarioVersion: version, invalidatedSubtasks: affected },
    originType: 'SIMULATED_ACTION',
  });

  const entCase = await db.entCase.findFirst({ where: { sourceCaseId } });
  if (entCase) {
    await postMessage({
      channelName: caseChannelName(entCase.caseCode),
      senderType: 'system',
      senderName: 'MAKOS Scenario Control',
      messageType: 'SCENARIO_EVENT',
      body: 'SIMULATED SCENARIO CHANGE — a synthetic goods receipt was injected via the facilitator overlay. It is stored in the scenario overlay table, never in the immutable source import. Dependent context entries were invalidated.',
      meta: { scenarioEvent: { overlayId: overlay.id, type: 'synthetic_goods_receipt', scenarioVersion: version, invalidatedSubtasks: affected } },
    });
  }
  await postMessage({
    channelName: '#makos-system',
    senderType: 'system',
    senderName: 'MAKOS Scenario Control',
    messageType: 'SCENARIO_EVENT',
    body: `Overlay v${version} injected for purchase item ${sourceCaseId} — CCL subtasks marked stale: ${affected.join(', ') || 'none'}.`,
    meta: { caseId: sourceCaseId, version, affected },
  });
  return { overlayId: overlay.id, scenarioVersion: version, invalidatedSubtasks: affected };
}

/** Controlled policy-date shift (Journey E): assigns the assessment date to
 *  explore policy edition selection — explicitly labelled CONTROLLED SCENARIO. */
export async function shiftPolicyDate(actorCode: string, date: string) {
  await assertFacilitator(actorCode);
  await appendAudit({
    actorType: 'facilitator', actorCode, eventType: 'policy_date_shifted',
    payload: { date, mode: 'CONTROLLED SCENARIO — the test date is assigned, not the transaction’s historical date' },
  });
  return { date, mode: 'CONTROLLED SCENARIO' };
}

export async function facilitatorHealth() {
  const [cases, tasks, messages, approvals, actions, cclEntries, overlays, audit, items, events] = await Promise.all([
    db.entCase.count(), db.entTask.count(), db.entMessage.count(),
    db.entApprovalRequest.count(), db.entSandboxAction.count(),
    db.entCclEntry.count(), db.entScenarioOverlay.count(),
    db.entAuditEvent.count(), db.entPurchaseItem.count(), db.entBpiEvent.count(),
  ]);
  return {
    counts: { cases, tasks, messages, approvals, actions, cclEntries, overlays, audit, items, events },
    services: [
      { name: 'Orchestrator', status: 'operational', detail: 'makos-orchestrator-1.0.0' },
      { name: 'Cross-Context Layer', status: 'operational', detail: 'read-time dependency validation active' },
      { name: 'KRN Engine', status: 'operational', detail: 'krn-1.0.0 — rules R1–R10' },
      { name: 'Governance & Sandbox', status: 'operational', detail: 'SoD + idempotency + verification' },
      { name: 'Dataset import', status: 'operational', detail: 'bpi2019-1.0.0 (read-only)' },
    ],
  };
}
