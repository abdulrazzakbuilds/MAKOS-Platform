/**
 * MDRC numeric/financial reasoner — exact decimal arithmetic.
 * PRD §6.3 + §8.2: money in integer minor units; exact totals, ratios, ranges.
 */

import type { ReasoningRequest, ReasoningResult } from './registry';
import {
  addDecimals,
  compareDecimalStrings,
  divDecimals,
  mulDecimals,
  parseDecimal,
  ratioBps,
  subDecimals,
} from '../rules/decimal';

type NumericOp = 'add' | 'sub' | 'mul' | 'div' | 'compare' | 'in_range' | 'sum' | 'ratio_bps';

export function executeNumeric(request: ReasoningRequest, t0: number): ReasoningResult {
  const op = String(request.input.op ?? '') as NumericOp;
  const a = request.input.a !== undefined ? String(request.input.a) : undefined;
  const b = request.input.b !== undefined ? String(request.input.b) : undefined;
  const list = Array.isArray(request.input.values) ? (request.input.values as unknown[]).map(String) : [];

  try {
    switch (op) {
      case 'add':
      case 'sub':
      case 'mul':
      case 'div': {
        if (a === undefined || b === undefined) return unknownInput(op, t0);
        const value =
          op === 'add' ? addDecimals(a, b)
          : op === 'sub' ? subDecimals(a, b)
          : op === 'mul' ? mulDecimals(a, b)
          : divDecimals(a, b);
        if (value === null) return unknownInput(op, t0);
        return {
          kind: 'numeric-financial',
          status: 'COMPUTED',
          value,
          evidenceRefs: [],
          detail: { op, a, b, exact: true },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      case 'compare': {
        if (a === undefined || b === undefined) return unknownInput(op, t0);
        const cmp = compareDecimalStrings(a, b);
        if (cmp === null) return unknownInput(op, t0);
        return {
          kind: 'numeric-financial',
          status: cmp < 0 ? 'TRUE' : 'FALSE',
          value: cmp,
          evidenceRefs: [],
          detail: { op, a, b, relation: cmp < 0 ? 'a<b' : cmp > 0 ? 'a>b' : 'a=b' },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      case 'in_range': {
        const low = request.input.low !== undefined ? String(request.input.low) : undefined;
        const high = request.input.high !== undefined ? String(request.input.high) : undefined;
        if (a === undefined || low === undefined || high === undefined) return unknownInput(op, t0);
        const lo = compareDecimalStrings(a, low);
        const hi = compareDecimalStrings(a, high);
        if (lo === null || hi === null) return unknownInput(op, t0);
        const inRange = lo >= 0 && hi <= 0;
        return {
          kind: 'numeric-financial',
          status: inRange ? 'TRUE' : 'FALSE',
          value: inRange,
          evidenceRefs: [],
          detail: { op, a, low, high },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      case 'sum': {
        let acc = '0';
        for (const v of list) {
          const next = addDecimals(acc, v);
          if (next === null) return unknownInput(op, t0);
          acc = next;
        }
        return {
          kind: 'numeric-financial',
          status: 'COMPUTED',
          value: acc,
          evidenceRefs: [],
          detail: { op, count: list.length },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      case 'ratio_bps': {
        if (a === undefined || b === undefined) return unknownInput(op, t0);
        const bps = ratioBps(a, b);
        if (bps === null) return unknownInput(op, t0);
        return {
          kind: 'numeric-financial',
          status: 'COMPUTED',
          value: bps,
          evidenceRefs: [],
          detail: { op, part: a, whole: b },
          durationMs: Date.now() - t0,
          deterministic: true,
        };
      }
      default:
        return {
          kind: 'numeric-financial',
          status: 'ERROR',
          evidenceRefs: [],
          detail: { error: `unknown numeric op "${op}"` },
          durationMs: Date.now() - t0,
          deterministic: false,
        };
    }
  } catch (err) {
    return {
      kind: 'numeric-financial',
      status: 'ERROR',
      evidenceRefs: [],
      detail: { error: err instanceof Error ? err.message : String(err) },
      durationMs: Date.now() - t0,
      deterministic: false,
    };
  }
}

function unknownInput(op: string, t0: number): ReasoningResult {
  return {
    kind: 'numeric-financial',
    status: 'UNKNOWN',
    evidenceRefs: [],
    detail: { op, note: 'missing or unparseable numeric input — never coerced (PRD §6.5: missing is not zero)' },
    durationMs: Date.now() - t0,
    deterministic: true,
  };
}

export { parseDecimal };
