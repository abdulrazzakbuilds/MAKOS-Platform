/**
 * MDRC bootstrap - POST seeds/refreshes the V1 domain (ontology, entities,
 * facts, rules bench-gated, methods, capabilities, policies). Idempotent.
 */
import { bootstrapMdrc } from '@/lib/makos/mdrc/bootstrap';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    let force = false;
    try {
      const body = (await request.json()) as { force?: boolean };
      force = body.force === true;
    } catch {
      /* empty body allowed */
    }
    const result = await bootstrapMdrc({ force });
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'MDRC bootstrap failed' },
      { status: 500 },
    );
  }
}
