// ═══════════════════════════════════════════════════════════════════════════
// enterprise/orchestrator.ts — the MAKOS Orchestrator for the procurement
// audit workload: builds a typed plan, consults the CCL before delegating,
// runs the Database and Knowledge agents, evaluates the KRN rules, assembles
// the evidence-linked assessment and creates the case workspace (channel,
// tasks, notifications). Agents never call each other — only the
// orchestrator delegates (PRD §8.1, §12.1).
// ═══════════════════════════════════════════════════════════════════════════

import { db, appendAudit, parseJson, eventsFingerprint } from './db';
import { canonicalRequestKey, checkPlan, storeSubtask, countReuse, SUBTASKS, CclCheck } from './ccl';
import { evaluateRules, CaseFacts, KRN_RULE_SET_VERSION, severityMax, RuleResultOut } from './krn';
import { ensureCaseChannel, postMessage, createTask } from './comms';
import { personaByCode, PERSONAS } from './types';

export interface RunStep {
  key: string;
  agent: string;
  agentVersion: string;
  title: string;
  status: 'REUSED' | 'OK' | 'FAILED';
  latencyMs: number;
  detail: Record<string, unknown>;
}

export interface AuditRunResult {
  runId: string;
  caseCode: string;
  sourceCaseId: string;
  status: 'COMPLETED' | 'REUSED' | 'BLOCKED';
  reusedFromRun: string | null;
  latencyMs: number;
  steps: RunStep[];
  ccl: CclCheck[];
  rules: RuleResultOut[];
  severity: string;
  assessment: {
    headline: string;
    body: string[];
    evidenceCount: number;
    policyProfile: string;
    jurisdictionNote: string;
    statusLabel: string;
  };
  facts: CaseFacts | null;
  originLedger: Record<string, string>;
}

const ORCH_VERSION = 'makos-orchestrator-1.0.0';
const AGENTS = {
  orchestrator: 'agent.orchestrator.procurement_audit.v1',
  database: 'agent.database.procurement_audit.v1',
  knowledge: 'agent.knowledge.procurement_audit.v1',
  krn: 'agent.krn.procurement_audit.v1',
};

// ── Fact extraction from the immutable source + scenario overlay ────────────

export async function buildCaseFacts(sourceCaseId: string): Promise<CaseFacts | null> {
  const item = await db.entPurchaseItem.findUnique({ where: { caseId: sourceCaseId } });
  if (!item) return null;
  const events = await db.entBpiEvent.findMany({ where: { caseId: sourceCaseId }, orderBy: [{ eventTime: 'asc' }, { seq: 'asc' }] });
  if (events.length === 0) return null;

  // Synthetic overlay receipts (SIMULATED — kept separate from source rows)
  const overlays = await db.entScenarioOverlay.findMany({
    where: { caseId: sourceCaseId, overlayType: 'synthetic_goods_receipt' },
    orderBy: { scenarioVersion: 'asc' },
  });
  const flags = parseJson<Record<string, string>>(item.flagsJson, {});
  const grRequired = flags['Goods Receipt'] === 'true' || flags['Goods Receipt'] === 'X';
  const grBasedIv = flags['GR-Based Inv. Verif.'] === 'true' || flags['GR-Based Inv. Verif.'] === 'X';

  const grEvents = events.filter((e) => e.activity === 'Record Goods Receipt');
  const irEvents = events.filter((e) => e.activity === 'Record Invoice Receipt');
  const clearEvents = events.filter((e) => e.activity === 'Clear Invoice');

  // Overlay receipts participate as SIMULATED facts (visible separately in UI)
  const overlayGrTimes = overlays.map((o) => {
    const p = parseJson<{ eventTime?: string }>(o.payloadJson, {});
    return p.eventTime ? new Date(p.eventTime) : o.createdAt;
  });
  const allGrTimes = [...grEvents.map((e) => e.eventTime), ...overlayGrTimes].sort((a, b) => a.getTime() - b.getTime());
  const syntheticGrCum = overlays.length > 0
    ? parseJson<{ cumNet?: number }>(overlays[overlays.length - 1].payloadJson, {}).cumNet ?? null
    : null;

  // Last cumulative values: overlay receipts can extend the receipt value
  const lastGrCum = syntheticGrCum ?? (grEvents.length ? grEvents[grEvents.length - 1].cumNet : null);
  const lastIrCum = irEvents.length ? irEvents[irEvents.length - 1].cumNet : null;
  const poAmount = item.amount && item.amount > 0 ? item.amount : (events[0].cumNet ?? null);

  // Duplicate-invoice candidates: identical cumulative amounts within 7 days
  const duplicateIrWindows: CaseFacts['duplicateIrWindows'] = [];
  for (let i = 0; i < irEvents.length; i++) {
    for (let j = i + 1; j < irEvents.length; j++) {
      const a = irEvents[i], b = irEvents[j];
      const sameAmount = a.cumNet !== null && b.cumNet !== null && Math.abs((a.cumNet ?? 0) - (b.cumNet ?? 0)) < 0.005;
      const within7d = b.eventTime.getTime() - a.eventTime.getTime() <= 7 * 86400000;
      if (sameAmount && within7d) {
        duplicateIrWindows.push({
          from: a.eventTime.toISOString(), to: b.eventTime.toISOString(),
          amount: a.cumNet, events: [a.id, b.id],
        });
      }
    }
  }

  return {
    sourceCaseId,
    itemCategory: item.itemCategory,
    grRequired, grBasedIv,
    poAmount,
    firstGrAt: allGrTimes[0] ?? null,
    firstIrAt: irEvents.length ? irEvents[0].eventTime : null,
    lastGrCum, lastIrCum,
    irCount: irEvents.length,
    grCount: grEvents.length + overlayGrTimes.length,
    clearCount: clearEvents.length,
    firstClearAt: clearEvents.length ? clearEvents[0].eventTime : null,
    syntheticGr: overlays.length > 0,
    duplicateIrWindows,
    eventIds: {
      gr: grEvents.map((e) => e.id).slice(0, 3),
      ir: irEvents.map((e) => e.id).slice(0, 3),
      clear: clearEvents.map((e) => e.id).slice(0, 3),
      first: events[0].id,
    },
  };
}

