/**
 * Organization Core API - manage a provider connection.
 * DELETE → remove (policy-gated) · PATCH → update metadata
 */
import { db } from '@/lib/db';
import { deleteConnection } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
