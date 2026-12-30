/**
 * Organization Core API — review an exchange request (receiving side).
 * POST → received | assigned | needs_clarification | rejected | in_progress
 */
import { reviewExchangeRequest } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as { status?: string; note?: string };
    const valid = ['received', 'assigned', 'needs_clarification', 'rejected', 'in_progress'];
    if (!body.status || !valid.includes(body.status)) {
      return Response.json({ ok: false, error: `status must be one of ${valid.join(', ')}` }, { status: 400 });
    }
    const updated = await reviewExchangeRequest(acting.companyId, acting.employeeId, id, {
      status: body.status as never,
      note: body.note,
    });
    return Response.json({ ok: true, data: updated });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
