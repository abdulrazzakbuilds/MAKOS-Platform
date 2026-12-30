/**
 * MDRC decision providers — PRD §9. The DecisionProvider protocol covers
 * choice / noul / score. KEV is one replaceable implementation; a deterministic
 * fallback never fabricates model output (it uses declared tie-breaks or
 * escalates to NEEDS_HUMAN).
 */

import {
  type DecisionStatus,
  contentHash,
  decisionReqId,
} from '../kernel';
import { db } from '@/lib/db';
import { trace } from '../trace';

export interface DecisionCandidate {
  id: string;
  label: string;
  attributes?: Record<string, string>;
}

export interface DecisionState {
  domainKey: string;
  taskId?: string;
  context: Record<string, string>;
}

export interface ChoiceDecision {
  decisionType: 'choice';
  providerId: string;
  modelCheckpoint: string;
  status: DecisionStatus;
  selected: string | null;
  probabilities: Record<string, number>;
  thresholdPolicy: string;
  candidateSetHash: string;
  traceId: string;
  detail: Record<string, unknown>;
}

export interface BinaryDecision {
  decisionType: 'noul';
  providerId: string;
  modelCheckpoint: string;
  status: DecisionStatus;
  answer: boolean | null;
  probability: number | null;
  thresholdPolicy: string;
  traceId: string;
  detail: Record<string, unknown>;
}

export interface ScoreDecision {
  decisionType: 'score';
  providerId: string;
  modelCheckpoint: string;
  status: DecisionStatus;
  score: string | null;
  scale: string[];
  traceId: string;
  detail: Record<string, unknown>;
}

export interface DecisionProvider {
  id: string;
  kind: 'kev-local' | 'kev-remote' | 'deterministic-fallback' | 'other';
  modelCheckpoint: string;
  available(): Promise<boolean>;
  choice(args: {
    state: DecisionState;
    question: string;
    candidates: DecisionCandidate[];
    criteria?: Record<string, string>;
    timeoutMs?: number;
  }): Promise<ChoiceDecision>;
  noul(args: {
    state: DecisionState;
    question: string;
    timeoutMs?: number;
  }): Promise<BinaryDecision>;
  score(args: {
    state: DecisionState;
    question: string;
    scale: string[];
    timeoutMs?: number;
  }): Promise<ScoreDecision>;
}

// ─── Shared: persist every decision request (PRD §17.5) ───

async function persistRequest(input: {
  providerId: string;
  decisionType: 'choice' | 'noul' | 'score';
  question: string;
  state: DecisionState;
  candidates?: DecisionCandidate[];
}): Promise<string> {
  const id = decisionReqId();
  await db.mdrcDecisionRequest.create({
    data: {
      id,
      taskId: input.state.taskId ?? '',
      providerId: input.providerId,
      decisionType: input.decisionType,
      question: input.question,
      candidatesJson: JSON.stringify(input.candidates ?? []),
      stateJson: JSON.stringify(input.state.context ?? {}),
      status: 'PENDING',
      candidateSetHash: contentHash(input.candidates ?? input.question),
    },
  });
  return id;
}

export async function persistOutcome(
  id: string,
  outcome: { status: DecisionStatus; probabilities?: Record<string, number>; result: unknown; thresholdPolicy?: string },
): Promise<void> {
  await db.mdrcDecisionRequest.update({
    where: { id },
    data: {
      status: outcome.status,
      probabilitiesJson: JSON.stringify(outcome.probabilities ?? {}),
      resultJson: JSON.stringify(outcome.result ?? {}),
      thresholdPolicy: outcome.thresholdPolicy ?? '',
    },
  });
}

export const recordDecisionTrace = (
  state: DecisionState,
  eventType: string,
  payload: Record<string, unknown>,
) => trace({ taskId: state.taskId, layer: 'decision', eventType, payload });

export { persistRequest };
