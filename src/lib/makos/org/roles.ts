/**
 * MAKOS Organization Core — platform role catalog (Blueprint §2.2).
 *
 * Eight platform roles. Role permissions are expressed as seeded ABAC policy
 * rules (subjectRole matcher) so one engine evaluates RBAC + ABAC + resource
 * grants + delegation. A role never grants content access by itself: the
 * default-deny posture of the policy engine means a system administrator, for
 * example, gets infrastructure actions but no business-document reads.
 */

export const PLATFORM_ROLES = [
  'company_owner',
  'company_admin',
  'system_admin',
  'dept_admin',
  'dept_manager',
  'team_leader',
  'employee',
  'agent',
] as const;

export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export interface RoleMeta {
  key: PlatformRole;
  label: string;
  domain: string; // business-facing cluster
  summary: string;
  boundary: string; // the important boundary this role must NOT cross
}

export const ROLE_META: Record<PlatformRole, RoleMeta> = {
  company_owner: {
    key: 'company_owner',
    label: 'Company Owner',
    domain: 'Governance',
    summary: 'Owns the company license and organizational authority.',
    boundary: 'Does not automatically receive technical root access to servers.',
  },
  company_admin: {
    key: 'company_admin',
    label: 'Company Administrator',
    domain: 'Governance',
    summary: 'Configures departments, users, policies and company structure.',
    boundary: 'Does not automatically bypass document-level restrictions.',
  },
  system_admin: {
    key: 'system_admin',
    label: 'System Administrator',
    domain: 'Infrastructure',
    summary: 'Manages local infrastructure, models, providers and updates.',
    boundary: 'Infrastructure privilege is separate from business-content privilege.',
  },
  dept_admin: {
    key: 'dept_admin',
    label: 'Department Administrator',
    domain: 'Department',
    summary: 'Configures a department workspace, users and permitted services.',
    boundary: 'Cannot grant access outside delegated department authority.',
  },
  dept_manager: {
    key: 'dept_manager',
    label: 'Department Manager',
    domain: 'Department',
    summary: 'Manages departmental work and approves requests.',
    boundary: 'Approval scope is limited by policy and resource authority.',
  },
  team_leader: {
    key: 'team_leader',
    label: 'Team Leader',
    domain: 'Team',
    summary: 'Coordinates assigned projects and employees.',
    boundary: 'Cannot grant company-wide permissions by default.',
  },
  employee: {
    key: 'employee',
    label: 'Employee',
    domain: 'Team',
    summary: 'Uses authorized departmental tools, information and agents.',
    boundary: 'No implicit access to other departments.',
  },
  agent: {
    key: 'agent',
    label: 'Agent Identity',
    domain: 'Runtime',
    summary: 'Executes specific tasks under delegated permissions.',
    boundary: 'Never inherits a human session; bounded by delegation scope.',
  },
};

export function isPlatformRole(key: string): key is PlatformRole {
  return (PLATFORM_ROLES as readonly string[]).includes(key);
}

/** Data classification ladder (§6.4). Higher index = more sensitive. */
export const CLASSIFICATION_LEVELS = ['public', 'internal', 'confidential', 'restricted'] as const;
export type Classification = (typeof CLASSIFICATION_LEVELS)[number];

export function classificationRank(c: string): number {
  const i = (CLASSIFICATION_LEVELS as readonly string[]).indexOf(c);
  return i < 0 ? 0 : i;
}

/**
 * Baseline permission seed: role → { action patterns, classification }.
 * Materialized as OrgPolicyRule rows by the org bootstrap (org-service.ts).
 * These encode the RBAC layer as rules with subjectRole matchers.
 */
export interface RoleBaseline {
  role: PlatformRole;
  rules: Array<{
    name: string;
    action: string;
    resourceType: string;
    classification: string;
    conditions?: Record<string, unknown>;
  }>;
}