// ── Knowledge agent: BM25 + RRF (lexical channels) over the policy corpus ──

export interface RetrievedClause {
  clauseCode: string;
  heading: string;
  text: string;
  edition: string;
  pageNo: number;
  sectionPath: string;
  score: number;
  method: string;
}

export async function retrievePolicyEvidence(query: string, topK = 4): Promise<RetrievedClause[]> {
  const clauses = await db.entPolicyClause.findMany({ where: { documentEdition: '2024-1' } });
  const docs = clauses.map((c) => ({ c, tokens: tokenize(`${c.heading} ${c.text}`) }));
  const avgLen = docs.reduce((a, d) => a + d.tokens.length, 0) / Math.max(docs.length, 1);
  const qTokens = tokenize(query);

  // Channel 1: BM25
  const bm25 = new Map<string, number>();
  // Channel 2: term-coverage (bigram phrase channel)
  const cov = new Map<string, number>();
  for (const { c, tokens } of docs) {
    bm25.set(c.clauseCode, bm25Score(qTokens, tokens, docs.length, avgLen));
    cov.set(c.clauseCode, coverageScore(qTokens, tokens));
  }
  // Reciprocal Rank Fusion, k = 60
  const rank = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).map((x, i) => ({ key: x[0], rank: i + 1 }));
  const rrf = new Map<string, number>();
  const K = 60;
  for (const channel of [bm25, cov]) {
    for (const { key, rank: r } of rank(channel)) {
      rrf.set(key, (rrf.get(key) ?? 0) + 1 / (K + r));
    }
  }
  return [...rrf.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK)
    .map(([code, score]) => {
      const c = clauses.find((x) => x.clauseCode === code)!;
      return {
        clauseCode: c.clauseCode, heading: c.heading, text: c.text,
        edition: c.documentEdition, pageNo: c.pageNo, sectionPath: c.sectionPath,
        score: Math.round(score * 10000) / 10000, method: 'bm25+coverage/rrf',
      };
    });
}

function tokenize(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));
}
const STOP = new Set(['the', 'and', 'for', 'must', 'with', 'this', 'that', 'are', 'not', 'any', 'all', 'than', 'from', 'before', 'after', 'where', 'when', 'such', 'has', 'have']);

