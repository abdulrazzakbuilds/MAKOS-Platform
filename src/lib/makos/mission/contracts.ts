/**
 * Task Contract compiler — the versioned, hash-sealed authority record for
 * every consequential mission. Ported from the canonical schema pack
 * (task-contract, intent, acceptance-record): objective, scope, exclusions,
 * assumptions, constraints, deliverables, acceptance criteria, risk tier and
 * permitted capabilities live in one deterministic JSON object whose hash
 * pins the version the operator approves.
 */
import { createHash } from 'crypto';
import { chatJSON } from '@/lib/makos/core/llm';

export interface TaskContract {
  contractId: string;
  version: string;
  objective: string;
  scope: string[];
  exclusions: string[];
  assumptions: string[];
  constraints: string[];
  deliverables: string[];
  acceptanceCriteria: string[];
  riskTier: 'R0' | 'R1' | 'R2';
  permittedCapabilities: string[];
  budget: { maxNodes: number; maxWallClockSec: number };
  createdBy: string;
  createdAt: string;
}

/** Deterministic JSON canonicalization (sorted keys, stable format). */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => [k, sort(x)] as const);
      return Object.fromEntries(entries);
    }
    return v;
  };
  return JSON.stringify(sort(value), null, 0);
}

/** SHA-256 of the canonical JSON — the contract's content hash. */
export function hashContract(contract: TaskContract): string {
  return createHash('sha256').update(canonicalJson(contract)).digest('hex').slice(0, 32);
}

const strArr = (v: unknown, cap = 8): string[] =>
  Array.isArray(v) ? v.map((x) => String(x).slice(0, 300)).filter(Boolean).slice(0, cap) : [];

/**
 * Compile an Intent (natural language objective) into a structured Task
 * Contract. The LLM proposes; deterministic defaults bound; the operator
 * reviews before authorisation.
 */
export async function compileContract(intent: string, missionId: string): Promise<TaskContract> {
  const proposal = await chatJSON<{
    objective?: string;
    scope?: string[];
    exclusions?: string[];
    assumptions?: string[];
    constraints?: string[];
    deliverables?: string[];
    acceptanceCriteria?: string[];
    riskTier?: string;
  }>(
    [
      {
        role: 'system',
        content:
          'You compile business objectives into structured Task Contracts. Return JSON only. ' +
          'Fields: objective (one precise sentence), scope (what is in), exclusions (what is explicitly out), ' +
          'assumptions (unstated premises), constraints (time/policy/data limits), deliverables (concrete outputs), ' +
          'acceptanceCriteria (checkable pass conditions — each must be objectively checkable from the deliverable), ' +
          'riskTier (R0 read-only analysis, R1 reversible local artifact creation, R2 external-visible action).',
      },
      {
        role: 'user',
        content: `Objective:\n${intent.slice(0, 4000)}\n\nCompile the Task Contract JSON.`,
      },
    ],
    { maxAttempts: 2 }
  );

  const riskTier =
    proposal?.riskTier === 'R2' || proposal?.riskTier === 'R0' ? proposal.riskTier : 'R1';

  const contract: TaskContract = {
    contractId: missionId,
    version: '1.0',
    objective: String(proposal?.objective ?? intent).slice(0, 600),
    scope: strArr(proposal?.scope, 6).length > 0 ? strArr(proposal?.scope, 6) : [intent.slice(0, 200)],
    exclusions: strArr(proposal?.exclusions, 6),
    assumptions: strArr(proposal?.assumptions, 6),
    constraints: strArr(proposal?.constraints, 6),
    deliverables: strArr(proposal?.deliverables, 6),
    acceptanceCriteria:
      strArr(proposal?.acceptanceCriteria, 6).length > 0
        ? strArr(proposal?.acceptanceCriteria, 6)
        : ['The deliverable directly addresses the stated objective.'],
    riskTier,
    // R1 ceiling for this release: the full capability lane is permitted but
    // the executor enforces the risk tier against each node's manifest.
    permittedCapabilities: ['*'],
    budget: { maxNodes: 12, maxWallClockSec: 240 },
    createdBy: 'operator',
    createdAt: new Date().toISOString(),
  };
  return contract;
}
