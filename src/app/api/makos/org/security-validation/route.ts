/**
 * Organization Core API — run the security validation suite.
 * POST → executes the negative-test boundary matrix and returns the report.
 */
import { runSecurityValidation } from '@/lib/makos/org/security-validation';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { authorize } from '@/lib/makos/org/policy-engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    await authorize({
      companyId: acting.companyId, employeeId: acting.employeeId,
      action: 'system.health.read', resourceType: 'runtime', classification: 'public',
    });
    const report = await runSecurityValidation(acting.companyId);
    return Response.json({ ok: true, data: report });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
