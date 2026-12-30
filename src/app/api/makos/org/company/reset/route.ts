/**
 * Organization Core API - fresh setup reset (v0.17).
 * POST → tear the organization down and re-register the company with
 *         the wizard's input. Only the provisioning wizard calls this.
 */
import { ensureOrgBoot, resetOrganization, getCompanyState } from '@/lib/makos/org/org-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string; legalName?: string; industry?: string;
      licenseKey?: string; licenseTier?: string; licenseSeats?: number;
    };
    if (!body.name || !String(body.name).trim()) {
      return Response.json({ ok: false, error: 'Field "name" is required' }, { status: 400 });
    }
    await ensureOrgBoot();
    const company = await resetOrganization({
      name: String(body.name),
      legalName: body.legalName ? String(body.legalName) : undefined,
      industry: body.industry ? String(body.industry) : undefined,
      licenseKey: body.licenseKey ? String(body.licenseKey) : undefined,
      licenseTier: body.licenseTier ? String(body.licenseTier) : undefined,
      licenseSeats: body.licenseSeats ? Number(body.licenseSeats) : undefined,
    });
    const state = await getCompanyState(company.id);
    return Response.json({ ok: true, data: state });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
