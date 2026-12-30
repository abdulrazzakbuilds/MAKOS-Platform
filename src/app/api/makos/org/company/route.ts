/**
 * Organization Core API - company state & registration.
 * GET  → company state (counts, onboarding, recent setup events)
 * POST → register / update the company profile (first call = registration)
 */
import { ensureOrgBoot, getCompanyState, registerCompany } from '@/lib/makos/org/org-service';
import { authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const { companyId } = await ensureOrgBoot();
    const state = await getCompanyState(companyId);
    return Response.json({ ok: true, data: state });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { name?: string; legalName?: string; industry?: string; licenseKey?: string; licenseSeats?: number };
    if (!body.name || !String(body.name).trim()) return Response.json({ ok: false, error: 'Field "name" is required' }, { status: 400 });
    await ensureOrgBoot();
    const company = await registerCompany({
      name: String(body.name),
      legalName: body.legalName ? String(body.legalName) : undefined,
      industry: body.industry ? String(body.industry) : undefined,
      licenseKey: body.licenseKey ? String(body.licenseKey) : undefined,
      licenseSeats: body.licenseSeats ? Number(body.licenseSeats) : undefined,
    });
    const state = await getCompanyState(company.id);
    return Response.json({ ok: true, data: state });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
