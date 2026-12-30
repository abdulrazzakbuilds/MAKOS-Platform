/**
 * Organization Core API - update / offboard an employee.
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
