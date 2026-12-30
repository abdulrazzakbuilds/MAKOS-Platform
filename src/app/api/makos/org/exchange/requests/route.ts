/**
 * Organization Core API — create a cross-department request.
 * POST → policy-gated (org.exchange.request)
 */
import { createExchangeRequest, EXCHANGE_TYPES } from '@/lib/makos/org/exchange';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      fromDepartmentId?: string; toDepartmentId?: string; requestType?: string; title?: string;
      purpose?: string; payload?: Record<string, unknown>;
      requestedResources?: Array<{ resource_type: string; scope?: Record<string, unknown> }>;
      requestedFields?: string[]; classificationCeiling?: string; requiredBy?: string | null; priority?: string;
    };
    if (!body.fromDepartmentId || !body.toDepartmentId || !body.title?.trim()) {
      return Response.json({ ok: false, error: 'Fields "fromDepartmentId", "toDepartmentId", "title" are required' }, { status: 400 });
    }
    if (!EXCHANGE_TYPES.includes(String(body.requestType) as never)) {
      return Response.json({ ok: false, error: `requestType must be one of ${EXCHANGE_TYPES.join(', ')}` }, { status: 400 });
    }
    const created = await createExchangeRequest(acting.companyId, acting.employeeId, {
      fromDepartmentId: String(body.fromDepartmentId),
      toDepartmentId: String(body.toDepartmentId),
      requestType: String(body.requestType) as never,
      title: String(body.title),
      purpose: body.purpose,
      payload: body.payload,
      requestedResources: body.requestedResources,
      requestedFields: body.requestedFields,
      classificationCeiling: body.classificationCeiling,
      requiredBy: body.requiredBy,
      priority: body.priority,
    });
    return Response.json({ ok: true, data: created });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
