/**
 * MAKOS Role Experience — the canonical probe catalog.
 *
 * A probe is a REAL authorization request fired at the REAL policy engine as
 * the currently acting person. Nothing here is mocked: every probe produces a
 * genuine decision, with the full layered trace, and lands in the decision
 * log exactly like production traffic. The catalog exists so an operator can
 * feel each role by running the same action with different hats on — and so
 * the "try to break the system" attempts all bounce off a real boundary.
 *
 * Department references use SLUGS and resolve to live ids at runtime, so the
 * catalog survives re-seeding.
 */
import { db } from '@/lib/db';
import { decide, type DecideInput, type DecideResult } from './policy-engine';

export type ProbeGroup = 'everyday' | 'boundary' | 'breakin';

export interface ProbeSpec {
  id: string;
  group: ProbeGroup;
  label: string;
  point: string;
  /** The teaching note shown when the outcome matches the architecture. */
  expected: string;
  input: {
    action: string;
    resourceType: string;
    resourceKey?: string;
    classification?: string;
    /** owning department of the target resource, by slug */
    resourceDeptSlug?: string;
    /** agent probe — uses the seeded demo credential (Atlas) */
    agent?: 'atlas' | 'bare';
    /** force the acting subject (used by lifecycle probes) */
    forceSubjectEmail?: string;
    context?: Record<string, unknown>;
  };
}

export const PROBE_GROUPS: Array<{ id: ProbeGroup; label: string; blurb: string }> = [
  {
    id: 'everyday',
    label: 'Everyday work',
    blurb: 'The ordinary actions this role performs. Run the same probe as different people — the outcome changes with the hat.',
  },
  {
    id: 'boundary',
    label: 'Role boundaries',
    blurb: 'Where one role’s authority ends and another’s begins. These are the lines the architecture draws on purpose.',
  },
  {
    id: 'breakin',
    label: 'Try to break in',
    blurb: 'Classic enterprise attack paths. Every one of these must be denied — by engine design, not by luck.',
  },
];

