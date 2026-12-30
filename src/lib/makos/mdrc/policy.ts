/**
 * MDRC policy gate - authority hierarchy, autonomy levels, risk classes.
 * PRD §13: hard constraints filter before any scoring/optimization; no model
 * output can turn DENY into ALLOW; high-impact defaults to approval-required.
 */

import { db } from '@/lib/db';
import {
  MdrcError,
  type AutonomyLevel,
  type PolicyEffect,
  type RiskClass,
} from './kernel';
import { trace } from './trace';

export interface PolicyCheckInput {
  actor: string;
  action: string; // read | write | delete | send | execute | approve | delegate
  resource: string; // capability key, data class, artifact type…
  riskClass: RiskClass;
  autonomyLevel: AutonomyLevel;
  taskId?: string;
  workspaceId?: string;
}

export interface PolicyDecision {
  effect: PolicyEffect;
  matchedPolicyIds: string[];
  explanation: string;
  requiredAutonomy?: AutonomyLevel;
}

/** Autonomy ceiling per risk class (PRD §13.3): what an operation needs. */
const REQUIRED_AUTONOMY: Record<RiskClass, AutonomyLevel> = {
  READ_ONLY: 'A0',
  REVERSIBLE_LOCAL_WRITE: 'A2',
  REVERSIBLE_EXTERNAL_WRITE: 'A2',
  IRREVERSIBLE_OR_HIGH_IMPACT: 'A4',
  PRIVILEGED_SYSTEM_OPERATION: 'A4',
};

const LEVEL_ORDER: Record<AutonomyLevel, number> = { A0: 0, A1: 1, A2: 2, A3: 3, A4: 4 };

/** Default platform constraints when no explicit rule matches (PRD §13.1). */
const DEFAULT_EFFECTS: Array<{ match: (i: PolicyCheckInput) => boolean; effect: PolicyEffect; explanation: string }> = [
  {
    match: (i) => i.riskClass === 'PRIVILEGED_SYSTEM_OPERATION',
    effect: 'REQUIRES_APPROVAL',
    explanation: 'privileged system operations always require explicit approval',
  },
  {
    match: (i) => i.riskClass === 'IRREVERSIBLE_OR_HIGH_IMPACT',
    effect: 'REQUIRES_APPROVAL',
    explanation: 'irreversible / high-impact operations require explicit approval',
  },
  {
    match: (i) => i.riskClass === 'READ_ONLY',
    effect: 'ALLOW',
    explanation: 'read-only operations are allowed at any granted autonomy',
  },
  {
    match: (i) => i.action === 'execute' || i.action === 'write',
    effect: 'ALLOW',
    explanation: 'reversible execution allowed under granted autonomy',
  },
];

export async function checkPolicy(input: PolicyCheckInput): Promise<PolicyDecision> {
  const rules = await db.mdrcPolicyRule.findMany({
    where: { status: 'active' },
    orderBy: { priority: 'desc' },
  });

  const required = REQUIRED_AUTONOMY[input.riskClass];
  const matchedPolicyIds: string[] = [];
  let effect: PolicyEffect = 'INDETERMINATE';
  let explanation = 'no policy matched';
  let first = true;

  for (const rule of rules) {
    if (!matchesRule(rule, input)) continue;
    matchedPolicyIds.push(rule.id);
    if (first) {
      effect = rule.effect as PolicyEffect;
      explanation = rule.explanation || `matched ${rule.id}`;
      first = false;
    } else if (rule.effect === 'DENY' && effect !== 'DENY') {
      // DENY dominates (authority hierarchy - lower level cannot override).
      effect = 'DENY';
      explanation = rule.explanation || `denied by ${rule.id}`;
    }
  }

  if (effect === 'INDETERMINATE') {
    const def = DEFAULT_EFFECTS.find((d) => d.match(input));
    if (def) {
      effect = def.effect;
      explanation = def.explanation;
    }
  }

  // Autonomy ceiling check: the declared task autonomy must cover the risk class.
  if (effect === 'ALLOW' && LEVEL_ORDER[input.autonomyLevel] < LEVEL_ORDER[required]) {
    effect = 'REQUIRES_APPROVAL';
    explanation = `task autonomy ${input.autonomyLevel} below required ${required} for risk class ${input.riskClass}`;
  }

  const decision: PolicyDecision = {
    effect,
    matchedPolicyIds,
    explanation,
    requiredAutonomy: required,
  };
  await trace({
    taskId: input.taskId,
    layer: 'policy',
    eventType: 'policy.checked',
    payload: {
      actor: input.actor,
      action: input.action,
      resource: input.resource,
      riskClass: input.riskClass,
      autonomy: input.autonomyLevel,
      effect,
      matchedPolicyIds,
    },
  });
  return decision;
}

