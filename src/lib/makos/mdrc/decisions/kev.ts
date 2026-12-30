/**
 * KevLocalProvider — calls a configurable OpenAI-compatible local endpoint
 * (MAKOS_KEV_URL + optional MAKOS_KEV_MODEL). When the endpoint is unset or
 * unreachable, the provider reports PROVIDER_UNAVAILABLE and the caller falls
 * back to the deterministic provider (PRD §9.6: outage never disables the core).
 *
 * The provider only ranks pre-filtered candidates. Hard policy filtering
 * happens BEFORE this call (PRD §9.4).
 */

import {
  type BinaryDecision,
  type ChoiceDecision,
  type DecisionCandidate,
  type DecisionProvider,
  type DecisionState,
  type ScoreDecision,
  persistOutcome,
  persistRequest,
  recordDecisionTrace,
} from './provider';
import { type DecisionStatus } from '../kernel';

const KEV_TIMEOUT_MS = 8000;

function kevEndpoint(): { url: string; model: string } | null {
  const url = process.env.MAKOS_KEV_URL?.trim();
  if (!url) return null;
  return { url, model: process.env.MAKOS_KEV_MODEL?.trim() || 'kev-default' };
}

async function callEndpoint(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const ep = kevEndpoint();
  if (!ep) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KEV_TIMEOUT_MS);
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export const kevLocal: DecisionProvider = {
  id: 'kev-local',
  kind: 'kev-local',
  modelCheckpoint: process.env.MAKOS_KEV_MODEL?.trim() || 'kev-unset',

  async available(): Promise<boolean> {
    return kevEndpoint() !== null;
  },

  async choice(args: {
    state: DecisionState;
    question: string;
    candidates: DecisionCandidate[];
    criteria?: Record<string, string>;
    timeoutMs?: number;
  }): Promise<ChoiceDecision> {
    const reqId = await persistRequest({
      providerId: 'kev-local',
      decisionType: 'choice',
      question: args.question,
      state: args.state,
      candidates: args.candidates,
    });
    const raw = await callEndpoint({
      op: 'choice',
      question: args.question,
      candidates: args.candidates.map((c) => ({ id: c.id, label: c.label, ...c.attributes })),
      criteria: args.criteria ?? {},
      state: args.state.context,
    });
    if (!raw) {
      const result: ChoiceDecision = {
        decisionType: 'choice',
        providerId: 'kev-local',
        modelCheckpoint: kevLocal.modelCheckpoint,
        status: 'PROVIDER_UNAVAILABLE',
        selected: null,
        probabilities: {},
        thresholdPolicy: 'kev-unavailable',
        candidateSetHash: '',
        traceId: reqId,
        detail: { note: 'no local decision endpoint configured (set MAKOS_KEV_URL) or call failed' },
      };
      await persistOutcome(reqId, { status: result.status, result });
      await recordDecisionTrace(args.state, 'decision.provider.unavailable', { provider: 'kev-local', op: 'choice' });
      return result;
    }
    const probs = (raw.probabilities ?? raw.distribution ?? {}) as Record<string, number>;
    const selected = raw.selected ? String(raw.selected) : Object.entries(probs).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const result: ChoiceDecision = {
      decisionType: 'choice',
      providerId: 'kev-local',
      modelCheckpoint: kevLocal.modelCheckpoint,
      status: selected ? 'ACCEPTED' : 'ABSTAIN',
      selected,
      probabilities: probs,
      thresholdPolicy: 'default-margin-0.1',
      candidateSetHash: JSON.stringify(args.candidates.map((c) => c.id)).length.toString(16),
      traceId: reqId,
      detail: { rawKeys: Object.keys(raw) },
    };
    await persistOutcome(reqId, {
      status: result.status,
      probabilities: probs,
      result,
      thresholdPolicy: result.thresholdPolicy,
    });
    await recordDecisionTrace(args.state, 'decision.choice.completed', { provider: 'kev-local', selected });
    return result;
  },

  async noul(args: { state: DecisionState; question: string; timeoutMs?: number }): Promise<BinaryDecision> {
    const reqId = await persistRequest({
      providerId: 'kev-local',
      decisionType: 'noul',
      question: args.question,
      state: args.state,
    });
    const raw = await callEndpoint({ op: 'noul', question: args.question, state: args.state.context });
    if (!raw) {
      const result: BinaryDecision = {
        decisionType: 'noul',
        providerId: 'kev-local',
        modelCheckpoint: kevLocal.modelCheckpoint,
        status: 'PROVIDER_UNAVAILABLE',
        answer: null,
        probability: null,
        thresholdPolicy: 'kev-unavailable',
        traceId: reqId,
        detail: { note: 'endpoint unavailable' },
      };
      await persistOutcome(reqId, { status: result.status, result });
      return result;
    }
    const answer = typeof raw.answer === 'boolean' ? raw.answer : null;
    const probability = typeof raw.probability === 'number' ? raw.probability : null;
    const result: BinaryDecision = {
      decisionType: 'noul',
      providerId: 'kev-local',
      modelCheckpoint: kevLocal.modelCheckpoint,
      status: answer === null ? 'ABSTAIN' : 'ACCEPTED',
      answer,
      probability,
      thresholdPolicy: 'default-margin-0.1',
      traceId: reqId,
      detail: {},
    };
    await persistOutcome(reqId, { status: result.status, result });
    return result;
  },

  async score(args: { state: DecisionState; question: string; scale: string[]; timeoutMs?: number }): Promise<ScoreDecision> {
    const reqId = await persistRequest({
      providerId: 'kev-local',
      decisionType: 'score',
      question: args.question,
      state: args.state,
    });
    const raw = await callEndpoint({
      op: 'score',
      question: args.question,
      scale: args.scale,
      state: args.state.context,
    });
    if (!raw) {
      const result: ScoreDecision = {
        decisionType: 'score',
        providerId: 'kev-local',
        modelCheckpoint: kevLocal.modelCheckpoint,
        status: 'PROVIDER_UNAVAILABLE',
        score: null,
        scale: args.scale,
        traceId: reqId,
        detail: { note: 'endpoint unavailable' },
      };
      await persistOutcome(reqId, { status: result.status, result });
      return result;
    }
    const score = typeof raw.score === 'string' || typeof raw.score === 'number' ? String(raw.score) : null;
    const result: ScoreDecision = {
      decisionType: 'score',
      providerId: 'kev-local',
      modelCheckpoint: kevLocal.modelCheckpoint,
      status: score && args.scale.includes(score) ? 'ACCEPTED' : score ? 'INVALID_RESPONSE' : 'ABSTAIN',
      score,
      scale: args.scale,
      traceId: reqId,
      detail: {},
    };
    await persistOutcome(reqId, { status: result.status, result });
    return result;
  },
};

