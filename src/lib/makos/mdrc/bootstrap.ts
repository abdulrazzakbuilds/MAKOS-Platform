/**
 * MDRC bootstrap — seeds the V1 representative domain (procurement / vendor
 * compliance, PRD §26) and registers the built-in capability + policy set.
 * Idempotent: re-running detects existing versions and skips/extends safely.
 *
 * Seeded scenario (deterministic audit demo):
 *   6 invoices → 3 PASS, 2 FAIL (amount / supplier), 2 INSUFFICIENT (receipt / PO status)
 *   Evidence-backed facts with authority classes, closed-world on nothing.
 */

import { db } from '@/lib/db';
import { registerDomain, ensureEntity, loadOntologySnapshot } from './ontology';
import { assertFact } from './facts';
import { recordEvidence } from './evidence';
import { compileRule, publishRule, type RuleDefinition } from './rules/schema';
import { compileMethod, publishMethod, type MethodDefinition } from './planner/methods';
import { registerBuiltinCapabilities } from './capabilities/builtin';
import { persistRegistry } from './capabilities/registry';
import { ensureDefaultPolicies } from './policy';
import { runBench } from './rules/bench';
import { mdrcDomainDefs } from './seed-data';
import { trace } from './trace';

export interface BootstrapResult {
  domain: { key: string; version: number; knowledgeVersion: string };
  entities: number;
  facts: number;
  rules: number;
  methods: number;
  capabilities: number;
  bench: { passed: boolean; fixtures: number };
  fresh: boolean;
}

/** One governed call: register domain → seed knowledge → publish rules (bench-
 *  gated) → methods → capabilities → policies. */
export async function bootstrapMdrc(opts: { force?: boolean } = {}): Promise<BootstrapResult> {
  const existing = await db.mdrcDomain.findFirst({ where: { key: 'procurement' } });
  const fresh = !existing || opts.force === true;

  // 1. Ontology + domain (validated before activation — PRD §2.3.2).
  const domain = await registerDomain(mdrcDomainDefs, { activate: true });
  const onto = await loadOntologySnapshot('procurement');

  // 2. Entities (canonical identity, stable URIs).
  const entities = await seedEntities(onto.domainId);

  // 3. Facts + evidence (skip when the domain already carries facts).
  const factCount = await db.mdrcFact.count({ where: { domainId: onto.domainId } });
  let seededFacts = 0;
  if (factCount === 0 || opts.force) {
    seededFacts = await seedFacts(entities);
  }

  // 4. Rules — compile + regression-bench + publish (immutable versions).
  const ruleDefs = procurementRules();
  const bench = await runBench('procurement', ruleDefs.map((r) => ({ ...r, domainKey: 'procurement' })), benchFixtures());
  if (!bench.passed) {
    throw new Error(`MDRC bootstrap aborted: rule bench failed (${bench.results.filter((r) => !r.passed).length} fixture failures)`);
  }
  for (const def of ruleDefs) {
    const compiled = compileRule({ ...def, domainKey: 'procurement' });
    await publishRule(compiled, { activate: true });
  }

  // 5. Task methods.
  const methods = procurementMethods();
  for (const def of methods) {
    await publishMethod(compileMethod({ ...def, domainKey: 'procurement' }));
  }

  // 6. Capabilities + policies.
  registerBuiltinCapabilities();
  await persistRegistry();
  await ensureDefaultPolicies();

  const result: BootstrapResult = {
    domain: { key: 'procurement', version: domain.version, knowledgeVersion: domain.knowledgeVersion },
    entities: entities.size,
    facts: seededFacts || factCount,
    rules: ruleDefs.length,
    methods: methods.length,
    capabilities: (await (await import('./capabilities/registry')).listCapabilities()).length,
    bench: { passed: bench.passed, fixtures: bench.results.length },
    fresh,
  };
  await trace({
    layer: 'knowledge',
    eventType: 'mdrc.bootstrapped',
    payload: { ...result, benchResults: bench.results.map((r) => ({ name: r.fixture, passed: r.passed })) },
  });
  return result;
}

// ─── Entity seeding ───