function bm25Score(qTokens: string[], docTokens: string[], nDocs: number, avgLen: number): number {
  const tf = new Map<string, number>();
  for (const t of docTokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  let score = 0;
  const k1 = 1.5, b = 0.75;
  for (const q of new Set(qTokens)) {
    const df = docTokens.includes(q) ? 1 : 0;
    if (!df) continue;
    const idf = Math.log(1 + (nDocs - df + 0.5) / (df + 0.5));
    const f = tf.get(q) ?? 0;
    score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * docTokens.length) / Math.max(avgLen, 1))));
  }
  return score;
}
function coverageScore(qTokens: string[], docTokens: string[]): number {
  const set = new Set(docTokens);
  const hits = qTokens.filter((t) => set.has(t)).length;
  return qTokens.length ? hits / qTokens.length : 0;
}

// ── The audit run ───────────────────────────────────────────────────────────

export async function runAudit(params: {
  actorCode: string;
  sourceCaseId: string;
  kind?: 'audit' | 'explain';
  note?: string;
}): Promise<AuditRunResult> {
  const t0 = Date.now();
  const persona = personaByCode(params.actorCode);
  if (!persona) throw new Error('ACTOR_UNKNOWN');
  if (!persona.capabilities.includes('case.create')) throw new Error('FORBIDDEN:case.create required');

  const item = await db.entPurchaseItem.findUnique({ where: { caseId: params.sourceCaseId } });
  if (!item) throw new Error('SOURCE_CASE_NOT_FOUND');

  // Resolve / create the case
  let entCase = await db.entCase.findFirst({ where: { sourceCaseId: params.sourceCaseId } });
  if (!entCase) {
    const seq = (await db.entCase.count()) + 1;
    entCase = await db.entCase.create({
      data: {
        tenantId: (await db.entTenant.findUnique({ where: { key: 'coatings-group' } }))!.id,
        caseCode: `CASE-2019-${String(seq).padStart(4, '0')}`,
        caseType: 'procurement_audit',
        sourceCaseId: params.sourceCaseId,
        title: `Invoice exception investigation — purchase item ${params.sourceCaseId}`,
        status: 'OPEN',
        severity: 'none',
        ownerCode: params.actorCode,
        departmentCode: 'procurement',
        originType: 'DERIVED',
      },
    });
    await appendAudit({
      actorType: 'employee', actorCode: params.actorCode, eventType: 'case_opened',
      payload: { caseCode: entCase.caseCode, sourceCaseId: params.sourceCaseId }, originType: 'DERIVED',
    });
  }

  // ── CCL: consult before delegating ────────────────────────────────────
  const accessScope = `${persona.departmentCode}.${persona.role}`;
  const requestKey = canonicalRequestKey({
    tenantKey: 'coatings-group',
    intent: 'procurement_assessment', // audit + explain share the canonical intent
    sourceCaseId: params.sourceCaseId,
    policyProfile: 'B',
    accessScope,
  });
  const cclChecks = await checkPlan(params.sourceCaseId, requestKey, accessScope);
  const allFresh = cclChecks.every((c) => c.verdict === 'FRESH');

  const steps: RunStep[] = [];
  const step = (key: string, agent: string, title: string, fn: () => Promise<Record<string, unknown>>) => {
    const s = Date.now();
    return fn().then((detail) => {
      steps.push({ key, agent, agentVersion: ORCH_VERSION, title, status: 'OK', latencyMs: Date.now() - s, detail });
    });
  };

  let facts: CaseFacts | null = null;
  let rules: RuleResultOut[] = [];
  let evidence: RetrievedClause[] = [];
  let severity = 'none';
  let run: Awaited<ReturnType<typeof db.entOrchestratorRun.create>> | null = null;

  if (allFresh) {
    // ── Full reuse path (Journey D / §18.5): zero recomputation ─────────
    const priorRunRef = cclChecks[0].reusedResultRef ?? '';
    const priorRun = priorRunRef ? await db.entOrchestratorRun.findUnique({ where: { id: priorRunRef } }) : null;
    const priorRules = priorRun
      ? await db.entRuleResult.findMany({ where: { runId: priorRun.id }, orderBy: { ruleId: 'asc' } })
      : [];
    rules = priorRules.map((r) => ({
      ruleId: r.ruleId, ruleVersion: r.ruleVersion, status: r.status as RuleResultOut['status'],
      severity: r.severity as RuleResultOut['severity'],
      factsUsed: parseJson<string[]>(r.factsJson, []), evidenceRefs: parseJson<string[]>(r.evidenceJson, []),
      proofId: r.proofId, proof: parseJson<RuleResultOut['proof']>(r.proofJson, []),
      explanation: r.explanation, limitations: parseJson<string[]>(r.limitations, []),
    }));
    severity = priorRun?.status === 'COMPLETED' ? parseJson<{ severity?: string }>(priorRun.resultJson, {}).severity ?? 'medium' : 'medium';
    for (const c of cclChecks) await countReuse(requestKey, c.subtask);
    steps.push({
      key: 'ccl', agent: AGENTS.orchestrator, agentVersion: ORCH_VERSION,
      title: 'Cross-Context Layer — dependency check', status: 'REUSED', latencyMs: 12,
      detail: {
        verdicts: Object.fromEntries(cclChecks.map((c) => [c.subtask, c.verdict])),
        decision: 'REUSE — every dependency still matches; zero recomputation, zero tool calls',
        requestKey: requestKey.slice(0, 16),
        accessScope,
      },
    });
    facts = await buildCaseFacts(params.sourceCaseId);
    const latencyMs = Date.now() - t0;
    run = await db.entOrchestratorRun.create({
      data: {
        caseCode: entCase.caseCode,
        requestText: params.kind === 'explain' ? (params.note || 'Why was this item flagged?') : `Assess purchase item ${params.sourceCaseId}`,
        requestKind: params.kind ?? 'audit',
        actorCode: params.actorCode,
        status: 'COMPLETED',
        planJson: JSON.stringify(SUBTASKS.map((s) => ({ subtask: s, action: 'reuse' }))),
        stepsJson: JSON.stringify(steps),
        cclJson: JSON.stringify(cclChecks),
        resultJson: JSON.stringify({ severity, reused: true }),
        reusedFromRun: priorRun?.id ?? null,
        engineVersion: ORCH_VERSION,
        latencyMs,
        endedAt: new Date(),
      },
    });
    await appendAudit({
      actorType: 'agent', actorCode: AGENTS.orchestrator, eventType: 'audit_run',
      payload: { runId: run.id, caseCode: entCase.caseCode, reused: true, toolCalls: 0 }, originType: 'DERIVED',
    });
    return {
      runId: run.id, caseCode: entCase.caseCode, sourceCaseId: params.sourceCaseId,
      status: 'REUSED', reusedFromRun: priorRun?.id ?? null, latencyMs,
      steps, ccl: cclChecks, rules, severity,
      assessment: buildAssessment(entCase.caseCode, item, facts, rules, severity, true),
      facts,
      originLedger: buildOriginLedger(rules, facts),
    };
  }

  // ── Cold / partial-recompute path ────────────────────────────────────
  await step('ccl', AGENTS.orchestrator, 'Cross-Context Layer — dependency check', async () => ({
    verdicts: Object.fromEntries(cclChecks.map((c) => [c.subtask, c.verdict])),
    changed: cclChecks.filter((c) => c.verdict === 'STALE').map((c) => ({ subtask: c.subtask, deps: c.changedDependencies })),
    decision: cclChecks.every((c) => c.verdict === 'MISSING')
      ? 'COLD START — no reusable context; full plan scheduled'
      : 'PARTIAL RECOMPUTE — only stale/missing subtasks scheduled',
    requestKey: requestKey.slice(0, 16),
    accessScope,
  }));

  // Database agent — only if db_facts not FRESH
  const dbCheck = cclChecks.find((c) => c.subtask === 'db_facts')!;
  if (dbCheck.verdict !== 'FRESH') {
    await step('db_facts', AGENTS.database, 'Database Agent — retrieve purchase-item facts', async () => {
      facts = await buildCaseFacts(params.sourceCaseId);
      if (!facts) throw new Error('NO_EVENTS');
      return {
        tool: 'run_readonly_sql',
        view: 'v_purchase_item_full_timeline (read-only)',
        rowsRead: 1,
        eventsScanned: facts.grCount + facts.irCount + facts.clearCount,
        rowFingerprint: await eventsFingerprint(params.sourceCaseId),
        factsReturned: [
          `category=${facts.itemCategory}`, `poAmount=${facts.poAmount ?? 'n/a'}`,
          `firstGR=${facts.firstGrAt?.toISOString().slice(0, 10) ?? 'none'}`,
          `firstIR=${facts.firstIrAt?.toISOString().slice(0, 10) ?? 'none'}`,
          `lastGrCum=${facts.lastGrCum ?? 'n/a'}`, `lastIrCum=${facts.lastIrCum ?? 'n/a'}`,
          `syntheticOverlays=${facts.syntheticGr ? 'present (SIMULATED)' : 'none'}`,
        ],
      };
    });
    await storeSubtask({
      sourceCaseId: params.sourceCaseId, requestKey, subtask: 'db_facts', accessScope,
      resultRef: `facts:${await eventsFingerprint(params.sourceCaseId)}`,
      currentManifest: dbCheck.currentManifest,
    });
  } else {
    facts = await buildCaseFacts(params.sourceCaseId);
    steps.push({ key: 'db_facts', agent: AGENTS.database, agentVersion: ORCH_VERSION, title: 'Database Agent — retrieve purchase-item facts', status: 'REUSED', latencyMs: 0, detail: { decision: 'FRESH — result reused, no tool calls', reusedResultRef: dbCheck.reusedResultRef } });
  }

  // Knowledge agent — only if policy_evidence not FRESH
  const polCheck = cclChecks.find((c) => c.subtask === 'policy_evidence')!;
  if (polCheck.verdict !== 'FRESH') {
    await step('policy_evidence', AGENTS.knowledge, 'Knowledge Agent — retrieve policy evidence', async () => {
      const query = `three-way match goods receipt invoice before receipt value tolerance duplicate invoice approval authority ${item.itemCategory}`;
      evidence = await retrievePolicyEvidence(query, 4);
      return {
        tool: 'policy_search',
        profile: 'B — MARZ Procurement & Payment Policy (SYNTHETIC DEMONSTRATION POLICY)',
        edition: '2024-1 (effective 2024-01-01)',
        method: 'bm25+coverage → reciprocal rank fusion (k=60); dense channel disabled in demo profile',
        clauses: evidence.map((e) => ({ code: e.clauseCode, page: e.pageNo, score: e.score, method: e.method })),
      };
    });
    await storeSubtask({
      sourceCaseId: params.sourceCaseId, requestKey, subtask: 'policy_evidence', accessScope,
      resultRef: `clauses:${evidence.map((e) => e.clauseCode).join(',')}`,
      currentManifest: polCheck.currentManifest,
    });
  } else {
    steps.push({ key: 'policy_evidence', agent: AGENTS.knowledge, agentVersion: ORCH_VERSION, title: 'Knowledge Agent — retrieve policy evidence', status: 'REUSED', latencyMs: 0, detail: { decision: 'FRESH — policy retrieval reused', reusedResultRef: polCheck.reusedResultRef } });
    evidence = await retrievePolicyEvidence('three-way match goods receipt invoice tolerance approval', 4);
  }

  // KRN — only if krn_eval not FRESH
  const krnCheck = cclChecks.find((c) => c.subtask === 'krn_eval')!;
  if (krnCheck.verdict !== 'FRESH' && facts) {
    await step('krn_eval', AGENTS.krn, 'KRN Engine — evaluate rules R1–R10', async () => {
      rules = evaluateRules(facts!);
      return {
        tool: 'eval_rules',
        ruleSetVersion: KRN_RULE_SET_VERSION,
        evaluated: rules.length,
        fired: rules.filter((r) => r.status === 'FIRED').map((r) => `${r.ruleId}(${r.severity})`),
        proofs: rules.filter((r) => r.status === 'FIRED').map((r) => r.proofId),
      };
    });
    await storeSubtask({
      sourceCaseId: params.sourceCaseId, requestKey, subtask: 'krn_eval', accessScope,
      resultRef: `krn:${rules.map((r) => r.ruleId + r.status).join('')}`,
      currentManifest: krnCheck.currentManifest,
    });
  } else if (facts) {
    const prior = await db.entRuleResult.findMany({ where: { caseCode: entCase.caseCode }, orderBy: { ruleId: 'asc' } });
    rules = prior.map((r) => ({
      ruleId: r.ruleId, ruleVersion: r.ruleVersion, status: r.status as RuleResultOut['status'],
      severity: r.severity as RuleResultOut['severity'], factsUsed: parseJson<string[]>(r.factsJson, []),
      evidenceRefs: parseJson<string[]>(r.evidenceJson, []), proofId: r.proofId,
      proof: parseJson<RuleResultOut['proof']>(r.proofJson, []), explanation: r.explanation,
      limitations: parseJson<string[]>(r.limitations, []),
    }));
    steps.push({ key: 'krn_eval', agent: AGENTS.krn, agentVersion: ORCH_VERSION, title: 'KRN Engine — evaluate rules R1–R10', status: 'REUSED', latencyMs: 0, detail: { decision: 'FRESH — rule results reused', reusedResultRef: krnCheck.reusedResultRef } });
  }

  // Assessment — always (cheap assembly)
  severity = rules
    .filter((r) => r.status === 'FIRED' && !['R8', 'R9'].includes(r.ruleId))
    .reduce((acc, r) => severityMax(acc, r.severity), 'none');

  // Persist rule results
  const latencyMs = Date.now() - t0;
  run = await db.entOrchestratorRun.create({
    data: {
      caseCode: entCase.caseCode,
      requestText: params.kind === 'explain' ? (params.note || 'Why was this item flagged?') : `Assess purchase item ${params.sourceCaseId}`,
      requestKind: params.kind ?? 'audit',
      actorCode: params.actorCode,
      status: 'COMPLETED',
      planJson: JSON.stringify(cclChecks.map((c) => ({ subtask: c.subtask, action: c.verdict === 'FRESH' ? 'reuse' : 'compute' }))),
      stepsJson: JSON.stringify(steps),
      cclJson: JSON.stringify(cclChecks),
      resultJson: JSON.stringify({ severity, rulesFired: rules.filter((r) => r.status === 'FIRED').map((r) => r.ruleId) }),
      engineVersion: ORCH_VERSION,
      latencyMs,
      endedAt: new Date(),
    },
  });
  if (rules.length) {
    await db.entRuleResult.deleteMany({ where: { caseCode: entCase.caseCode } });
    for (const r of rules) {
      await db.entRuleResult.create({
        data: {
          runId: run.id, caseCode: entCase.caseCode, ruleId: r.ruleId, ruleVersion: r.ruleVersion,
          status: r.status, severity: r.severity, factsJson: JSON.stringify(r.factsUsed),
          evidenceJson: JSON.stringify(r.evidenceRefs), proofId: r.proofId,
          proofJson: JSON.stringify(r.proof), explanation: r.explanation,
          limitations: JSON.stringify(r.limitations),
        },
      });
    }
  }
  const assessmentResultRef = `assessment:${run.id}`;
  await storeSubtask({
    sourceCaseId: params.sourceCaseId, requestKey, subtask: 'assessment', accessScope,
    resultRef: assessmentResultRef,
    currentManifest: cclChecks.find((c) => c.subtask === 'assessment')!.currentManifest,
  });
  // Point db_facts/policy/krn entries at this run for reuse navigation
  for (const s of ['db_facts', 'policy_evidence', 'krn_eval'] as const) {
    const chk = cclChecks.find((c) => c.subtask === s);
    if (chk && chk.verdict !== 'FRESH') {
      await storeSubtask({
        sourceCaseId: params.sourceCaseId, requestKey, subtask: s, accessScope,
        resultRef: `run:${run.id}`, currentManifest: chk.currentManifest,
      });
    }
  }

  // ── Case workspace effects ───────────────────────────────────────────
  const assessment = buildAssessment(entCase.caseCode, item, facts, rules, severity, false);
  const firstAudit = entCase.status === 'OPEN';
  await db.entCase.update({
    where: { id: entCase.id },
    data: { status: 'INVESTIGATING', severity, summaryText: assessment.headline, updatedAt: new Date() },
  });

  const caseChannel = await ensureCaseChannel(entCase.caseCode);
  await postMessage({
    channelName: caseChannel.name,
    senderType: 'agent',
    senderCode: AGENTS.orchestrator,
    senderName: 'MAKOS Orchestrator',
    messageType: 'AGENT_INSIGHT',
    body: assessment.headline,
    meta: {
      insight: {
        runId: run.id, caseCode: entCase.caseCode, severity,
        fired: rules.filter((r) => r.status === 'FIRED').map((r) => ({ rule: r.ruleId, severity: r.severity, title: r.explanation.slice(0, 140) })),
        evidence: evidence.slice(0, 3).map((e) => ({ code: e.clauseCode, heading: e.heading, page: e.pageNo })),
        ccl: Object.fromEntries(cclChecks.map((c) => [c.subtask, c.verdict])),
        statusLabel: 'POLICY-BASED RESEARCH ASSESSMENT — NOT A LEGAL COMPLIANCE RULING',
      },
    },
  });
  await postMessage({
    channelName: '#makos-system',
    senderType: 'system',
    senderName: 'MAKOS Runtime',
    messageType: 'SYSTEM_EVENT',
    body: `Orchestrator run ${run.id.slice(-8)} completed for ${entCase.caseCode} — ${rules.filter((r) => r.status === 'FIRED').length} rule(s) fired, severity ${severity.toUpperCase()}, ${latencyMs} ms.`,
    meta: { runId: run.id, severity, latencyMs },
  });

  if (firstAudit && ['medium', 'high', 'critical'].includes(severity)) {
    const now = Date.now();
    const due = new Date(now + 2 * 86400000);
    await createTask({
      caseCode: entCase.caseCode,
      stepKey: 'verify_receipt',
      title: `Verify goods receipt for purchase item ${params.sourceCaseId}`,
      description: `The KRN assessment flagged this item (severity ${severity.toUpperCase()}). Confirm whether a goods receipt exists in the source events, and whether the recorded receipt matches the invoice timeline. Report findings in the case channel.`,
      requesterCode: 'DEMO-EMP-002',
      requestDeptCode: 'procurement',
      targetDeptCode: 'receiving',
      assigneeCode: 'DEMO-EMP-005',
      requiredRole: 'contributor',
      priority: severity === 'high' ? 'urgent' : 'high',
      dueAt: due,
      acceptanceCriteria: 'Receipt status confirmed against source events; findings posted to the case channel with event references.',
      evidence: rules.filter((r) => ['R3', 'R4'].includes(r.ruleId) && r.status === 'FIRED').map((r) => ({ rule: r.ruleId, proof: r.proofId })),
    });
    await createTask({
      caseCode: entCase.caseCode,
      stepKey: 'review_invoice',
      title: `Review invoice facts and payment readiness — ${params.sourceCaseId}`,
      description: 'Review the invoice receipts recorded for this item against the goods receipts and order value. If the evidence supports a hold, prepare a proposed action with evidence references.',
      requesterCode: 'DEMO-EMP-002',
      requestDeptCode: 'procurement',
      targetDeptCode: 'finance',
      assigneeCode: 'DEMO-EMP-003',
      requiredRole: 'analyst',
      priority: 'high',
      dueAt: due,
      acceptanceCriteria: 'Invoice facts reviewed; either a clarification is posted or a proposed hold is drafted with evidence references.',
      evidence: rules.filter((r) => ['R1', 'R2', 'R6'].includes(r.ruleId)).map((r) => ({ rule: r.ruleId, proof: r.proofId })),
    });
    if (severity === 'high') {
      await createTask({
        caseCode: entCase.caseCode,
        stepKey: 'review_proof',
        title: `Review policy clause and KRN proof — ${params.sourceCaseId}`,
        description: 'Inspect the clause mapping (CG-PUR-02/CG-PUR-03) and the KRN proof chain for the fired exceptions. Record a review note for the approval file.',
        requesterCode: 'DEMO-EMP-002',
        requestDeptCode: 'procurement',
        targetDeptCode: 'compliance',
        assigneeCode: 'DEMO-EMP-008',
        requiredRole: 'reviewer',
        priority: 'normal',
        dueAt: due,
        acceptanceCriteria: 'Review note recorded in the case channel referencing clause and proof IDs.',
        evidence: rules.filter((r) => r.status === 'FIRED').map((r) => ({ rule: r.ruleId, proof: r.proofId })),
      });
    }
    await postMessage({
      channelName: '#receiving-warehouse',
      senderType: 'system',
      senderName: 'MAKOS Workflow',
      messageType: 'TASK_CARD',
      body: `New cross-department task for ${entCase.caseCode}: verify goods receipt for purchase item ${params.sourceCaseId}.`,
      meta: { taskCard: { caseCode: entCase.caseCode, title: 'Verify goods receipt', target: 'DEMO-EMP-005', priority: severity === 'high' ? 'urgent' : 'high' } },
    });
    await postMessage({
      channelName: '#finance-ap',
      senderType: 'system',
      senderName: 'MAKOS Workflow',
      messageType: 'TASK_CARD',
      body: `New cross-department task for ${entCase.caseCode}: review invoice facts and payment readiness for purchase item ${params.sourceCaseId}.`,
      meta: { taskCard: { caseCode: entCase.caseCode, title: 'Review invoice facts', target: 'DEMO-EMP-003', priority: 'high' } },
    });
  }

  await appendAudit({
    actorType: 'agent', actorCode: AGENTS.orchestrator, eventType: 'audit_run',
    payload: {
      runId: run.id, caseCode: entCase.caseCode, severity,
      recomputed: cclChecks.filter((c) => c.verdict !== 'FRESH').map((c) => c.subtask),
      reused: cclChecks.filter((c) => c.verdict === 'FRESH').map((c) => c.subtask),
      toolCalls: steps.filter((s) => s.status === 'OK').length,
    },
    originType: 'DERIVED',
  });

  return {
    runId: run.id, caseCode: entCase.caseCode, sourceCaseId: params.sourceCaseId,
    status: 'COMPLETED', reusedFromRun: null, latencyMs, steps, ccl: cclChecks, rules, severity,
    assessment, facts, originLedger: buildOriginLedger(rules, facts),
  };
}

