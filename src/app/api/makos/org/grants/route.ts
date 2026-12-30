/**
 * Organization Core API — resource grants (resource-level ACL).
 * GET  → list grants
 * POST → create a grant (allow/deny, scoped, expiring)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
