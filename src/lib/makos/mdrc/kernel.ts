/**
 * MDRC kernel — stable contracts: IDs, typed statuses, hashing, snapshots.
 *
 * PRD §6.2: logical URIs independent of storage.
 *   makos://{tenant}/{domain}/{object-type}/{logical-id}
 * PRD §6.6: truth states never collapse into booleans at API boundaries.
 * PRD §21.2: same inputs + same snapshots → same result (determinism class).
 */

import { createHash, randomBytes } from 'crypto';

// ─── Typed enums (string unions — no magic strings at boundaries) ───

export type TruthStatus = 'TRUE' | 'FALSE' | 'UNKNOWN' | 'CONFLICT';
export type FactStatus = 'ASSERTED' | 'DERIVED' | 'RETRACTED' | 'SUPERSEDED' | 'CONFLICT';
export type EvalStatus =
  | 'PASS'
  | 'FAIL'
  | 'NOT_APPLICABLE'
  | 'INSUFFICIENT_EVIDENCE'
  | 'CONFLICT'
  | 'NEEDS_APPROVAL';

export type TaskClass =
  | 'KNOWN_PROCEDURE'
  | 'COMPOSABLE'
  | 'EVENT_TRIGGERED'
  | 'OPTIMIZATION'
  | 'DELEGATED_SPECIALIST'
  | 'UNSEEN';

export type TaskStatus =
  | 'DRAFT'
  | 'PLANNED'
  | 'AWAITING_APPROVAL'
  | 'RUNNING'
  | 'BLOCKED'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELLED'
  | 'NEEDS_DOMAIN_KNOWLEDGE';

export type ExecutionStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'INTERRUPTED'
  | 'CANCELLED';

export type StepStatus = 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'SKIPPED';

export type VerificationStatus = 'PENDING' | 'PASS' | 'FAIL' | 'INCONCLUSIVE';

export type PolicyEffect = 'ALLOW' | 'DENY' | 'REQUIRES_APPROVAL' | 'INDETERMINATE';

export type RiskClass =
  | 'READ_ONLY'
  | 'REVERSIBLE_LOCAL_WRITE'
  | 'REVERSIBLE_EXTERNAL_WRITE'
  | 'IRREVERSIBLE_OR_HIGH_IMPACT'
  | 'PRIVILEGED_SYSTEM_OPERATION';

export type AutonomyLevel = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';

export type DecisionStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'ABSTAIN'
  | 'TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'OUT_OF_DOMAIN'
  | 'INVALID_RESPONSE'
  | 'NEEDS_HUMAN';

export type CapabilityKind = 'INTERNAL' | 'TOOL' | 'AGENT' | 'MODEL' | 'OPERATOR';

export type AuthorityClass =
  | 'APPROVED_POLICY'
  | 'CONTRACT'
  | 'DB_ROW'
  | 'USER_ASSERTION'
  | 'OFFICIAL'
  | 'INTERNAL_DOCUMENT'
  | 'AGENT_ARTIFACT'
  | 'TELEMETRY'
  | 'SYSTEM_OBSERVATION'
  | 'DERIVED';

export const TRACE_LAYERS = [
  'intake',
  'knowledge',
  'expert',
  'reasoner',
  'planner',
  'policy',
  'capability',
  'execution',
  'verification',
  'recovery',
  'decision',
  'memory',
] as const;
export type TraceLayer = (typeof TRACE_LAYERS)[number];

// ─── Identifiers ───

/** Monotonic-ish ULID-style id: time-ordered, lexicographically sortable. */
export function ulid(prefix: string): string {
  const t = Date.now();
  const time = t.toString(36).padStart(9, '0');
  const rand = randomBytes(8).toString('hex');
  return `${prefix}:${time}${rand}`;
}

/** Domain predicate keys are `domain.predicate` (e.g. procurement.invoice.amount_minor). */
export function predicateKey(domain: string, predicate: string): string {
  return predicate.includes(':') ? predicate : `${domain}.${predicate}`;
}

export const entityId = (domain: string, cls: string, key: string) =>
  `makos://local/${domain}/entity/${cls.toLowerCase()}/${key}`;
