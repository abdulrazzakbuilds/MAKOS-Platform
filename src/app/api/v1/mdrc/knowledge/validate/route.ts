/** MDRC knowledge validate — POST validates a domain definition before
 *  activation (PRD §2.3.2 — definitions validated before they go live). */
import { validateDomain, registerDomain, type DomainDefinition } from '@/lib/makos/mdrc/ontology';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { domain?: DomainDefinition; activate?: boolean };
    if (!body.domain) {
      return Response.json({ ok: false, error: 'domain definition required' }, { status: 400 });
    }
    const report = validateDomain(body.domain);
    if (!report.valid || body.activate !== true) {
      return Response.json({ ok: true, data: { validation: report, activated: false } });
    }
    const handle = await registerDomain(body.domain, { activate: true });
    return Response.json({ ok: true, data: { validation: report, activated: true, domain: handle } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'validation failed' },
      { status: 400 },
    );
  }
}
