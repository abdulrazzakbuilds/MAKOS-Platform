/**
 * Organization Core API — Department Exchange request list.
 * GET → list requests (filters: departmentId, status)
 */
import { ensureOrgBoot } from '@/lib/makos/org/org-service';
import { listExchangeRequests } from '@/lib/makos/org/exchange';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const sp = new URL(request.url).searchParams;
  const requests = await listExchangeRequests(companyId, {
    departmentId: sp.get('departmentId') ?? undefined,
    status: sp.get('status') ?? undefined,
  });
  return Response.json({ ok: true, data: requests });
}