export const factId = () => ulid('fact');
export const evidenceId = () => ulid('evidence');
export const traceId = () => ulid('evt');
export const taskId = () => ulid('task');
export const planId = () => ulid('plan');
export const execId = () => ulid('exec');
export const stepId = () => ulid('step');
export const checkpointId = () => ulid('ckpt');
export const verificationId = () => ulid('verify');
export const decisionReqId = () => ulid('decision');
export const derivationId = () => ulid('deriv');
export const inferenceRunId = () => ulid('infer');

// ─── Integrity ───

export function sha256(content: string): string {
  return `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`;
}

/** Deterministic JSON canonicalization for hashing (sorted keys). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

export const contentHash = (value: unknown) => sha256(canonicalJson(value));

// ─── Typed fact objects (PRD §6.3) ───

export type FactDatatype = 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum';

export interface FactObject {
  datatype: FactDatatype;
  /** Canonical string form — integers/decimals carry exact text; money is minor units. */
  value: string;
  unit?: string;
}

export interface ValidTime {
  from: string | null;
  to: string | null;
}

// ─── Money: exact integer minor units (PRD §6.3 — never binary float) ───

export function toMinorUnits(amountText: string, currency = 'INR'): { value: string; unit: string } {
  const text = String(amountText).trim().replace(/[,\s]/g, '');
  const m = /^(-?)(\d+)(?:\.(\d{1,10}))?$/.exec(text);
  if (!m) throw new Error(`toMinorUnits: not a decimal amount: ${amountText}`);
  const sign = m[1] === '-' ? '-' : '';
  const frac = (m[3] ?? '').padEnd(2, '0').slice(0, 2);
  return { value: `${sign}${(m[2] + frac).replace(/^(-?)0+(?=\d)/, '$1')}`, unit: currency };
}

/** Exact BigInt comparison of minor-unit strings. */
export function compareMinor(a: string, b: string): number {
  const ba = BigInt(a);
  const bb = BigInt(b);
  return ba < bb ? -1 : ba > bb ? 1 : 0;
}

export const minorToDisplay = (v: string, unit = 'INR'): string => {
  const neg = v.startsWith('-');
  const abs = neg ? v.slice(1) : v;
  const head = abs.length > 2 ? abs.slice(0, -2) : '0';
  const frac = abs.padStart(3, '0').slice(-2);
  return `${neg ? '-' : ''}${unit === 'INR' ? '₹' : ''}${Number(head).toLocaleString('en-IN')}.${frac}`;
};

// ─── Snapshots (PRD §16.4 — executions pin the versions they use) ───

export interface SnapshotRefs {
  knowledge: string; // e.g. "procurement-kb:12"
  policy: string; // e.g. "policy:1"
  capability: string; // e.g. "caps:1"
}

export const knowledgeVersion = (domainKey: string, version: number) =>
  `${domainKey}-kb:${version}`;

// ─── Structured, classified errors (PRD §28.3) ───

export class MdrcError extends Error {
  constructor(
    public code:
      | 'VALIDATION_FAILED'
      | 'NOT_FOUND'
      | 'POLICY_DENIED'
      | 'REQUIRES_APPROVAL'
      | 'INSUFFICIENT_EVIDENCE'
      | 'CONFLICT'
      | 'CAPABILITY_UNAVAILABLE'
      | 'INVALID_PLAN'
      | 'NEEDS_DOMAIN_KNOWLEDGE'
      | 'PROVIDER_UNAVAILABLE',
    message: string,
    public detail: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'MdrcError';
  }
}

/** Normalize a date-ish input to ISO string without throwing. */
export function isoOrNull(v: unknown): string | null {
  if (!v) return null;
  const d = new Date(v as string);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Check a valid-time interval against an as-of moment. */
export function validAt(vt: ValidTime, asOf: Date = new Date()): boolean {
  const t = asOf.getTime();
  if (vt.from) {
    const f = new Date(vt.from).getTime();
    if (Number.isNaN(f) || t < f) return false;
  }
  if (vt.to) {
    const to = new Date(vt.to).getTime();
    if (!Number.isNaN(to) && t > to) return false;
  }
  return true;
}
