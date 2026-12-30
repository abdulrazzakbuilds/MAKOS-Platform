/**
 * Organization Core API — revoke an exchange grant.
 * POST → issuing department or company admin only
 */
import { revokeGrant } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    await revokeGrant(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
