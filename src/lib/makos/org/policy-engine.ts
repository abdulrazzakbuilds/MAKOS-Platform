/**
 * MAKOS Organization Core — Policy Decision Engine (Blueprint §6).
 *
 * Every agent action, database query, search, tool invocation and exchange
 * access passes through decide(). The engine is deliberately independent of
 * any LLM: the model never decides its own permissions.
 *
 * Semantics (§6.2/§6.3):
 *   1. Subject validation — unknown/suspended subject → DENY.
 *   2. Classification ceiling — resource above subject ceiling → DENY.
 *   3. Agent requests — a delegated credential must cover the action AND
 *      resource scope; agents never inherit human role permissions.
 *   4. DENY dominates: any matching deny rule or deny grant wins outright.
 *   5. require_approval: highest-priority non-deny effect.
 *   6. allow / allow_with_obligations from rules or unexpired grants.
 *   7. No match at all → DENY (fail closed).
 *
 * Every decision is written to OrgPolicyDecision and the AuditLog.
 */
import { db } from '@/lib/db';
import { classificationRank } from './roles';

export type Decision = 'allow' | 'deny' | 'require_approval' | 'allow_with_obligations';

/** Machine-readable reason codes — one per exit path of decide(). */
export type ReasonCode =
  | 'NO_SUBJECT'
  | 'SUBJECT_UNKNOWN'
  | 'ACCOUNT_NOT_ACTIVE'
  | 'WRONG_COMPANY'
  | 'CEILING_EXCEEDED'
  | 'NO_DELEGATION'
  | 'DELEGATION_INVALID'
  | 'DELEGATION_ACTION_SCOPE'
  | 'DELEGATION_RESOURCE_SCOPE'
  | 'DELEGATION_CEILING'
  | 'DENY_RULE'
  | 'DENY_GRANT'
  | 'APPROVAL_REQUIRED'
  | 'ALLOWED_BY_RULE'
  | 'ALLOWED_BY_RULE_WITH_OBLIGATIONS'
  | 'ALLOWED_BY_GRANT'
  | 'ALLOWED_BY_DELEGATION'
  | 'DEFAULT_DENY';

/** One step of the layered authorization pipeline (architecture §10.2). */
export interface PolicyLayer {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'skipped' | 'evaluated';
  detail: string;
  /** Names of rules/grants matched at this layer. */
  matched: string[];
}

export const PIPELINE_LAYERS = [
  { id: 'principal', title: 'Principal & Session' },
  { id: 'ceiling', title: 'Classification Ceiling' },
  { id: 'delegation', title: 'Agent Delegation' },
  { id: 'department', title: 'Department Boundary' },
  { id: 'deny', title: 'Deny Scan (deny dominates)' },
  { id: 'baseline', title: 'Role Baseline (RBAC)' },
  { id: 'grants', title: 'Resource Grants (ACL)' },
  { id: 'decision', title: 'Decision & Audit' },
] as const;

export interface PolicyContext {
  purpose?: string;
  exchangeId?: string;
  networkZone?: string;
  time?: string; // ISO — defaults now
  [k: string]: unknown;
}

export interface DecideInput {
  companyId: string;
  employeeId?: string | null;
  agentName?: string | null;
  delegatedCredentialId?: string | null;
  action: string; // e.g. "data.source.read"
  resourceType: string; // datasource|document|provider|exchange|knowledge|tool|task|organization|...
  resourceKey?: string; // specific id or "*"
  /** Owning department of the target resource, when known. When set and it
   *  differs from the subject's department, role-baseline allows do NOT apply —
   *  cross-department access requires an explicit resource grant (uplift §2:
   *  departments never automatically gain access to each other's data). */
  resourceDepartmentId?: string | null;
  classification?: string; // resource classification, default "internal"
  context?: PolicyContext;
  /** skip writing the audit row (used by the decision-log self-inspection) */
  audit?: boolean;
  /** collect the full layered evaluation trace on the result */
  trace?: boolean;
}

export interface DecideResult {
  decision: Decision;
  reason: string;
  reasonCode: ReasonCode;
  policyIds: string[];
  obligations: string[];
  expiresAt?: string | null;
  /** present when the caller requested input.trace */
  layers?: PolicyLayer[];
  subject: {
    employeeId: string | null;
    roleKey: string | null;
    departmentId: string | null;
    agentName: string | null;
    delegated: boolean;
  };
}