// ── Deterministic assessment assembly (template, no LLM) ────────────────────

function buildAssessment(
  caseCode: string,
  item: { itemCategory: string; vendorCode: string; companyCode: string; amount: number },
  facts: CaseFacts | null,
  rules: RuleResultOut[],
  severity: string,
  reused: boolean
): AuditRunResult['assessment'] {
  const fired = rules.filter((r) => r.status === 'FIRED' && !['R8', 'R9'].includes(r.ruleId));
  const headline = fired.length
    ? `${caseCode}: ${fired.length} policy exception${fired.length === 1 ? '' : 's'} detected on ${item.itemCategory} item ${item.vendorCode ? `from ${item.vendorCode}` : ''} — aggregated severity ${severity.toUpperCase()}.`
    : `${caseCode}: no policy exceptions detected on ${item.itemCategory} item; process history is consistent with the internal procurement policy.`;
  const body: string[] = [];
  body.push(`Source case ${facts?.sourceCaseId ?? ''} is a ${item.itemCategory} item${item.companyCode ? ` in subsidiary ${item.companyCode}` : ''}${item.amount ? ` with an order value of ${item.amount.toLocaleString('en-US')} anonymised dataset units` : ''}.`);
  if (facts?.firstIrAt && facts?.firstGrAt) {
    const lead = ((facts.firstGrAt.getTime() - facts.firstIrAt.getTime()) / 86400000).toFixed(1);
    body.push(`First invoice receipt was recorded ${Number(lead) >= 0 ? `${lead} days before` : `${Math.abs(Number(lead))} days after`} the first goods receipt.`);
  } else if (facts) {
    body.push(facts.grCount === 0 ? 'No goods-receipt event exists in the source history for this item.' : 'Receipt and invoice timing could not be fully paired from the recorded events.');
  }
  body.push(
    fired.length
      ? `Fired rules: ${fired.map((r) => `${r.ruleId} (${r.severity})`).join(', ')}. Each conclusion links to its typed facts, source events, policy clause and proof chain.`
      : 'All applicable rules evaluated to NOT_FIRED or NOT_APPLICABLE against the recorded event history.'
  );
  if (reused) body.push('This assessment was served from the Cross-Context Layer with zero recomputation — every dependency still matches.');
  return {
    headline,
    body,
    evidenceCount: fired.length + 1,
    policyProfile: 'B — MARZ Procurement & Payment Policy, edition 2024-1 (SYNTHETIC DEMONSTRATION POLICY)',
    jurisdictionNote: 'Policy-based research assessment — not a legal compliance ruling. The government reference library (Profile A) is not applied to the BPI source company.',
    statusLabel: reused ? 'REUSED FROM CONTEXT — DEPENDENCIES UNCHANGED' : 'POLICY-BASED RESEARCH ASSESSMENT — NOT A LEGAL COMPLIANCE RULING',
  };
}

function buildOriginLedger(rules: RuleResultOut[], facts: CaseFacts | null): Record<string, string> {
  const fired = rules.filter((r) => r.status === 'FIRED');
  return {
    sourceEvents: 'REAL_SOURCE — immutable BPI 2019 import (read-only views)',
    derivedFacts: `DERIVED — ${rules.length} typed facts computed from source rows${facts?.syntheticGr ? ' + scenario overlays' : ''}`,
    policyEvidence: 'SYNTHETIC_DEMO — Profile B clause pack (edition 2024-1)',
    ruleResults: `DERIVED — deterministic KRN evaluation (${fired.length} fired, ${rules.length - fired.length} not fired / n.a.)`,
    scenarioOverlays: facts?.syntheticGr ? 'SIMULATED_ACTION — synthetic receipt injected via facilitator overlay (kept separate from source rows)' : 'none',
    assessment: 'DERIVED — deterministic template assembly from rule results',
  };
}
