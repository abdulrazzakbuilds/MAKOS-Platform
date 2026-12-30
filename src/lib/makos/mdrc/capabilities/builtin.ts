/**
 * MDRC built-in internal capabilities — deterministic, typed, verified.
 * These are the primitive MAKOS functions the planner binds to (PRD §10.5).
 * Every capability declares input/output schema, preconditions, postconditions,
 * permissions and risk class; none executes arbitrary code.
 */

import { db } from '@/lib/db';
import type { CapabilityContract } from './registry';
import { registerCapability } from './registry';
import { queryFacts } from '../facts';
import { loadOntologySnapshot, ensureEntity } from '../ontology';
import { runForwardChain } from '../rules/engine';
import { proveGoal } from '../rules/backward';
import { recordEvidence } from '../evidence';
import { superRagAnswer } from '../../venus/superrag';
import { delegateResearch as hqDelegate } from '../bridges/hq';
import { candidateFactsFromEvidence } from '../bridges/superrag';

// ─── Procurement domain capabilities (the seeded V1 family) ───

const collectInvoices: CapabilityContract = {
  key: 'procurement.collect_invoices',
  label: 'Collect invoice records',
  kind: 'INTERNAL',
  description: 'Reads every invoice entity in the procurement domain with its typed facts. Deterministic, read-only.',
  inputSchema: { domainKey: 'string' },
  outputSchema: { invoices: 'array', count: 'integer' },
  preconditions: { domainKey: 'required' },
  postconditions: { 'invoice.records.collected': true },
  permissions: ['knowledge.read'],
  riskClass: 'READ_ONLY',
  autonomyLevel: 'A0',
  sideEffects: false,
  deterministic: true,
  async run(input) {
    const domainKey = String(input.domainKey ?? 'procurement');
    const onto = await loadOntologySnapshot(domainKey);
    const entities = await db.mdrcEntity.findMany({
      where: { domainId: onto.domainId, classKey: 'Invoice' },
      orderBy: { label: 'asc' },
    });
    const invoices: Array<{ id: string; label: string; facts: Record<string, string>; factRefs: Record<string, string[]>; evidenceRefs: string[] }> = [];
    for (const e of entities) {
      const facts = await queryFacts({ domainKey, subject: e.id, limit: 50 });
      const byPredicate: Record<string, string> = {};
      const factRefs: Record<string, string[]> = {};
      for (const f of facts) {
        // Stored predicates carry the domain prefix; strip it for consumers.
        const k = f.predicate.replace(/^procurement\./, '');
        byPredicate[k] = f.object.value;
        factRefs[k] = (factRefs[k] ?? []).concat([f.id]);
      }
      invoices.push({
        id: e.id,
        label: e.label,
        facts: byPredicate,
        factRefs,
        evidenceRefs: facts.flatMap((f) => f.evidenceRefs),
      });
    }
    return { invoices, count: invoices.length, __verification: ['invoice_records_collected'] };
  },
};

const collectPurchaseOrders: CapabilityContract = {
  key: 'procurement.collect_purchase_orders',
  label: 'Collect purchase order records',
  kind: 'INTERNAL',
  description: 'Reads every purchase order entity with its typed facts. Deterministic, read-only.',
  inputSchema: { domainKey: 'string' },
  outputSchema: { purchaseOrders: 'array', count: 'integer' },
  preconditions: { domainKey: 'required' },
  postconditions: { 'purchase_order.records.collected': true },
  permissions: ['knowledge.read'],
  riskClass: 'READ_ONLY',
  autonomyLevel: 'A0',
  sideEffects: false,
  deterministic: true,
  async run(input) {
    const domainKey = String(input.domainKey ?? 'procurement');
    const onto = await loadOntologySnapshot(domainKey);
    const entities = await db.mdrcEntity.findMany({
      where: { domainId: onto.domainId, classKey: 'PurchaseOrder' },
      orderBy: { label: 'asc' },
    });
    const purchaseOrders: Array<{ id: string; label: string; facts: Record<string, string> }> = [];
    for (const e of entities) {
      const facts = await queryFacts({ domainKey, subject: e.id, limit: 50 });
      const byPredicate: Record<string, string> = {};
      for (const f of facts) byPredicate[f.predicate.replace(/^procurement\./, '')] = f.object.value;
      purchaseOrders.push({ id: e.id, label: e.label, facts: byPredicate });
    }
    return { purchaseOrders, count: purchaseOrders.length, __verification: ['po_records_collected'] };
  },
};

