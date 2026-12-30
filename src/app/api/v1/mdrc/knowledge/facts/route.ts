/**
 * MDRC knowledge facts - POST asserts a typed fact (ontology-validated,
 * conflict-detecting); GET lists facts per domain with filters.
 */
import { db } from '@/lib/db';
import { assertFact, queryFacts } from '@/lib/makos/mdrc/facts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      domainKey?: string;
      subject?: string;
      predicate?: string;
      value?: string;
      datatype?: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum';
      unit?: string;
      sourceType?: 'USER' | 'SUPER_RAG' | 'DATA_ENGINE' | 'RULE' | 'SYSTEM';
      validFrom?: string;
      validTo?: string;
    };
    if (!body.subject || !body.predicate || body.value === undefined) {
      return Response.json({ ok: false, error: 'subject, predicate and value are required' }, { status: 400 });
    }
    const result = await assertFact({
      domainKey: body.domainKey ?? 'procurement',
      subject: body.subject,
      predicate: body.predicate,
      object: { datatype: body.datatype ?? 'string', value: String(body.value), ...(body.unit ? { unit: body.unit } : {}) },
      sourceType: body.sourceType ?? 'USER',
      validTime: { from: body.validFrom ?? null, to: body.validTo ?? null },
    });
    return Response.json({ ok: true, data: result }, { status: 201 });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'assertion failed' },
      { status: 400 },
    );
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const domainKey = url.searchParams.get('domain') ?? 'procurement';
  const subject = url.searchParams.get('subject') ?? undefined;
  const predicate = url.searchParams.get('predicate') ?? undefined;
  const facts = await queryFacts({ domainKey, subject, predicate, limit: 200 });
  return Response.json({ ok: true, data: facts });
}