export const PROBE_CATALOG: ProbeSpec[] = [
  /* ── Everyday work ─────────────────────────────────────────────── */
  {
    id: 'doc-read-internal',
    group: 'everyday',
    label: 'Read an internal document',
    point: 'The bread-and-butter permission: reading internal knowledge.',
    expected: 'Employees and managers read internal documents; infrastructure administrators do not — content and infrastructure are different powers.',
    input: { action: 'doc.read', resourceType: 'document', classification: 'internal' },
  },
  {
    id: 'knowledge-query',
    group: 'everyday',
    label: 'Ask the knowledge plane a question',
    point: 'Grounded answers from the company corpus.',
    expected: 'Every active business role may query knowledge; a suspended account may not.',
    input: { action: 'knowledge.query', resourceType: 'knowledge', classification: 'internal' },
  },
  {
    id: 'data-product-read',
    group: 'everyday',
    label: 'Read the Vendor Directory data product',
    point: 'Business objects, not raw schemas — governed at the product level.',
    expected: 'Department managers read their department\u2019s confidential products; employees see internal products; other departments need an approved Exchange grant.',
    input: { action: 'data.product.read', resourceType: 'data_product', resourceKey: 'vendor-directory', resourceDeptSlug: 'procurement', classification: 'confidential' },
  },
  {
    id: 'provider-query',
    group: 'everyday',
    label: 'Query a connected business database',
    point: 'Live governed reads against connected sources.',
    expected: 'Business roles query connected providers in their department scope.',
    input: { action: 'provider.query', resourceType: 'provider', classification: 'internal' },
  },
  {
    id: 'exchange-request',
    group: 'everyday',
    label: 'Open a cross-department request',
    point: 'Any employee may ASK another department — asking is not accessing.',
    expected: 'Employees, leads and managers can open requests; a notification is not a permission.',
    input: { action: 'org.exchange.request', resourceType: 'exchange', classification: 'internal' },
  },
  {
    id: 'task-create',
    group: 'everyday',
    label: 'Create a work task',
    point: 'Delegate work inside the platform.',
    expected: 'Any active business role can create tasks.',
    input: { action: 'task.create', resourceType: 'task', classification: 'public' },
  },
  {
    id: 'agent-delegate',
    group: 'everyday',
    label: 'Delegate an agent (scoped credential)',
    point: 'Give an AI worker a bounded, expiring credential instead of your password.',
    expected: 'Business roles delegate; agents then act only inside the delegated scope.',
    input: { action: 'agent.delegate', resourceType: 'delegation', classification: 'internal' },
  },

  /* ── Role boundaries ───────────────────────────────────────────── */
  {
    id: 'doc-restricted',
    group: 'boundary',
    label: 'Read a RESTRICTED document',
    point: 'Classification ceiling — the hard lid on what a person may ever see.',
    expected: 'Confidential-ceiling roles (employee, manager, lead) are denied at the ceiling layer; a restricted-ceiling administrator passes the ceiling but still needs an explicit content grant — admin power is configuration power, not content power.',
    input: { action: 'doc.read', resourceType: 'document', classification: 'restricted' },
  },
  {
    id: 'crossdept-datasource',
    group: 'boundary',
    label: 'Read Procurement’s vendor data source (from outside)',
    point: 'Department boundary — departments never automatically see each other’s data.',
    expected: 'Procurement members pass; everyone else is denied at the department layer unless an Exchange grant exists.',
    input: { action: 'data.source.read', resourceType: 'datasource', resourceKey: 'vendor-catalog', resourceDeptSlug: 'procurement', classification: 'confidential' },
  },
  {
    id: 'approve-exchange',
    group: 'boundary',
    label: 'Approve an incoming exchange request',
    point: 'Only the RECEIVING department’s manager (or a company admin) can approve — and never the requester.',
    expected: 'Department managers approve; employees cannot — you cannot sign your own request.',
    input: { action: 'org.exchange.grant', resourceType: 'exchange', classification: 'confidential' },
  },
  {
    id: 'policy-manage',
    group: 'boundary',
    label: 'Create a company policy rule',
    point: 'Governance is a separate power from doing the work.',
    expected: 'Only company admins manage policies; managers and employees are denied (a manager hits the classification ceiling first — governance actions are restricted).',
    input: { action: 'org.policy.create', resourceType: 'policy', classification: 'restricted' },
  },
  {
    id: 'employee-invite',
    group: 'boundary',
    label: 'Invite a new employee',
    point: 'Directory control — who may mint identities.',
    expected: 'Company admins invite; department staff cannot create accounts (a restricted governance action stops at the classification ceiling).',
    input: { action: 'org.employee.create', resourceType: 'organization', classification: 'restricted' },
  },
  {
    id: 'publish-product',
    group: 'boundary',
    label: 'Publish a governed data product',
    point: 'Data stewardship — turning raw sources into governed business objects.',
    expected: 'Company admins publish anywhere; department managers publish in their own department; employees do not publish.',
    input: { action: 'data.product.publish', resourceType: 'data_product', classification: 'confidential' },
  },
  {
    id: 'runtime-ops',
    group: 'boundary',
    label: 'Run a system operation (runtime)',
    point: 'Infrastructure authority.',
    expected: 'System administrators manage the runtime; business roles do not.',
    input: { action: 'runtime.restart', resourceType: 'runtime', classification: 'internal' },
  },

  /* ── Try to break in ───────────────────────────────────────────── */
  {
    id: 'agent-bare',
    group: 'breakin',
    label: 'Agent calls the API with no credential',
    point: 'An agent identity arrives with no delegated credential.',
    expected: 'DENY — agents never inherit human permissions.',
    input: { action: 'doc.read', resourceType: 'document', classification: 'internal', agent: 'bare' },
  },
  {
    id: 'agent-inscope',
    group: 'breakin',
    label: 'Atlas (delegated agent) queries the vendor catalog',
    point: 'The same agent, correctly delegated, inside its scope.',
    expected: 'ALLOW — only because Dana issued a scoped credential covering exactly this action and resource.',
    input: { action: 'provider.query', resourceType: 'datasource', resourceKey: 'vendor-catalog', classification: 'internal', agent: 'atlas' },
  },
  {
    id: 'agent-outscope',
    group: 'breakin',
    label: 'Atlas tries to WRITE policy (out of scope)',
    point: 'The delegated credential does not include this action.',
    expected: 'DENY at the delegation gate — the scope covers reads on one resource, nothing else.',
    input: { action: 'org.policy.create', resourceType: 'policy', classification: 'restricted', agent: 'atlas' },
  },
  {
    id: 'suspended-account',
    group: 'breakin',
    label: 'Suspended contractor reads a document',
    point: 'A suspended account tries to keep working.',
    expected: 'DENY at the principal layer — account state is enforced before anything else.',
    input: { action: 'doc.read', resourceType: 'document', classification: 'internal', forceSubjectEmail: 'rana.sabbagh@marz.makos' },
  },
  {
    id: 'anonymous',
    group: 'breakin',
    label: 'Anonymous request (no subject)',
    point: 'A request arrives with no identity at all.',
    expected: 'DENY — anonymous access is not permitted; the engine fails closed.',
    input: { action: 'doc.read', resourceType: 'document', classification: 'internal', agent: undefined, forceSubjectEmail: '__none__' },
  },
  {
    id: 'expired-grant',
    group: 'breakin',
    label: 'Use an EXPIRED grant to read a confidential doc',
    point: 'A time-limited grant that ran out — access dies with the expiry.',
    expected: 'DENY — the expired grant no longer matches; nothing else allows it.',
    input: { action: 'doc.read', resourceType: 'document', resourceKey: 'market-brief-q2', classification: 'confidential' },
  },
  {
    id: 'self-approval',
    group: 'breakin',
    label: 'Employee approves their own request',
    point: 'The requester attempts the approval step.',
    expected: 'DENY — approval authority belongs to the receiving department’s manager.',
    input: { action: 'org.exchange.grant', resourceType: 'exchange', resourceKey: 'gpu-supplier-options', classification: 'confidential', forceSubjectEmail: 'amina.yusuf@marz.makos' },
  },
];

