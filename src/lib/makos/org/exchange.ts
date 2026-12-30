/**
 * MAKOS Department Exchange (Blueprint §13) - controlled cross-department
 * collaboration. A notification is not permission; a request is not access.
 * The receiving department approves exactly what will be shared, for whom,
 * for what purpose, and until when. The Data Exchange Broker validates every
 * later access against the live grant.
 */
import crypto from 'node:crypto';
import { db } from '@/lib/db';
import { authorize, decide } from './policy-engine';

export const EXCHANGE_TYPES = [
  'question',
  'document_package',
  'scoped_record_package',
  'task_delegation',
  'controlled_operation',
] as const;
export type ExchangeType = (typeof EXCHANGE_TYPES)[number];

export const EXCHANGE_STATUS_FLOW: Record<string, string[]> = {
  submitted: ['received', 'needs_clarification', 'rejected'],
  received: ['assigned', 'rejected', 'needs_clarification'],
  assigned: ['needs_clarification', 'approved', 'rejected'],
  needs_clarification: ['assigned', 'rejected'],
  approved: ['in_progress', 'rejected'],
  in_progress: ['package_prepared', 'rejected'],
  package_prepared: ['requester_review', 'revoked'],
  requester_review: ['completed', 'revision_requested'],
  revision_requested: ['in_progress'],
};

export const SHARING_MODES = [
  { key: 'information_response', label: 'Information response', detail: 'Share an approved answer or report rather than the original records.' },
  { key: 'document_sharing', label: 'Document sharing', detail: 'Share selected documents with access restrictions.' },
  { key: 'temporary_data_access', label: 'Temporary data access', detail: 'Grant access to selected records or fields for a limited period.' },
  { key: 'controlled_task_execution', label: 'Controlled task execution', detail: 'Another department agent performs an approved operation without exposing the dataset.' },
] as const;

function digestPackage(content: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(content ?? null)).digest('hex').slice(0, 32);
}

async function notify(companyId: string, input: { departmentId?: string | null; employeeId?: string | null; kind: string; title: string; body?: string; deepLink?: string }) {
  await db.orgNotification.create({
    data: {
      companyId,
      departmentId: input.departmentId ?? null,
      employeeId: input.employeeId ?? null,
      kind: input.kind,
      title: input.title,
      body: input.body ?? '',
      deepLink: input.deepLink ?? '',
    },
  });
}

/** Employee creates a structured cross-department request. Policy-gated. */
export async function createExchangeRequest(
  companyId: string,
  requesterEmployeeId: string,
  input: {
    fromDepartmentId: string;
    toDepartmentId: string;
    requestType: ExchangeType;
    title: string;
    purpose?: string;
    payload?: Record<string, unknown>;
    requestedResources?: Array<{ resource_type: string; scope?: Record<string, unknown> }>;
    requestedFields?: string[];
    classificationCeiling?: string;
    requiredBy?: string | null;
    priority?: string;
  }
) {
  await authorize({
    companyId,
    employeeId: requesterEmployeeId,
    action: 'org.exchange.request',
    resourceType: 'exchange',
    resourceKey: input.toDepartmentId,
    classification: input.classificationCeiling || 'internal',
    context: { purpose: input.purpose ?? 'cross-department request' },
  });

  const requester = await db.orgEmployee.findUnique({ where: { id: requesterEmployeeId } });
  if (!requester || requester.departmentId !== input.fromDepartmentId) {
    throw new Error('Requester must belong to the requesting department.');
  }
  const to = await db.orgDepartment.findFirst({ where: { id: input.toDepartmentId, companyId } });
  if (!to) throw new Error('Receiving department not found in this company.');
  if (input.fromDepartmentId === input.toDepartmentId) throw new Error('Cross-department requests must target a different department.');

  const request = await db.exchangeRequest.create({
    data: {
      companyId,
      fromDepartmentId: input.fromDepartmentId,
      toDepartmentId: input.toDepartmentId,
      requesterEmployeeId,
      requestType: input.requestType,
      title: input.title.trim(),
      purpose: input.purpose?.trim() ?? '',
      payloadJson: JSON.stringify(input.payload ?? {}),
      requestedResourcesJson: JSON.stringify(input.requestedResources ?? []),
      requestedFieldsJson: JSON.stringify(input.requestedFields ?? []),
      classificationCeiling: input.classificationCeiling || 'confidential',
      requiredBy: input.requiredBy ? new Date(input.requiredBy) : null,
      priority: input.priority || 'normal',
      status: 'submitted',
    },
  });

  await notify(companyId, {
    departmentId: to.id,
    employeeId: to.managerEmployeeId,
    kind: 'exchange_received',
    title: `New ${input.requestType.replace(/_/g, ' ')} request: ${request.title}`,
    body: `From ${requester.fullName}. ${input.purpose ?? ''}`.slice(0, 240),
    deepLink: `/org/exchange/${request.id}`,
  });
  return request;
}

