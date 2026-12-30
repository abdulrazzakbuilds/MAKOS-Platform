/** MDRC contradiction resolve — POST approves one side of a contradiction
 *  (operator decision; the other claims are superseded, never dropped). */
import { db } from '@/lib/db';
import { resolveContradiction, listContradictions } from '@/lib/makos/mdrc/facts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const domainKey = url.searchParams.get('domain') ?? 'procurement';
  return Response.json({ ok: true, data: await listContradictions(domainKey) });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { keepFactId?: string; domainKey?: string };
    if (!body.keepFactId) {
      return Response.json({ ok: false, error: 'keepFactId required' }, { status: 400 });
    }
    const fact = await db.mdrcFact.findUnique({ where: { id: body.keepFactId } });
    if (!fact) return Response.json({ ok: false, error: 'fact not found' }, { status: 404 });
    const result = await resolveContradiction(body.domainKey ?? 'procurement', body.keepFactId);
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'resolution failed' },
      { status: 400 },
    );
  }
}