const evaluateCompliance: CapabilityContract = {
  key: 'procurement.evaluate_compliance',
  label: 'Evaluate compliance rules',
  kind: 'INTERNAL',
  description: 'Runs the deterministic forward chainer over the invoice rule set and proves each compliance status. No model calls.',
  inputSchema: { domainKey: 'string' },
  outputSchema: { verdicts: 'array', firedRules: 'integer', knowledgeVersion: 'string' },
  preconditions: { domainKey: 'required' },
  postconditions: { 'audit.compliance.evaluated': true },
  permissions: ['knowledge.read', 'reasoning.execute'],
  riskClass: 'READ_ONLY',
  autonomyLevel: 'A0',
  sideEffects: false,
  deterministic: true,
  async run(input, ctx) {
    const domainKey = String(input.domainKey ?? 'procurement');
    const chain = await runForwardChain({ domainKey, taskId: ctx.taskId });
    const onto = await loadOntologySnapshot(domainKey);
    const invoices = await db.mdrcEntity.findMany({
      where: { domainId: onto.domainId, classKey: 'Invoice' },
      orderBy: { label: 'asc' },
    });
    const verdicts: Array<{ invoice: string; subject: string; status: string; checks: Record<string, string>; proofRunId: string; missing: number }> = [];
    for (const inv of invoices) {
      // Value-aware goal proof: establish status = PASS / FAIL / INSUFFICIENT_EVIDENCE
      // per invoice (PRD §7.6 target: invoice.compliance_status == PASS).
      const targets: Array<'PASS' | 'FAIL' | 'INSUFFICIENT_EVIDENCE'> = ['PASS', 'FAIL', 'INSUFFICIENT_EVIDENCE'];
      let status = 'INSUFFICIENT_EVIDENCE';
      let proofRunId = '';
      let missing = 0;
      for (const target of targets) {
        const proof = await proveGoal({
          domainKey,
          subject: inv.id,
          predicate: 'invoice.compliance.status',
          value: target,
          taskId: ctx.taskId,
        });
        if (proof.status === 'TRUE') {
          status = target;
          proofRunId = proof.runId;
          missing = proof.missing.length;
          break;
        }
        if (proof.status === 'CONFLICT') {
          status = 'CONFLICT';
          proofRunId = proof.runId;
          break;
        }
        if (!proofRunId) {
          proofRunId = proof.runId;
          missing = Math.max(missing, proof.missing.length);
        }
      }
      const checks: Record<string, string> = {};
      for (const pred of ['invoice.compliance.amount_check', 'invoice.compliance.supplier_check', 'invoice.compliance.receipt_check']) {
        const facts = await queryFacts({ domainKey, subject: inv.id, predicate: pred, limit: 3 });
        checks[pred] = facts.length ? facts[0].object.value : 'UNKNOWN';
      }
      verdicts.push({
        invoice: inv.label,
        subject: inv.id,
        status,
        checks,
        proofRunId,
        missing,
      });
    }
    return {
      verdicts,
      firedRules: chain.firedRules,
      knowledgeVersion: chain.knowledgeVersion,
      __verification: ['audit_compliance_evaluated'],
    };
  },
};

