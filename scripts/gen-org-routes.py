#!/usr/bin/env python3
"""Generate the /api/makos/org/* route files for the Organization Core."""
import os

BASE = '/home/z/my-project/src/app/api/makos/org'

HEADER = """export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
"""

def route(path, code):
    full = os.path.join(BASE, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, 'w', encoding='utf-8') as f:
        f.write(code)
    print('wrote', path)

# ── company ──
route('company/route.ts', '''/**
 * Organization Core API — company state & registration.
 * GET  → company state (counts, onboarding, recent setup events)
 * POST → register / update the company profile (first call = registration)
 */
import { ensureOrgBoot, getCompanyState, registerCompany } from '@/lib/makos/org/org-service';
import { authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function GET() {
  try {
    const { companyId } = await ensureOrgBoot();
    const state = await getCompanyState(companyId);
    return Response.json({ ok: true, data: state });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { name?: string; legalName?: string; industry?: string; licenseKey?: string; licenseSeats?: number };
    if (!body.name || !String(body.name).trim()) return Response.json({ ok: false, error: 'Field "name" is required' }, { status: 400 });
    await ensureOrgBoot();
    const company = await registerCompany({
      name: String(body.name),
      legalName: body.legalName ? String(body.legalName) : undefined,
      industry: body.industry ? String(body.industry) : undefined,
      licenseKey: body.licenseKey ? String(body.licenseKey) : undefined,
      licenseSeats: body.licenseSeats ? Number(body.licenseSeats) : undefined,
    });
    const state = await getCompanyState(company.id);
    return Response.json({ ok: true, data: state });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('company/onboarding/route.ts', '''/**
 * Organization Core API — onboarding wizard state machine.
 * POST → advance onboarding step (company|org|access|providers|policies|validation|complete)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot, advanceOnboarding, getCompanyState, ONBOARDING_STEPS } from '@/lib/makos/org/org-service';

''' + HEADER + '''
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { step?: string };
    const step = String(body.step ?? '');
    if (!ONBOARDING_STEPS.some((s) => s.key === step)) {
      return Response.json({ ok: false, error: `Unknown step "${step}". Valid: ${ONBOARDING_STEPS.map((s) => s.key).join(', ')}` }, { status: 400 });
    }
    const { companyId } = await ensureOrgBoot();
    await advanceOnboarding(companyId, step as never);
    return Response.json({ ok: true, data: await getCompanyState(companyId) });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function GET() {
  const { companyId } = await ensureOrgBoot();
  const events = await db.orgSetupEvent.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 50 });
  return Response.json({ ok: true, data: events });
}
''')

# ── departments ──
route('departments/route.ts', '''/**
 * Organization Core API — departments.
 * GET  → org tree (departments + teams + employees + totals)
 * POST → create a department
 */
import { ensureOrgBoot, createDepartment, getOrgTree } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function GET() {
  const { companyId } = await ensureOrgBoot();
  const tree = await getOrgTree(companyId);
  return Response.json({ ok: true, data: tree });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { name?: string; moduleKind?: string; description?: string; color?: string };
    if (!body.name?.trim()) return Response.json({ ok: false, error: 'Field "name" is required' }, { status: 400 });
    const dept = await createDepartment(acting.companyId, {
      name: String(body.name),
      moduleKind: body.moduleKind,
      description: body.description,
      color: body.color,
    });
    return Response.json({ ok: true, data: dept });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('departments/[id]/manager/route.ts', '''/**
 * Organization Core API — assign a department manager.
 * POST → set manager (must already belong to the department)
 */
import { db } from '@/lib/db';
import { setDepartmentManager } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { employeeId?: string };
    if (!body.employeeId) return Response.json({ ok: false, error: 'Field "employeeId" is required' }, { status: 400 });
    const dept = await setDepartmentManager(acting.companyId, id, String(body.employeeId));
    return Response.json({ ok: true, data: dept });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('departments/[id]/route.ts', '''/**
 * Organization Core API — update / archive a department.
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const dept = await db.orgDepartment.findFirst({ where: { id, companyId: acting.companyId } });
    if (!dept) return Response.json({ ok: false, error: 'Department not found' }, { status: 404 });
    const body = (await request.json()) as { name?: string; description?: string; status?: string; color?: string; moduleKind?: string };
    const updated = await db.orgDepartment.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.color ? { color: body.color } : {}),
        ...(body.moduleKind ? { moduleKind: body.moduleKind } : {}),
        ...(body.status === 'active' || body.status === 'archived' ? { status: body.status } : {}),
      },
    });
    return Response.json({ ok: true, data: updated });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── teams ──
route('teams/route.ts', '''/**
 * Organization Core API — teams.
 * POST → create a team inside a department
 */
import { createTeam } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { departmentId?: string; name?: string };
    if (!body.departmentId || !body.name?.trim()) return Response.json({ ok: false, error: 'Fields "departmentId" and "name" are required' }, { status: 400 });
    const team = await createTeam(acting.companyId, String(body.departmentId), String(body.name));
    return Response.json({ ok: true, data: team });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── employees ──
route('employees/route.ts', '''/**
 * Organization Core API — employees.
 * GET  → list employees
 * POST → create an employee (role, department, classification ceiling)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot, createEmployee } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function GET() {
  const { companyId } = await ensureOrgBoot();
  const employees = await db.orgEmployee.findMany({
    where: { companyId },
    orderBy: { createdAt: 'asc' },
    include: { department: { select: { id: true, name: true } } },
  });
  return Response.json({ ok: true, data: employees });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      fullName?: string; email?: string; title?: string; roleKey?: string;
      departmentId?: string | null; teamId?: string | null; classificationCeiling?: string; phone?: string;
    };
    if (!body.fullName?.trim() || !body.email?.trim()) {
      return Response.json({ ok: false, error: 'Fields "fullName" and "email" are required' }, { status: 400 });
    }
    const emp = await createEmployee(acting.companyId, {
      fullName: String(body.fullName),
      email: String(body.email),
      title: body.title,
      roleKey: body.roleKey,
      departmentId: body.departmentId ?? null,
      teamId: body.teamId ?? null,
      classificationCeiling: body.classificationCeiling,
      phone: body.phone,
    });
    return Response.json({ ok: true, data: emp });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('employees/[id]/route.ts', '''/**
 * Organization Core API — update / offboard an employee.
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const emp = await db.orgEmployee.findFirst({ where: { id, companyId: acting.companyId } });
    if (!emp) return Response.json({ ok: false, error: 'Employee not found' }, { status: 404 });
    const body = (await request.json()) as {
      fullName?: string; title?: string; roleKey?: string; departmentId?: string | null;
      teamId?: string | null; status?: string; classificationCeiling?: string; phone?: string;
    };
    const updated = await db.orgEmployee.update({
      where: { id },
      data: {
        ...(body.fullName ? { fullName: body.fullName.trim() } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.roleKey ? { roleKey: body.roleKey } : {}),
        ...(body.departmentId !== undefined ? { departmentId: body.departmentId } : {}),
        ...(body.teamId !== undefined ? { teamId: body.teamId } : {}),
        ...(body.classificationCeiling ? { classificationCeiling: body.classificationCeiling } : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.status === 'active' || body.status === 'suspended' || body.status === 'offboarded' ? { status: body.status } : {}),
      },
    });
    return Response.json({ ok: true, data: updated });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await db.orgEmployee.deleteMany({ where: { id, companyId: acting.companyId } });
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── policies ──
route('policies/route.ts', '''/**
 * Organization Core API — policy rules (ABAC administration).
 * GET  → list rules
 * POST → create a rule
 */
import { db } from '@/lib/db';
import { ensureOrgBoot, seedRolePolicies } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

''' + HEADER + '''
export async function GET() {
  const { companyId } = await ensureOrgBoot();
  const rules = await db.orgPolicyRule.findMany({ where: { companyId }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] });
  return Response.json({ ok: true, data: rules });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      name?: string; description?: string; subjectRole?: string; subjectDeptId?: string; action?: string;
      resourceType?: string; resourceKey?: string; classification?: string; effect?: string;
      priority?: number; conditions?: Record<string, unknown>; expiresAt?: string | null;
    };
    if (!body.name?.trim() || !body.action?.trim() || !body.effect) {
      return Response.json({ ok: false, error: 'Fields "name", "action" and "effect" are required' }, { status: 400 });
    }
    if (!['allow', 'deny', 'require_approval'].includes(String(body.effect))) {
      return Response.json({ ok: false, error: 'effect must be allow | deny | require_approval' }, { status: 400 });
    }
    await authorize({
      companyId: acting.companyId,
      employeeId: acting.employeeId,
      action: 'org.policy.update',
      resourceType: 'policy',
      classification: 'restricted',
    });
    const rule = await db.orgPolicyRule.create({
      data: {
        companyId: acting.companyId,
        name: body.name.trim(),
        description: body.description?.trim() ?? '',
        subjectRole: body.subjectRole ?? '*',
        subjectDeptId: body.subjectDeptId ?? '*',
        action: body.action.trim(),
        resourceType: body.resourceType ?? '*',
        resourceKey: body.resourceKey ?? '*',
        classification: body.classification ?? '*',
        effect: String(body.effect),
        priority: body.priority ?? 200,
        conditionsJson: JSON.stringify(body.conditions ?? {}),
        ...(body.expiresAt ? { expiresAt: new Date(body.expiresAt) } : {}),
      },
    });
    return Response.json({ ok: true, data: rule });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('policies/[id]/route.ts', '''/**
 * Organization Core API — update / delete a policy rule.
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

''' + HEADER + '''
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await authorize({ companyId: acting.companyId, employeeId: acting.employeeId, action: 'org.policy.update', resourceType: 'policy', classification: 'restricted' });
    const rule = await db.orgPolicyRule.findFirst({ where: { id, companyId: acting.companyId } });
    if (!rule) return Response.json({ ok: false, error: 'Rule not found' }, { status: 404 });
    const body = (await request.json()) as Record<string, unknown>;
    const updated = await db.orgPolicyRule.update({
      where: { id },
      data: {
        ...(typeof body.status === 'string' && ['active', 'disabled'].includes(body.status) ? { status: body.status } : {}),
        ...(typeof body.priority === 'number' ? { priority: body.priority } : {}),
        ...(typeof body.description === 'string' ? { description: body.description } : {}),
        ...(typeof body.conditions === 'object' && body.conditions ? { conditionsJson: JSON.stringify(body.conditions) } : {}),
      },
    });
    return Response.json({ ok: true, data: updated });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await authorize({ companyId: acting.companyId, employeeId: acting.employeeId, action: 'org.policy.update', resourceType: 'policy', classification: 'restricted' });
    await db.orgPolicyRule.deleteMany({ where: { id, companyId: acting.companyId } });
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('policies/test/route.ts', '''/**
 * Organization Core API — policy simulator.
 * POST → run decide() for an arbitrary subject/action/resource (no side effects
 *        beyond the decision log; used by the Policy Studio test bench)
 */
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { decide } from '@/lib/makos/org/policy-engine';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request) {
  try {
    await getActingEmployee(request); // require an org context
    const { companyId } = await ensureOrgBoot();
    const body = (await request.json()) as {
      employeeId?: string; agentName?: string; delegatedCredentialId?: string;
      action?: string; resourceType?: string; resourceKey?: string;
      classification?: string; resourceDepartmentId?: string; context?: Record<string, unknown>;
    };
    if (!body.action || !body.resourceType) return Response.json({ ok: false, error: 'Fields "action" and "resourceType" are required' }, { status: 400 });
    const result = await decide({
      companyId,
      employeeId: body.employeeId ?? null,
      agentName: body.agentName ?? null,
      delegatedCredentialId: body.delegatedCredentialId ?? null,
      action: String(body.action),
      resourceType: String(body.resourceType),
      resourceKey: body.resourceKey ?? '*',
      classification: body.classification ?? 'internal',
      resourceDepartmentId: body.resourceDepartmentId ?? null,
      context: body.context ?? {},
    });
    return Response.json({ ok: true, data: result });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── grants ──
route('grants/route.ts', '''/**
 * Organization Core API — resource grants (resource-level ACL).
 * GET  → list grants
 * POST → create a grant (allow/deny, scoped, expiring)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

''' + HEADER + '''
export async function GET() {
  const { companyId } = await ensureOrgBoot();
  const grants = await db.orgResourceGrant.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 200 });
  return Response.json({ ok: true, data: grants });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      employeeId?: string; departmentId?: string; resourceType?: string; resourceKey?: string;
      actions?: string; effect?: string; purpose?: string; expiresAt?: string | null;
    };
    if (!body.resourceType || !body.resourceKey) return Response.json({ ok: false, error: 'Fields "resourceType" and "resourceKey" are required' }, { status: 400 });
    await authorize({
      companyId: acting.companyId, employeeId: acting.employeeId,
      action: 'org.grant.manage', resourceType: 'grant', classification: 'restricted',
    });
    const grant = await db.orgResourceGrant.create({
      data: {
        companyId: acting.companyId,
        employeeId: body.employeeId ?? '*',
        departmentId: body.departmentId ?? '*',
        resourceType: String(body.resourceType),
        resourceKey: String(body.resourceKey),
        actions: body.actions ?? 'read',
        effect: body.effect === 'deny' ? 'deny' : 'allow',
        grantedByEmployeeId: acting.employeeId,
        purpose: body.purpose?.slice(0, 200) ?? '',
        ...(body.expiresAt ? { expiresAt: new Date(body.expiresAt) } : {}),
      },
    });
    return Response.json({ ok: true, data: grant });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('grants/[id]/route.ts', '''/**
 * Organization Core API — revoke a resource grant.
 * DELETE → revoke (soft: sets revokedAt)
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

''' + HEADER + '''
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await authorize({ companyId: acting.companyId, employeeId: acting.employeeId, action: 'org.grant.manage', resourceType: 'grant', classification: 'restricted' });
    const grant = await db.orgResourceGrant.findFirst({ where: { id, companyId: acting.companyId } });
    if (!grant) return Response.json({ ok: false, error: 'Grant not found' }, { status: 404 });
    await db.orgResourceGrant.update({ where: { id }, data: { revokedAt: new Date() } });
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── delegations ──
route('delegations/route.ts', '''/**
 * Organization Core API — delegated agent credentials.
 * GET  → list delegations
 * POST → issue a delegation (policy-gated: agent.delegate)
 */
import { issueDelegation, listDelegations } from '@/lib/makos/org/delegation';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function GET(request: Request) {
  const acting = await getActingEmployee(request);
  const mine = new URL(request.url).searchParams.get('mine') === '1';
  const data = await listDelegations(acting.companyId, mine ? acting.employeeId : undefined);
  return Response.json({ ok: true, data });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      agentName?: string; taskRef?: string; allowedTools?: string[]; allowedActions?: string[];
      resourceScopes?: Array<{ type: string; key: string }>; classificationCeiling?: string;
      ttlMinutes?: number; maxRuntimeSec?: number;
    };
    if (!body.agentName?.trim()) return Response.json({ ok: false, error: 'Field "agentName" is required' }, { status: 400 });
    if (!body.allowedActions?.length && !body.allowedTools?.length) {
      return Response.json({ ok: false, error: 'Declare at least one allowed tool or action — no blank cheques' }, { status: 400 });
    }
    const cred = await issueDelegation({
      companyId: acting.companyId,
      employeeId: acting.employeeId,
      agentName: String(body.agentName),
      taskRef: body.taskRef,
      allowedTools: body.allowedTools ?? [],
      allowedActions: body.allowedActions ?? [],
      resourceScopes: body.resourceScopes ?? [{ type: '*', key: '*' }],
      classificationCeiling: body.classificationCeiling,
      ttlMinutes: body.ttlMinutes,
      maxRuntimeSec: body.maxRuntimeSec,
    });
    return Response.json({ ok: true, data: cred });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('delegations/[id]/route.ts', '''/**
 * Organization Core API — revoke a delegated credential.
 * DELETE → immediate revocation
 */
import { revokeDelegation } from '@/lib/makos/org/delegation';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await revokeDelegation(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── notifications ──
route('notifications/route.ts', '''/**
 * Organization Core API — in-app notifications.
 * GET → list (optionally unread-first)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';

''' + HEADER + '''
export async function GET(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const limit = Math.min(Number(new URL(request.url).searchParams.get('limit') ?? 50), 200);
  const notifications = await db.orgNotification.findMany({
    where: { companyId },
    orderBy: [{ readAt: 'asc' }, { createdAt: 'desc' }],
    take: limit,
  });
  return Response.json({ ok: true, data: notifications, unread: notifications.filter((n) => !n.readAt).length });
}

export async function POST(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const body = (await request.json()) as { markAllRead?: boolean; id?: string };
  if (body.markAllRead) {
    await db.orgNotification.updateMany({ where: { companyId, readAt: null }, data: { readAt: new Date() } });
    return Response.json({ ok: true });
  }
  if (body.id) {
    await db.orgNotification.updateMany({ where: { id: body.id, companyId }, data: { readAt: new Date() } });
  }
  return Response.json({ ok: true });
}
''')

# ── security validation ──
route('security-validation/route.ts', '''/**
 * Organization Core API — run the security validation suite.
 * POST → executes the negative-test boundary matrix and returns the report.
 */
import { runSecurityValidation } from '@/lib/makos/org/security-validation';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

''' + HEADER + '''
export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    await authorize({
      companyId: acting.companyId, employeeId: acting.employeeId,
      action: 'system.health.read', resourceType: 'runtime', classification: 'public',
    });
    const report = await runSecurityValidation(acting.companyId);
    return Response.json({ ok: true, data: report });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── exchange ──
route('exchange/route.ts', '''/**
 * Organization Core API — Department Exchange request list.
 * GET → list requests (filters: departmentId, status)
 */
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { listExchangeRequests } from '@/lib/makos/org/exchange';

''' + HEADER + '''
export async function GET(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const sp = new URL(request.url).searchParams;
  const requests = await listExchangeRequests(companyId, {
    departmentId: sp.get('departmentId') ?? undefined,
    status: sp.get('status') ?? undefined,
  });
  return Response.json({ ok: true, data: requests });
}
''')

route('exchange/requests/route.ts', '''/**
 * Organization Core API — create a cross-department request.
 * POST → policy-gated (org.exchange.request)
 */
import { createExchangeRequest, EXCHANGE_TYPES } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      fromDepartmentId?: string; toDepartmentId?: string; requestType?: string; title?: string;
      purpose?: string; payload?: Record<string, unknown>;
      requestedResources?: Array<{ resource_type: string; scope?: Record<string, unknown> }>;
      requestedFields?: string[]; classificationCeiling?: string; requiredBy?: string | null; priority?: string;
    };
    if (!body.fromDepartmentId || !body.toDepartmentId || !body.title?.trim()) {
      return Response.json({ ok: false, error: 'Fields "fromDepartmentId", "toDepartmentId", "title" are required' }, { status: 400 });
    }
    if (!EXCHANGE_TYPES.includes(String(body.requestType) as never)) {
      return Response.json({ ok: false, error: `requestType must be one of ${EXCHANGE_TYPES.join(', ')}` }, { status: 400 });
    }
    const created = await createExchangeRequest(acting.companyId, acting.employeeId, {
      fromDepartmentId: String(body.fromDepartmentId),
      toDepartmentId: String(body.toDepartmentId),
      requestType: String(body.requestType) as never,
      title: String(body.title),
      purpose: body.purpose,
      payload: body.payload,
      requestedResources: body.requestedResources,
      requestedFields: body.requestedFields,
      classificationCeiling: body.classificationCeiling,
      requiredBy: body.requiredBy,
      priority: body.priority,
    });
    return Response.json({ ok: true, data: created });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('exchange/requests/[id]/review/route.ts', '''/**
 * Organization Core API — review an exchange request (receiving side).
 * POST → received | assigned | needs_clarification | rejected | in_progress
 */
import { reviewExchangeRequest } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { status?: string; note?: string };
    const valid = ['received', 'assigned', 'needs_clarification', 'rejected', 'in_progress'];
    if (!body.status || !valid.includes(body.status)) {
      return Response.json({ ok: false, error: `status must be one of ${valid.join(', ')}` }, { status: 400 });
    }
    const updated = await reviewExchangeRequest(acting.companyId, acting.employeeId, id, {
      status: body.status as never,
      note: body.note,
    });
    return Response.json({ ok: true, data: updated });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('exchange/requests/[id]/approve/route.ts', '''/**
 * Organization Core API — approve an exchange request (Data Exchange Broker).
 * POST → issues the scoped, expiring grant + masked data package
 */
import { approveExchangeRequest } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      mode?: string; scope?: { resourceType: string; resourceKey: string; fields?: string[]; masking?: string[] };
      packageContent?: Record<string, unknown>; expiresAt?: string; note?: string;
    };
    const modes = ['information_response', 'document_sharing', 'temporary_data_access', 'controlled_task_execution'];
    if (!body.mode || !modes.includes(body.mode) || !body.scope || !body.packageContent || !body.expiresAt) {
      return Response.json({ ok: false, error: 'Fields "mode", "scope", "packageContent", "expiresAt" are required' }, { status: 400 });
    }
    const grant = await approveExchangeRequest(acting.companyId, acting.employeeId, id, {
      mode: body.mode as never,
      scope: body.scope,
      packageContent: body.packageContent,
      expiresAt: body.expiresAt,
      note: body.note,
    });
    return Response.json({ ok: true, data: { ...grant, packageJson: undefined } });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('exchange/requests/[id]/complete/route.ts', '''/**
 * Organization Core API — requester marks the exchange complete.
 */
import { completeExchangeRequest } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await completeExchangeRequest(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('exchange/grants/[id]/access/route.ts', '''/**
 * Organization Core API — Data Exchange Broker read path.
 * POST → validate grant (status/expiry/recipient/digest) and deliver package
 */
import { accessExchangePackage } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const result = await accessExchangePackage(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true, data: result });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 403 });
  }
}
''')

route('exchange/grants/[id]/revoke/route.ts', '''/**
 * Organization Core API — revoke an exchange grant.
 * POST → issuing department or company admin only
 */
import { revokeGrant } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await revokeGrant(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

# ── audit / decisions ──
route('decisions/route.ts', '''/**
 * Organization Core API — policy decision log (audit trail).
 * GET → recent decisions
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';

''' + HEADER + '''
export async function GET(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const sp = new URL(request.url).searchParams;
  const limit = Math.min(Number(sp.get('limit') ?? 100), 500);
  const employeeId = sp.get('employeeId') ?? undefined;
  const decisions = await db.orgPolicyDecision.findMany({
    where: { companyId, ...(employeeId ? { employeeId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return Response.json({ ok: true, data: decisions });
}
''')

# ── providers ──
route('providers/catalog/route.ts', '''/**
 * Organization Core API — provider catalog (DB-GPT-style onboarding).
 * GET → adapter metadata: kinds, fields, brand colors, families
 */
import { PROVIDER_CATALOG } from '@/lib/makos/org/providers';

''' + HEADER + '''
export async function GET() {
  return Response.json({ ok: true, data: PROVIDER_CATALOG });
}
''')

route('providers/connections/route.ts', '''/**
 * Organization Core API — organization data provider connections.
 * GET  → list connections (secrets never returned)
 * POST → register a connection (policy-gated: provider.manage)
 */
import { createConnection, listConnections } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function GET(request: Request) {
  const acting = await getActingEmployee(request);
  const data = await listConnections(acting.companyId);
  return Response.json({ ok: true, data });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      kind?: string; name?: string; departmentId?: string | null; host?: string; port?: number;
      database?: string; username?: string; password?: string; file?: string; uri?: string;
      ssl?: boolean; description?: string; classification?: string; readOnly?: boolean;
    };
    if (!body.kind || !body.name?.trim()) return Response.json({ ok: false, error: 'Fields "kind" and "name" are required' }, { status: 400 });
    const conn = await createConnection(acting.companyId, acting.employeeId, {
      kind: body.kind as never,
      name: String(body.name),
      departmentId: body.departmentId ?? null,
      host: body.host,
      port: body.port,
      database: body.database,
      username: body.username,
      password: body.password,
      file: body.file,
      uri: body.uri,
      ssl: body.ssl,
      description: body.description,
      classification: body.classification,
      readOnly: body.readOnly,
    });
    return Response.json({ ok: true, data: conn });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('providers/connections/[id]/route.ts', '''/**
 * Organization Core API — manage a provider connection.
 * DELETE → remove (policy-gated) · PATCH → update metadata
 */
import { db } from '@/lib/db';
import { deleteConnection } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const conn = await db.providerConnection.findFirst({ where: { id, companyId: acting.companyId } });
    if (!conn) return Response.json({ ok: false, error: 'Connection not found' }, { status: 404 });
    const body = (await request.json()) as { name?: string; description?: string; departmentId?: string | null; classification?: string; status?: string };
    const updated = await db.providerConnection.update({
      where: { id },
      data: {
        ...(body.name ? { name: body.name.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.departmentId !== undefined ? { departmentId: body.departmentId } : {}),
        ...(body.classification ? { classification: body.classification } : {}),
        ...(body.status === 'connected' || body.status === 'error' || body.status === 'disabled' || body.status === 'draft' ? { status: body.status } : {}),
      },
    });
    return Response.json({ ok: true, data: { id: updated.id, status: updated.status } });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await deleteConnection(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('providers/connections/[id]/test/route.ts', '''/**
 * Organization Core API — test a provider connection (live connectivity).
 */
import { testConnection } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const result = await testConnection(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: result.ok, data: result });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('providers/connections/[id]/discover/route.ts', '''/**
 * Organization Core API — discover provider schema (tables/collections/keys).
 */
import { discoverSchema } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const result = await discoverSchema(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true, data: result });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('providers/connections/[id]/preview/route.ts', '''/**
 * Organization Core API — preview rows of one asset (table/collection/keys).
 */
import { previewAsset } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { asset?: string; limit?: number };
    if (!body.asset) return Response.json({ ok: false, error: 'Field "asset" is required' }, { status: 400 });
    const rows = await previewAsset(acting.companyId, acting.employeeId, id, String(body.asset), body.limit ?? 25);
    return Response.json({ ok: true, data: rows });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

route('providers/connections/[id]/query/route.ts', '''/**
 * Organization Core API — run a read-only provider query (policy-gated).
 */
import { runProviderQuery } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

''' + HEADER + '''
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { statement?: string; limit?: number };
    if (!body.statement?.trim()) return Response.json({ ok: false, error: 'Field "statement" is required' }, { status: 400 });
    const rows = await runProviderQuery(acting.companyId, acting.employeeId, id, String(body.statement), body.limit ?? 100);
    return Response.json({ ok: true, data: rows });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
''')

print('\\nAll org routes generated.')
