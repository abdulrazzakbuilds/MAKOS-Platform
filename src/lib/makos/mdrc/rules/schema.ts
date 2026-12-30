/**
 * MDRC rule schema + compiler — declarative, typed, versioned rules
 * (PRD §7.3/§7.4). Rules compile from JSON definitions into a validated
 * structure; evaluation uses only the restricted AST operator set.
 */

import { db } from '@/lib/db';
import { MdrcError, contentHash } from '../kernel';
import {
  validateCondition,
  type Condition,
  type ConditionGroup,
} from './ast';

export interface DeriveAction {
  predicate: string; // class.predicate (derive target)
  value: string;
  datatype?: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum';
}

export interface EmitAction {
  eventType: string;
  level?: 'info' | 'warn' | 'critical';
  message?: string;
}

export interface ThenAction {
  derive: DeriveAction[];
  emit?: EmitAction[];
}

export interface RoleBinding {
  /** Role being bound by this join. */
  role: string;
  /** Object predicate on another role pointing to the bound entity, e.g. `invoice.purchase_order`. */
  through: string;
}

export interface RuleDefinition {
  id: string; // rule:procurement.invoice.within_po_balance
  version: string; // semver
  name: string;
  domainKey: string;
  owner?: string;
  priority?: number; // higher = earlier (agenda, PRD §7.7)
  specificity?: number;
  status?: 'draft' | 'active' | 'retired';
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  roles: Record<string, string>; // role → ontology class key
  bindings?: RoleBinding[];
  when: ConditionGroup;
  then: ThenAction;
  otherwise?: 'INSUFFICIENT_EVIDENCE' | 'CONFLICT' | 'NEEDS_APPROVAL' | 'NOT_APPLICABLE';
  requiresEvidence?: string[]; // e.g. invoice.source_record
  explanation?: string;
  verification?: string[];
}

export interface CompiledRule extends RuleDefinition {
  compiledAt: string;
  compilerVersion: string;
  sourceHash: string;
}

export const RULE_COMPILER_VERSION = 'mdrc-rule-compiler/1.0';

/** Compile + validate a rule (static checks only — no evaluation). */
export function compileRule(def: RuleDefinition): CompiledRule {
  const errors: string[] = [];
  if (!def.id || !def.id.startsWith('rule:')) errors.push('id must start with "rule:"');
  if (!/^\d+\.\d+\.\d+$/.test(def.version)) errors.push('version must be semver x.y.z');
  if (!def.name) errors.push('name required');
  const roleNames = Object.keys(def.roles ?? {});
  if (roleNames.length === 0) errors.push('at least one role required');
  for (const [role, cls] of Object.entries(def.roles ?? {})) {
    if (!role || !cls) errors.push(`role ${role} must map to a class`);
  }

  const collectConditions = (g: ConditionGroup): Array<Condition | ConditionGroup> =>
    'all' in g ? g.all : g.any;
  const flat: Condition[] = [];
  const walk = (g: ConditionGroup) => {
    for (const item of collectConditions(g)) {
      if ('fact' in item) {
        flat.push(item as Condition);
        const err = validateCondition(item as Condition);
        if (err) errors.push(err);
        const role = (item as Condition).fact.split('.')[0];
        if (roleNames.length > 0 && !roleNames.includes(role)) {
          errors.push(`condition references unbound role "${role}"`);
        }
        if ((item as Condition).valueFrom) {
          const cRole = ((item as Condition).valueFrom as string).split('.')[0];
          if (!roleNames.includes(cRole)) errors.push(`valueFrom references unbound role "${cRole}"`);
        }
      } else {
        walk(item as ConditionGroup);
      }
    }
  };
  if (
    !def.when ||
    (typeof def.when !== 'object') ||
    (!('all' in def.when) && !('any' in def.when))
  ) {
    errors.push('when must be { all: [...] } or { any: [...] }');
  } else {
    walk(def.when);
  }

  if (!def.then?.derive?.length) errors.push('then.derive must contain at least one action');
  for (const d of def.then?.derive ?? []) {
    if (!d.predicate?.includes('.')) errors.push(`derive predicate "${d.predicate}" must be class.predicate`);
    const cls = d.predicate?.split('.')[0];
    if (roleNames.length > 0 && cls && !roleNames.includes(cls)) {
      errors.push(`derive predicate class "${cls}" must be a declared role (subject binding)`);
    }
    if (d.value === undefined) errors.push(`derive ${d.predicate} needs a value`);
  }
  for (const b of def.bindings ?? []) {
    if (!b.role || !b.through?.includes('.')) errors.push(`binding must declare role + through (role.predicate)`);
    if (roleNames.length > 0 && !roleNames.includes(b.role)) errors.push(`binding role "${b.role}" unbound`);
    const throughRole = b.through.split('.')[0];
    if (!roleNames.includes(throughRole)) errors.push(`binding through "${b.through}" references unbound role`);
  }

  if (errors.length > 0) {
    throw new MdrcError('VALIDATION_FAILED', `rule "${def.id}" failed to compile`, { errors });
  }

  return {
    ...def,
    status: def.status ?? 'draft',
    priority: def.priority ?? 100,
    specificity: def.specificity ?? 0,
    effectiveFrom: def.effectiveFrom ?? null,
    effectiveTo: def.effectiveTo ?? null,
    otherwise: def.otherwise ?? 'INSUFFICIENT_EVIDENCE',
    requiresEvidence: def.requiresEvidence ?? [],
    explanation: def.explanation ?? '',
    verification: def.verification ?? [],
    compiledAt: new Date().toISOString(),
    compilerVersion: RULE_COMPILER_VERSION,
    sourceHash: contentHash(def),
  };
}

