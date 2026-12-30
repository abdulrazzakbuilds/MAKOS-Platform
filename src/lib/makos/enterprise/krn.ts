// ═══════════════════════════════════════════════════════════════════════════
// enterprise/krn.ts — the deterministic Knowledge Reasoning Network.
// Facts in, rule results + proof chains out. No LLM in this module: the
// engine evaluates typed predicates with Decimal-safe comparisons and
// explicit tolerances (PRD §11). A conclusion without a verifiable
// evidence chain is labelled INSUFFICIENT_DATA, never presented as a
// confident finding.
// ═══════════════════════════════════════════════════════════════════════════

import { shortHash } from './db';
import { RULE_CATALOG } from './types';

// ── Typed facts (PRD §11.2) ────────────────────────────────────────────────

export interface KFact {
  factId: string;
  predicate: string;
  arguments: Record<string, string | number | boolean | null>;
  originType: 'REAL_SOURCE' | 'DERIVED' | 'SYNTHETIC_DEMO' | 'SIMULATED_ACTION';
  sourceLocator: string;
  confidence: number;
}

export interface CaseFacts {
  sourceCaseId: string;
  itemCategory: string;          // e.g. "3-way match, invoice after GR"
  grRequired: boolean;           // trace flag "Goods Receipt"
  grBasedIv: boolean;             // trace flag "GR-Based Inv. Verif."
  poAmount: number | null;       // PO item net value (anonymised units)
  firstGrAt: Date | null;
  firstIrAt: Date | null;
  lastGrCum: number | null;
  lastIrCum: number | null;
  irCount: number;
  grCount: number;
  clearCount: number;
  firstClearAt: Date | null;
  /** Synthetic (overlay) receipts exist — SIMULATED, shown separately. */
  syntheticGr: boolean;
  /** Duplicate-candidate evidence: IR events with identical cum within 7d. */
  duplicateIrWindows: { from: string; to: string; amount: number | null; events: string[] }[];
  eventIds: { gr: string[]; ir: string[]; clear: string[]; first: string };
}

export interface ProofNode {
  nodeType: 'fact' | 'expression' | 'conclusion' | 'missing';
  label: string;
  expression?: string;
  value?: string | number | boolean | null;
  factRef?: string;
  evidenceRef?: string;
  ruleRef?: string;
}

export interface RuleResultOut {
  ruleId: string;
  ruleVersion: string;
  status: 'FIRED' | 'NOT_FIRED' | 'NOT_APPLICABLE' | 'INSUFFICIENT_DATA';
  severity: 'info' | 'low' | 'medium' | 'high';
  factsUsed: string[];
  evidenceRefs: string[];
  proofId: string;
  proof: ProofNode[];
  explanation: string;
  limitations: string[];
}

const RULE_SET_VERSION = 'krn-1.0.0';
const VALUE_TOLERANCE = 0.01; // 1% policy tolerance (CG-PUR-01 / CG-PUR-04)

