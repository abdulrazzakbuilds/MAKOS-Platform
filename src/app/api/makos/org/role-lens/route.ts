/**
 * Organization Core API - Workspace Lens (v0.16).
 * GET ?employeeId=... → what THIS person sees: surface entitlements,
 * data products with field-level visibility, live grants, delegations,
 * notifications and capability summary. Computed by the real engines.
 */
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';
import { computeLens } from '@/lib/makos/org/lens';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const wanted = new URL(request.url).searchParams.get('employeeId');
    // The acting person may view their own lens; a company admin/owner may
    // view anyone's (support/inspection use-case, audited by engine reads).
    let targetId = acting.employeeId;
    if (wanted && wanted !== acting.employeeId) {
      if (acting.employee.roleKey !== 'company_admin' && acting.employee.roleKey !== 'company_owner') {
        return Response.json({ ok: false, error: 'You may only view your own workspace lens.' }, { status: 403 });
      }
      targetId = wanted;
    }
    const lens = await computeLens(acting.companyId, targetId);
    return Response.json({ ok: true, data: lens });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