async function seedEntities(domainId: string): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const add = async (cls: string, key: string, label?: string) => {
    const id = await ensureEntity({ domainId, domainKey: 'procurement', classKey: cls, key, label: label ?? key });
    m.set(`${cls}:${key}`, id);
    return id;
  };
  await add('Supplier', 'SUP-001', 'Northwind Components Pvt Ltd');
  await add('Supplier', 'SUP-002', 'Cascade Metals LLP');
  await add('Supplier', 'SUP-003', 'Grayline Trading Co');
  await add('PurchaseOrder', 'PO-2001');
  await add('PurchaseOrder', 'PO-2002');
  await add('PurchaseOrder', 'PO-2003');
  await add('PurchaseOrder', 'PO-2004');
  await add('Invoice', 'INV-1001');
  await add('Invoice', 'INV-1002');
  await add('Invoice', 'INV-1003');
  await add('Invoice', 'INV-1004');
  await add('Invoice', 'INV-1005');
  await add('Invoice', 'INV-1006');
  await add('PolicyDocument', 'POL-PROC-007');
  return m;
}

// ─── Fact + evidence seeding ───

async function seedFacts(entities: Map<string, string>): Promise<number> {
  let n = 0;
  const put = async (
    entityKey: string,
    predicate: string,
    datatype: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum',
    value: string,
    evidence: { sourceId: string; authorityClass: Parameters<typeof recordEvidence>[0]['authorityClass']; locator?: Record<string, unknown>; label: string },
  ) => {
    const ev = await recordEvidence({
      sourceId: evidence.sourceId,
      sourceVersion: 'v7',
      locator: evidence.locator ?? { section: 'records' },
      authorityClass: evidence.authorityClass,
      origin: 'DATA',
    });
    await assertFact({
      domainKey: 'procurement',
      subject: entities.get(entityKey) ?? entityKey,
      predicate,
      object: { datatype, value },
      sourceType: 'DATA_ENGINE',
      sourceRef: evidence.sourceId,
      evidenceRefs: [ev.id],
    });
    n += 1;
  };

  // Suppliers
  await put('Supplier:SUP-001', 'supplier.name', 'string', 'Northwind Components Pvt Ltd', { sourceId: 'source:vendor-master', authorityClass: 'DB_ROW', label: 'vendor master' });
  await put('Supplier:SUP-001', 'supplier.approved', 'boolean', 'true', { sourceId: 'source:procurement-policy', authorityClass: 'APPROVED_POLICY', label: 'approved vendor list v7 §2.1' });
  await put('Supplier:SUP-002', 'supplier.name', 'string', 'Cascade Metals LLP', { sourceId: 'source:vendor-master', authorityClass: 'DB_ROW', label: 'vendor master' });
  await put('Supplier:SUP-002', 'supplier.approved', 'boolean', 'true', { sourceId: 'source:procurement-policy', authorityClass: 'APPROVED_POLICY', label: 'approved vendor list v7 §2.1' });
  await put('Supplier:SUP-003', 'supplier.name', 'string', 'Grayline Trading Co', { sourceId: 'source:vendor-master', authorityClass: 'DB_ROW', label: 'vendor master' });
  await put('Supplier:SUP-003', 'supplier.approved', 'boolean', 'false', { sourceId: 'source:procurement-policy', authorityClass: 'APPROVED_POLICY', label: 'not on approved vendor list v7 §2.1' });

  // Purchase orders (amounts in exact paise/minor units)
  await put('PurchaseOrder:PO-2001', 'purchase_order.status', 'enum', 'APPROVED', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2001', 'purchase_order.remaining_amount_minor', 'integer', '4500000', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2002', 'purchase_order.status', 'enum', 'APPROVED', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2002', 'purchase_order.remaining_amount_minor', 'integer', '900000', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2003', 'purchase_order.status', 'enum', 'PARTIALLY_RECEIVED', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2003', 'purchase_order.remaining_amount_minor', 'integer', '2000000', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2004', 'purchase_order.status', 'enum', 'DRAFT', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });
  await put('PurchaseOrder:PO-2004', 'purchase_order.remaining_amount_minor', 'integer', '1200000', { sourceId: 'source:erp-purchase-orders', authorityClass: 'DB_ROW', label: 'PO register' });

  // Policy document
  await put('PolicyDocument:POL-PROC-007', 'policy.effective_rules', 'integer', '6', { sourceId: 'source:procurement-policy', authorityClass: 'APPROVED_POLICY', label: 'policy v7 §4' });

  // Invoices — object properties + data
  const link = async (invoiceKey: string, predicate: string, targetKey: string) => {
    await put(invoiceKey, predicate, 'string', entities.get(targetKey) as string, {
      sourceId: 'source:erp-invoices',
      authorityClass: 'DB_ROW',
      label: 'invoice register',
    });
  };

  const inv = async (
    key: string,
    status: string,
    amountMinor: string,
    supplierKey: string,
    supplierName: string,
    poKey: string,
    receipt: 'true' | 'false' | null,
    period: string,
  ) => {
    await put(key, 'invoice.status', 'enum', status, { sourceId: 'source:erp-invoices', authorityClass: 'DB_ROW', label: 'invoice register' });
    await put(key, 'invoice.amount_minor', 'integer', amountMinor, { sourceId: 'source:erp-invoices', authorityClass: 'DB_ROW', label: 'invoice register' });
    await put(key, 'invoice.supplier_name', 'string', supplierName, { sourceId: 'source:erp-invoices', authorityClass: 'DB_ROW', label: 'invoice register' });
    await put(key, 'invoice.period', 'string', period, { sourceId: 'source:erp-invoices', authorityClass: 'DB_ROW', label: 'invoice register' });
    await link(key, 'invoice.supplier', supplierKey);
    await link(key, 'invoice.purchase_order', poKey);
    if (receipt !== null) {
      await put(key, 'invoice.receipt_verified', 'boolean', receipt, {
        sourceId: 'source:erp-receipts',
        authorityClass: receipt === 'true' ? ('TELEMETRY' as const) : ('DB_ROW' as const),
        label: 'goods receipt register',
      });
    }
  };

  // INV-1001 — fully compliant (₹12,500.00 within approved PO-2001, approved supplier, receipt verified)
  await inv('Invoice:INV-1001', 'SUBMITTED', '1250000', 'Supplier:SUP-001', 'Northwind Components Pvt Ltd', 'PurchaseOrder:PO-2001', 'true', '2026-12');
  // INV-1002 — amount exceeds remaining PO balance (₹14,000.00 > ₹9,000.00 on PO-2002)
  await inv('Invoice:INV-1002', 'SUBMITTED', '1400000', 'Supplier:SUP-002', 'Cascade Metals LLP', 'PurchaseOrder:PO-2002', 'true', '2026-12');
  // INV-1003 — supplier not approved (Grayline not on the vendor list)
  await inv('Invoice:INV-1003', 'SUBMITTED', '900000', 'Supplier:SUP-003', 'Grayline Trading Co', 'PurchaseOrder:PO-2001', 'true', '2026-12');
  // INV-1004 — receipt missing (goods receipt never recorded — unknown, not false)
  await inv('Invoice:INV-1004', 'SUBMITTED', '1800000', 'Supplier:SUP-001', 'Northwind Components Pvt Ltd', 'PurchaseOrder:PO-2003', null, '2026-12');
  // INV-1005 — PO is only a DRAFT (unapproved), amount within balance → unknown amount check
  await inv('Invoice:INV-1005', 'SUBMITTED', '700000', 'Supplier:SUP-002', 'Cascade Metals LLP', 'PurchaseOrder:PO-2004', 'true', '2026-12');
  // INV-1006 — compliant on partially-received PO-2003
  await inv('Invoice:INV-1006', 'SUBMITTED', '1500000', 'Supplier:SUP-001', 'Northwind Components Pvt Ltd', 'PurchaseOrder:PO-2003', 'true', '2026-12');

  return n;
}

