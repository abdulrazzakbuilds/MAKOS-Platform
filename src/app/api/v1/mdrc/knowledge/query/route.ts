/** MDRC knowledge query — POST typed fact queries (temporal, status filters). */
import { queryFacts, listContradictions } from '@/lib/makos/mdrc/facts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      domainKey?: string;
      subject?: string;
      predicate?: string;
      includeDerived?: boolean;
      contradictions?: boolean;
    };
    if (body.contradictions) {
      const conflicts = await listContradictions(body.domainKey ?? 'procurement');
      return Response.json({ ok: true, data: { contradictions: conflicts } });
    }
    const facts = await queryFacts({
      domainKey: body.domainKey ?? 'procurement',
      subject: body.subject,
      predicate: body.predicate,
      includeDerived: body.includeDerived ?? true,
      limit: 300,
    });
    return Response.json({ ok: true, data: { facts } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'query failed' },
      { status: 400 },
    );
  }
}
