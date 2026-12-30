/**
 * Organization Core API - onboarding wizard state machine.
 * POST → advance onboarding step (company|org|access|providers|policies|validation|complete)
 */
import { db } from '@/lib/db';
import { ensureOrgBoot, advanceOnboarding, getCompanyState, ONBOARDING_STEPS } from '@/lib/makos/org/org-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { step?: string };
    const step = String(body.step ?? '');
    if (!ONBOARDING_STEPS.some((s) => s.key === step)) {
      return Response.json({ ok: false, error: `Unknown step "${step}". Valid: ${ONBOARDING_STEPS.map((s) => s.key).join(', ')}` }, { status: 400 });
    }
    const { companyId } = await ensureOrgBoot();
    await advanceOnboarding(companyId, step as never);
    return Response.json({ ok: true, data: await getCompanyState(companyId) });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function GET() {
  const { companyId } = await ensureOrgBoot();
  const events = await db.orgSetupEvent.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 50 });
  return Response.json({ ok: true, data: events });
}
