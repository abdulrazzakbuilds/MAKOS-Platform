/**
 * Organization Core API — update / archive a department.
 */
import { db } from '@/lib/db';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
