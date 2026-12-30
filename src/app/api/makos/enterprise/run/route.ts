// POST /api/makos/enterprise/run — the orchestrator entrypoint.
// body: { actorCode, sourceCaseId, kind?: 'audit'|'explain', note? }
// The audit runs synchronously (deterministic, no hosted model needed).
import { NextResponse } from 'next/server';
import { runAudit } from '@/lib/makos/enterprise/orchestrator';
import { ensureEnterpriseBooted } from '@/lib/makos/enterprise/seed';
import { personaByCode } from '@/lib/makos/enterprise/types';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    await ensureEnterpriseBooted();
    const body = await req.json();
    const actorCode = String(body.actorCode ?? '');
    const sourceCaseId = String(body.sourceCaseId ?? '');
    const kind = body.kind === 'explain' ? 'explain' : 'audit';
    if (!personaByCode(actorCode)) {
      return NextResponse.json({ ok: false, error: { code: 'ACTOR_UNKNOWN', message: 'Unknown acting employee' } }, { status: 400 });
    }
    if (!sourceCaseId) {
      return NextResponse.json({ ok: false, error: { code: 'MISSING_CASE', message: 'sourceCaseId is required' } }, { status: 400 });
    }
    const result = await runAudit({ actorCode, sourceCaseId, kind, note: body.note });
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    const err = e as Error & { httpStatus?: number };
    const known = ['ACTOR_UNKNOWN', 'FORBIDDEN', 'SOURCE_CASE_NOT_FOUND', 'NO_EVENTS'];
    const code = known.includes(err.message.split(':')[0]) ? err.message.split(':')[0] : 'RUN_FAILED';
    return NextResponse.json({ ok: false, error: { code, message: err.message } }, { status: err.httpStatus ?? 500 });
  }
}