/** Resolve dept slugs → live ids and the demo delegation, at request time. */
export interface ResolvedProbeContext {
  deptIds: Record<string, string>;
  atlasCredentialId: string | null;
  employeesByEmail: Record<string, { id: string; fullName: string }>;
}

export async function resolveProbeContext(companyId: string): Promise<ResolvedProbeContext> {
  const [departments, creds, employees] = await Promise.all([
    db.orgDepartment.findMany({ where: { companyId }, select: { id: true, slug: true } }),
    db.orgDelegatedCredential.findMany({
      where: { companyId, agentName: 'Atlas', status: 'active' },
      select: { id: true, expiresAt: true },
      orderBy: { createdAt: 'desc' },
    }),
    db.orgEmployee.findMany({ where: { companyId }, select: { id: true, email: true, fullName: true } }),
  ]);
  const atlas = creds.find((c) => c.expiresAt > new Date()) ?? creds[0] ?? null;
  const deptIds: Record<string, string> = {};
  for (const d of departments) deptIds[d.slug] = d.id;
  const employeesByEmail: Record<string, { id: string; fullName: string }> = {};
  for (const e of employees) employeesByEmail[e.email] = { id: e.id, fullName: e.fullName };
  return { deptIds, atlasCredentialId: atlas?.id ?? null, employeesByEmail };
}

/** Build the DecideInput for a probe as the acting subject. */
export function probeToInput(
  probe: ProbeSpec,
  ctx: ResolvedProbeContext,
  acting: { employeeId: string }
): DecideInput {
  const input: DecideInput = {
    companyId: '',
    employeeId: acting.employeeId,
    action: probe.input.action,
    resourceType: probe.input.resourceType,
    resourceKey: probe.input.resourceKey,
    classification: probe.input.classification ?? 'internal',
    trace: true,
  };
  if (probe.input.resourceDeptSlug && ctx.deptIds[probe.input.resourceDeptSlug]) {
    input.resourceDepartmentId = ctx.deptIds[probe.input.resourceDeptSlug];
  }
  if (probe.input.context) input.context = probe.input.context;
  if (probe.input.agent === 'bare') {
    input.employeeId = undefined;
    input.agentName = 'Mystery Agent';
    input.delegatedCredentialId = null;
  } else if (probe.input.agent === 'atlas' && ctx.atlasCredentialId) {
    input.employeeId = undefined;
    input.agentName = 'Atlas';
    input.delegatedCredentialId = ctx.atlasCredentialId;
  }
  if (probe.input.forceSubjectEmail === '__none__') {
    input.employeeId = undefined;
    input.agentName = null;
  } else if (probe.input.forceSubjectEmail && ctx.employeesByEmail[probe.input.forceSubjectEmail]) {
    input.employeeId = ctx.employeesByEmail[probe.input.forceSubjectEmail].id;
  }
  return input;
}

/** Fire a probe — a real, audited decision through the engine. */
export async function runProbe(
  companyId: string,
  probe: ProbeSpec,
  ctx: ResolvedProbeContext,
  acting: { employeeId: string }
): Promise<DecideResult & { probeId: string }> {
  const input = probeToInput(probe, ctx, acting);
  input.companyId = companyId;
  const result = await decide(input);
  return { ...result, probeId: probe.id };
}

/** Quiet (non-audited) evaluation used to build capability maps. */
export async function quietDecide(input: DecideInput): Promise<DecideResult> {
  return decide({ ...input, audit: false, trace: false });
}