function matchesRule(rule: { subjectPattern: string; action: string; resourcePattern: string; scope: string }, input: PolicyCheckInput): boolean {
  const subject = globMatch(rule.subjectPattern, input.actor);
  const action = rule.action === '*' || rule.action === input.action;
  const resource = globMatch(rule.resourcePattern, input.resource);
  return subject && action && resource;
}

function globMatch(pattern: string, value: string): boolean {
  if (pattern === '*' || pattern === value) return true;
  if (pattern.includes('*')) {
    const re = new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return re.test(value);
  }
  return false;
}

/** Enforce: throws on DENY, returns approval requirement on REQUIRES_APPROVAL. */
export async function enforcePolicy(input: PolicyCheckInput): Promise<{ effect: PolicyEffect; requiredAutonomy?: AutonomyLevel }> {
  const d = await checkPolicy(input);
  if (d.effect === 'DENY') {
    throw new MdrcError('POLICY_DENIED', `policy denied ${input.action} on ${input.resource}: ${d.explanation}`, {
      matchedPolicyIds: d.matchedPolicyIds,
    });
  }
  return { effect: d.effect, requiredAutonomy: d.requiredAutonomy };
}

/** Seed the default policy set (idempotent). */
export async function ensureDefaultPolicies(): Promise<void> {
  const defaults = [
    {
      id: 'policy:platform-deny-privileged-auto',
      priority: 900,
      subjectPattern: '*',
      action: '*',
      resourcePattern: 'cap:*.privileged',
      effect: 'REQUIRES_APPROVAL',
      explanation: 'privileged capabilities always require human approval',
      scope: '*',
    },
    {
      id: 'policy:platform-deny-irreversible',
      priority: 800,
      subjectPattern: '*',
      action: '*',
      resourcePattern: 'cap:*.irreversible',
      effect: 'REQUIRES_APPROVAL',
      explanation: 'irreversible / high-impact operations require approval',
      scope: '*',
    },
    {
      id: 'policy:tenant-isolation',
      priority: 950,
      subjectPattern: 'agent:*',
      action: '*',
      resourcePattern: 'workspace:other',
      effect: 'DENY',
      explanation: 'agents cannot act outside their workspace scope',
      scope: '*',
    },
    {
      id: 'policy:allow-read-only',
      priority: 100,
      subjectPattern: '*',
      action: 'read',
      resourcePattern: '*',
      effect: 'ALLOW',
      explanation: 'reads are permitted under granted permissions',
      scope: '*',
    },
    {
      id: 'policy:allow-reversible-local',
      priority: 100,
      subjectPattern: '*',
      action: 'execute',
      resourcePattern: 'cap:*.read-only',
      effect: 'ALLOW',
      explanation: 'deterministic internal capabilities are permitted',
      scope: '*',
    },
  ];
  for (const d of defaults) {
    await db.mdrcPolicyRule.upsert({
      where: { id: d.id },
      create: { ...d, version: '1.0.0', status: 'active' },
      update: { effect: d.effect, priority: d.priority },
    });
  }
}