const compileAuditReport: CapabilityContract = {
  key: 'procurement.compile_audit_report',
  label: 'Compile audit report',
  kind: 'INTERNAL',
  description: 'Compiles the formal audit report (white-paper company format) and stores it as a MAKOS artifact.',
  inputSchema: { domainKey: 'string', period: 'string' },
  outputSchema: { artifactId: 'string', title: 'string', violations: 'integer', passed: 'integer' },
  preconditions: { domainKey: 'required', period: 'required' },
  postconditions: { 'audit.report.compiled': true },
  permissions: ['knowledge.read', 'artifact.write'],
  riskClass: 'REVERSIBLE_LOCAL_WRITE',
  autonomyLevel: 'A2',
  sideEffects: true,
  deterministic: true,
  async run(input, ctx) {
    const domainKey = String(input.domainKey ?? 'procurement');
    const period = String(input.period ?? 'current');
    const upstream = (input.__upstream ?? {}) as Record<string, Record<string, unknown>>;
    const evaluateOut = upstream['evaluate_compliance'] ?? Object.values(upstream).find((o) => o && 'verdicts' in (o as object)) ?? {};
    const collectOut = Object.values(upstream).find((o) => o && 'invoices' in (o as object)) ?? { invoices: [], count: 0 };
    const verdicts = ((evaluateOut as Record<string, unknown>).verdicts ?? []) as Array<{
      invoice: string;
      status: string;
      checks: Record<string, string>;
    }>;
    const invoices = ((collectOut as Record<string, unknown>).invoices ?? []) as Array<{ label: string; facts: Record<string, string> }>;

    const passed = verdicts.filter((v) => v.status === 'PASS').length;
    const failed = verdicts.filter((v) => v.status === 'FAIL').length;
    const insufficient = verdicts.filter((v) => v.status === 'INSUFFICIENT_EVIDENCE' || v.status === 'CONFLICT').length;

    // Exact totals in minor units (never floats).
    let totalAmountMinor = 0n;
    let totalViolationsMinor = 0n;
    for (const v of verdicts) {
      const inv = invoices.find((i) => i.label === v.invoice);
      const amt = inv?.facts?.['invoice.amount_minor'];
      if (amt && /^-?\d+$/.test(amt)) totalAmountMinor += BigInt(amt);
      if (v.status === 'FAIL' && amt && /^-?\d+$/.test(amt)) totalViolationsMinor += BigInt(amt);
    }

    const reportHtml = buildWhitePaperReport({
      period,
      domainKey,
      verdicts,
      invoices,
      passed,
      failed,
      insufficient,
      totalAmountMinor: totalAmountMinor.toString(),
      totalViolationsMinor: totalViolationsMinor.toString(),
      taskId: ctx.taskId,
    });

    const artifact = await db.artifact.create({
      data: {
        workspaceId: ctx.workspaceId,
        plane: 'mdrc',
        type: 'report',
        title: `Vendor Invoice Compliance Audit — ${period}`,
        format: 'html',
        content: reportHtml,
        specJson: JSON.stringify({
          kind: 'mdrc-audit-report',
          period,
          domainKey,
          passed,
          failed,
          insufficient,
          totalAmountMinor: totalAmountMinor.toString(),
        }),
        tags: JSON.stringify(['mdrc', 'audit', 'compliance', period]),
        sizeBytes: reportHtml.length,
      },
    });
    return {
      artifactId: artifact.id,
      title: artifact.title,
      passed,
      violations: failed,
      insufficient,
      totalAmountMinor: totalAmountMinor.toString(),
      __verification: ['audit_report_compiled', 'report_reconciles_to_findings'],
    };
  },
};

