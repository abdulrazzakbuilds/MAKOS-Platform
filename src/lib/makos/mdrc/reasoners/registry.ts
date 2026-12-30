/**
 * MDRC reasoner portfolio — PRD §8. Every reasoner implements the same contract
 * (supports / estimateCost / execute / verify); the meta-reasoner selects the
 * strategy by task shape, never "because a model is available".
 */

import type { VerificationStatus } from '../kernel';

export type ReasonerKind =
  | 'ontology-entailment'
  | 'deductive-rules'
  | 'backward-goal-proof'
  | 'numeric-financial'
  | 'temporal'
  | 'graph'
  | 'constraint'
  | 'decision-provider';

export interface ReasoningRequest {
  kind: ReasonerKind;
  domainKey: string;
  /** Kind-specific typed input. */
  input: Record<string, unknown>;
  constraints?: {
    maxRuntimeMs?: number;
    maxDepth?: number;
  };
  taskId?: string;
}

export interface ReasoningResult {
  kind: ReasonerKind;
  status: 'TRUE' | 'FALSE' | 'UNKNOWN' | 'CONFLICT' | 'COMPUTED' | 'ERROR';
  value?: unknown;
  /** Evidence/fact references the conclusion travels with (PRD §3.6). */
  evidenceRefs: string[];
  detail: Record<string, unknown>;
  durationMs: number;
  deterministic: boolean;
}

export interface ReasonerContract {
  id: string;
  kind: ReasonerKind;
  label: string;
  supports(request: ReasoningRequest): boolean;
  estimateCost(request: ReasoningRequest): { timeMs: number; complexity: string };
  execute(request: ReasoningRequest): Promise<ReasoningResult>;
  verify?(result: ReasoningResult): Promise<VerificationStatus>;
}

// ─── Meta-reasoner (PRD §8.4) ───

export interface MetaPlanStep {
  reasonerId: string;
  why: string;
}

/**
 * Select reasoning strategies from the task shape. Deterministic mapping:
 *  - logical proof      → ontology entailment + backward proof
 *  - rule-governed      → deductive rules (+ evidence retrieval upstream)
 *  - exact math         → numeric reasoner
 *  - scheduling         → constraint (registered later; V1 marks unsupported)
 *  - event windows      → temporal
 *  - relationship sets → graph
 */
export function planReasoning(request: {
  shape:
    | 'proof'
    | 'rule-compliance'
    | 'calculation'
    | 'schedule'
    | 'temporal-window'
    | 'relationships'
    | 'bounded-choice';
  domainKey: string;
}): MetaPlanStep[] {
  switch (request.shape) {
    case 'proof':
      return [
        { reasonerId: 'reasoner:ontology', why: 'entailment over class hierarchy' },
        { reasonerId: 'reasoner:backward', why: 'goal proof over active rules' },
      ];
    case 'rule-compliance':
      return [{ reasonerId: 'reasoner:rules', why: 'deterministic rule evaluation' }];
    case 'calculation':
      return [{ reasonerId: 'reasoner:numeric', why: 'exact decimal arithmetic' }];
    case 'schedule':
      return [{ reasonerId: 'reasoner:constraint', why: 'capacity/feasibility solving' }];
    case 'temporal-window':
      return [{ reasonerId: 'reasoner:temporal', why: 'validity window + version selection' }];
    case 'relationships':
      return [{ reasonerId: 'reasoner:graph', why: 'typed relation traversal' }];
    case 'bounded-choice':
      return [{ reasonerId: 'reasoner:decision', why: 'rank pre-filtered candidates' }];
    default:
      return [];
  }
}

// ─── Registry with the four V1 reasoners ───

import { executeNumeric } from './numeric';
import { executeTemporal } from './temporal';
import { executeGraph } from './graph';
import { runForwardChain } from '../rules/engine';
import { proveGoal } from '../rules/backward';
import { entailedClass, loadOntologySnapshot } from '../ontology';

export async function runReasoner(request: ReasoningRequest): Promise<ReasoningResult> {
  const t0 = Date.now();
  switch (request.kind) {
    case 'numeric-financial':
      return executeNumeric(request, t0);
    case 'temporal':
      return executeTemporal(request, t0);
    case 'graph':
      return executeGraph(request, t0);
    case 'deductive-rules': {
      const run = await runForwardChain({ domainKey: request.domainKey, taskId: request.taskId });
      return {
        kind: 'deductive-rules',
        status: 'COMPUTED',
        value: { firedRules: run.firedRules, derivedFactIds: run.derivedFactIds, gaps: run.gaps },
        evidenceRefs: run.derivedFactIds,
        detail: { runId: run.runId, knowledgeVersion: run.knowledgeVersion },
        durationMs: Date.now() - t0,
        deterministic: true,
      };
    }
    case 'backward-goal-proof': {
      const subject = String(request.input.subject ?? '');
      const predicate = String(request.input.predicate ?? '');
      const proof = await proveGoal({
        domainKey: request.domainKey,
        subject,
        predicate,
        taskId: request.taskId,
        maxDepth: request.constraints?.maxDepth,
      });
      return {
        kind: 'backward-goal-proof',
        status: proof.status,
        value: { proof },
        evidenceRefs: [],
        detail: { runId: proof.runId, missing: proof.missing.length },
        durationMs: Date.now() - t0,
        deterministic: true,
      };
    }
    case 'ontology-entailment': {
      const onto = await loadOntologySnapshot(request.domainKey);
      const cls = String(request.input.class ?? '');
      const ancestor = String(request.input.ancestor ?? '');
      const holds = entailedClass(onto, cls, ancestor);
      return {
        kind: 'ontology-entailment',
        status: holds ? 'TRUE' : 'FALSE',
        value: holds,
        evidenceRefs: [],
        detail: { ontologyVersion: onto.knowledgeVersion, cls, ancestor },
        durationMs: Date.now() - t0,
        deterministic: true,
      };
    }
    case 'constraint':
      return {
        kind: 'constraint',
        status: 'UNKNOWN',
        evidenceRefs: [],
        detail: { note: 'constraint solver not registered in V1 — marked unsupported, never guessed' },
        durationMs: 0,
        deterministic: false,
      };
    default:
      return {
        kind: request.kind,
        status: 'ERROR',
        evidenceRefs: [],
        detail: { error: 'no reasoner registered for this kind' },
        durationMs: 0,
        deterministic: false,
      };
  }
}
