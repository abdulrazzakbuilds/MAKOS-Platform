// ═══════════════════════════════════════════════════════════════════════════
// enterprise/db.ts — tenant helpers, id generation, the tamper-evident
// audit hash chain, and scenario-overlay access.
// ═══════════════════════════════════════════════════════════════════════════

import crypto from 'crypto';
import { db } from '../../db';
import { TENANT } from './types';

export { db };

export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function shortHash(input: string, len = 10): string {
  return sha256(input).slice(0, len);
}

/** Deterministic demo case identity: CASE-2019-0001 … */
export function caseCodeFor(sourceCaseId: string, seq: number): string {
  return `CASE-2019-${String(seq).padStart(4, '0')}`;
}

export async function getTenant() {
  return db.entTenant.findUnique({ where: { key: TENANT.key } });
}

export async function requireTenant() {
  const t = await getTenant();
  if (!t) throw new Error('ENTERPRISE_NOT_BOOTED');
  return t;
}

// ── Audit hash chain (PRD §13.5) ────────────────────────────────────────────
// Append-only, tamper-evident — deliberately NOT called "immutable": a
// database administrator could rewrite the chain, so the UI offers an
// external checkpoint anchor (the chain root printed at reset).

export interface AuditEventInput {
  actorType: 'employee' | 'agent' | 'system' | 'facilitator';
  actorCode: string;
  eventType: string;
  payload?: Record<string, unknown>;
  originType?: 'REAL_SOURCE' | 'DERIVED' | 'SYNTHETIC_DEMO' | 'SIMULATED_ACTION';
}

export async function appendAudit(input: AuditEventInput) {
  const last = await db.entAuditEvent.findFirst({
    where: { tenantKey: TENANT.key },
    orderBy: { seq: 'desc' },
  });
  const seq = (last?.seq ?? 0) + 1;
  const payloadJson = JSON.stringify(input.payload ?? {});
  const createdAt = new Date();
  const prevHash = last?.hash ?? '';
  // hash = H(seq | prevHash | actor | eventType | payload | ts-second)
  const hash = sha256(
    [seq, prevHash, input.actorType, input.actorCode, input.eventType, payloadJson, Math.floor(createdAt.getTime() / 1000)].join('|')
  );
  return db.entAuditEvent.create({
    data: {
      seq,
      tenantKey: TENANT.key,
      actorType: input.actorType,
      actorCode: input.actorCode,
      eventType: input.eventType,
      payloadJson,
      originType: input.originType ?? 'DERIVED',
      prevHash,
      hash,
      createdAt,
    },
  });
}

/** Re-walk the whole chain and verify every link (tamper-evidence check). */
export async function verifyAuditChain() {
  const events = await db.entAuditEvent.findMany({
    where: { tenantKey: TENANT.key },
    orderBy: { seq: 'asc' },
  });
  let prevHash = '';
  let ok = true;
  const firstBad: number[] = [];
  for (const e of events) {
    const expect = sha256(
      [e.seq, prevHash, e.actorType, e.actorCode, e.eventType, e.payloadJson, Math.floor(e.createdAt.getTime() / 1000)].join('|')
    );
    if (e.prevHash !== prevHash || e.hash !== expect) {
      ok = false;
      firstBad.push(e.seq);
      if (firstBad.length >= 3) break;
    }
    prevHash = e.hash;
  }
  return { ok, length: events.length, root: prevHash, firstBad, checkedAt: new Date().toISOString() };
}

// ── Scenario overlays (PRD §14.2) ───────────────────────────────────────────
// Synthetic events live in the overlay table; the immutable BPI import is
// never mutated. Overlay version is part of the CCL dependency manifest.

export async function overlayVersionFor(sourceCaseId: string): Promise<number> {
  const agg = await db.entScenarioOverlay.aggregate({
    where: { caseId: sourceCaseId },
    _max: { scenarioVersion: true },
  });
  return agg._max.scenarioVersion ?? 0;
}

export async function syntheticEventsFor(sourceCaseId: string) {
  const overlays = await db.entScenarioOverlay.findMany({
    where: { caseId: sourceCaseId, overlayType: 'synthetic_goods_receipt' },
    orderBy: { scenarioVersion: 'asc' },
  });
  return overlays.flatMap((o) => {
    const p = JSON.parse(o.payloadJson || '{}') as {
      activity?: string; eventTime?: string; actorCode?: string; cumNet?: number;
    };
    return [{
      id: `overlay:${o.id}`,
      caseId: sourceCaseId,
      seq: -1,
      activity: p.activity ?? 'Record Goods Receipt',
      eventTime: new Date(p.eventTime ?? o.createdAt),
      actorCode: p.actorCode ?? 'DEMO-EMP-005',
      actorKind: 'human',
      cumNet: p.cumNet ?? null,
      attrsJson: JSON.stringify({ overlayId: o.id, scenarioVersion: o.scenarioVersion }),
      originType: 'SIMULATED_ACTION' as const,
    }];
  });
}

// ── Fingerprint helpers (CCL dependencies) ─────────────────────────────────

export async function eventsFingerprint(sourceCaseId: string): Promise<string> {
  const events = await db.entBpiEvent.findMany({
    where: { caseId: sourceCaseId },
    orderBy: { seq: 'asc' },
    select: { seq: true, activity: true, eventTime: true, cumNet: true, actorCode: true },
  });
  const overlays = await syntheticEventsFor(sourceCaseId);
  const ov = await overlayVersionFor(sourceCaseId);
  const basis = [
    sourceCaseId,
    events.length,
    events.map((e) => `${e.seq}:${e.activity}:${e.eventTime.getTime()}:${e.cumNet ?? '-'}`).join(','),
    `overlay:${ov}:${overlays.map((o) => o.eventTime.getTime()).join(',')}`,
  ].join('|');
  return shortHash(basis, 16);
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
