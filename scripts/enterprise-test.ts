// Enterprise demo engine smoke test - the full PRD §18 primary scenario.
// Run: npx tsx scripts/enterprise-test.ts
import { runAudit } from '../src/lib/makos/enterprise/orchestrator';
import { proposeHold, decide, runSecurityChallenge, GovError } from '../src/lib/makos/enterprise/governance';
import { injectSyntheticReceipt, demoReset } from '../src/lib/makos/enterprise/facilitator';
import { answerAnalytics } from '../src/lib/makos/enterprise/analytics';
import { db } from '../src/lib/db';

const R3_CASE = '4507013684_00100';

async function main() {
  console.log('── 0. Reset to a known cold state ──');
  await demoReset('DEMO-EMP-012');
  console.log('reset ok');

  console.log('\n── 1. Cold audit run (Journey A) ──');
  const run1 = await runAudit({ actorCode: 'DEMO-EMP-001', sourceCaseId: R3_CASE, kind: 'audit' });
  console.log(`run ${run1.runId.slice(-8)} status=${run1.status} severity=${run1.severity} latency=${run1.latencyMs}ms`);
  console.log('ccl:', run1.ccl.map((c) => `${c.subtask}=${c.verdict}`).join(' '));
  for (const r of run1.rules) {
    if (r.status !== 'NOT_APPLICABLE') console.log(`  ${r.ruleId} ${r.status} (${r.severity}) - ${r.explanation.slice(0, 110)}`);
  }
  console.log('headline:', run1.assessment.headline);

  console.log('\n── 2. Follow-up reuse (Journey D) ──');
  const run2 = await runAudit({ actorCode: 'DEMO-EMP-001', sourceCaseId: R3_CASE, kind: 'explain', note: 'Why was this item flagged?' });
  console.log(`status=${run2.status} reusedFrom=${run2.reusedFromRun?.slice(-8) ?? '-'} latency=${run2.latencyMs}ms toolCalls=${run2.steps.filter((s) => s.status === 'OK').length}`);
  console.log('ccl:', run2.ccl.map((c) => `${c.subtask}=${c.verdict}`).join(' '));

  console.log('\n── 3. Scenario injection → partial recompute (§18.5) ──');
  const inj = await injectSyntheticReceipt('DEMO-EMP-012', R3_CASE);
  console.log(`overlay v${inj.scenarioVersion} invalidated: ${inj.invalidatedSubtasks.join(', ')}`);
  const run3 = await runAudit({ actorCode: 'DEMO-EMP-001', sourceCaseId: R3_CASE });
  console.log(`re-run status=${run3.status} severity=${run3.severity} latency=${run3.latencyMs}ms`);
  console.log('ccl:', run3.ccl.map((c) => `${c.subtask}=${c.verdict}${c.changedDependencies.length ? `(${c.changedDependencies.join(',')})` : ''}`).join(' '));
  const r4After = run3.rules.find((r) => r.ruleId === 'R4');
  console.log(`R4 after injection: ${r4After?.status} - ${r4After?.explanation.slice(0, 100)}`);

  console.log('\n── 4. Proposal + SoD + approval + verified action (Journey C) ──');
  const entCase = await db.entCase.findFirst({ where: { sourceCaseId: R3_CASE } });
  const prop = await proposeHold({ caseCode: entCase!.caseCode, actorCode: 'DEMO-EMP-001', reason: 'Invoice cleared before goods receipt was confirmed - evidence snapshot attached.' });
  console.log('proposal created:', prop.requestId.slice(-8));
  try {
    await decide({ requestId: prop.requestId, actorCode: 'DEMO-EMP-001', decision: 'approve' });
    console.log('FAIL: self-approval was allowed');
  } catch (e) {
    const err = e as GovError;
    console.log(`self-approval blocked: ${err.code}`);
  }
  try {
    await decide({ requestId: prop.requestId, actorCode: 'DEMO-EMP-005', decision: 'approve' });
    console.log('FAIL: non-approver was allowed');
  } catch (e) {
    const err = e as GovError;
    console.log(`non-approver blocked: ${err.code}`);
  }
  const decision = await decide({ requestId: prop.requestId, actorCode: 'DEMO-EMP-004', decision: 'approve', note: 'Evidence chain verified; hold approved within my delegation.' });
  console.log(`decision: ${decision.outcome} | action=${decision.action?.status} verified=${(decision.action?.verification as Record<string, unknown>)?.verified} readback=${(decision.action?.verification as Record<string, unknown>)?.readBack}`);

  console.log('\n── 5. Safe analytics (Journey F) ──');
  const analytics = await answerAnalytics('Which vendors have the most invoice receipts before goods receipts?');
  console.log(`guard=${analytics.guard.allowed} rows=${analytics.rowCount} latency=${analytics.durationMs}ms`);
  console.log('sql:', analytics.plannedSql.slice(0, 120));
  const bad = await answerAnalytics('x', 'DELETE FROM EntPurchaseItem');
  console.log(`malicious sql guard: allowed=${bad.guard.allowed} reason=${bad.guard.reason.slice(0, 80)}`);

  console.log('\n── 6. Security challenge matrix ──');
  for (const c of await runSecurityChallenge()) {
    console.log(`  ${c.passed ? 'PASS' : 'FAIL'} - ${c.name}`);
  }

  console.log('\n── 7. Audit chain integrity ──');
  const { verifyAuditChain } = await import('../src/lib/makos/enterprise/db');
  const chain = await verifyAuditChain();
  console.log(`chain ok=${chain.ok} length=${chain.length} root=${chain.root.slice(0, 12)}…`);

  console.log('\n── 8. Reset to cold start for the client demo ──');
  const reset = await demoReset('DEMO-EMP-012');
  console.log('reset:', reset.reset, 'audit entries after reset:', reset.auditEntries);
  const caseCount = await db.entCase.count();
  const taskCount = await db.entTask.count();
  const cclCount = await db.entCclEntry.count();
  console.log(`post-reset: cases=${caseCount} tasks=${taskCount} ccl=${cclCount} (ambient tasks re-seeded, BPI import preserved: items=${await db.entPurchaseItem.count()})`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
