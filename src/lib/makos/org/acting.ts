/**
 * MAKOS Organization Core — acting subject resolution for API routes.
 *
 * The SPA sends the selected acting employee via the `x-makos-employee`
 * header (the Organization app has an "acting as" switcher). When absent,
 * requests run as the company administrator (first company_owner/admin) —
 * the interactive single-tenant default. Every org API call therefore flows
 * through the REAL policy engine with a REAL subject: no bypass path.
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from './org-service';

export interface ActingSubject {
  companyId: string;
  employeeId: string;
  employee: { id: string; fullName: string; roleKey: string; departmentId: string | null; email: string };
}

export async function getActingEmployee(req?: Request): Promise<ActingSubject> {
  const { companyId } = await ensureOrgBoot();
  const headerId = req?.headers?.get?.('x-makos-employee') ?? null;
  if (headerId) {
    const emp = await db.orgEmployee.findFirst({ where: { id: headerId, companyId } });
    if (emp) {
      return {
        companyId,
        employeeId: emp.id,
        employee: { id: emp.id, fullName: emp.fullName, roleKey: emp.roleKey, departmentId: emp.departmentId, email: emp.email },
      };
    }
  }
  const admin =
    (await db.orgEmployee.findFirst({
      where: { companyId, roleKey: { in: ['company_owner', 'company_admin'] }, status: 'active' },
      orderBy: { createdAt: 'asc' },
    })) ??
    (await db.orgEmployee.findFirst({ where: { companyId, status: 'active' }, orderBy: { createdAt: 'asc' } }));
  if (!admin) throw new Error('No active employee in this company — complete onboarding first.');
  return {
    companyId,
    employeeId: admin.id,
    employee: { id: admin.id, fullName: admin.fullName, roleKey: admin.roleKey, departmentId: admin.departmentId, email: admin.email },
  };
}

export function authzError(e: unknown): Response | null {
  const err = e as Error & { statusCode?: number };
  if (err?.statusCode === 403 || err?.message?.startsWith('AUTHZ_DENIED') || err?.message?.startsWith('DELEGATION_DENIED')) {
    return Response.json({ ok: false, error: err.message }, { status: 403 });
  }
  return null;
}