/** Persist a compiled rule version (immutable once published — PRD §16.4).
 *  The existence check is domain-scoped: the same rule id/version legitimately
 *  exists in both the production domain and a scratch test domain. */
export async function publishRule(
  rule: CompiledRule,
  opts: { activate?: boolean } = {},
): Promise<{ id: string; version: string; domainId: string }> {
  const domain = await db.mdrcDomain.findFirst({ where: { key: rule.domainKey } });
  if (!domain) throw new MdrcError('NOT_FOUND', `domain "${rule.domainKey}" not registered`);
  const existing = await db.mdrcRule.findFirst({
    where: { id: rule.id, version: rule.version, domainId: domain.id },
  });
  if (existing) {
    if (existing.status !== 'draft' && opts.activate !== false) {
      // Published versions are immutable — republishing identical version is a no-op.
      return { id: rule.id, version: rule.version, domainId: domain.id };
    }
    await db.mdrcRule.updateMany({
      where: { id: rule.id, version: rule.version, domainId: domain.id },
      data: ruleRow(rule, domain.id, opts.activate),
    });
    return { id: rule.id, version: rule.version, domainId: domain.id };
  }
  await db.mdrcRule.create({ data: ruleRow(rule, domain.id, opts.activate) });
  return { id: rule.id, version: rule.version, domainId: domain.id };
}

function ruleRow(rule: CompiledRule, domainId: string, activate?: boolean) {
  // whenJson carries the full condition context: roles + bindings + the group.
  // The engine rebuilds evaluation frames from this shape.
  const conditionEnvelope = {
    v: 1,
    roles: rule.roles,
    bindings: rule.bindings ?? [],
    group: rule.when,
  };
  return {
    id: rule.id,
    domainId,
    version: rule.version,
    name: rule.name,
    owner: rule.owner ?? '',
    status: activate === false ? 'draft' : 'active',
    priority: rule.priority ?? 100,
    specificity: rule.specificity ?? 0,
    effectiveFrom: rule.effectiveFrom ? new Date(rule.effectiveFrom) : null,
    effectiveTo: rule.effectiveTo ? new Date(rule.effectiveTo) : null,
    whenJson: JSON.stringify(conditionEnvelope),
    thenJson: JSON.stringify(rule.then),
    otherwise: rule.otherwise ?? 'INSUFFICIENT_EVIDENCE',
    requiresEvidenceJson: JSON.stringify(rule.requiresEvidence ?? []),
    explanation: rule.explanation ?? '',
    verificationJson: JSON.stringify(rule.verification ?? []),
  };
}

