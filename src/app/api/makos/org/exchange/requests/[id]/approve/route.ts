/**
 * Organization Core API - approve an exchange request (Data Exchange Broker).
 * POST → issues the scoped, expiring grant + masked data package
 */
import { approveExchangeRequest } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      mode?: string; scope?: { resourceType: string; resourceKey: string; fields?: string[]; masking?: string[] };
      packageContent?: Record<string, unknown>; expiresAt?: string; note?: string;
    };
    const modes = ['information_response', 'document_sharing', 'temporary_data_access', 'controlled_task_execution'];
    if (!body.mode || !modes.includes(body.mode) || !body.scope || !body.packageContent || !body.expiresAt) {
      return Response.json({ ok: false, error: 'Fields "mode", "scope", "packageContent", "expiresAt" are required' }, { status: 400 });
    }
    const grant = await approveExchangeRequest(acting.companyId, acting.employeeId, id, {
      mode: body.mode as never,
      scope: body.scope,
      packageContent: body.packageContent,
      expiresAt: body.expiresAt,
      note: body.note,
    });
    return Response.json({ ok: true, data: { ...grant, packageJson: undefined } });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
