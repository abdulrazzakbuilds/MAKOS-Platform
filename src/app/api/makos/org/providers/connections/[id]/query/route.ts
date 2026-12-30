/**
 * Organization Core API - run a read-only provider query (policy-gated).
 */
import { runProviderQuery } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { statement?: string; limit?: number };
    if (!body.statement?.trim()) return Response.json({ ok: false, error: 'Field "statement" is required' }, { status: 400 });
    const rows = await runProviderQuery(acting.companyId, acting.employeeId, id, String(body.statement), body.limit ?? 100);
    return Response.json({ ok: true, data: rows });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
