/**
 * MDRC rule AST - restricted, typed condition expressions.
 *
 * PRD §7.4: no arbitrary eval/exec/shell; a known operator set compiled into a
 * restricted AST; custom functions must be registered capabilities. This module
 * is the entire operator surface - nothing outside it executes rule logic.
 */

import { compareDecimalStrings } from './decimal';

export type Operator =
  | 'equals'
  | 'not_equals'
  | 'in'
  | 'not_in'
  | 'exists'
  | 'missing'
  | 'less_than'
  | 'less_than_or_equal'
  | 'greater_than'
  | 'greater_than_or_equal'
  | 'between'
  | 'before'
  | 'after'
  | 'contains';

export const OPERATORS: readonly Operator[] = [
  'equals',
  'not_equals',
  'in',
  'not_in',
  'exists',
  'missing',
  'less_than',
  'less_than_or_equal',
  'greater_than',
  'greater_than_or_equal',
  'between',
  'before',
  'after',
  'contains',
];

export interface Condition {
  /** `role.predicate` - role is bound per frame, predicate is class-scoped. */
  fact: string;
  operator: Operator;
  /** Literal comparand (string | number | boolean | string[]). */
  value?: unknown;
  /** Cross-reference comparand: `role.predicate`. */
  valueFrom?: string;
  /** Human note shown in proof traces. */
  note?: string;
}

export type ConditionGroup =
  | { all: Array<Condition | ConditionGroup> }
  | { any: Array<Condition | ConditionGroup> };

export type TriState = 'TRUE' | 'FALSE' | 'UNKNOWN';

export interface ConditionEval {
  status: TriState;
  /** Antecedent values for the proof trace (PRD §7.9). */
  detail: {
    condition: Condition | ConditionGroup;
    resolved?: { subject: string; predicate: string; value: string; factIds: string[]; conflict: boolean };
    comparand?: string;
  };
}

export interface FactResolution {
  value: string;
  datatype: string;
  factIds: string[];
  conflict: boolean;
}

export type FrameResolver = (role: string, predicate: string) => Promise<FactResolution | null>;

const NUMERIC_OPS = new Set<Operator>([
  'less_than',
  'less_than_or_equal',
  'greater_than',
  'greater_than_or_equal',
  'between',
]);

export async function evaluateCondition(
  cond: Condition,
  frame: Record<string, string>,
  resolve: FrameResolver,
): Promise<ConditionEval> {
  const [role, ...rest] = cond.fact.split('.');
  const predicate = rest.join('.');
  const subject = frame[role];
  if (!subject) {
    return { status: 'UNKNOWN', detail: { condition: cond, resolved: { subject: `unbound:${role}`, predicate, value: '', factIds: [], conflict: false } } };
  }
  const resolved = await resolve(role, predicate);

  // exists / missing are about presence, not value.
  if (cond.operator === 'exists') {
    return {
      status: resolved ? 'TRUE' : 'UNKNOWN',
      detail: { condition: cond, resolved: resolved ? { subject, predicate, value: resolved.value, factIds: resolved.factIds, conflict: resolved.conflict } : { subject, predicate, value: '∅', factIds: [], conflict: false } },
    };
  }
  if (cond.operator === 'missing') {
    return {
      status: resolved ? 'FALSE' : 'TRUE',
      detail: { condition: cond, resolved: resolved ? { subject, predicate, value: resolved.value, factIds: resolved.factIds, conflict: resolved.conflict } : { subject, predicate, value: '∅', factIds: [], conflict: false } },
    };
  }
  if (!resolved) return { status: 'UNKNOWN', detail: { condition: cond } };

  // Resolve the comparand: literal or cross-reference.
  let comparand: string | undefined;
  if (cond.valueFrom) {
    const [cRole, ...cRest] = cond.valueFrom.split('.');
    const cPredicate = cRest.join('.');
    const cSubject = frame[cRole];
    if (!cSubject) return { status: 'UNKNOWN', detail: { condition: cond, resolved: { subject, predicate, value: resolved.value, factIds: resolved.factIds, conflict: resolved.conflict } } };
    const cRes = await resolve(cRole, cPredicate);
    if (!cRes) return { status: 'UNKNOWN', detail: { condition: cond, resolved: { subject, predicate, value: resolved.value, factIds: resolved.factIds, conflict: resolved.conflict } } };
    comparand = cRes.value;
  } else {
    comparand = toComparand(cond.value);
  }

  const r = { subject, predicate, value: resolved.value, factIds: resolved.factIds, conflict: resolved.conflict };
  const evalDetail = { condition: cond, resolved: r, comparand };

  // A conflicting claim base makes value comparisons UNKNOWN (escalate, PRD §3.5).
  if (resolved.conflict && cond.operator !== 'not_equals') {
    return { status: 'UNKNOWN', detail: evalDetail };
  }

  switch (cond.operator) {
    case 'equals':
      return { status: looseEqual(resolved.value, comparand) ? 'TRUE' : 'FALSE', detail: evalDetail };
    case 'not_equals':
      return { status: looseEqual(resolved.value, comparand) ? 'FALSE' : 'TRUE', detail: evalDetail };
    case 'in':
    case 'not_in': {
      const list = asStringArray(cond.value);
      const found = list.includes(resolved.value);
      return { status: cond.operator === 'in' ? (found ? 'TRUE' : 'FALSE') : found ? 'FALSE' : 'TRUE', detail: evalDetail };
    }
    case 'contains':
      return { status: resolved.value.includes(comparand ?? '') ? 'TRUE' : 'FALSE', detail: evalDetail };
    case 'less_than':
    case 'less_than_or_equal':
    case 'greater_than':
    case 'greater_than_or_equal': {
      const cmp = compareValues(resolved.value, comparand ?? '', cond.operator);
      if (cmp === null) return { status: 'UNKNOWN', detail: evalDetail };
      const ok =
        cond.operator === 'less_than' ? cmp < 0
        : cond.operator === 'less_than_or_equal' ? cmp <= 0
        : cond.operator === 'greater_than' ? cmp > 0
        : cmp >= 0;
      return { status: ok ? 'TRUE' : 'FALSE', detail: evalDetail };
    }
    case 'between': {
      const bounds = asStringArray(cond.value);
      if (bounds.length !== 2) return { status: 'UNKNOWN', detail: evalDetail };
      const low = compareValues(resolved.value, bounds[0], 'greater_than_or_equal');
      const high = compareValues(resolved.value, bounds[1], 'less_than_or_equal');
      if (low === null || high === null) return { status: 'UNKNOWN', detail: evalDetail };
      return { status: low >= 0 && high <= 0 ? 'TRUE' : 'FALSE', detail: evalDetail };
    }
    case 'before':
    case 'after': {
      const t = new Date(resolved.value).getTime();
      const c = new Date(comparand ?? '').getTime();
      if (Number.isNaN(t) || Number.isNaN(c)) return { status: 'UNKNOWN', detail: evalDetail };
      return { status: cond.operator === 'before' ? (t < c ? 'TRUE' : 'FALSE') : t > c ? 'TRUE' : 'FALSE', detail: evalDetail };
    }
    default:
      return { status: 'UNKNOWN', detail: evalDetail };
  }
}

