/**
 * Organization Core API — discover provider schema (tables/collections/keys).
 */
import { discoverSchema } from '@/lib/makos/org/providers';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const result = await discoverSchema(acting.companyId, acting.employeeId, id);
    return Response.json({ ok: true, data: result });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
