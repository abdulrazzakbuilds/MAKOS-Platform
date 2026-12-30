/**
 * Organization Core API — policy decision log (audit trail).
 * GET → recent decisions
 */
import { db } from '@/lib/db';
import { ensureOrgBoot } from '@/lib/makos/org/org-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { companyId } = await ensureOrgBoot();
  const sp = new URL(request.url).searchParams;
  const limit = Math.min(Number(sp.get('limit') ?? 100), 500);
  const employeeId = sp.get('employeeId') ?? undefined;
  const decisions = await db.orgPolicyDecision.findMany({
    where: { companyId, ...(employeeId ? { employeeId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  return Response.json({ ok: true, data: decisions });
}