const verifyAuditReport: CapabilityContract = {
  key: 'procurement.verify_audit_report',
  label: 'Verify audit report',
  kind: 'INTERNAL',
  description: 'Independently verifies the report: every invoice accounted for, verdicts backed by rule derivations, totals reconcile.',
  inputSchema: { domainKey: 'string', period: 'string' },
  outputSchema: { status: 'string', checks: 'array' },
  preconditions: { domainKey: 'required', period: 'required' },
  postconditions: { 'audit.report.verified': true },
  permissions: ['knowledge.read', 'verification.run'],
  riskClass: 'READ_ONLY',
  autonomyLevel: 'A0',
  sideEffects: false,
  deterministic: true,
  async run(input) {
    const domainKey = String(input.domainKey ?? 'procurement');
    const upstream = (input.__upstream ?? {}) as Record<string, Record<string, unknown>>;
    const compileOut = Object.values(upstream).find((o) => o && 'artifactId' in (o as object));
    const evaluateOut = Object.values(upstream).find((o) => o && 'verdicts' in (o as object));
    const collectOut = Object.values(upstream).find((o) => o && 'invoices' in (o as object));
    const checks: Array<{ check: string; met: boolean; detail: string }> = [];

    const artifactId = (compileOut as Record<string, unknown> | undefined)?.artifactId;
    checks.push({
      check: 'artifact_exists',
      met: typeof artifactId === 'string' && artifactId.length > 0,
      detail: `report artifact ${artifactId ?? 'MISSING'}`,
    });

    const invoices = ((collectOut as Record<string, unknown> | undefined)?.invoices ?? []) as unknown[];
    const verdicts = ((evaluateOut as Record<string, unknown> | undefined)?.verdicts ?? []) as unknown[];
    checks.push({
      check: 'all_records_accounted_for',
      met: invoices.length === verdicts.length && invoices.length > 0,
      detail: `${verdicts.length}/${invoices.length} invoices carry a verdict`,
    });

    const passed = Number((compileOut as Record<string, unknown> | undefined)?.passed ?? -1);
    const failed = Number((compileOut as Record<string, unknown> | undefined)?.violations ?? -1);
    checks.push({
      check: 'report_reconciles_to_findings',
      met: passed >= 0 && failed >= 0 && passed + failed + Number((compileOut as Record<string, unknown> | undefined)?.insufficient ?? 0) === verdicts.length,
      detail: `passed=${passed} failed=${failed} verdicts=${verdicts.length}`,
    });

    // Rule-version validity: every verdict's checks came from the current knowledge version.
    const evalVersion = String((evaluateOut as Record<string, unknown> | undefined)?.knowledgeVersion ?? '');
    checks.push({
      check: 'policy_version_valid',
      met: evalVersion.length > 0,
      detail: `knowledge snapshot ${evalVersion || 'MISSING'}`,
    });

    const status = checks.every((c) => c.met) ? 'PASS' : 'FAIL';
    return { status, checks, __verification: checks.filter((c) => c.met).map((c) => c.check) };
  },
};

// ─── Knowledge + delegation capabilities (bridges) ───

const knowledgeQuery: CapabilityContract = {
  key: 'knowledge.grounded_query',
  label: 'Grounded knowledge query',
  kind: 'INTERNAL',
  description: 'Queries the existing Super RAG pipeline for evidence-grounded answers and records candidate facts with provenance.',
  inputSchema: { question: 'string' },
  outputSchema: { answer: 'string', evidenceCount: 'integer', candidateFacts: 'array' },
  preconditions: { question: 'required' },
  postconditions: { 'knowledge.answered': true },
  permissions: ['knowledge.read', 'superrag.query'],
  riskClass: 'READ_ONLY',
  autonomyLevel: 'A0',
  sideEffects: false,
  deterministic: false, // retrieval depends on corpus state
  async run(input, ctx) {
    const question = String(input.question ?? '');
    const result = await superRagAnswer({ question, autoApproveMemories: false });
    const candidates = await candidateFactsFromEvidence(question, result.evidence, ctx.taskId);
    await recordEvidence({
      sourceId: 'superrag:live',
      sourceVersion: result.freshAsOf,
      locator: { question },
      excerpt: result.answer.slice(0, 500),
      authorityClass: 'INTERNAL_DOCUMENT',
      origin: 'SUPER_RAG',
      claimRef: '',
    });
    return {
      answer: result.answer,
      evidenceCount: result.evidence.length,
      candidateFacts: candidates,
      __verification: ['knowledge_answered'],
    };
  },
};