export function severityMax(a: string, b: string): string {
  const order = ['none', 'info', 'low', 'medium', 'high', 'critical'];
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

/** Amount comparison with explicit tolerance — never raw float equality. */
function exceedsTolerance(a: number, b: number, tolPct: number): { exceeded: boolean; ratio: number } {
  const base = Math.abs(b) > 0.000001 ? Math.abs(b) : Math.max(Math.abs(a), 0.000001);
  const ratio = (a - b) / base;
  return { exceeded: Math.abs(ratio) > tolPct, ratio };
}

export function evaluateRules(f: CaseFacts): RuleResultOut[] {
  const out: RuleResultOut[] = [];
  const threeWay = f.itemCategory.startsWith('3-way match');
  const grVerifiedFlow = f.grRequired || f.grBasedIv || threeWay;

  const fact = (n: number, predicate: string, args: KFact['arguments'], origin: KFact['originType'], locator: string): KFact => ({
    factId: `fact_${shortHash(f.sourceCaseId + predicate + n, 8)}`,
    predicate,
    arguments: args,
    originType: origin,
    sourceLocator: locator,
    confidence: origin === 'REAL_SOURCE' ? 1 : 0.99,
  });

  // ── R1: invoice vs goods-receipt value ───────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R1')!;
    if (f.lastIrCum === null || f.lastGrCum === null) {
      out.push(mkResult(spec, 'INSUFFICIENT_DATA', 'info', [], [f.lastIrCum === null ? 'fact_ir_cum' : 'fact_gr_cum'].filter(Boolean).join(','), [
        { nodeType: 'missing', label: 'Cumulative invoice or receipt value not recorded in the source events for this item' },
      ], `Both cumulative amounts must be present in source events to evaluate R1; this item records ${f.lastIrCum === null ? 'no invoice' : 'no receipt'} cumulative value.`, ['Cumulative amounts are only recorded on receipt-type events in BPI 2019.']));
    } else {
      const { exceeded, ratio } = exceedsTolerance(f.lastIrCum, f.lastGrCum, VALUE_TOLERANCE);
      const args = { case: f.sourceCaseId, invoice_cum: f.lastIrCum, gr_cum: f.lastGrCum };
      const kfs = [fact(1, 'invoice_cumulative', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:last_ir`), fact(2, 'goods_receipt_cumulative', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:last_gr`)];
      out.push(mkResult(spec, exceeded ? 'FIRED' : 'NOT_FIRED', Math.abs(ratio) > 0.15 ? 'high' : 'medium', kfs, 'clause:CG-PUR-01', [
        { nodeType: 'fact', label: 'Cumulative invoiced amount', value: f.lastIrCum, factRef: kfs[0].factId, evidenceRef: 'BPI2019:last_ir' },
        { nodeType: 'fact', label: 'Cumulative goods-receipt amount', value: f.lastGrCum, factRef: kfs[1].factId, evidenceRef: 'BPI2019:last_gr' },
        { nodeType: 'expression', label: '|invoice − receipt| > 1% of receipt', expression: `(${f.lastIrCum.toFixed(2)} − ${f.lastGrCum.toFixed(2)}) / ${Math.abs(f.lastGrCum).toFixed(2)} = ${(ratio * 100).toFixed(2)}%`, value: `${(Math.abs(ratio) * 100).toFixed(2)}%`, ruleRef: 'R1' },
        { nodeType: 'conclusion', label: exceeded ? 'Value mismatch beyond tolerance' : 'Values within policy tolerance', value: exceeded },
      ], exceeded
        ? `The cumulative invoiced amount (${f.lastIrCum.toFixed(2)} anonymised dataset units) deviates from the cumulative goods-receipt amount (${f.lastGrCum.toFixed(2)}) by ${(Math.abs(ratio) * 100).toFixed(2)}%, beyond the 1% tolerance in clause CG-PUR-01.`
        : `Cumulative invoice and receipt amounts are within the 1% policy tolerance (${(Math.abs(ratio) * 100).toFixed(2)}% deviation).`, ['Amounts are anonymised dataset units, not real currency.']));
    }
  }

  // ── R2: over-invoicing against order value ────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R2')!;
    if (f.lastIrCum === null || f.poAmount === null || f.poAmount <= 0) {
      out.push(mkResult(spec, 'INSUFFICIENT_DATA', 'info', [], 'clause:CG-PUR-04', [
        { nodeType: 'missing', label: 'Order value or invoice cumulative not available' },
      ], 'The order item value or the cumulative invoice amount is not recorded for this item.', []));
    } else {
      const { exceeded, ratio } = exceedsTolerance(f.lastIrCum, f.poAmount, VALUE_TOLERANCE);
      const args = { case: f.sourceCaseId, invoice_cum: f.lastIrCum, po_value: f.poAmount };
      const kfs = [fact(1, 'invoice_cumulative', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:last_ir`), fact(2, 'po_item_value', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:po`)];
      out.push(mkResult(spec, exceeded ? 'FIRED' : 'NOT_FIRED', ratio > 0.1 ? 'high' : 'medium', kfs, 'clause:CG-PUR-04', [
        { nodeType: 'fact', label: 'Cumulative invoiced amount', value: f.lastIrCum, factRef: kfs[0].factId, evidenceRef: 'BPI2019:last_ir' },
        { nodeType: 'fact', label: 'Purchase order item value', value: f.poAmount, factRef: kfs[1].factId, evidenceRef: 'BPI2019:po' },
        { nodeType: 'expression', label: 'invoice > order value + 1%', expression: `(${f.lastIrCum.toFixed(2)} − ${f.poAmount.toFixed(2)}) / ${f.poAmount.toFixed(2)} = +${(ratio * 100).toFixed(2)}%`, value: exceeded, ruleRef: 'R2' },
        { nodeType: 'conclusion', label: exceeded ? 'Over-invoiced beyond order value' : 'Invoiced within order value', value: exceeded },
      ], exceeded
        ? `The cumulative invoiced amount (${f.lastIrCum.toFixed(2)}) exceeds the purchase order item value (${f.poAmount.toFixed(2)}) by ${(ratio * 100).toFixed(2)}%, beyond the 1% tolerance in clause CG-PUR-04.`
        : `The cumulative invoiced amount stays within the order value plus the 1% tolerance.`, ['Partial deliveries can legitimately change cumulative amounts across events.']));
    }
  }

  // ── R3: invoice booked before goods receipt (flagship) ───────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R3')!;
    const applicable = grVerifiedFlow;
    if (!applicable) {
      out.push(mkResult(spec, 'NOT_APPLICABLE', 'info', [], '', [
        { nodeType: 'conclusion', label: 'Item is not on a goods-receipt-verified flow', value: f.itemCategory },
      ], `Item category "${f.itemCategory}" does not require goods-receipt-based invoice verification, so R3 does not apply.`, []));
    } else if (!f.firstIrAt || !f.firstGrAt) {
      out.push(mkResult(spec, 'INSUFFICIENT_DATA', 'info', [], 'clause:CG-PUR-02', [
        { nodeType: 'missing', label: f.firstIrAt ? 'No goods-receipt event recorded' : 'No invoice-receipt event recorded' },
      ], `R3 needs both a first invoice receipt and a first goods receipt; ${f.firstIrAt ? 'no goods receipt' : 'no invoice receipt'} is recorded for this item.`, ['A missing receipt is evaluated separately by R4.']));
    } else {
      const fired = f.firstIrAt.getTime() < f.firstGrAt.getTime();
      const clearedBeforeGr = f.firstClearAt !== null && f.firstGrAt !== null && f.firstClearAt.getTime() < f.firstGrAt.getTime();
      const args = { case: f.sourceCaseId, first_ir: f.firstIrAt.toISOString(), first_gr: f.firstGrAt.toISOString() };
      const kfs = [
        fact(1, 'first_invoice_receipt', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:first_ir`),
        fact(2, 'first_goods_receipt', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:first_gr`),
      ];
      if (clearedBeforeGr) kfs.push(fact(3, 'invoice_cleared_before_receipt', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:first_clear`));
      const lagDays = ((f.firstGrAt.getTime() - f.firstIrAt.getTime()) / 86400000).toFixed(1);
      out.push(mkResult(spec, fired ? 'FIRED' : 'NOT_FIRED', fired ? (clearedBeforeGr ? 'high' : 'medium') : 'info', kfs, 'clause:CG-PUR-02', [
        { nodeType: 'fact', label: 'First invoice receipt', value: f.firstIrAt.toISOString().slice(0, 16).replace('T', ' '), factRef: kfs[0].factId, evidenceRef: 'BPI2019:first_ir' },
        { nodeType: 'fact', label: 'First goods receipt', value: f.firstGrAt.toISOString().slice(0, 16).replace('T', ' '), factRef: kfs[1].factId, evidenceRef: 'BPI2019:first_gr' },
        { nodeType: 'expression', label: 'first invoice < first receipt', expression: `${f.firstIrAt.toISOString().slice(0, 10)} < ${f.firstGrAt.toISOString().slice(0, 10)} → invoice leads by ${lagDays} days`, value: fired, ruleRef: 'R3' },
        ...(clearedBeforeGr ? [{ nodeType: 'expression' as const, label: 'Invoice cleared before receipt', expression: `clear ${f.firstClearAt!.toISOString().slice(0, 10)} < receipt ${f.firstGrAt.toISOString().slice(0, 10)}`, value: true, ruleRef: 'R3' }] : []),
        { nodeType: 'conclusion', label: fired ? (clearedBeforeGr ? 'Invoice recorded AND cleared before goods receipt (policy exception)' : 'Invoice recorded before goods receipt (blocked state expected)') : 'Invoice follows goods receipt', value: fired },
      ], fired
        ? `The first invoice receipt (${f.firstIrAt.toISOString().slice(0, 10)}) precedes the first goods receipt (${f.firstGrAt.toISOString().slice(0, 10)}) by ${lagDays} days on a goods-receipt-verified item${clearedBeforeGr ? ', and the invoice was cleared before receipt was confirmed — clause CG-PUR-02 requires the blocked state until confirmation' : ''}. Clause CG-PUR-02 permits early recording only as a blocked state.`
        : `The invoice was recorded after the goods receipt, consistent with clause CG-PUR-02.`,
        fired && f.itemCategory === '3-way match, invoice before GR'
          ? ['This item category allows invoice-before-receipt recording, but the invoice must stay blocked until receipt.']
          : ['Recording an invoice before receipt is permitted as a blocked state; severity rises to HIGH only when the invoice is cleared before confirmation.']));
    }
  }

  // ── R4: missing goods receipt for a three-way item ────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R4')!;
    if (!threeWay) {
      out.push(mkResult(spec, 'NOT_APPLICABLE', 'info', [], '', [
        { nodeType: 'conclusion', label: 'Not a three-way match item', value: f.itemCategory },
      ], `Item category "${f.itemCategory}" does not require three-way matching.`, []));
    } else {
      const fired = f.grCount === 0;
      const args = { case: f.sourceCaseId, gr_events: f.grCount };
      const kfs = [fact(1, 'goods_receipt_events', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:gr_events`)];
      out.push(mkResult(spec, fired ? 'FIRED' : 'NOT_FIRED', 'high', kfs, 'clause:CG-PUR-03', [
        { nodeType: 'fact', label: 'Goods-receipt events recorded', value: f.grCount, factRef: kfs[0].factId, evidenceRef: 'BPI2019:gr_events' },
        { nodeType: 'expression', label: 'three-way item AND receipts == 0', expression: `category="${f.itemCategory}" AND receipts=${f.grCount}`, value: fired, ruleRef: 'R4' },
        { nodeType: 'conclusion', label: fired ? 'Missing-receipt exception' : 'Receipt recorded', value: fired },
      ], fired
        ? `This three-way match item has no recorded goods receipt in the source events${f.irCount > 0 ? ', while invoice receipts exist' : ''}. Clause CG-PUR-03 requires a recorded receipt before clearance.`
        : `A goods receipt is recorded (${f.grCount} event${f.grCount === 1 ? '' : 's'}).`,
        ['Absence of a receipt event in the log is treated as a missing record, not proof that no delivery happened; Receiving & Warehouse must confirm.']));
    }
  }

  // ── R5: invoice without order linkage ─────────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R5')!;
    const args = { case: f.sourceCaseId, ir_events: f.irCount };
    const kfs = [fact(1, 'purchase_document_linked', args, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:doc`)];
    out.push(mkResult(spec, 'NOT_APPLICABLE', 'info', kfs, 'clause:CG-PUR-05', [
      { nodeType: 'fact', label: 'Item linked to purchasing document', value: true, factRef: kfs[0].factId, evidenceRef: 'BPI2019:doc' },
      { nodeType: 'conclusion', label: 'Order linkage present by construction', value: true },
    ], 'Every BPI 2019 purchase-item case is constructed from a purchasing document line, so invoice-to-order linkage is present by construction. Unmatched invoices are evaluated in the separate invoice laboratory.', ['R5 fires only when linkage data is absent — not the case in this dataset.']));
  }

  // ── R6: duplicate invoice candidate ───────────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R6')!;
    const fired = f.duplicateIrWindows.length > 0;
    const kfs = f.duplicateIrWindows.map((w, i) => fact(i + 1, 'duplicate_invoice_candidate', { case: f.sourceCaseId, from: w.from, to: w.to, amount: w.amount }, 'REAL_SOURCE', `BPI2019:${f.sourceCaseId}:ir`));
    out.push(mkResult(spec, fired ? 'FIRED' : 'NOT_FIRED', 'low', kfs, 'clause:CG-PUR-06', [
      { nodeType: 'expression', label: '≥2 invoice receipts, identical cumulative amount, ≤7 days', expression: `windows=${f.duplicateIrWindows.length}`, value: fired, ruleRef: 'R6' },
      { nodeType: 'conclusion', label: fired ? 'Duplicate-invoice candidate (review lead)' : 'No duplicate pattern', value: fired },
    ], fired
      ? `${f.duplicateIrWindows.length} invoice-receipt window${f.duplicateIrWindows.length === 1 ? '' : 's'} show identical cumulative amounts recorded within seven days — a review lead, not proof of duplicate payment.`
      : 'No two invoice receipts with identical cumulative amounts appear within a seven-day window.',
      ['A candidate is a lead only; payment-ledger confirmation is required before action.']));
  }

  // ── R7: debarment screening (Track B only) ─────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R7')!;
    out.push(mkResult(spec, 'NOT_APPLICABLE', 'info', [], 'clause:CG-PUR-10', [
      { nodeType: 'conclusion', label: 'Runs in the separate screening laboratory only', value: true },
    ], 'Supplier debarment screening runs in the separate benchmark laboratory against a dated World Bank list snapshot. It is deliberately not joined to anonymised BPI vendor identifiers.', ['No cross-dataset identity join is permitted between the BPI company records and the screening list.']));
  }

  // ── R8: policy edition in force ───────────────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R8')!;
    const args = { profile: 'B', edition: '2024-1', effective: '2024-01-01' };
    const kfs = [fact(1, 'policy_profile_selected', args, 'SYNTHETIC_DEMO', 'policy:profile-B')];
    out.push(mkResult(spec, 'FIRED', 'info', kfs, 'clause:CG-PUR-08', [
      { nodeType: 'fact', label: 'Policy profile B selected', value: 'MARZ Procurement & Payment Policy, edition 2024-1', factRef: kfs[0].factId, evidenceRef: 'policy:CG-2024-1' },
      { nodeType: 'conclusion', label: 'Edition resolved for the assessment date', value: '2024-1' },
    ], 'The active policy profile is B (MARZ internal demonstration policy), edition 2024-1, effective 2024-01-01. The government reference library (Profile A) is available for edition comparison and is not applied to the BPI source company.', ['Profile A carries a jurisdiction caveat and is never treated as binding on the source company.']));
  }

  // ── R10: delegation (evaluated at approval time) ──────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R10')!;
    out.push(mkResult(spec, 'NOT_APPLICABLE', 'info', [], 'clause:CG-PUR-07', [
      { nodeType: 'conclusion', label: 'Evaluated at approval time by the governance engine', value: true },
    ], 'R10 (approver delegated authority, separation of duties) is evaluated by the governance engine when a proposed action is decided — not during the audit run.', []));
  }

  // ── R9: aggregation (always last) ──────────────────────────────────────
  {
    const spec = RULE_CATALOG.find((r) => r.id === 'R9')!;
    const fired = out.filter((r) => r.status === 'FIRED' && r.ruleId !== 'R8');
    const severity = fired.reduce((acc, r) => severityMax(acc, r.severity), 'none');
    const kfs = [fact(1, 'fired_exception_count', { case: f.sourceCaseId, count: fired.length }, 'DERIVED', `krn:${f.sourceCaseId}`)];
    out.push(mkResult(spec, fired.length > 0 ? 'FIRED' : 'NOT_FIRED', 'info', kfs, 'clause:CG-PUR-09', [
      { nodeType: 'expression', label: 'severity = max(fired rules)', expression: fired.length ? fired.map((r) => `${r.ruleId}(${r.severity})`).join(' ⊕ ') : 'no fired exceptions', value: severity, ruleRef: 'R9' },
      { nodeType: 'conclusion', label: `Case severity: ${severity}`, value: severity },
    ], fired.length
      ? `${fired.length} exception${fired.length === 1 ? '' : 's'} fired (${fired.map((r) => r.ruleId).join(', ')}). Aggregated case severity is ${severity.toUpperCase()} per clause CG-PUR-09.`
      : 'No exceptions fired; aggregated case severity is NONE.',
      ['Case severity is a versioned aggregation rule, not a legal judgement.']));
  }

  return out;
}

function mkResult(
  spec: { id: string; title: string; check: string; clause: string },
  status: RuleResultOut['status'],
  severity: RuleResultOut['severity'],
  facts: KFact[],
  evidenceRef: string,
  proof: ProofNode[],
  explanation: string,
  limitations: string[]
): RuleResultOut {
  const proofId = `proof_${shortHash(spec.id + status + explanation, 12)}`;
  return {
    ruleId: spec.id,
    ruleVersion: RULE_SET_VERSION,
    status,
    severity,
    factsUsed: facts.map((x) => x.factId),
    evidenceRefs: [evidenceRef, ...facts.map((x) => x.sourceLocator)].filter(Boolean),
    proofId,
    proof,
    explanation,
    limitations,
  };
}

export const KRN_RULE_SET_VERSION = RULE_SET_VERSION;
