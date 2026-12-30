/**
 * Organization Core API — assign a department manager.
 * POST → set manager (must already belong to the department)
 */
import { db } from '@/lib/db';
import { setDepartmentManager } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
