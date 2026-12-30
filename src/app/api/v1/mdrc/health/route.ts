/**
 * MDRC health — subsystem overview: domains, knowledge counts, rules, methods,
 * capabilities, recent tasks, provider status (PRD §17.1 GET /api/v1/mdrc/health).
 */
import { db } from '@/lib/db';
import { kevLocal } from '@/lib/makos/mdrc/decisions/kev';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  const [
    domains, factCount, evidenceCount, ruleCount, methodCount, capabilityCount,
    taskCount, recentTasks, executionCount, traceCount, decisionCount, verificationCount,
  ] = await Promise.all([
    db.mdrcDomain.findMany({ orderBy: { updatedAt: 'desc' } }),
    db.mdrcFact.count(),
    db.mdrcEvidence.count(),
    db.mdrcRule.count({ where: { status: 'active' } }),
    db.mdrcTaskMethod.count({ where: { status: 'active' } }),
    db.mdrcCapability.count({ where: { enabled: true } }),
    db.mdrcTask.count(),
    db.mdrcTask.findMany({ orderBy: { updatedAt: 'desc' }, take: 10 }),
    db.mdrcExecution.count(),
    db.mdrcTraceEvent.count(),
    db.mdrcDecisionRequest.count(),
    db.mdrcVerification.count(),
  ]);
  const kevAvailable = await kevLocal.available();
  return Response.json({
    ok: true,
    data: {
      subsystem: 'MAKOS Decision & Reasoning Core',
      version: '1.0.0',
      status: 'operational',
      domains: domains.map((d) => ({
        key: d.key,
        label: d.label,
        status: d.status,
        knowledgeVersion: `${d.key}-kb:${d.version}`,
      })),
      counts: { facts: factCount, evidence: evidenceCount, activeRules: ruleCount, methods: methodCount, capabilities: capabilityCount, tasks: taskCount, executions: executionCount, traces: traceCount, decisions: decisionCount, verifications: verificationCount },
      recentTasks: recentTasks.map((t) => ({ id: t.id, title: t.title, status: t.status, goal: t.goalPredicate })),
      decisionProvider: { id: 'kev-local', available: kevAvailable, fallback: 'deterministic-fallback' },
      deterministicCore: 'independent' as const,
    },
  });
}