export const ROLE_BASELINES: RoleBaseline[] = [
  {
    role: 'company_owner',
    rules: [
      { name: 'Owner: full organization governance', action: 'org.*', resourceType: 'organization', classification: 'restricted' },
      { name: 'Owner: license management', action: 'license.*', resourceType: 'license', classification: 'restricted' },
      { name: 'Owner: read company content indexes', action: 'org.content.overview', resourceType: 'organization', classification: 'internal' },
      { name: 'Owner: read any governed data product', action: 'data.product.read', resourceType: 'data_product', classification: 'restricted' },
    ],
  },
  {
    role: 'company_admin',
    rules: [
      { name: 'Admin: company structure', action: 'org.department.*', resourceType: 'organization', classification: 'restricted' },
      { name: 'Admin: manage employees', action: 'org.employee.*', resourceType: 'organization', classification: 'restricted' },
      { name: 'Admin: manage policies', action: 'org.policy.*', resourceType: 'policy', classification: 'restricted' },
      { name: 'Admin: manage grants', action: 'org.grant.*', resourceType: 'grant', classification: 'restricted' },
      { name: 'Admin: exchange oversight', action: 'org.exchange.*', resourceType: 'exchange', classification: 'restricted' },
      { name: 'Admin: onboard providers', action: 'provider.*', resourceType: 'provider', classification: 'confidential' },
      { name: 'Admin: delegate to agents', action: 'agent.delegate', resourceType: 'delegation', classification: 'confidential' },
      { name: 'Admin: system health and security validation', action: 'system.health.read', resourceType: 'runtime', classification: 'public' },
      { name: 'Admin: runtime overview', action: 'runtime.read', resourceType: 'runtime', classification: 'internal' },
      { name: 'Admin: read any governed data product', action: 'data.product.read', resourceType: 'data_product', classification: 'restricted' },
      { name: 'Admin: publish governed data products', action: 'data.product.publish', resourceType: 'data_product', classification: 'restricted' },
    ],
  },
  {
    role: 'system_admin',
    rules: [
      { name: 'SysAdmin: provider infrastructure', action: 'provider.*', resourceType: 'provider', classification: 'confidential' },
      { name: 'SysAdmin: runtime operations', action: 'runtime.*', resourceType: 'runtime', classification: 'internal' },
      { name: 'SysAdmin: system health', action: 'system.health.read', resourceType: 'runtime', classification: 'public' },
      // NOTE: deliberately NO document/knowledge content rules — infrastructure
      // administration and business-data authorization are separate powers.
    ],
  },
  {
    role: 'dept_admin',
    rules: [
      { name: 'DeptAdmin: manage own department users', action: 'org.employee.*', resourceType: 'organization', classification: 'confidential' },
      { name: 'DeptAdmin: department settings', action: 'org.department.update', resourceType: 'organization', classification: 'confidential' },
      { name: 'DeptAdmin: department providers', action: 'provider.*', resourceType: 'provider', classification: 'confidential' },
    ],
  },
  {
    role: 'dept_manager',
    rules: [
      { name: 'Manager: review exchange requests', action: 'org.exchange.review', resourceType: 'exchange', classification: 'confidential' },
      { name: 'Manager: issue exchange grants', action: 'org.exchange.grant', resourceType: 'exchange', classification: 'confidential' },
      { name: 'Manager: approve department requests', action: 'org.approval.decide', resourceType: 'approval', classification: 'confidential' },
      { name: 'Manager: read department data', action: 'data.source.read', resourceType: 'datasource', classification: 'confidential' },
      { name: 'Manager: assign tasks', action: 'task.assign', resourceType: 'task', classification: 'internal' },
      { name: 'Manager: read governed data products', action: 'data.product.read', resourceType: 'data_product', classification: 'confidential' },
      { name: 'Manager: publish department data products', action: 'data.product.publish', resourceType: 'data_product', classification: 'confidential' },
    ],
  },
  {
    role: 'team_leader',
    rules: [
      { name: 'Lead: create exchange requests', action: 'org.exchange.request', resourceType: 'exchange', classification: 'confidential' },
      { name: 'Lead: read team data', action: 'data.source.read', resourceType: 'datasource', classification: 'internal' },
      { name: 'Lead: assign team tasks', action: 'task.assign', resourceType: 'task', classification: 'internal' },
    ],
  },
  {
    role: 'employee',
    rules: [
      { name: 'Employee: query knowledge', action: 'knowledge.query', resourceType: 'knowledge', classification: 'internal' },
      { name: 'Employee: read internal documents', action: 'doc.read', resourceType: 'document', classification: 'internal' },
      { name: 'Employee: write own documents', action: 'doc.write', resourceType: 'document', classification: 'internal' },
      { name: 'Employee: query department data sources', action: 'data.source.read', resourceType: 'datasource', classification: 'internal' },
      { name: 'Employee: query department providers', action: 'provider.query', resourceType: 'provider', classification: 'internal' },
      { name: 'Employee: create exchange requests', action: 'org.exchange.request', resourceType: 'exchange', classification: 'internal' },
      { name: 'Employee: delegate to agents', action: 'agent.delegate', resourceType: 'delegation', classification: 'internal' },
      { name: 'Employee: create tasks', action: 'task.create', resourceType: 'task', classification: 'public' },
      { name: 'Employee: read department data products', action: 'data.product.read', resourceType: 'data_product', classification: 'internal' },
    ],
  },
  {
    role: 'agent',
    rules: [
      // Agents get nothing directly. All agent authority flows through
      // OrgDelegatedCredential scopes validated by the policy engine.
    ],
  },
];