// ─── Deterministic fallback (PRD §9.3) ───

export interface FallbackPolicy {
  /** Declared tie-break attribute, e.g. "local_first" prefers candidates with attributes.local=true. */
  tieBreak?: 'local_first' | 'cheapest' | 'lowest_risk' | 'none';
  /** When no declared tie-break resolves, escalate instead of picking. */
  escalate?: boolean;
}

export const deterministicFallback = (policy: FallbackPolicy = {}): DecisionProvider => ({
  id: 'deterministic-fallback',
  kind: 'deterministic-fallback',
  modelCheckpoint: 'declared-rules/1.0',

  async available(): Promise<boolean> {
    return true; // rules + escalation always "available"
  },

  async choice(args: {
    state: DecisionState;
    question: string;
    candidates: DecisionCandidate[];
    criteria?: Record<string, string>;
    timeoutMs?: number;
  }): Promise<ChoiceDecision> {
    const reqId = await persistRequest({
      providerId: 'deterministic-fallback',
      decisionType: 'choice',
      question: args.question,
      state: args.state,
      candidates: args.candidates,
    });
    let selected: string | null = null;
    let detail: Record<string, unknown> = { tieBreak: policy.tieBreak ?? 'none' };
    if (args.candidates.length === 1) {
      selected = args.candidates[0].id;
      detail = { note: 'single eligible candidate — no model needed' };
    } else if (policy.tieBreak === 'local_first') {
      const local = args.candidates.find((c) => c.attributes?.local === 'true');
      if (local) {
        selected = local.id;
        detail = { note: 'declared policy prefers local execution' };
      }
    } else if (policy.tieBreak === 'lowest_risk') {
      const order = ['READ_ONLY', 'REVERSIBLE_LOCAL_WRITE', 'REVERSIBLE_EXTERNAL_WRITE', 'IRREVERSIBLE_OR_HIGH_IMPACT', 'PRIVILEGED_SYSTEM_OPERATION'];
      const low = [...args.candidates].sort(
        (a, b) => order.indexOf(a.attributes?.risk ?? 'READ_ONLY') - order.indexOf(b.attributes?.risk ?? 'READ_ONLY'),
      )[0];
      if (low && !args.candidates.some((c) => c.id !== low.id && (c.attributes?.risk ?? 'READ_ONLY') === (low.attributes?.risk ?? 'READ_ONLY'))) {
        selected = low.id;
        detail = { note: 'declared policy prefers the strictly lowest-risk candidate' };
      }
    }
    const status: DecisionStatus = selected ? 'ACCEPTED' : policy.escalate ? 'NEEDS_HUMAN' : 'ABSTAIN';
    const result: ChoiceDecision = {
      decisionType: 'choice',
      providerId: 'deterministic-fallback',
      modelCheckpoint: 'declared-rules/1.0',
      status,
      selected,
      probabilities: {},
      thresholdPolicy: `fallback:${policy.tieBreak ?? 'none'}`,
      candidateSetHash: '',
      traceId: reqId,
      detail,
    };
    await persistOutcome(reqId, { status, result });
    await recordDecisionTrace(args.state, 'decision.fallback.resolved', { provider: 'deterministic-fallback', selected, status });
    return result;
  },

  async noul(args: { state: DecisionState; question: string; timeoutMs?: number }): Promise<BinaryDecision> {
    const reqId = await persistRequest({
      providerId: 'deterministic-fallback',
      decisionType: 'noul',
      question: args.question,
      state: args.state,
    });
    const result: BinaryDecision = {
      decisionType: 'noul',
      providerId: 'deterministic-fallback',
      modelCheckpoint: 'declared-rules/1.0',
      status: 'NEEDS_HUMAN',
      answer: null,
      probability: null,
      thresholdPolicy: 'fallback:no-declared-rule',
      traceId: reqId,
      detail: { note: 'no deterministic yes/no rule declared — escalated, never guessed' },
    };
    await persistOutcome(reqId, { status: result.status, result });
    return result;
  },

  async score(args: { state: DecisionState; question: string; scale: string[]; timeoutMs?: number }): Promise<ScoreDecision> {
    const reqId = await persistRequest({
      providerId: 'deterministic-fallback',
      decisionType: 'score',
      question: args.question,
      state: args.state,
    });
    const result: ScoreDecision = {
      decisionType: 'score',
      providerId: 'deterministic-fallback',
      modelCheckpoint: 'declared-rules/1.0',
      status: 'NEEDS_HUMAN',
      score: null,
      scale: args.scale,
      traceId: reqId,
      detail: { note: 'no deterministic scoring rule declared — escalated' },
    };
    await persistOutcome(reqId, { status: result.status, result });
    return result;
  },
});

/**
 * Resolve a decision through the provider chain: KEV (if available) with
 * deterministic fallback. Hard policy filtering must already be complete.
 */
export async function decide(input: {
  state: DecisionState;
  question: string;
  candidates: DecisionCandidate[];
  criteria?: Record<string, string>;
  fallback?: FallbackPolicy;
}): Promise<ChoiceDecision> {
  const kevReady = await kevLocal.available();
  await recordDecisionTrace(input.state, 'decision.requested', {
    question: input.question,
    candidateIds: input.candidates.map((c) => c.id),
    kevAvailable: kevReady,
  });
  if (kevReady) {
    const result = await kevLocal.choice({
      state: input.state,
      question: input.question,
      candidates: input.candidates,
      criteria: input.criteria,
    });
    if (result.status === 'ACCEPTED') return result;
  }
  return deterministicFallback(input.fallback ?? { tieBreak: 'local_first', escalate: true }).choice({
    state: input.state,
    question: input.question,
    candidates: input.candidates,
    criteria: input.criteria,
  });
}
