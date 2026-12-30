// GET /api/makos/enterprise/case?code=CASE-2019-0001 — the Case Workspace
// bundle: case, item, source events, overlays, rule results + proofs, tasks,
// case-channel messages, approval + action state, CCL entries.
import { NextResponse } from 'next/server';
import { db, parseJson } from '@/lib/makos/enterprise/db';
import { ensureEnterpriseBooted } from '@/lib/makos/enterprise/seed';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await ensureEnterpriseBooted();
    const code = new URL(req.url).searchParams.get('code');
    if (!code) return NextResponse.json({ ok: false, error: { code: 'MISSING_CODE' } }, { status: 400 });
    const entCase = await db.entCase.findUnique({ where: { caseCode: code } });
    if (!entCase) return NextResponse.json({ ok: false, error: { code: 'CASE_NOT_FOUND' } }, { status: 404 });

    const [item, events, overlays, rules, tasks, taskEvents, runs, approvals, actions, ccl, audit] = await Promise.all([
      db.entPurchaseItem.findUnique({ where: { caseId: entCase.sourceCaseId } }),
      db.entBpiEvent.findMany({ where: { caseId: entCase.sourceCaseId }, orderBy: [{ eventTime: 'asc' }, { seq: 'asc' }] }),
      db.entScenarioOverlay.findMany({ where: { caseId: entCase.sourceCaseId }, orderBy: { scenarioVersion: 'asc' } }),
      db.entRuleResult.findMany({ where: { caseCode: code }, orderBy: { ruleId: 'asc' } }),
      db.entTask.findMany({ where: { caseCode: code }, orderBy: { createdAt: 'asc' } }),
      db.entTaskEvent.findMany({ orderBy: { createdAt: 'asc' } }),
      db.entOrchestratorRun.findMany({ where: { caseCode: code }, orderBy: { startedAt: 'desc' }, take: 12 }),
      db.entApprovalRequest.findMany({ where: { caseCode: code }, orderBy: { createdAt: 'desc' } }),
      db.entSandboxAction.findMany({ where: { caseCode: code }, orderBy: { createdAt: 'desc' } }),
      db.entCclEntry.findMany({ where: { caseCode: entCase.sourceCaseId } }),
      db.entAuditEvent.findMany({ orderBy: { seq: 'desc' }, take: 60 }),
    ]);

    const caseChannel = await db.entChannel.findFirst({ where: { linkedCaseId: code } });
    const messages = caseChannel
      ? await db.entMessage.findMany({ where: { channelId: caseChannel.id }, orderBy: { createdAt: 'asc' } })
      : [];

    return NextResponse.json({
      ok: true,
      case: {
        ...entCase,
        sandbox: parseJson<Record<string, unknown>>(entCase.sandboxJson, {}),
      },
      item: item
        ? { ...item, flags: parseJson<Record<string, string>>(item.flagsJson, {}), analysis: parseJson<Record<string, unknown>>(item.analysisJson, {}) }
        : null,
      events,
      overlays,
      rules: rules.map((r) => ({
        ruleId: r.ruleId, ruleVersion: r.ruleVersion, status: r.status, severity: r.severity,
        factsUsed: parseJson<string[]>(r.factsJson, []), evidenceRefs: parseJson<string[]>(r.evidenceJson, []),
        proofId: r.proofId, proof: parseJson<unknown[]>(r.proofJson, []), explanation: r.explanation,
        limitations: parseJson<string[]>(r.limitations, []),
      })),
      tasks: tasks.map((t) => ({ ...t, evidence: parseJson<unknown[]>(t.evidenceJson, []), history: taskEvents.filter((te) => te.taskId === t.id) })),
      channel: caseChannel ? { name: caseChannel.name } : null,
      messages: messages.map((m) => ({ ...m, meta: parseJson<Record<string, unknown>>(m.metaJson, {}) })),
      runs: runs.map((r) => ({
        id: r.id, requestText: r.requestText, requestKind: r.requestKind, status: r.status,
        actorCode: r.actorCode, latencyMs: r.latencyMs, startedAt: r.startedAt, reusedFromRun: r.reusedFromRun,
        steps: parseJson<unknown[]>(r.stepsJson, []), ccl: parseJson<unknown[]>(r.cclJson, []),
        plan: parseJson<unknown[]>(r.planJson, []), engineVersion: r.engineVersion,
      })),
      approvals: approvals.map((a) => ({ ...a, evidenceRefs: parseJson<string[]>(a.evidenceRefs, []), delegationCheck: parseJson<Record<string, unknown>>(a.delegationCheckJson, {}) })),
      actions: actions.map((a) => ({
        ...a,
        payload: parseJson<Record<string, unknown>>(a.payloadJson, {}),
        before: parseJson<Record<string, unknown>>(a.beforeStateJson, {}),
        after: parseJson<Record<string, unknown>>(a.afterStateJson, {}),
        verification: parseJson<Record<string, unknown>>(a.verificationJson, {}),
      })),
      ccl: ccl.map((c) => ({ ...c, dependencies: parseJson<Record<string, unknown>>(c.dependenciesJson, {}) })),
      audit: audit.slice(0, 40),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: { code: 'CASE_FAILED', message: (e as Error).message } }, { status: 500 });
  }
}
