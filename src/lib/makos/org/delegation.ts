/**
 * MAKOS Organization Core - delegated agent credentials (Blueprint §6.5).
 *
 * Agents never run as the company administrator or as an employee's
 * unrestricted identity. Every agent task receives a short-lived delegated
 * capability listing allowed tools, actions, resource scopes, a
 * classification ceiling, a runtime budget and an expiry. Tool workers
 * re-check the credential + live policy immediately before execution, and
 * revocation stops subsequent actions.
 */
import crypto from 'node:crypto';
import { db } from '@/lib/db';
import { authorize, decide } from './policy-engine';

export interface IssueDelegationInput {
  companyId: string;
  employeeId: string; // delegating human - must be authorized to delegate
  agentName: string;
  taskRef?: string;
  allowedTools: string[];
  allowedActions: string[];
  resourceScopes: Array<{ type: string; key: string }>;
  classificationCeiling?: string; // default internal
  ttlMinutes?: number; // default 30
  maxRuntimeSec?: number; // default 600
}

export interface DelegatedCredentialView {
  id: string;
  token: string; // capability token - bearer form of the credential id (hashed at rest)
  agentName: string;
  employeeId: string;
  allowedTools: string[];
  allowedActions: string[];
  resourceScopes: Array<{ type: string; key: string }>;
  classificationCeiling: string;
  expiresAt: string;
  maxRuntimeSec: number;
}

function tokenFor(credentialId: string): string {
  return crypto.createHmac('sha256', `makos-delegation-v1`).update(credentialId).digest('base64url');
}

/** Issue a delegated credential. The delegating human must hold agent.delegate. */
export async function issueDelegation(input: IssueDelegationInput): Promise<DelegatedCredentialView> {
  await authorize({
    companyId: input.companyId,
    employeeId: input.employeeId,
    action: 'agent.delegate',
    resourceType: 'delegation',
    resourceKey: input.agentName,
    classification: input.classificationCeiling || 'internal',
    context: { purpose: input.taskRef || 'agent task' },
  });
  if (!input.allowedActions.length && !input.allowedTools.length) {
    throw new Error('Delegation must declare at least one allowed tool or action - no blank cheques.');
  }
  const ttl = Math.min(Math.max(input.ttlMinutes ?? 30, 1), 24 * 60);
  const expiresAt = new Date(Date.now() + ttl * 60_000);
  const cred = await db.orgDelegatedCredential.create({
    data: {
      companyId: input.companyId,
      employeeId: input.employeeId,
      agentName: input.agentName,
      taskRef: input.taskRef ?? '',
      allowedToolsJson: JSON.stringify(input.allowedTools),
      allowedActionsJson: JSON.stringify(input.allowedActions),
      resourceScopesJson: JSON.stringify(input.resourceScopes),
      classificationCeiling: input.classificationCeiling || 'internal',
      maxRuntimeSec: Math.min(Math.max(input.maxRuntimeSec ?? 600, 30), 86_400),
      status: 'active',
      expiresAt,
    },
  });
  await db.auditLog.create({
    data: {
      plane: 'org',
      action: 'delegation.issue',
      resourceType: 'delegation',
      resourceId: cred.id,
      status: 'ok',
      detailsJson: JSON.stringify({
        employeeId: input.employeeId,
        agentName: input.agentName,
        allowedActions: input.allowedActions,
        scopes: input.resourceScopes,
        expiresAt: expiresAt.toISOString(),
      }),
    },
  });
  return {
    id: cred.id,
    token: tokenFor(cred.id),
    agentName: cred.agentName,
    employeeId: cred.employeeId,
    allowedTools: input.allowedTools,
    allowedActions: input.allowedActions,
    resourceScopes: input.resourceScopes,
    classificationCeiling: cred.classificationCeiling,
    expiresAt: expiresAt.toISOString(),
    maxRuntimeSec: cred.maxRuntimeSec,
  };
}

/** Resolve a bearer token back to the credential id. */
export async function resolveToken(token: string): Promise<string | null> {
  const creds = await db.orgDelegatedCredential.findMany({ where: { status: 'active' }, select: { id: true, expiresAt: true } });
  const now = new Date();
  for (const c of creds) {
    if (c.expiresAt > now && tokenFor(c.id) === token) return c.id;
  }
  return null;
}

/** Revoke immediately - subsequent authorize() calls fail. */
export async function revokeDelegation(companyId: string, employeeId: string, credentialId: string) {
  const cred = await db.orgDelegatedCredential.findFirst({ where: { id: credentialId, companyId } });
  if (!cred) throw new Error('Credential not found.');
  const actor = await db.orgEmployee.findUnique({ where: { id: employeeId } });
  const isSelf = cred.employeeId === employeeId;
  const isAdmin = actor?.roleKey === 'company_admin' || actor?.roleKey === 'company_owner';
  if (!isSelf && !isAdmin) throw new Error('Only the delegating employee or a company administrator can revoke.');
  await db.orgDelegatedCredential.update({
    where: { id: credentialId },
    data: { status: 'revoked', revokedAt: new Date() },
  });
  await db.auditLog.create({
    data: {
      plane: 'org',
      action: 'delegation.revoke',
      resourceType: 'delegation',
      resourceId: credentialId,
      status: 'revoked',
      detailsJson: JSON.stringify({ employeeId, agentName: cred.agentName }),
    },
  });
  return { ok: true };
}

/**
 * Pre-execution gate for tool workers: verify the credential still holds and
 * that current policy still permits the operation (§6.5 revalidation).
 */
export async function assertDelegatedAction(input: {
  companyId: string;
  agentName: string;
  delegatedCredentialId: string;
  action: string;
  resourceType: string;
  resourceKey?: string;
  classification?: string;
}) {
  const result = await decide({
    companyId: input.companyId,
    agentName: input.agentName,
    delegatedCredentialId: input.delegatedCredentialId,
    action: input.action,
    resourceType: input.resourceType,
    resourceKey: input.resourceKey,
    classification: input.classification,
  });
  if (result.decision !== 'allow' && result.decision !== 'allow_with_obligations') {
    const err = new Error(`DELEGATION_DENIED: ${result.reason}`) as Error & { statusCode?: number };
    err.statusCode = 403;
    throw err;
  }
  return result;
}

export async function listDelegations(companyId: string, employeeId?: string) {
  const where: Record<string, unknown> = { companyId };
  if (employeeId) where.employeeId = employeeId;
  const creds = await db.orgDelegatedCredential.findMany({ where, orderBy: { createdAt: 'desc' }, take: 50 });
  const employees = await db.orgEmployee.findMany({ where: { companyId } });
  return creds.map((c) => ({
    id: c.id,
    agentName: c.agentName,
    taskRef: c.taskRef,
    employee: employees.find((e) => e.id === c.employeeId)?.fullName ?? ' - ',
    allowedTools: safeArray<string>(c.allowedToolsJson),
    allowedActions: safeArray<string>(c.allowedActionsJson),
    resourceScopes: safeArray<{ type: string; key: string }>(c.resourceScopesJson),
    classificationCeiling: c.classificationCeiling,
    status: c.status,
    expiresAt: c.expiresAt,
    usageCount: c.usageCount,
    lastValidatedAt: c.lastValidatedAt,
  }));
}

function safeArray<T>(raw: string): T[] {
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}