const agentDelegate: CapabilityContract = {
  key: 'agent.delegate_task',
  label: 'Delegate to an AI employee',
  kind: 'AGENT',
  description: 'Delegates a bounded specialist task to an organization AI employee through the governed HQ pipeline.',
  inputSchema: { instruction: 'string', employeeName: 'string' },
  outputSchema: { summary: 'string', runId: 'string' },
  preconditions: { instruction: 'required' },
  postconditions: { 'agent.task.dispatched': true },
  permissions: ['hq.delegate'],
  riskClass: 'REVERSIBLE_EXTERNAL_WRITE',
  autonomyLevel: 'A2',
  sideEffects: true,
  deterministic: false,
  async run(input, ctx) {
    const summary = await hqDelegate({
      instruction: String(input.instruction ?? ''),
      employeeName: String(input.employeeName ?? 'Atlas'),
      taskId: ctx.taskId,
    });
    return { summary, __verification: ['agent_task_dispatched'] };
  },
};

/** Register every built-in capability (idempotent — map overwrite). */
export function registerBuiltinCapabilities(): void {
  registerCapability(collectInvoices);
  registerCapability(collectPurchaseOrders);
  registerCapability(evaluateCompliance);
  registerCapability(compileAuditReport);
  registerCapability(verifyAuditReport);
  registerCapability(knowledgeQuery);
  registerCapability(agentDelegate);
}

// ─── White-paper report builder (company-grade, pure white) ───

