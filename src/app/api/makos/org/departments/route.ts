/**
 * Organization Core API - departments.
 * GET  → org tree (departments + teams + employees + totals)
 * POST → create a department
 */
import { ensureOrgBoot, createDepartment, getOrgTree } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
