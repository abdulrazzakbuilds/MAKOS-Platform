// ═══════════════════════════════════════════════════════════════════════════
// enterprise/ccl.ts — the Cross-Context Layer: dependency-aware, access-scoped
// reuse of completed subtask results (PRD §10). NOT a response cache:
// every read re-validates the full dependency manifest against current
// authoritative versions (read-time validation is mandatory).
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '../../db';
import { sha256, eventsFingerprint, overlayVersionFor, parseJson } from './db';
import { KRN_RULE_SET_VERSION } from './krn';

export type SubtaskKey = 'db_facts' | 'policy_evidence' | 'krn_eval' | 'assessment';
export const SUBTASKS: SubtaskKey[] = ['db_facts', 'policy_evidence', 'krn_eval', 'assessment'];

export type CclVerdict = 'FRESH' | 'STALE' | 'MISSING' | 'COMPUTING' | 'FAILED';

export interface DependencyManifest {
  [dependency: string]: string | number;
}

export interface CclCheck {
  subtask: SubtaskKey;
  verdict: CclVerdict;
  changedDependencies: string[];
  storedManifest?: DependencyManifest;
  currentManifest: DependencyManifest;
  reusedResultRef?: string;
  reuseCount?: number;
}

/** Canonical request key — tenant | intent | entity | policy profile | access scope. */
export function canonicalRequestKey(params: {
  tenantKey: string;
  intent: string;
  sourceCaseId: string;
  policyProfile: string;
  accessScope: string;
}): string {
  return sha256([params.tenantKey, params.intent, params.sourceCaseId, params.policyProfile, params.accessScope].join('|'));
}

/** Current authoritative dependency versions for each subtask. */
export async function currentManifests(sourceCaseId: string, accessScope: string): Promise<Record<SubtaskKey, DependencyManifest>> {
  const evFp = await eventsFingerprint(sourceCaseId);
  const overlayVersion = await overlayVersionFor(sourceCaseId);
  const policyDoc = await db.entPolicyDocument.findUnique({ where: { profile_edition: { profile: 'B', edition: '2024-1' } } });
  const docHash = policyDoc?.documentHash || 'policy-hash-unset';
  return {
    db_facts: {
      importVersion: 'bpi2019-1.0.0',
      eventsFingerprint: evFp,
      overlayVersion,
      accessScope,
    },
    policy_evidence: {
      profile: 'B',
      edition: '2024-1',
      documentHash: docHash,
      mappingVersion: 'policy-map-1.0.0',
      accessScope,
    },
    krn_eval: {
      eventsFingerprint: evFp,
      ruleSetVersion: KRN_RULE_SET_VERSION,
      policyDocumentHash: docHash,
    },
    assessment: {
      ruleSetVersion: KRN_RULE_SET_VERSION,
      templateVersion: 'assessment-1.0.0',
      policyEdition: '2024-1',
      eventsFingerprint: evFp,
    },
  };
}

/** Which subtasks each subtask depends on (for partial recomputation). */
const SUBTASK_DEPS: Record<SubtaskKey, SubtaskKey[]> = {
  db_facts: [],
  policy_evidence: [],
  krn_eval: ['db_facts', 'policy_evidence'],
  assessment: ['krn_eval'],
};

export function dependentsOf(subtask: SubtaskKey): SubtaskKey[] {
  return SUBTASKS.filter((s) => SUBTASK_DEPS[s].includes(subtask));
}