export interface StoredRule extends RuleDefinition {
  domainId: string;
}

interface ConditionEnvelope {
  v: number;
  roles: Record<string, string>;
  bindings: RoleBinding[];
  group: ConditionGroup;
}

/** Load active rules for a domain, in deterministic agenda order. */
export async function loadActiveRules(domainKey: string): Promise<CompiledRule[]> {
  const domain = await db.mdrcDomain.findFirst({ where: { key: domainKey } });
  if (!domain) return [];
  const rows = await db.mdrcRule.findMany({
    where: { domainId: domain.id, status: 'active' },
  });
  const now = Date.now();
  return rows
    .filter((r) => {
      const from = r.effectiveFrom ? new Date(r.effectiveFrom).getTime() : -Infinity;
      const to = r.effectiveTo ? new Date(r.effectiveTo).getTime() : Infinity;
      return now >= from && now <= to;
    })
    .map((r) => deserializeRule(r, domain.id, domainKey))
    .sort(agendaSort);
}

/** Agenda ordering (PRD §7.7): priority → specificity → rule id. Deterministic. */
export function agendaSort(a: CompiledRule, b: CompiledRule): number {
  const p = (b.priority ?? 100) - (a.priority ?? 100);
  if (p !== 0) return p;
  const s = (b.specificity ?? 0) - (a.specificity ?? 0);
  if (s !== 0) return s;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export async function loadRule(id: string, version?: string): Promise<StoredRule | null> {
  const row = version
    ? await db.mdrcRule.findFirst({ where: { id, version } })
    : (await db.mdrcRule.findMany({ where: { id } })).sort((a, b) =>
        b.version.localeCompare(a.version),
      )[0] ?? null;
  if (!row) return null;
  const domain = await db.mdrcDomain.findUnique({ where: { id: row.domainId } });
  return deserializeRule(row, row.domainId, domain?.key ?? '');
}

function deserializeRule(
  r: {
    id: string;
    domainId: string;
    version: string;
    name: string;
    owner: string;
    status: string;
    priority: number;
    specificity: number;
    effectiveFrom: Date | null;
    effectiveTo: Date | null;
    whenJson: string;
    thenJson: string;
    otherwise: string;
    requiresEvidenceJson: string;
    explanation: string;
    verificationJson: string;
  },
  domainId: string,
  domainKey: string,
): CompiledRule & { domainId: string; status: string } {
  return {
    id: r.id,
    version: r.version,
    name: r.name,
    domainKey,
    domainId,
    owner: r.owner,
    status: r.status as 'draft' | 'active' | 'retired',
    priority: r.priority,
    specificity: r.specificity,
    effectiveFrom: r.effectiveFrom ? r.effectiveFrom.toISOString() : null,
    effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
    roles: envOf(r.whenJson).roles,
    bindings: envOf(r.whenJson).bindings,
    when: envOf(r.whenJson).group,
    then: JSON.parse(r.thenJson) as ThenAction,
    otherwise: r.otherwise as RuleDefinition['otherwise'],
    requiresEvidence: JSON.parse(r.requiresEvidenceJson) as string[],
    explanation: r.explanation,
    verification: JSON.parse(r.verificationJson) as string[],
    compiledAt: '',
    compilerVersion: RULE_COMPILER_VERSION,
    sourceHash: '',
  };
}

function envOf(whenJson: string): ConditionEnvelope {
  try {
    const parsed = JSON.parse(whenJson) as ConditionEnvelope & ConditionGroup;
    if (parsed && typeof parsed === 'object' && 'group' in parsed) {
      return {
        v: 1,
        roles: parsed.roles ?? {},
        bindings: parsed.bindings ?? [],
        group: parsed.group,
      };
    }
    return { v: 1, roles: {}, bindings: [], group: parsed };
  } catch {
    return { v: 1, roles: {}, bindings: [], group: { all: [] } };
  }
}
