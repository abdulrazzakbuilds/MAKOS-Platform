/**
 * Organization Core API — delegated agent credentials.
 * GET  → list delegations
 * POST → issue a delegation (policy-gated: agent.delegate)
 */
import { issueDelegation, listDelegations } from '@/lib/makos/org/delegation';
import { getActingEmployee, authzError } from '@/lib/makos/org/acting';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const acting = await getActingEmployee(request);
  const mine = new URL(request.url).searchParams.get('mine') === '1';
  const data = await listDelegations(acting.companyId, mine ? acting.employeeId : undefined);
  return Response.json({ ok: true, data });
}

export async function POST(request: Request) {
  try {
    const acting = await getActingEmployee(request);
    const body = (await request.json()) as {
      agentName?: string; taskRef?: string; allowedTools?: string[]; allowedActions?: string[];
      resourceScopes?: Array<{ type: string; key: string }>; classificationCeiling?: string;
      ttlMinutes?: number; maxRuntimeSec?: number;
    };
    if (!body.agentName?.trim()) return Response.json({ ok: false, error: 'Field "agentName" is required' }, { status: 400 });
    if (!body.allowedActions?.length && !body.allowedTools?.length) {
      return Response.json({ ok: false, error: 'Declare at least one allowed tool or action — no blank cheques' }, { status: 400 });
    }
    const cred = await issueDelegation({
      companyId: acting.companyId,
      employeeId: acting.employeeId,
      agentName: String(body.agentName),
      taskRef: body.taskRef,
      allowedTools: body.allowedTools ?? [],
      allowedActions: body.allowedActions ?? [],
      resourceScopes: body.resourceScopes ?? [{ type: '*', key: '*' }],
      classificationCeiling: body.classificationCeiling,
      ttlMinutes: body.ttlMinutes,
      maxRuntimeSec: body.maxRuntimeSec,
    });
    return Response.json({ ok: true, data: cred });
  } catch (e) {
    return authzError(e) ?? Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