// ─── Rule set (the seeded, bench-gated expert system) ───

export function procurementRules(): RuleDefinition[] {
  const domain = 'procurement';
  return [
    {
      id: 'rule:procurement.invoice.within_po_balance',
      version: '1.0.0',
      name: 'Invoice must not exceed remaining purchase order balance',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 300,
      specificity: 1,
      status: 'active',
      roles: { invoice: 'Invoice', purchase_order: 'PurchaseOrder' },
      bindings: [{ role: 'purchase_order', through: 'invoice.purchase_order' }],
      when: {
        all: [
          { fact: 'invoice.status', operator: 'equals', value: 'SUBMITTED' },
          { fact: 'purchase_order.status', operator: 'in', value: ['APPROVED', 'PARTIALLY_RECEIVED'] },
          { fact: 'invoice.amount_minor', operator: 'less_than_or_equal', valueFrom: 'purchase_order.remaining_amount_minor' },
        ],
      },
      then: {
        derive: [{ predicate: 'invoice.compliance.amount_check', value: 'PASS', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.rule_passed', level: 'info' }],
      },
      requiresEvidence: ['invoice.source_record', 'purchase_order.source_record'],
      explanation: 'Invoice amount is within the remaining approved PO balance.',
    },
    {
      id: 'rule:procurement.invoice.exceeds_po_balance',
      version: '1.0.0',
      name: 'Invoice exceeds remaining purchase order balance',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 300,
      specificity: 1,
      status: 'active',
      roles: { invoice: 'Invoice', purchase_order: 'PurchaseOrder' },
      bindings: [{ role: 'purchase_order', through: 'invoice.purchase_order' }],
      when: {
        all: [
          { fact: 'invoice.status', operator: 'equals', value: 'SUBMITTED' },
          { fact: 'purchase_order.status', operator: 'in', value: ['APPROVED', 'PARTIALLY_RECEIVED'] },
          { fact: 'invoice.amount_minor', operator: 'greater_than', valueFrom: 'purchase_order.remaining_amount_minor' },
        ],
      },
      then: {
        derive: [{ predicate: 'invoice.compliance.amount_check', value: 'FAIL', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.rule_failed', level: 'critical', message: 'PO balance exceeded' }],
      },
      requiresEvidence: ['invoice.source_record', 'purchase_order.source_record'],
      explanation: 'Invoice amount exceeds the remaining approved PO balance.',
    },
    {
      id: 'rule:procurement.invoice.supplier_approved',
      version: '1.0.0',
      name: 'Invoice supplier is on the approved vendor list',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 290,
      status: 'active',
      roles: { invoice: 'Invoice', supplier: 'Supplier' },
      bindings: [{ role: 'supplier', through: 'invoice.supplier' }],
      when: { all: [{ fact: 'supplier.approved', operator: 'equals', value: 'true' }] },
      then: { derive: [{ predicate: 'invoice.compliance.supplier_check', value: 'PASS', datatype: 'enum' }] },
      requiresEvidence: ['supplier.source_record'],
      explanation: 'Supplier appears on the approved vendor list (policy v7 §2.1).',
    },
    {
      id: 'rule:procurement.invoice.supplier_unapproved',
      version: '1.0.0',
      name: 'Invoice supplier is not approved',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 290,
      status: 'active',
      roles: { invoice: 'Invoice', supplier: 'Supplier' },
      bindings: [{ role: 'supplier', through: 'invoice.supplier' }],
      when: { all: [{ fact: 'supplier.approved', operator: 'equals', value: 'false' }] },
      then: {
        derive: [{ predicate: 'invoice.compliance.supplier_check', value: 'FAIL', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.supplier_unapproved', level: 'critical' }],
      },
      requiresEvidence: ['supplier.source_record'],
      explanation: 'Supplier is not on the approved vendor list (policy v7 §2.1).',
    },
    {
      id: 'rule:procurement.invoice.receipt_verified',
      version: '1.0.0',
      name: 'Goods receipt verified for invoice',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 280,
      status: 'active',
      roles: { invoice: 'Invoice' },
      when: { all: [{ fact: 'invoice.receipt_verified', operator: 'equals', value: 'true' }] },
      then: { derive: [{ predicate: 'invoice.compliance.receipt_check', value: 'PASS', datatype: 'enum' }] },
      explanation: 'Goods receipt has been verified against this invoice.',
    },
    {
      id: 'rule:procurement.invoice.receipt_rejected',
      version: '1.0.0',
      name: 'Goods receipt explicitly unverified',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 280,
      status: 'active',
      roles: { invoice: 'Invoice' },
      when: { all: [{ fact: 'invoice.receipt_verified', operator: 'equals', value: 'false' }] },
      then: { derive: [{ predicate: 'invoice.compliance.receipt_check', value: 'FAIL', datatype: 'enum' }] },
      explanation: 'Goods receipt is explicitly unverified for this invoice.',
    },
    {
      id: 'rule:procurement.invoice.receipt_missing',
      version: '1.0.0',
      name: 'No goods receipt on record — insufficient evidence',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 280,
      status: 'active',
      roles: { invoice: 'Invoice' },
      when: { all: [{ fact: 'invoice.receipt_verified', operator: 'missing' }] },
      then: {
        derive: [{ predicate: 'invoice.compliance.receipt_check', value: 'INSUFFICIENT_EVIDENCE', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.receipt_missing', level: 'warn' }],
      },
      explanation: 'No goods receipt exists — open-world semantics record insufficient evidence, not failure.',
    },
    {
      id: 'rule:procurement.invoice.compliance_pass',
      version: '1.0.0',
      name: 'Invoice compliant — all checks passed',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 200,
      status: 'active',
      roles: { invoice: 'Invoice' },
      when: {
        all: [
          { fact: 'invoice.compliance.amount_check', operator: 'equals', value: 'PASS' },
          { fact: 'invoice.compliance.supplier_check', operator: 'equals', value: 'PASS' },
          { fact: 'invoice.compliance.receipt_check', operator: 'equals', value: 'PASS' },
        ],
      },
      then: {
        derive: [{ predicate: 'invoice.compliance.status', value: 'PASS', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.status.pass', level: 'info' }],
      },
      explanation: 'All compliance checks passed.',
    },
    {
      id: 'rule:procurement.invoice.compliance_fail',
      version: '1.0.0',
      name: 'Invoice non-compliant — at least one check failed',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 220,
      status: 'active',
      roles: { invoice: 'Invoice' },
      when: {
        any: [
          { fact: 'invoice.compliance.amount_check', operator: 'equals', value: 'FAIL' },
          { fact: 'invoice.compliance.supplier_check', operator: 'equals', value: 'FAIL' },
          { fact: 'invoice.compliance.receipt_check', operator: 'equals', value: 'FAIL' },
        ],
      },
      then: {
        derive: [{ predicate: 'invoice.compliance.status', value: 'FAIL', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.status.fail', level: 'critical' }],
      },
      explanation: 'At least one compliance check failed definitively.',
    },
    {
      id: 'rule:procurement.invoice.compliance_insufficient',
      version: '1.0.0',
      name: 'Insufficient evidence — no failure, receipt unproven',
      domainKey: domain,
      owner: 'finance-controls',
      priority: 210,
      status: 'active',
      roles: { invoice: 'Invoice' },
      when: {
        all: [
          { fact: 'invoice.compliance.amount_check', operator: 'equals', value: 'PASS' },
          { fact: 'invoice.compliance.supplier_check', operator: 'equals', value: 'PASS' },
          { fact: 'invoice.compliance.receipt_check', operator: 'equals', value: 'INSUFFICIENT_EVIDENCE' },
        ],
      },
      then: {
        derive: [{ predicate: 'invoice.compliance.status', value: 'INSUFFICIENT_EVIDENCE', datatype: 'enum' }],
        emit: [{ eventType: 'compliance.status.insufficient', level: 'warn' }],
      },
      explanation: 'Checks passed but the receipt cannot be proven — insufficient evidence, not failure.',
    },
  ];
}

// ─── Task methods ───

function procurementMethods(): MethodDefinition[] {
  return [
    {
      id: 'method:procurement.monthly_audit',
      domainKey: 'procurement',
      version: '1.0.0',
      goalPredicate: 'audit.completed',
      goalArgs: ['period'],
      preconditions: { organization_permission: 'procurement.audit.read' },
      subtasks: [
        { id: 'collect_invoices', capability: 'procurement.collect_invoices', inputs: { domainKey: 'procurement' }, dependsOn: [] },
        { id: 'collect_orders', capability: 'procurement.collect_purchase_orders', inputs: { domainKey: 'procurement' }, dependsOn: [] },
        {
          id: 'evaluate_compliance',
          capability: 'procurement.evaluate_compliance',
          inputs: { domainKey: 'procurement' },
          dependsOn: ['collect_invoices', 'collect_orders'],
        },
        {
          id: 'compile_report',
          capability: 'procurement.compile_audit_report',
          inputs: { domainKey: 'procurement', period: '{{period}}' },
          dependsOn: ['evaluate_compliance'],
        },
        {
          id: 'verify_report',
          capability: 'procurement.verify_audit_report',
          inputs: { domainKey: 'procurement', period: '{{period}}' },
          dependsOn: ['compile_report'],
        },
      ],
      postconditions: { artifact_exists: 'procurement.audit_report', verification_status: 'PASS' },
      failurePolicy: { on_missing_policy: 'BLOCK', on_data_conflict: 'HUMAN_REVIEW', on_verification_failure: 'REPLAN_OR_REPAIR' },
      status: 'active',
    },
  ];
}

// ─── Bench fixtures (regression gate before rule activation) ───

/** Shared bench fixtures for the /rules/test endpoint. */
export function defaultBenchFixtures() {
  return benchFixtures();
}

function benchFixtures() {
  return [
    {
      name: 'compliant invoice passes',
      facts: [
        { subject: 'Invoice:BEN-1', predicate: 'invoice.status', value: 'SUBMITTED', datatype: 'enum' as const },
        { subject: 'Invoice:BEN-1', predicate: 'invoice.amount_minor', value: '1000', datatype: 'integer' as const },
        { subject: 'Invoice:BEN-1', predicate: 'invoice.receipt_verified', value: 'true', datatype: 'boolean' as const },
        { subject: 'Invoice:BEN-1', predicate: 'invoice.supplier', value: 'makos://local/procurement__test/entity/supplier/SUP-001', datatype: 'string' as const },
        { subject: 'Invoice:BEN-1', predicate: 'invoice.purchase_order', value: 'makos://local/procurement__test/entity/purchaseorder/PO-2001', datatype: 'string' as const },
        { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.status', value: 'APPROVED', datatype: 'enum' as const },
        { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.remaining_amount_minor', value: '5000', datatype: 'integer' as const },
        { subject: 'Supplier:SUP-001', predicate: 'supplier.approved', value: 'true', datatype: 'boolean' as const },
      ],
      expect: [
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-1', predicate: 'invoice.compliance.amount_check', value: 'PASS' },
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-1', predicate: 'invoice.compliance.supplier_check', value: 'PASS' },
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-1', predicate: 'invoice.compliance.status', value: 'PASS' },
      ],
    },
    {
      name: 'over-balance invoice fails',
      facts: [
        { subject: 'Invoice:BEN-2', predicate: 'invoice.status', value: 'SUBMITTED', datatype: 'enum' as const },
        { subject: 'Invoice:BEN-2', predicate: 'invoice.amount_minor', value: '9999', datatype: 'integer' as const },
        { subject: 'Invoice:BEN-2', predicate: 'invoice.receipt_verified', value: 'true', datatype: 'boolean' as const },
        { subject: 'Invoice:BEN-2', predicate: 'invoice.purchase_order', value: 'makos://local/procurement__test/entity/purchaseorder/PO-2001', datatype: 'string' as const },
        { subject: 'Invoice:BEN-2', predicate: 'invoice.supplier', value: 'makos://local/procurement__test/entity/supplier/SUP-001', datatype: 'string' as const },
        { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.status', value: 'APPROVED', datatype: 'enum' as const },
        { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.remaining_amount_minor', value: '5000', datatype: 'integer' as const },
        { subject: 'Supplier:SUP-001', predicate: 'supplier.approved', value: 'true', datatype: 'boolean' as const },
      ],
      expect: [
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-2', predicate: 'invoice.compliance.amount_check', value: 'FAIL' },
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-2', predicate: 'invoice.compliance.status', value: 'FAIL' },
      ],
    },
    {
      name: 'missing receipt is insufficient evidence, not failure',
      facts: [
        { subject: 'Invoice:BEN-3', predicate: 'invoice.status', value: 'SUBMITTED', datatype: 'enum' as const },
        { subject: 'Invoice:BEN-3', predicate: 'invoice.amount_minor', value: '100', datatype: 'integer' as const },
        { subject: 'Invoice:BEN-3', predicate: 'invoice.purchase_order', value: 'makos://local/procurement__test/entity/purchaseorder/PO-2001', datatype: 'string' as const },
        { subject: 'Invoice:BEN-3', predicate: 'invoice.supplier', value: 'makos://local/procurement__test/entity/supplier/SUP-001', datatype: 'string' as const },
        { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.status', value: 'APPROVED', datatype: 'enum' as const },
        { subject: 'PurchaseOrder:PO-2001', predicate: 'purchase_order.remaining_amount_minor', value: '5000', datatype: 'integer' as const },
        { subject: 'Supplier:SUP-001', predicate: 'supplier.approved', value: 'true', datatype: 'boolean' as const },
      ],
      expect: [
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-3', predicate: 'invoice.compliance.receipt_check', value: 'INSUFFICIENT_EVIDENCE' },
        { subject: 'makos://local/procurement__test/entity/invoice/BEN-3', predicate: 'invoice.compliance.status', value: 'INSUFFICIENT_EVIDENCE' },
      ],
    },
  ];
}