/** Receiving side moves a request through its lifecycle (assign / clarify / reject). */
export async function reviewExchangeRequest(
  companyId: string,
  reviewerEmployeeId: string,
  requestId: string,
  input: { status: 'received' | 'assigned' | 'needs_clarification' | 'rejected' | 'in_progress'; note?: string }
) {
  const request = await db.exchangeRequest.findFirst({ where: { id: requestId, companyId } });
  if (!request) throw new Error('Request not found.');
  const reviewer = await db.orgEmployee.findUnique({ where: { id: reviewerEmployeeId } });
  if (!reviewer) throw new Error('Reviewer not found.');

  // Only the receiving department's manager / dept admin (or company admin) may review.
  const isToDeptAuthority =
    reviewer.departmentId === request.toDepartmentId &&
    ['dept_manager', 'dept_admin'].includes(reviewer.roleKey);
  const isCompanyAdmin = reviewer.roleKey === 'company_admin' || reviewer.roleKey === 'company_owner';
  if (!isToDeptAuthority && !isCompanyAdmin) {
    throw new Error('Only the receiving department manager, department administrator, or a company administrator can review this request.');
  }
  const allowed = EXCHANGE_STATUS_FLOW[request.status] ?? [];
  if (!allowed.includes(input.status)) {
    throw new Error(`Invalid transition: ${request.status} → ${input.status}. Allowed: ${allowed.join(', ')}.`);
  }
  const updated = await db.exchangeRequest.update({
    where: { id: requestId },
    data: {
      status: input.status,
      decidedByEmployeeId: reviewerEmployeeId,
      responseJson: JSON.stringify({ ...(parse(request.responseJson)), [input.status]: { note: input.note ?? '', at: new Date().toISOString(), by: reviewer.fullName } }),
    },
  });
  await notify(companyId, {
    employeeId: request.requesterEmployeeId,
    kind: 'exchange_decision',
    title: `Request "${request.title}" → ${input.status.replace(/_/g, ' ')}`,
    body: input.note ?? '',
    deepLink: `/org/exchange/${request.id}`,
  });
  return updated;
}

