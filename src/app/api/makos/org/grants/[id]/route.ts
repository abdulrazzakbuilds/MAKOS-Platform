/**
 * Organization Core API - revoke a resource grant.
 * DELETE → revoke (soft: sets revokedAt)
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
