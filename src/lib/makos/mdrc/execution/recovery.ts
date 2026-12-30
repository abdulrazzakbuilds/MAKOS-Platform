/**
 * MDRC recovery engine — PRD §12.2/§12.6: failure classification, bounded
 * retries, compensation safety and escalation. Silent task mutation is
 * forbidden; every recovery decision is traceable.
 */

import { MdrcError } from '../kernel';

export type FailureClass =
  | 'TRANSIENT' // network blip, provider 429/503 — safe to retry
  | 'VALIDATION' // deterministic input/contract error — retry pointless
  | 'POLICY' // authorization denial — never retried
  | 'PROVIDER_DOWN' // external dependency unavailable
  | 'UNKNOWN';

export interface RecoveryDecision {
  action: 'RETRY' | 'BLOCK' | 'ESCALATE' | 'FAIL';
  reason: string;
  failure: FailureClass;
}

/** Classify an error into a failure class (PRD §21.1: failures must be classified). */
export function classifyFailure(err: unknown): FailureClass {
  if (err instanceof MdrcError) {
    switch (err.code) {
      case 'POLICY_DENIED':
        return 'POLICY';
      case 'VALIDATION_FAILED':
      case 'INVALID_PLAN':
        return 'VALIDATION';
      case 'PROVIDER_UNAVAILABLE':
      case 'CAPABILITY_UNAVAILABLE':
        return 'PROVIDER_DOWN';
      default:
        return 'UNKNOWN';
    }
  }
  const message = err instanceof Error ? err.message : String(err);
  if (/\b(429|503|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|network)\b/i.test(message)) {
    return 'TRANSIENT';
  }
  return 'UNKNOWN';
}

/** Decide the recovery action for a failed step. */
export function recoverStep(input: {
  nodeKey: string;
  failure: FailureClass;
  attempt: number;
  maxRetries: number;
  failurePolicy: Record<string, string>;
}): RecoveryDecision {
  switch (input.failure) {
    case 'TRANSIENT':
      if (input.attempt <= input.maxRetries) {
        return { action: 'RETRY', reason: `transient failure, attempt ${input.attempt}/${input.maxRetries}`, failure: input.failure };
      }
      return { action: 'BLOCK', reason: 'transient failures exhausted retry budget', failure: input.failure };
    case 'PROVIDER_DOWN':
      // Provider down never disables the core (PRD §9.6) — block the step, keep the task.
      return { action: 'BLOCK', reason: 'provider unavailable — step paused, task interruptible for resume', failure: input.failure };
    case 'POLICY':
      return { action: 'FAIL', reason: 'policy denial is terminal for this step', failure: input.failure };
    case 'VALIDATION':
      return { action: 'ESCALATE', reason: 'deterministic contract violation — needs human/plan review', failure: input.failure };
    default:
      return { action: 'BLOCK', reason: 'unclassified failure — safest path is pause + checkpoint', failure: input.failure };
  }
}

/** Compensation registry — forward/verify/compensate per side-effecting node (PRD §12.6). */
export interface CompensationPlan {
  nodeKey: string;
  forward: string;
  compensation: string | null;
  safeToCompensate: boolean;
  requiresHuman?: boolean;
}

export function compensationFor(nodeKey: string, capabilityKey: string): CompensationPlan {
  // Report/analysis artifacts are reversible (delete/replace).
  if (capabilityKey.includes('report') || capabilityKey.includes('compile')) {
    return { nodeKey, forward: capabilityKey, compensation: 'artifact.delete/replace', safeToCompensate: true };
  }
  // Payments/external writes are not auto-reversible without authorization.
  if (capabilityKey.includes('send') || capabilityKey.includes('payment') || capabilityKey.includes('publish')) {
    return {
      nodeKey,
      forward: capabilityKey,
      compensation: null,
      safeToCompensate: false,
      requiresHuman: true,
    };
  }
  return { nodeKey, forward: capabilityKey, compensation: null, safeToCompensate: false };
}
