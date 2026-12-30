/**
 * Organization Core API - preview rows of one asset (table/collection/keys).
 */
import { previewAsset } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { asset?: string; limit?: number };
    if (!body.asset) return Response.json({ ok: false, error: 'Field "asset" is required' }, { status: 400 });
    const rows = await previewAsset(acting.companyId, acting.employeeId, id, String(body.asset), body.limit ?? 25);
    return Response.json({ ok: true, data: rows });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
