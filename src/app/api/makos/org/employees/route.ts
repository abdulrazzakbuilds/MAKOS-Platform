/**
 * Organization Core API - employees.
 * GET  → list employees
 * POST → create an employee (role, department, classification ceiling)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot, createEmployee } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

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
