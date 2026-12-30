/**
 * Organization Core API - update / delete a policy rule.
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