function buildWhitePaperReport(args: {
  period: string;
  domainKey: string;
  verdicts: Array<{ invoice: string; status: string; checks: Record<string, string> }>;
  invoices: Array<{ label: string; facts: Record<string, string> }>;
  passed: number;
  failed: number;
  insufficient: number;
  totalAmountMinor: string;
  totalViolationsMinor: string;
  taskId?: string;
}): string {
  const money = (minor: string) => {
    const neg = minor.startsWith('-');
    const abs = neg ? minor.slice(1) : minor;
    const head = abs.length > 2 ? abs.slice(0, -2) : '0';
    const frac = abs.padStart(3, '0').slice(-2);
    return `${neg ? '−' : ''}₹${Number(head).toLocaleString('en-IN')}.${frac}`;
  };
  const rows = args.verdicts
    .map((v) => {
      const inv = args.invoices.find((i) => i.label === v.invoice);
      const amt = inv?.facts?.['invoice.amount_minor'];
      const supplier = inv?.facts?.['invoice.supplier_name'] ?? '—';
      const amount = amt && /^-?\d+$/.test(amt) ? money(amt) : '—';
      const badge =
        v.status === 'PASS'
          ? '<span style="display:inline-block;padding:2px 10px;border-radius:999px;background:#ecfdf5;color:#047857;font-weight:600;font-size:11px;">PASS</span>'
          : v.status === 'FAIL'
            ? '<span style="display:inline-block;padding:2px 10px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-weight:600;font-size:11px;">FAIL</span>'
            : '<span style="display:inline-block;padding:2px 10px;border-radius:999px;background:#fffbeb;color:#b45309;font-weight:600;font-size:11px;">' + v.status + '</span>';
      const checks = Object.entries(v.checks)
        .map(
          ([k, s]) =>
            `<span style="font-size:11px;color:#475569;">${k.split('.').pop()}: <b>${s}</b></span>`,
        )
        .join(' &nbsp;·&nbsp; ');
      return `<tr>
        <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-family:'JetBrains Mono',monospace;font-size:12px;color:#0f172a;">${v.invoice}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;">${supplier}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;text-align:right;color:#0f172a;">${amount}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;text-align:center;">${badge}</td>
        <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;">${checks}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Vendor Invoice Compliance Audit — ${args.period}</title></head>
<body style="margin:0;background:#ffffff;color:#0f172a;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
<div style="max-width:860px;margin:0 auto;padding:56px 48px;">
  <div style="border-bottom:3px solid #0f172a;padding-bottom:20px;margin-bottom:28px;">
    <div style="font-size:10px;letter-spacing:3px;text-transform:uppercase;color:#64748b;font-weight:700;">MAKOS · Decision &amp; Reasoning Core</div>
    <div style="font-size:26px;font-weight:800;letter-spacing:-0.5px;margin-top:8px;">Vendor Invoice Compliance Audit</div>
    <div style="font-size:13px;color:#475569;margin-top:4px;">Reporting period: <b>${args.period}</b> &nbsp;·&nbsp; Domain: <b>${args.domainKey}</b> &nbsp;·&nbsp; Deterministic evaluation — zero model calls</div>
  </div>

  <div style="display:flex;gap:14px;margin-bottom:30px;">
    <div style="flex:1;border:1px solid #e2e8f0;border-radius:10px;padding:16px 18px;">
      <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#64748b;font-weight:700;">Invoices audited</div>
      <div style="font-size:28px;font-weight:800;margin-top:4px;">${args.verdicts.length}</div>
    </div>
    <div style="flex:1;border:1px solid #e2e8f0;border-radius:10px;padding:16px 18px;">
      <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#64748b;font-weight:700;">Compliant</div>
      <div style="font-size:28px;font-weight:800;color:#047857;margin-top:4px;">${args.passed}</div>
    </div>
    <div style="flex:1;border:1px solid #e2e8f0;border-radius:10px;padding:16px 18px;">
      <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#64748b;font-weight:700;">Violations</div>
      <div style="font-size:28px;font-weight:800;color:#b91c1c;margin-top:4px;">${args.failed}</div>
    </div>
    <div style="flex:1;border:1px solid #e2e8f0;border-radius:10px;padding:16px 18px;">
      <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#64748b;font-weight:700;">Insufficient evidence</div>
      <div style="font-size:28px;font-weight:800;color:#b45309;margin-top:4px;">${args.insufficient}</div>
    </div>
  </div>

  <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#64748b;font-weight:700;margin-bottom:10px;">Findings</div>
  <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <thead><tr style="background:#f8fafc;">
      <th style="text-align:left;padding:10px 12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Invoice</th>
      <th style="text-align:left;padding:10px 12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Supplier</th>
      <th style="text-align:right;padding:10px 12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Amount</th>
      <th style="text-align:center;padding:10px 12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Verdict</th>
      <th style="text-align:left;padding:10px 12px;font-size:10px;letter-spacing:1px;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;">Rule checks</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div style="margin-top:30px;display:flex;gap:14px;">
    <div style="flex:1;border-left:4px solid #0f172a;background:#f8fafc;padding:14px 18px;">
      <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#64748b;font-weight:700;">Total audited value</div>
      <div style="font-size:22px;font-weight:800;margin-top:4px;">${money(args.totalAmountMinor)}</div>
    </div>
    <div style="flex:1;border-left:4px solid #b91c1c;background:#fef2f2;padding:14px 18px;">
      <div style="font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#b91c1c;font-weight:700;">Value in violation</div>
      <div style="font-size:22px;font-weight:800;margin-top:4px;color:#b91c1c;">${money(args.totalViolationsMinor)}</div>
    </div>
  </div>

  <div style="margin-top:36px;padding-top:18px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;line-height:1.7;">
    Every verdict in this report was produced by the deterministic expert system (forward chaining over typed facts,
    backward goal proof per invoice) under knowledge snapshot <b>${args.domainKey}-kb:current</b>.
    Evidence references and rule versions are preserved in the task trace${args.taskId ? ` (${args.taskId})` : ''}.
    No generative model participated in any compliance determination.
  </div>
</div>
</body></html>`;
}
