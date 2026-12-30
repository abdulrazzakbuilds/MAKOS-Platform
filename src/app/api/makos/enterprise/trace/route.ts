// GET /api/makos/enterprise/trace - AgentOps surface: orchestrator runs,
// CCL entries with dependency manifests, and the tamper-evident audit chain
// (with live integrity verification).
//   ?caseCode=CASE-2019-0001  → scoped to one case
import { NextResponse } from 'next/server';
import { db, parseJson, verifyAuditChain } from '@/lib/makos/enterprise/db';
import { ensureEnterpriseBooted } from '@/lib/makos/enterprise/seed';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await ensureEnterpriseBooted();
    const caseCode = new URL(req.url).searchParams.get('caseCode');
    const [runs, , chain, myTasks, approvals] = await Promise.all([
      caseCode
        ? db.entOrchestratorRun.findMany({ where: { caseCode }, orderBy: { startedAt: 'desc' } })
        : db.entOrchestratorRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 }),
      Promise.resolve([]),
      verifyAuditChain(),
      db.entTask.findMany({ orderBy: { createdAt: 'desc' }, take: 60 }),
      db.entApprovalRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }),
    ]);
    // CCL entries are keyed by source case id - resolve via the case
    const cclEntries = caseCode
      ? await (async () => {
          const entCase = await db.entCase.findUnique({ where: { caseCode } });
          if (!entCase) return [];
          return db.entCclEntry.findMany({ where: { caseCode: entCase.sourceCaseId }, orderBy: { subtaskKey: 'asc' } });
        })()
      : await db.entCclEntry.findMany({ orderBy: { createdAt: 'desc' }, take: 40 });

    return NextResponse.json({
      ok: true,
      runs: runs.map((r) => ({
        id: r.id, caseCode: r.caseCode, requestText: r.requestText, requestKind: r.requestKind,
        status: r.status, actorCode: r.actorCode, latencyMs: r.latencyMs, startedAt: r.startedAt,
        reusedFromRun: r.reusedFromRun, engineVersion: r.engineVersion,
        steps: parseJson<unknown[]>(r.stepsJson, []),
        ccl: parseJson<unknown[]>(r.cclJson, []),
        plan: parseJson<unknown[]>(r.planJson, []),
        result: parseJson<Record<string, unknown>>(r.resultJson, {}),
      })),
      ccl: cclEntries.map((c) => ({
        ...c,
        dependencies: parseJson<Record<string, unknown>>(c.dependenciesJson, {}),
      })),
      chain: { ok: chain.ok, length: chain.length, root: chain.root, firstBad: chain.firstBad, checkedAt: chain.checkedAt },
      audit: (await db.entAuditEvent.findMany({ orderBy: { seq: 'desc' }, take: 50 })).map((a) => ({
        seq: a.seq, eventType: a.eventType, actorType: a.actorType, actorCode: a.actorCode,
        payload: parseJson<Record<string, unknown>>(a.payloadJson, {}), hash: a.hash.slice(0, 12),
        prevHash: a.prevHash.slice(0, 12), createdAt: a.createdAt, originType: a.originType,
      })),
      tasks: myTasks,
      approvals,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: { code: 'TRACE_FAILED', message: (e as Error).message } }, { status: 500 });
  }
}
