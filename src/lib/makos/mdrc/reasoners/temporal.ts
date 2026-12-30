/**
 * MDRC temporal reasoner - validity windows, policy-version selection, event
 * ordering. PRD §8.2: "apply policy version valid on invoice date".
 */

import type { ReasoningRequest, ReasoningResult } from './registry';
import { queryFacts } from '../facts';
import { validAt } from '../kernel';

type TemporalOp = 'valid_at' | 'latest_version_at' | 'overlaps' | 'ordered';

export function executeTemporal(request: ReasoningRequest, t0: number): ReasoningResult {
  const op = String(request.input.op ?? '') as TemporalOp;
  try {
    switch (op) {
      case 'valid_at': {
        const domainKey = request.domainKey;
        const subject = String(request.input.subject ?? '');
        const predicate = String(request.input.predicate ?? '');
        const asOf = new Date(String(request.input.asOf ?? new Date().toISOString()));
        // Synchronous shape - async handled in wrapper below.
        return {
          kind: 'temporal',
          status: 'UNKNOWN',
          evidenceRefs: [],
          detail: { op, subject, predicate, asOf: asOf.toISOString(), note: 'use executeTemporalAsync' },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      case 'overlaps': {
        const a = intervalOf(request.input.a);
        const b = intervalOf(request.input.b);
        if (!a || !b) return unknownT(op, t0);
        const overlaps = a.from <= b.to && b.from <= a.to;
        return {
          kind: 'temporal',
          status: overlaps ? 'TRUE' : 'FALSE',
          value: overlaps,
          evidenceRefs: [],
          detail: { op, a, b },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      case 'ordered': {
        const a = String(request.input.a ?? '');
        const b = String(request.input.b ?? '');
        const ta = new Date(a).getTime();
        const tb = new Date(b).getTime();
        if (Number.isNaN(ta) || Number.isNaN(tb)) return unknownT(op, t0);
        return {
          kind: 'temporal',
          status: ta < tb ? 'TRUE' : 'FALSE',
          value: ta < tb ? 'before' : ta > tb ? 'after' : 'equal',
          evidenceRefs: [],
          detail: { op, a, b },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      default:
        return {
          kind: 'temporal',
          status: 'ERROR',
          evidenceRefs: [],
          detail: { error: `unknown temporal op "${op}"` },
          durationMs: Date.now() - t0,
          deterministic: false,
        };
    }
  } catch (err) {
    return {
      kind: 'temporal',
      status: 'ERROR',
      evidenceRefs: [],
      detail: { error: err instanceof Error ? err.message : String(err) },
      durationMs: Date.now() - t0,
      deterministic: false,
    };
  }
}

/** Which version of a predicate was live at `asOf` (valid-time + transaction-time). */
export async function executeTemporalAsync(
  request: ReasoningRequest,
  t0: number,
): Promise<ReasoningResult> {
  const domainKey = request.domainKey;
  const subject = String(request.input.subject ?? '');
  const predicate = String(request.input.predicate ?? '');
  const asOf = new Date(String(request.input.asOf ?? new Date().toISOString()));

  if (String(request.input.op ?? '') === 'valid_at' || String(request.input.op ?? '') === 'latest_version_at') {
    const facts = await queryFacts({ domainKey, subject, predicate, asOf });
    const live = facts.filter((f) => validAt(f.validTime, asOf));
    const versions = live.length
      ? live.map((f) => ({
          factId: f.id,
          value: f.object.value,
          validTime: f.validTime,
          transactionTime: f.transactionTime,
          knowledgeVersion: f.knowledgeVersion,
        }))
      : [];
    return {
      kind: 'temporal',
      status: versions.length > 0 ? 'TRUE' : 'UNKNOWN',
      value: versions,
      evidenceRefs: live.map((f) => f.id),
      detail: { op: request.input.op, subject, predicate, asOf: asOf.toISOString() },
      durationMs: Date.now() - t0,
      deterministic: true,
    };
  }
  return executeTemporal(request, t0);
}

function intervalOf(v: unknown): { from: number; to: number } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { from?: string; to?: string };
  const from = o.from ? new Date(o.from).getTime() : -Infinity;
  const to = o.to ? new Date(o.to).getTime() : Infinity;
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return { from, to };
}

function unknownT(op: string, t0: number): ReasoningResult {
  return {
    kind: 'temporal',
    status: 'UNKNOWN',
    evidenceRefs: [],
    detail: { op, note: 'unparseable interval/date' },
    durationMs: Date.now() - t0,
    deterministic: true,
  };
}