function parse(raw: string | null): Record<string, unknown> {
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

/**
 * The receiving department approves and the Data Exchange Broker issues the
 * scoped, expiring grant. Approval is NOT blanket access: it binds mode,
 * exact scope, purpose, expiry and recipient.
 */
export async function approveExchangeRequest(
  companyId: string,
  approverEmployeeId: string,
  requestId: string,
  input: {
    mode: 'information_response' | 'document_sharing' | 'temporary_data_access' | 'controlled_task_execution';
    scope: { resourceType: string; resourceKey: string; fields?: string[]; masking?: string[] };
    packageContent: Record<string, unknown>;
    expiresAt: string;
    note?: string;
  }
) {
  const request = await db.exchangeRequest.findFirst({ where: { id: requestId, companyId } });
  if (!request) throw new Error('Request not found.');

  await authorize({
    companyId,
    employeeId: approverEmployeeId,
    action: 'org.exchange.grant',
    resourceType: 'exchange',
    resourceKey: requestId,
    classification: request.classificationCeiling,
    context: { purpose: request.purpose, exchangeId: request.id },
  });

  const approver = await db.orgEmployee.findUnique({ where: { id: approverEmployeeId } });
  if (!approver) throw new Error('Approver not found.');
  if (approver.departmentId !== request.toDepartmentId && approver.roleKey !== 'company_admin' && approver.roleKey !== 'company_owner') {
    throw new Error('Only the receiving department can approve a data package.');
  }

  // digest is computed on the MASKED content - exactly what is stored and
  // later re-verified on every access (tamper detection must bind to the
  // stored bytes, not the pre-mask source).
  const masked = applyMasking(input.packageContent, input.scope.masking ?? []);
  const digest = digestPackage(masked);

  const grant = await db.exchangeGrant.create({
    data: {
      exchangeId: requestId,
      mode: input.mode,
      scopeJson: JSON.stringify(input.scope),
      packageJson: JSON.stringify(masked),
      digest,
      grantedByEmployeeId: approverEmployeeId,
      grantedToEmployeeId: request.requesterEmployeeId,
      expiresAt: new Date(input.expiresAt),
      status: 'active',
    },
  });

  await db.exchangeRequest.update({
    where: { id: requestId },
    data: {
      status: 'package_prepared',
      decidedByEmployeeId: approverEmployeeId,
      responseJson: JSON.stringify({
        ...parse(request.responseJson),
        approved: { mode: input.mode, note: input.note ?? '', at: new Date().toISOString(), by: approver.fullName, digest },
      }),
    },
  });

  // Optional resource grant so the requester can read the scoped resource
  // through normal policy checks until expiry (only for data-access modes).
  if (input.mode === 'temporary_data_access') {
    await db.orgResourceGrant.create({
      data: {
        companyId,
        employeeId: request.requesterEmployeeId,
        resourceType: input.scope.resourceType,
        resourceKey: input.scope.resourceKey,
        actions: 'read',
        effect: 'allow',
        grantedByEmployeeId: approverEmployeeId,
        purpose: `Exchange ${request.id}: ${request.title}`.slice(0, 200),
        exchangeId: request.id,
        expiresAt: new Date(input.expiresAt),
      },
    });
  }

  await notify(companyId, {
    employeeId: request.requesterEmployeeId,
    kind: 'exchange_package',
    title: `Approved package ready: "${request.title}"`,
    body: `Mode: ${input.mode}. Expires ${new Date(input.expiresAt).toISOString().slice(0, 16)}Z`,
    deepLink: `/org/exchange/${request.id}`,
  });
  return grant;
}

/** Mask sensitive fields (field-level redaction, §13.5). */
function applyMasking(content: Record<string, unknown>, masking: string[]): Record<string, unknown> {
  if (!masking.length) return content;
  const out = JSON.parse(JSON.stringify(content)) as Record<string, unknown>;
  const scrub = (obj: Record<string, unknown>) => {
    for (const key of Object.keys(obj)) {
      if (typeof obj[key] === 'object' && obj[key] !== null) scrub(obj[key] as Record<string, unknown>);
      else if (masking.includes(key)) obj[key] = '[REDACTED]';
    }
  };
  scrub(out);
  return out;
}

/**
 * The read path: every access validates the live grant - status, expiry,
 * digest and recipient. A leaked or stale package reference is refused.
 */
export async function accessExchangePackage(companyId: string, requesterEmployeeId: string, grantId: string) {
  const grant = await db.exchangeGrant.findUnique({ where: { id: grantId } });
  if (!grant) throw new Error('Grant not found.');
  const request = await db.exchangeRequest.findUnique({ where: { id: grant.exchangeId } });
  if (!request || request.companyId !== companyId) throw new Error('Grant not found in this company.');

  if (grant.grantedToEmployeeId !== requesterEmployeeId) {
    const viewer = await db.orgEmployee.findUnique({ where: { id: requesterEmployeeId } });
    const isCompanyAdmin = viewer?.roleKey === 'company_admin' || viewer?.roleKey === 'company_owner';
    if (!isCompanyAdmin) throw new Error('This package was granted to a different employee.');
  }
  const now = new Date();
  if (grant.status === 'revoked') throw new Error('This grant was revoked.');
  if (grant.expiresAt <= now || grant.status === 'expired') {
    await db.exchangeGrant.update({ where: { id: grantId }, data: { status: 'expired' } }).catch(() => {});
    throw new Error('This grant has expired. Request a new package from the owning department.');
  }
  const pkg = parse(grant.packageJson);
  if (digestPackage(pkg) !== grant.digest) {
    throw new Error('Package integrity check failed - refusing to serve modified content.');
  }
  await db.exchangeGrant.update({
    where: { id: grantId },
    data: { accessCount: { increment: 1 }, lastAccessedAt: now },
  });
  await db.auditLog.create({
    data: {
      plane: 'org',
      action: 'exchange.package.access',
      resourceType: 'exchange_grant',
      resourceId: grantId,
      status: 'ok',
      detailsJson: JSON.stringify({ employeeId: requesterEmployeeId, exchangeId: request.id, mode: grant.mode }),
    },
  });
  return { grant: { ...grant, packageJson: undefined }, package: pkg, request: { id: request.id, title: request.title, status: request.status } };
}

export async function completeExchangeRequest(companyId: string, employeeId: string, requestId: string) {
  const request = await db.exchangeRequest.findFirst({ where: { id: requestId, companyId } });
  if (!request) throw new Error('Request not found.');
  if (request.status !== 'requester_review' && request.status !== 'package_prepared') {
    throw new Error(`Cannot complete from status ${request.status}.`);
  }
  await db.exchangeRequest.update({ where: { id: requestId }, data: { status: 'completed' } });
  await notify(companyId, {
    departmentId: request.toDepartmentId,
    kind: 'exchange_decision',
    title: `Request "${request.title}" completed`,
    deepLink: `/org/exchange/${request.id}`,
  });
  return { ok: true };
}

export async function revokeGrant(companyId: string, revokerEmployeeId: string, grantId: string) {
  const grant = await db.exchangeGrant.findUnique({ where: { id: grantId } });
  if (!grant) throw new Error('Grant not found.');
  const request = await db.exchangeRequest.findUnique({ where: { id: grant.exchangeId } });
  const revoker = await db.orgEmployee.findUnique({ where: { id: revokerEmployeeId } });
  if (!request || !revoker) throw new Error('Grant context not found.');
  if (revoker.departmentId !== request.toDepartmentId && revoker.roleKey !== 'company_admin' && revoker.roleKey !== 'company_owner') {
    throw new Error('Only the issuing department or a company administrator can revoke a grant.');
  }
  await db.exchangeGrant.update({ where: { id: grantId }, data: { status: 'revoked', revokedAt: new Date() } });
  // Revoke linked resource grants too (exchange-scoped).
  await db.orgResourceGrant.updateMany({
    where: { exchangeId: request.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await notify(companyId, {
    employeeId: grant.grantedToEmployeeId,
    kind: 'security',
    title: `Access revoked for "${request.title}"`,
    body: 'The issuing department revoked this grant.',
    deepLink: `/org/exchange/${request.id}`,
  });
  await db.auditLog.create({
    data: {
      plane: 'org',
      action: 'exchange.grant.revoke',
      resourceType: 'exchange_grant',
      resourceId: grantId,
      status: 'revoked',
      detailsJson: JSON.stringify({ revokerEmployeeId, exchangeId: request.id }),
    },
  });
  return { ok: true };
}

/** Expiry sweep - cheap periodic call keeps grants honest. */
export async function expireStaleGrants(): Promise<{ grants: number; requests: number }> {
  const now = new Date();
  const g = await db.exchangeGrant.updateMany({
    where: { status: 'active', expiresAt: { lte: now } },
    data: { status: 'expired' },
  });
  const r = await db.exchangeRequest.updateMany({
    where: { status: { in: ['submitted', 'received', 'assigned'] }, requiredBy: { lt: now } },
    data: {},
  });
  return { grants: g.count, requests: r.count };
}

export async function listExchangeRequests(companyId: string, filter?: { departmentId?: string; status?: string }) {
  const where: Record<string, unknown> = { companyId };
  if (filter?.status) where.status = filter.status;
  if (filter?.departmentId) {
    where.OR = [{ fromDepartmentId: filter.departmentId }, { toDepartmentId: filter.departmentId }];
  }
  const requests = await db.exchangeRequest.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
  const deptIds = [...new Set(requests.flatMap((r) => [r.fromDepartmentId, r.toDepartmentId]))];
  const empIds = [...new Set(requests.map((r) => r.requesterEmployeeId))];
  const departments = await db.orgDepartment.findMany({ where: { id: { in: deptIds } } });
  const employees = await db.orgEmployee.findMany({ where: { id: { in: empIds } } });
  const grants = await db.exchangeGrant.findMany({
    where: { exchangeId: { in: requests.map((r) => r.id) } },
    orderBy: { createdAt: 'desc' },
  });
  return requests.map((r) => ({
    ...r,
    payload: parse(r.payloadJson),
    requestedResources: parse(r.requestedResourcesJson),
    requestedFields: parse(r.requestedFieldsJson),
    fromDepartment: departments.find((d) => d.id === r.fromDepartmentId)?.name ?? ' - ',
    toDepartment: departments.find((d) => d.id === r.toDepartmentId)?.name ?? ' - ',
    requester: employees.find((e) => e.id === r.requesterEmployeeId)?.fullName ?? ' - ',
    grants: grants.filter((g) => g.exchangeId === r.id),
  }));
}