export async function evaluateGroup(
  group: ConditionGroup,
  frame: Record<string, string>,
  resolve: FrameResolver,
): Promise<{ status: TriState; evals: ConditionEval[] }> {
  const evals: ConditionEval[] = [];

  if ('all' in group) {
    let sawUnknown = false;
    for (const item of group.all) {
      if ('fact' in item) {
        const sub = await evaluateCondition(item as Condition, frame, resolve);
        evals.push(sub);
        if (sub.status === 'FALSE') return { status: 'FALSE', evals };
        if (sub.status === 'UNKNOWN') sawUnknown = true;
      } else {
        const nested = await evaluateGroup(item as ConditionGroup, frame, resolve);
        evals.push(...nested.evals);
        if (nested.status === 'FALSE') return { status: 'FALSE', evals };
        if (nested.status === 'UNKNOWN') sawUnknown = true;
      }
    }
    return { status: sawUnknown ? 'UNKNOWN' : 'TRUE', evals };
  }

  // any: one TRUE fires; none TRUE and any UNKNOWN → UNKNOWN.
  let anyUnknown = false;
  for (const item of group.any) {
    if ('fact' in item) {
      const sub = await evaluateCondition(item as Condition, frame, resolve);
      evals.push(sub);
      if (sub.status === 'TRUE') return { status: 'TRUE', evals };
      if (sub.status === 'UNKNOWN') anyUnknown = true;
    } else {
      const nested = await evaluateGroup(item as ConditionGroup, frame, resolve);
      evals.push(...nested.evals);
      if (nested.status === 'TRUE') return { status: 'TRUE', evals };
      if (nested.status === 'UNKNOWN') anyUnknown = true;
    }
  }
  return { status: anyUnknown ? 'UNKNOWN' : 'FALSE', evals };
}

function toComparand(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return String(v[0]);
  return String(v);
}

function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (v === undefined || v === null) return [];
  return [String(v)];
}

function looseEqual(a: string, b: string | undefined): boolean {
  return a === b || a?.toLowerCase() === b?.toLowerCase();
}

/** Decimal-safe comparison (PRD §6.3: exact, not binary float). */
function compareValues(a: string, b: string, _op: Operator): number | null {
  const dec = compareDecimalStrings(a, b);
  if (dec !== null) return dec;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na < nb ? -1 : na > nb ? 1 : 0;
  return null;
}

/** Static shape validation of a condition (compile-time, PRD §19.3). */
export function validateCondition(cond: Condition): string | null {
  if (!cond.fact || !cond.fact.includes('.')) return `condition fact "${cond.fact}" must be role.predicate`;
  if (!OPERATORS.includes(cond.operator)) return `unknown operator "${cond.operator}"`;
  if (NUMERIC_OPS.has(cond.operator) && cond.valueFrom === undefined && cond.value === undefined) {
    return `${cond.operator} needs a value or valueFrom`;
  }
  if ((cond.operator === 'in' || cond.operator === 'not_in' || cond.operator === 'between') && !Array.isArray(cond.value)) {
    return `${cond.operator} needs an array value`;
  }
  if (cond.valueFrom && !cond.valueFrom.includes('.')) return `valueFrom "${cond.valueFrom}" must be role.predicate`;
  return null;
}