/** Glob matcher: '*' matches any span; '?' matches one char. */
function globMatch(pattern: string, value: string): boolean {
  if (!pattern || pattern === '*') return true;
  const re = new RegExp(
    `^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`
  );
  return re.test(value);
}

/** Action matching honors prefix wildcards: "org.*" matches "org.department.create". */
function actionMatch(pattern: string, action: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return action.startsWith(pattern.slice(0, -1)); // "org." prefix
  return pattern === action;
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Evaluate ABAC conditions (§6.2). Unsupported condition keys deny the rule. */
function conditionsHold(conditions: Record<string, unknown>, ctx: PolicyContext): boolean {
  for (const [key, expected] of Object.entries(conditions)) {
    const now = new Date(ctx.time ?? new Date().toISOString());
    switch (key) {
      case 'timeWindow': {
        // expected: ["09:00","17:59"] local-time strings
        const [from, to] = (expected as string[]) ?? [];
        const hm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
        if (!(from && to && hm >= from && hm <= to)) return false;
        break;
      }
      case 'networkZone':
        if (ctx.networkZone !== expected) return false;
        break;
      case 'purpose':
        if (ctx.purpose !== expected) return false;
        break;
      default:
        return false; // unknown condition key — never silently satisfy
    }
  }
  return true;
}

async function writeAudit(input: DecideInput, result: DecideResult): Promise<void> {
  if (input.audit === false) return;
  try {
    await db.orgPolicyDecision.create({
      data: {
        companyId: input.companyId,
        employeeId: input.employeeId ?? null,
        agentName: input.agentName ?? '',
        action: input.action,
        resourceType: input.resourceType,
        resourceKey: input.resourceKey ?? '*',
        decision: result.decision,
        reason: result.reason,
        policyIds: JSON.stringify(result.policyIds),
        obligationsJson: JSON.stringify(result.obligations),
        contextJson: JSON.stringify({ ...(input.context ?? {}), classification: input.classification ?? 'internal' }),
      },
    });
    await db.auditLog.create({
      data: {
        plane: 'org',
        action: `policy.${result.decision}`,
        resourceType: input.resourceType,
        resourceId: input.resourceKey ?? '*',
        status: result.decision === 'deny' ? 'denied' : 'ok',
        detailsJson: JSON.stringify({
          employeeId: input.employeeId,
          agentName: input.agentName,
          requested: input.action,
          reason: result.reason,
          policyIds: result.policyIds,
        }),
      },
    });
  } catch {
    /* audit write must never crash the decision path; decision already made */
  }
}

function deny(reason: string, subject: DecideResult['subject'], policyIds: string[] = [], reasonCode: ReasonCode = 'DEFAULT_DENY'): DecideResult {
  return { decision: 'deny', reason, reasonCode, policyIds, obligations: [], subject };
}

/** Layer-trace collector — attaches the pipeline evaluation when requested. */
class Trace {
  layers: PolicyLayer[] = [];
  constructor(private readonly enabled: boolean) {}
  push(layer: PolicyLayer): void {
    if (this.enabled) this.layers.push(layer);
  }
  /** Attach the collected layers to the final result. */
  attach(result: DecideResult): DecideResult {
    if (this.enabled) result.layers = this.layers;
    return result;
  }
}

/**
 * The single decision entrypoint. Deterministic, audited, fail-closed.
 */
export async function decide(input: DecideInput): Promise<DecideResult> {
  const trace = new Trace(Boolean(input.trace));
  const subject: DecideResult['subject'] = {
    employeeId: input.employeeId ?? null,
    roleKey: null,
    departmentId: null,
    agentName: input.agentName ?? null,
    delegated: Boolean(input.delegatedCredentialId),
  };
  const resourceKey = input.resourceKey ?? '*';
  const classification = input.classification ?? 'internal';
  const ctx = input.context ?? {};

  // ── 1. Subject validation (Layer: Principal & Session) ──
  let employee: { id: string; roleKey: string; departmentId: string | null; status: string; classificationCeiling: string } | null = null;
  if (input.employeeId) {
    employee = await db.orgEmployee.findUnique({
      where: { id: input.employeeId },
      select: { id: true, roleKey: true, departmentId: true, status: true, classificationCeiling: true },
    });
    if (!employee) {
      trace.push({ id: 'principal', title: 'Principal & Session', status: 'fail', detail: 'No such employee in this company — the identity does not exist.', matched: [] });
      return writeAuditAnd(input, trace.attach(deny('Unknown subject — no such employee in this company.', subject, [], 'SUBJECT_UNKNOWN')));
    }
    if (employee.status !== 'active') {
      subject.roleKey = employee.roleKey;
      trace.push({ id: 'principal', title: 'Principal & Session', status: 'fail', detail: `Account is ${employee.status} — lifecycle state is enforced before any other consideration.`, matched: [] });
      return writeAuditAnd(input, trace.attach(deny(`Subject account is ${employee.status}.`, subject, [], 'ACCOUNT_NOT_ACTIVE')));
    }
    if (employee.id && input.companyId) {
      const owned = await db.orgEmployee.findFirst({
        where: { id: employee.id, companyId: input.companyId },
        select: { id: true },
      });
      if (!owned) {
        trace.push({ id: 'principal', title: 'Principal & Session', status: 'fail', detail: 'Subject belongs to a different company — tenancy boundary.', matched: [] });
        return writeAuditAnd(input, trace.attach(deny('Subject does not belong to this company.', subject, [], 'WRONG_COMPANY')));
      }
    }
    subject.roleKey = employee.roleKey;
    subject.departmentId = employee.departmentId;
    trace.push({
      id: 'principal', title: 'Principal & Session', status: 'pass',
      detail: `${subject.roleKey} · account active · department-bound${employee.departmentId ? '' : ' (no department)'}`,
      matched: [],
    });
  } else if (!input.agentName) {
    trace.push({ id: 'principal', title: 'Principal & Session', status: 'fail', detail: 'No subject provided — anonymous access is not permitted; the engine fails closed.', matched: [] });
    return writeAuditAnd(input, trace.attach(deny('No subject provided — anonymous access is not permitted.', subject, [], 'NO_SUBJECT')));
  } else if (!input.delegatedCredentialId) {
    trace.push({ id: 'principal', title: 'Principal & Session', status: 'fail', detail: `Agent "${input.agentName}" presented no delegated credential — agents never inherit human permissions.`, matched: [] });
    return writeAuditAnd(input, trace.attach(deny('Agent identity without a delegated credential — agents never inherit human permissions.', subject, [], 'NO_DELEGATION')));
  } else {
    trace.push({ id: 'principal', title: 'Principal & Session', status: 'pass', detail: `Machine principal "${input.agentName}" — authority comes only from the delegated credential, evaluated next.`, matched: [] });
  }

  // ── 2. Agent delegation check (agents get authority ONLY via delegation) ──
  let delegated: {
    id: string;
    allowedActions: string[];
    resourceScopes: Array<{ type: string; key: string }>;
    classificationCeiling: string;
  } | null = null;
  if (input.agentName) {
    if (!input.delegatedCredentialId) {
      return writeAuditAnd(input, trace.attach(deny('Agent identity without a delegated credential — agents never inherit human permissions.', subject, [], 'NO_DELEGATION')));
    }
    const cred = await db.orgDelegatedCredential.findUnique({ where: { id: input.delegatedCredentialId } });
    const now = new Date();
    if (!cred || cred.status !== 'active' || cred.expiresAt <= now) {
      trace.push({ id: 'delegation', title: 'Agent Delegation', status: 'fail', detail: 'Credential missing, revoked or expired — machine authority must be current.', matched: [] });
      return writeAuditAnd(input, trace.attach(deny('Delegated credential is missing, revoked or expired.', subject, [], 'DELEGATION_INVALID')));
    }
    const actions = parseJsonArray<string>(cred.allowedActionsJson);
    const scopes = parseJsonArray<{ type: string; key: string }>(cred.resourceScopesJson);
    const actionCovered = actions.some((a) => actionMatch(a, input.action));
    const scopeCovered = scopes.some(
      (s) => (s.type === '*' || s.type === input.resourceType) && (s.key === '*' || s.key === resourceKey)
    );
    if (!actionCovered) {
      trace.push({
        id: 'delegation', title: 'Agent Delegation', status: 'fail',
        detail: `Credential covers actions [${actions.join(', ') || 'none'}] — "${input.action}" is not among them. No blank cheques.`,
        matched: actions,
      });
      return writeAuditAnd(input, trace.attach(deny(`Delegated scope does not include action "${input.action}".`, subject, [], 'DELEGATION_ACTION_SCOPE')));
    }
    if (!scopeCovered) {
      trace.push({
        id: 'delegation', title: 'Agent Delegation', status: 'fail',
        detail: `Credential scope covers [${scopes.map((s) => `${s.type}:${s.key}`).join(', ') || 'none'}] — ${input.resourceType}:${resourceKey} is outside it.`,
        matched: scopes.map((s) => `${s.type}:${s.key}`),
      });
      return writeAuditAnd(input, trace.attach(deny(`Delegated scope does not include resource ${input.resourceType}:${resourceKey}.`, subject, [], 'DELEGATION_RESOURCE_SCOPE')));
    }
    if (classificationRank(classification) > classificationRank(cred.classificationCeiling)) {
      trace.push({ id: 'delegation', title: 'Agent Delegation', status: 'fail', detail: `Resource "${classification}" exceeds the credential ceiling "${cred.classificationCeiling}".`, matched: [] });
      return writeAuditAnd(input, trace.attach(deny(`Resource classification "${classification}" exceeds the delegated ceiling "${cred.classificationCeiling}".`, subject, [], 'DELEGATION_CEILING')));
    }
    delegated = {
      id: cred.id,
      allowedActions: actions,
      resourceScopes: scopes,
      classificationCeiling: cred.classificationCeiling,
    };
    await db.orgDelegatedCredential.update({
      where: { id: cred.id },
      data: { lastValidatedAt: now, usageCount: { increment: 1 } },
    });
    trace.push({
      id: 'delegation', title: 'Agent Delegation', status: 'pass',
      detail: `Credential valid · actions: ${actions.join(', ') || 'none'} · ceiling ${cred.classificationCeiling}`,
      matched: [`${input.agentName} · delegated credential`],
    });
  } else {
    trace.push({ id: 'delegation', title: 'Agent Delegation', status: 'skipped', detail: 'Human subject — delegation gate not applicable.', matched: [] });
  }

  // ── 3. Classification ceiling (human subjects) ──
  if (employee && classificationRank(classification) > classificationRank(employee.classificationCeiling)) {
    trace.push({
      id: 'ceiling', title: 'Classification Ceiling', status: 'fail',
      detail: `Resource is "${classification}", subject ceiling is "${employee.classificationCeiling}" — above what this person may ever see.`,
      matched: [],
    });
    return writeAuditAnd(
      input,
      trace.attach(deny(`Resource classification "${classification}" exceeds subject ceiling "${employee.classificationCeiling}".`, subject, [], 'CEILING_EXCEEDED'))
    );
  }
  if (employee) {
    trace.push({
      id: 'ceiling', title: 'Classification Ceiling', status: 'pass',
      detail: `Resource "${classification}" ≤ subject ceiling "${employee.classificationCeiling}".`,
      matched: [],
    });
  } else {
    trace.push({ id: 'ceiling', title: 'Classification Ceiling', status: 'skipped', detail: 'Delegated agent — ceiling enforced inside the delegation gate.', matched: [] });
  }

  // ── 3b. Cross-department boundary (structural invariant) ──
  const crossDepartment =
    Boolean(input.resourceDepartmentId) &&
    employee !== null &&
    employee.departmentId !== input.resourceDepartmentId;
  if (employee) {
    trace.push({
      id: 'department', title: 'Department Boundary',
      status: crossDepartment ? 'evaluated' : 'pass',
      detail: crossDepartment
        ? 'Cross-department target — role baselines are suppressed; only an explicit resource grant (e.g. an approved Exchange package) can allow this.'
        : 'Own-department resource — role baselines apply.',
      matched: [],
    });
  } else {
    trace.push({ id: 'department', title: 'Department Boundary', status: 'skipped', detail: 'Delegated agent — scope bound at the delegation gate.', matched: [] });
  }

  // ── 4. Collect matching policy rules ──
  const rules = await db.orgPolicyRule.findMany({
    where: {
      companyId: input.companyId,
      status: 'active',
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  });

  const matchedRules = rules.filter((r) => {
    if (crossDepartment && r.effect === 'allow') return false; // grants only
    if (!actionMatch(r.action, input.action)) return false;
    if (!globMatch(r.resourceType, input.resourceType)) return false;
    if (r.resourceKey !== '*' && r.resourceKey !== resourceKey) return false;
    if (r.subjectRole !== '*' && r.subjectRole !== (employee?.roleKey ?? 'agent')) return false;
    if (r.subjectDeptId !== '*') {
      // department-scoped rule: subject must be in that department
      if (!employee || employee.departmentId !== r.subjectDeptId) return false;
    }
    if (r.classification !== '*' && classificationRank(classification) > classificationRank(r.classification)) return false;
    const conditions = parseJson<Record<string, unknown>>(r.conditionsJson, {});
    if (Object.keys(conditions).length > 0 && !conditionsHold(conditions, ctx)) return false;
    return true;
  });

  // ── 5. Collect matching resource grants (resource-level ACL) ──
  const grants = await db.orgResourceGrant.findMany({
    where: {
      companyId: input.companyId,
      resourceType: input.resourceType,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      revokedAt: null,
    },
  });
  const matchedGrants = grants.filter((g) => {
    if (g.resourceKey !== '*' && g.resourceKey !== resourceKey) return false;
    const forEmployee = g.employeeId === (employee?.id ?? '__none__');
    const forDept = g.employeeId === '*' && (g.departmentId === '*' || g.departmentId === employee?.departmentId);
    const forExchange = Boolean(ctx.exchangeId) && g.exchangeId === ctx.exchangeId && g.effect === 'allow';
    if (!forEmployee && !forDept && !forExchange) return false;
    const actions = g.actions.split(',').map((a) => a.trim());
    // "read" grant covers read-ish actions; exact action or action family
    const covered = actions.some((a) => a === '*' || actionMatch(a, input.action) || baseAction(a) === baseAction(input.action));
    return covered;
  });

  // ── 6. DENY dominates ──
  const denyRules = matchedRules.filter((r) => r.effect === 'deny');
  const denyGrants = matchedGrants.filter((g) => g.effect === 'deny');
  if (denyRules.length > 0) {
    const r = denyRules[0];
    trace.push({
      id: 'deny', title: 'Deny Scan (deny dominates)', status: 'fail',
      detail: `Explicit deny rule "${r.name}" matched — no other consideration can override a deny.`,
      matched: denyRules.map((x) => x.name),
    });
    const res = deny(`Explicit deny rule "${r.name}" matched this operation.`, subject, [r.id], 'DENY_RULE');
    return writeAuditAnd(input, trace.attach(res));
  }
  if (denyGrants.length > 0) {
    trace.push({
      id: 'deny', title: 'Deny Scan (deny dominates)', status: 'fail',
      detail: 'Resource-level deny grant matched — a negative grant is an explicit stop sign.',
      matched: denyGrants.map((g) => `${g.resourceType}:${g.resourceKey}`),
    });
    const res = deny('Resource-level deny grant matched this operation.', subject, [denyGrants[0].id], 'DENY_GRANT');
    return writeAuditAnd(input, trace.attach(res));
  }
  trace.push({
    id: 'deny', title: 'Deny Scan (deny dominates)', status: 'pass',
    detail: 'No deny rule or deny grant matched — evaluation may proceed.',
    matched: [],
  });

  // ── 7. Delegated agents stop here: delegation scope already passed.
  //     A rule/grant allow only matters for humans (agents got their own gate).
  if (delegated) {
    trace.push({ id: 'baseline', title: 'Role Baseline (RBAC)', status: 'skipped', detail: 'Agent subject — authority comes from the delegated credential, not a human role.', matched: [] });
    trace.push({ id: 'grants', title: 'Resource Grants (ACL)', status: 'skipped', detail: 'Agent subject — resource scope was validated at the delegation gate.', matched: [] });
    trace.push({ id: 'decision', title: 'Decision & Audit', status: 'evaluated', detail: 'ALLOW — delegated scope covers this exact action and resource.', matched: [] });
    const res: DecideResult = {
      decision: 'allow',
      reason: `Allowed by delegated credential scope (agent "${input.agentName}").`,
      reasonCode: 'ALLOWED_BY_DELEGATION',
      policyIds: [delegated.id],
      obligations: [],
      subject,
    };
    return writeAuditAnd(input, trace.attach(res));
  }

  // ── 8. require_approval / allow_with_obligations / allow ──
  const approvalRules = matchedRules.filter((r) => r.effect === 'require_approval');
  trace.push({
    id: 'baseline', title: 'Role Baseline (RBAC)',
    status: 'evaluated',
    detail: matchedRules.length
      ? `${matchedRules.length} rule(s) matched for this role.`
      : 'No role-baseline rule matched this action for this role.',
    matched: matchedRules.filter((r) => r.effect !== 'deny').map((r) => `${r.name} (${r.effect})`),
  });
  trace.push({
    id: 'grants', title: 'Resource Grants (ACL)',
    status: 'evaluated',
    detail: matchedGrants.length
      ? `${matchedGrants.length} active resource grant(s) matched.`
      : 'No active resource grant matched.',
    matched: matchedGrants.map((g) => `${g.resourceType}:${g.resourceKey} → ${g.actions}${g.expiresAt ? ` (expires ${g.expiresAt.toISOString().slice(0, 10)})` : ''}`),
  });
  if (approvalRules.length > 0) {
    const r = approvalRules[0];
    trace.push({
      id: 'decision', title: 'Decision & Audit', status: 'evaluated',
      detail: 'REQUIRE APPROVAL — execution must wait for a human approver within delegated authority.',
      matched: [r.name],
    });
    const res: DecideResult = {
      decision: 'require_approval',
      reason: `Rule "${r.name}" requires human approval before this operation.`,
      reasonCode: 'APPROVAL_REQUIRED',
      policyIds: [r.id],
      obligations: parseObligations(r.conditionsJson),
      subject,
    };
    return writeAuditAnd(input, trace.attach(res));
  }

  const allowRules = matchedRules.filter((r) => r.effect === 'allow'); // empty when crossDepartment
  const allowGrants = matchedGrants.filter((g) => g.effect === 'allow');
  if ((allowRules.length > 0 || allowGrants.length > 0) && (!crossDepartment || allowGrants.length > 0)) {
    const rule = allowRules[0];
    const grant = allowGrants[0];
    const obligations = rule ? parseObligations(rule.conditionsJson) : [];
    const viaLabel = rule ? (grant ? 'policy rule + resource grant' : 'policy rule') : 'resource grant';
    trace.push({
      id: 'decision', title: 'Decision & Audit', status: 'evaluated',
      detail: `ALLOW via ${viaLabel}${crossDepartment ? ' (cross-department grant)' : ''}${obligations.length ? ` — obligations: ${obligations.join('; ')}` : ''} — decision written to the audit ledger.`,
      matched: [rule?.name, grant ? `${grant.resourceType}:${grant.resourceKey}` : null].filter(Boolean) as string[],
    });
    const res: DecideResult = {
      decision: obligations.length > 0 ? 'allow_with_obligations' : 'allow',
      reason: rule
        ? `Allowed by policy rule "${rule.name}"${grant ? ' and resource grant' : ''}.`
        : 'Allowed by resource-level grant.',
      reasonCode: grant && !rule ? 'ALLOWED_BY_GRANT' : obligations.length ? 'ALLOWED_BY_RULE_WITH_OBLIGATIONS' : 'ALLOWED_BY_RULE',
      policyIds: [rule?.id, grant?.id].filter(Boolean) as string[],
      obligations,
      expiresAt: grant?.expiresAt ? grant.expiresAt.toISOString() : rule?.expiresAt ? rule.expiresAt.toISOString() : null,
      subject,
    };
    return writeAuditAnd(input, trace.attach(res));
  }

  // ── 9. Fail closed ──
  trace.push({
    id: 'decision', title: 'Decision & Audit', status: 'evaluated',
    detail: 'DENY — nothing allows this operation. The engine fails closed by design; no permission = no access.',
    matched: [],
  });
  return writeAuditAnd(
    input,
    trace.attach(deny('No policy rule or resource grant allows this operation — default deny (fail closed).', subject, [], 'DEFAULT_DENY'))
  );
}

/** Extract the "obligations" array from a rule's conditions JSON, if present. */
function parseObligations(conditionsJson: string | null | undefined): string[] {
  const conditions = parseJson<Record<string, unknown>>(conditionsJson, {});
  const raw = conditions.obligations;
  return Array.isArray(raw) ? raw.map((o) => String(o)) : [];
}

function baseAction(action: string): string {
  // "doc.read" family → "read"; used so a grant with action "read" covers "doc.read"
  const parts = action.split('.');
  return parts[parts.length - 1] ?? action;
}

async function writeAuditAnd(input: DecideInput, result: DecideResult): Promise<DecideResult> {
  await writeAudit(input, result);
  return result;
}

/** Convenience: throws when the decision is not allow/allow_with_obligations. */
export async function authorize(input: DecideInput): Promise<DecideResult> {
  const result = await decide(input);
  if (result.decision !== 'allow' && result.decision !== 'allow_with_obligations') {
    const err = new Error(`AUTHZ_DENIED: ${result.reason}`) as Error & { statusCode?: number; decision?: Decision; authz?: DecideResult };
    err.statusCode = 403;
    err.decision = result.decision;
    err.authz = result;
    throw err;
  }
  return result;
}
