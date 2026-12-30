/**
 * Organization Core API - policy rules (ABAC administration).
 * GET  → list rules
 * POST → create a rule
 */
import { db } from '@/lib/db';
import { ensureOrgBoot, seedRolePolicies } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