/** Read-time freshness validation for one subtask (PRD §10.5). */
export async function checkSubtask(
  sourceCaseId: string,
  requestKey: string,
  subtask: SubtaskKey,
  accessScope: string
): Promise<CclCheck> {
  const current = (await currentManifests(sourceCaseId, accessScope))[subtask];
  const entry = await db.entCclEntry.findUnique({
    where: { requestKey_subtaskKey: { requestKey, subtaskKey: subtask } },
  });
  if (!entry) {
    return { subtask, verdict: 'MISSING', changedDependencies: [], currentManifest: current };
  }
  const stored = parseJson<DependencyManifest>(entry.dependenciesJson, {});
  const changed: string[] = [];
  for (const [dep, version] of Object.entries(current)) {
    if (stored[dep] !== version) changed.push(dep);
  }
  // Access-scope binding: an entry created for another scope is never reused.
  if (entry.accessScope !== accessScope && !changed.includes('accessScope')) changed.push('accessScope');
  if (entry.status === 'FAILED') {
    return { subtask, verdict: 'FAILED', changedDependencies: changed, storedManifest: stored, currentManifest: current };
  }
  if (changed.length > 0) {
    return { subtask, verdict: 'STALE', changedDependencies: changed, storedManifest: stored, currentManifest: current };
  }
  return {
    subtask,
    verdict: 'FRESH',
    changedDependencies: [],
    storedManifest: stored,
    currentManifest: current,
    reusedResultRef: entry.resultRef,
    reuseCount: entry.reuseCount,
  };
}

/** Check the whole plan for a request key. */
export async function checkPlan(sourceCaseId: string, requestKey: string, accessScope: string): Promise<CclCheck[]> {
  const checks: CclCheck[] = [];
  for (const s of SUBTASKS) {
    checks.push(await checkSubtask(sourceCaseId, requestKey, s, accessScope));
  }
  return checks;
}

/** Persist a computed subtask result with its complete dependency manifest. */
export async function storeSubtask(params: {
  sourceCaseId: string;
  requestKey: string;
  subtask: SubtaskKey;
  accessScope: string;
  resultRef: string;
  currentManifest: DependencyManifest;
}): Promise<void> {
  const existing = await db.entCclEntry.findUnique({
    where: { requestKey_subtaskKey: { requestKey: params.requestKey, subtaskKey: params.subtask } },
  });
  if (existing) {
    await db.entCclEntry.update({
      where: { id: existing.id },
      data: {
        status: 'FRESH',
        dependenciesJson: JSON.stringify(params.currentManifest),
        resultRef: params.resultRef,
        invalidatedAt: null,
        reuseCount: existing.reuseCount,
        createdAt: new Date(),
      },
    });
  } else {
    await db.entCclEntry.create({
      data: {
        caseCode: params.sourceCaseId,
        requestKey: params.requestKey,
        subtaskKey: params.subtask,
        accessScope: params.accessScope,
        status: 'FRESH',
        dependenciesJson: JSON.stringify(params.currentManifest),
        resultRef: params.resultRef,
        reuseCount: 0,
      },
    });
  }
}

/** Mark a reuse (audit of the hit, PRD RQ4). */
export async function countReuse(requestKey: string, subtask: SubtaskKey) {
  const entry = await db.entCclEntry.findUnique({
    where: { requestKey_subtaskKey: { requestKey, subtaskKey: subtask } },
  });
  if (entry) {
    await db.entCclEntry.update({
      where: { id: entry.id },
      data: { reuseCount: { increment: 1 } },
    });
  }
}

/** Invalidate entries whose db_facts dependencies changed (scenario overlay
 *  injection bumps overlayVersion). Returns the affected subtasks. */
export async function invalidateForOverlay(sourceCaseId: string): Promise<SubtaskKey[]> {
  const entries = await db.entCclEntry.findMany({ where: { caseCode: sourceCaseId } });
  const affected = new Set<SubtaskKey>();
  for (const e of entries) {
    const deps = parseJson<DependencyManifest>(e.dependenciesJson, {});
    if ('overlayVersion' in deps || 'eventsFingerprint' in deps) {
      affected.add(e.subtaskKey as SubtaskKey);
      await db.entCclEntry.update({
        where: { id: e.id },
        data: { status: 'STALE', invalidatedAt: new Date() },
      });
    }
  }
  // Downstream propagation (krn_eval depends on db_facts; assessment on krn_eval)
  if (affected.has('db_facts')) {
    for (const s of ['krn_eval', 'assessment'] as SubtaskKey[]) {
      await db.entCclEntry.updateMany({
        where: { caseCode: sourceCaseId, subtaskKey: s },
        data: { status: 'STALE', invalidatedAt: new Date() },
      });
      affected.add(s);
    }
  }
  return [...affected];
}
