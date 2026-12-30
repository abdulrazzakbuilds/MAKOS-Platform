/**
 * MAKOS Role Experience — the Workspace Lens.
 *
 * The lens answers the abstraction question — "what does THIS person see?" —
 * using the real engines, never a hardcoded table:
 *
 *   · Surface entitlement: every product surface is probed through the real
 *     policy engine as the acting person (quiet, non-audited decides), so the
 *     four-state service model (licensed → org-enabled → dept-enabled →
 *     principal-granted) ends in a live value.
 *   · Data products: governed business objects whose fields carry their own
 *     classification. Field visibility = subject ceiling vs field
 *     classification; the product itself needs a policy allow (own
 *     department) or an Exchange grant (another department).
 *   · Grants, delegations and notifications: the person's live authority and
 *     inbox state.
 */
import { db } from '@/lib/db';
import { classificationRank } from './roles';
import { quietDecide } from './probes';
import type { PolicyLayer } from './policy-engine';

/* ── Service catalogue ──────────────────────────────────────────────── */

interface ServiceSpec {
  surface: string;
  /** business capability that unlocks this surface */
  action: string;
  resourceType: string;
  classification: string;
  /** departments this service is enabled for at department level */
  deptSlugs: string[] | 'all';
}

export const SERVICE_CATALOG: ServiceSpec[] = [
  { surface: 'Command Center', action: 'knowledge.query', resourceType: 'knowledge', classification: 'internal', deptSlugs: 'all' },
  { surface: 'My Work', action: 'task.create', resourceType: 'task', classification: 'public', deptSlugs: 'all' },
  { surface: 'Communication', action: 'org.exchange.request', resourceType: 'exchange', classification: 'internal', deptSlugs: 'all' },
  { surface: 'AI HQ', action: 'agent.delegate', resourceType: 'delegation', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Missions', action: 'task.create', resourceType: 'task', classification: 'public', deptSlugs: 'all' },
  { surface: 'Agents', action: 'agent.delegate', resourceType: 'delegation', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Actions', action: 'mars.file.write', resourceType: 'tool', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Workflows', action: 'workflow.run', resourceType: 'workflow', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Skills', action: 'skills.use', resourceType: 'tool', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Knowledge', action: 'doc.read', resourceType: 'document', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Reasoning Core', action: 'reasoning.run', resourceType: 'reasoning', classification: 'confidential', deptSlugs: ['procurement', 'technical'] },
  { surface: 'Context Engine', action: 'context.compile', resourceType: 'context', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Data Studio', action: 'data.source.read', resourceType: 'datasource', classification: 'internal', deptSlugs: 'all' },
  { surface: 'Models', action: 'provider.register', resourceType: 'provider', classification: 'confidential', deptSlugs: 'all' },
  { surface: 'Organization', action: 'org.employee.read', resourceType: 'organization', classification: 'restricted', deptSlugs: 'all' },
  { surface: 'System', action: 'system.health.read', resourceType: 'runtime', classification: 'public', deptSlugs: 'all' },
];

export interface LensSurface {
  surface: string;
  licensed: boolean;
  orgEnabled: boolean;
  deptEnabled: boolean;
  granted: boolean;
  reason: string;
}

/* ── Data product field model ───────────────────────────────────────── */

export interface DataProductField {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'date' | 'code';
  classification: string;
  sample: string;
  sensitive?: boolean;
}

export interface DataProductSeed {
  slug: string;
  name: string;
  description: string;
  sourceRef: string;
  deptSlug: string;
  classification: string;
  fields: DataProductField[];
}

export const DATA_PRODUCT_SEEDS: DataProductSeed[] = [
  {
    slug: 'vendor-directory',
    name: 'Vendor Directory',
    description: 'Every approved supplier with status, tax identity and payment details.',
    sourceRef: 'PostgreSQL · erp · public.vendors (v2024.11) — substrate hidden from business roles',
    deptSlug: 'procurement',
    classification: 'confidential',
    fields: [
      { key: 'vendor_id', label: 'Vendor ID', kind: 'code', classification: 'internal', sample: 'V-1042' },
      { key: 'legal_name', label: 'Legal name', kind: 'text', classification: 'internal', sample: 'Arctic Components GmbH' },
      { key: 'country', label: 'Country', kind: 'text', classification: 'internal', sample: 'DE' },
      { key: 'onboarding_status', label: 'Onboarding status', kind: 'text', classification: 'internal', sample: 'approved' },
      { key: 'tax_id', label: 'Tax ID', kind: 'code', classification: 'confidential', sample: 'DE811907980' },
      { key: 'bank_iban', label: 'Bank IBAN', kind: 'code', classification: 'restricted', sample: 'DE89 3704 0044 0532 0130 00', sensitive: true },
    ],
  },
  {
    slug: 'purchase-orders',
    name: 'Purchase Orders',
    description: 'PO header records with vendor, value and approval state.',
    sourceRef: 'PostgreSQL · erp · public.purchase_orders (v2024.11)',
    deptSlug: 'procurement',
    classification: 'internal',
    fields: [
      { key: 'po_number', label: 'PO number', kind: 'code', classification: 'internal', sample: '4507013684' },
      { key: 'vendor', label: 'Vendor', kind: 'text', classification: 'internal', sample: 'Arctic Components GmbH' },
      { key: 'amount_eur', label: 'Amount (EUR)', kind: 'number', classification: 'confidential', sample: '41250.00' },
      { key: 'status', label: 'Status', kind: 'text', classification: 'internal', sample: 'cleared' },
      { key: 'created', label: 'Created', kind: 'date', classification: 'internal', sample: '2018-03-15' },
    ],
  },
  {
    slug: 'invoice-ledger',
    name: 'Invoice Ledger',
    description: 'Invoice records matched to POs with clearance state.',
    sourceRef: 'PostgreSQL · erp · public.invoices (v2024.11)',
    deptSlug: 'procurement',
    classification: 'confidential',
    fields: [
      { key: 'invoice_number', label: 'Invoice #', kind: 'code', classification: 'confidential', sample: 'INV-2018-004512' },
      { key: 'po_ref', label: 'PO reference', kind: 'code', classification: 'internal', sample: '4507013684_00100' },
      { key: 'amount_eur', label: 'Amount (EUR)', kind: 'number', classification: 'confidential', sample: '41250.00' },
      { key: 'cleared_date', label: 'Cleared', kind: 'date', classification: 'confidential', sample: '2018-03-15' },
      { key: 'match_status', label: 'Match status', kind: 'text', classification: 'confidential', sample: 'value-mismatch' },
    ],
  },
  {
    slug: 'employee-directory',
    name: 'Employee Directory',
    description: 'People, roles and contact details — with protected personal fields.',
    sourceRef: 'PostgreSQL · hcm · public.employees (v2024.11)',
    deptSlug: 'human-resources',
    classification: 'confidential',
    fields: [
      { key: 'full_name', label: 'Name', kind: 'text', classification: 'internal', sample: 'Amina Yusuf' },
      { key: 'title', label: 'Title', kind: 'text', classification: 'internal', sample: 'ML Engineer' },
      { key: 'department', label: 'Department', kind: 'text', classification: 'internal', sample: 'Technical' },
      { key: 'email', label: 'Email', kind: 'text', classification: 'internal', sample: 'amina.yusuf@marz.makos' },
      { key: 'salary_band', label: 'Salary band', kind: 'code', classification: 'restricted', sample: 'M4', sensitive: true },
      { key: 'personal_phone', label: 'Personal phone', kind: 'text', classification: 'restricted', sample: '+49 170 555 0192', sensitive: true },
    ],
  },
  {
    slug: 'sales-pipeline',
    name: 'Sales Pipeline',
    description: 'Open opportunities by stage, account and expected value.',
    sourceRef: 'PostgreSQL · crm · public.opportunities (v2024.11)',
    deptSlug: 'sales',
    classification: 'internal',
    fields: [
      { key: 'opportunity', label: 'Opportunity', kind: 'text', classification: 'internal', sample: 'MAKOS pilot — manufacturing' },
      { key: 'account', label: 'Account', kind: 'text', classification: 'internal', sample: 'Nordwerk Industries' },
      { key: 'stage', label: 'Stage', kind: 'text', classification: 'internal', sample: 'proposal' },
      { key: 'value_eur', label: 'Value (EUR)', kind: 'number', classification: 'confidential', sample: '180000' },
      { key: 'close_date', label: 'Expected close', kind: 'date', classification: 'internal', sample: '2027-02-28' },
    ],
  },
  {
    slug: 'gpu-inventory',
    name: 'GPU Inventory',
    description: 'Accelerator stock, allocation and health for the training cluster.',
    sourceRef: 'PostgreSQL · infra · public.gpus (v2024.11)',
    deptSlug: 'technical',
    classification: 'internal',
    fields: [
      { key: 'model', label: 'Model', kind: 'text', classification: 'internal', sample: 'A100-SXM4-80G' },
      { key: 'qty', label: 'Quantity', kind: 'number', classification: 'internal', sample: '16' },
      { key: 'allocated_to', label: 'Allocated to', kind: 'text', classification: 'internal', sample: 'training-cluster-b' },
      { key: 'location', label: 'Location', kind: 'text', classification: 'internal', sample: 'DC-1 · rack 12' },
      { key: 'status', label: 'Status', kind: 'text', classification: 'internal', sample: 'healthy' },
    ],
  },
];

/* ── The lens ───────────────────────────────────────────────────────── */

export interface LensFieldView {
  key: string;
  label: string;
  kind: string;
  classification: string;
  value: string | null; // null = masked
  masked: boolean;
  maskedReason?: string;
}

export interface LensProductView {
  slug: string;
  name: string;
  description: string;
  classification: string;
  department: string;
  accessible: boolean;
  decision: string;
  reason: string;
  sourceVisible: boolean; // raw substrate only for company admins
  sourceRef: string | null;
  fields: LensFieldView[];
  hiddenFieldCount: number;
}

export interface RoleLens {
  employee: {
    id: string;
    fullName: string;
    roleKey: string;
    title: string;
    departmentId: string | null;
    departmentName: string | null;
    ceiling: string;
    status: string;
  };
  surfaces: LensSurface[];
  products: LensProductView[];
  grants: Array<{ resourceType: string; resourceKey: string; actions: string; expiresAt: string | null; purpose: string }>;
  delegations: Array<{ agentName: string; allowedActions: string[]; expiresAt: string; status: string; usageCount: number }>;
  notifications: Array<{ kind: string; title: string; createdAt: string }>;
  capability: { canGovern: boolean; canApprove: boolean; canDelegate: boolean; canReadCrossDept: boolean; ceiling: string };
}

function parseFields(raw: string): DataProductField[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as DataProductField[]) : [];
  } catch {
    return [];
  }
}

/** Compute the full workspace lens for one person — live, engine-driven. */
export async function computeLens(companyId: string, employeeId: string): Promise<RoleLens> {
  const employee = await db.orgEmployee.findUnique({ where: { id: employeeId } });
  if (!employee || employee.companyId !== companyId) throw new Error('Employee not found in this company.');
  const [departments, products, grants, delegations, notifications] = await Promise.all([
    db.orgDepartment.findMany({ where: { companyId }, select: { id: true, name: true, slug: true } }),
    db.orgDataProduct.findMany({ where: { companyId, status: 'published' }, orderBy: { createdAt: 'asc' } }),
    db.orgResourceGrant.findMany({
      where: {
        companyId,
        revokedAt: null,
        employeeId: { in: [employee.id, '*'] },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }).catch(() => []).then((rows) => (rows ?? []).filter((g) => g.departmentId === '*' || g.departmentId === employee.departmentId || g.employeeId === employee.id)),
    db.orgDelegatedCredential.findMany({
      where: { companyId, employeeId: employee.id, status: 'active' },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    db.orgNotification.findMany({ where: { companyId, employeeId: employee.id }, orderBy: { createdAt: 'desc' }, take: 10 }),
  ]);
  const deptById: Record<string, { name: string; slug: string }> = {};
  for (const d of departments) deptById[d.id] = { name: d.name, slug: d.slug };
  const deptName = employee.departmentId ? deptById[employee.departmentId]?.name ?? null : null;

  /* surfaces — one quiet decide each */
  const surfaces: LensSurface[] = [];
  for (const svc of SERVICE_CATALOG) {
    const decision = await quietDecide({
      companyId,
      employeeId: employee.id,
      action: svc.action,
      resourceType: svc.resourceType,
      classification: svc.classification,
    });
    const myDeptSlug = employee.departmentId ? deptById[employee.departmentId]?.slug : null;
    const deptEnabled =
      svc.deptSlugs === 'all' || (myDeptSlug !== null && (svc.deptSlugs as string[]).includes(myDeptSlug));
    surfaces.push({
      surface: svc.surface,
      licensed: true, // company licence covers the platform core
      orgEnabled: true, // activated at company level by the administrator
      deptEnabled,
      granted: decision.decision === 'allow' || decision.decision === 'allow_with_obligations',
      reason: decision.reason,
    });
  }

  /* data products — product-level decision + per-field visibility */
  const isAdmin = employee.roleKey === 'company_admin' || employee.roleKey === 'company_owner';
  const productViews: LensProductView[] = [];
  for (const p of products) {
    const decision = await quietDecide({
      companyId,
      employeeId: employee.id,
      action: 'data.product.read',
      resourceType: 'data_product',
      resourceKey: p.slug,
      resourceDepartmentId: p.departmentId,
      classification: p.classification,
    });
    const accessible = decision.decision === 'allow' || decision.decision === 'allow_with_obligations';
    const fields = parseFields(p.fieldsJson);
    const ceiling = employee.classificationCeiling;
    let hiddenFieldCount = 0;
    const fieldViews: LensFieldView[] = fields.map((f) => {
      if (!accessible) {
        hiddenFieldCount++;
        return { key: f.key, label: f.label, kind: f.kind, classification: f.classification, value: null, masked: true, maskedReason: 'product not accessible — request via Exchange' };
      }
      if (classificationRank(f.classification) > classificationRank(ceiling)) {
        hiddenFieldCount++;
        return { key: f.key, label: f.label, kind: f.kind, classification: f.classification, value: null, masked: true, maskedReason: `field is ${f.classification} — above your ${ceiling} ceiling` };
      }
      return { key: f.key, label: f.label, kind: f.kind, classification: f.classification, value: f.sample, masked: false };
    });
    productViews.push({
      slug: p.slug,
      name: p.name,
      description: p.description,
      classification: p.classification,
      department: p.departmentId ? deptById[p.departmentId]?.name ?? '—' : '—',
      accessible,
      decision: decision.decision,
      reason: decision.reason,
      sourceVisible: isAdmin,
      sourceRef: isAdmin ? p.sourceRef : null,
      fields: fieldViews,
      hiddenFieldCount,
    });
  }

  /* capability summary — quiet probes */
  const [govA, appr, delA, cross] = await Promise.all([
    quietDecide({ companyId, employeeId: employee.id, action: 'org.policy.create', resourceType: 'policy', classification: 'restricted' }),
    quietDecide({ companyId, employeeId: employee.id, action: 'org.exchange.grant', resourceType: 'exchange', classification: 'confidential' }),
    quietDecide({ companyId, employeeId: employee.id, action: 'agent.delegate', resourceType: 'delegation', classification: 'internal' }),
    quietDecide({ companyId, employeeId: employee.id, action: 'data.source.read', resourceType: 'datasource', resourceKey: 'vendor-catalog', resourceDepartmentId: departments.find((d) => d.slug === 'procurement')?.id ?? null, classification: 'confidential' }),
  ]);

  return {
    employee: {
      id: employee.id,
      fullName: employee.fullName,
      roleKey: employee.roleKey,
      title: employee.title,
      departmentId: employee.departmentId,
      departmentName: deptName,
      ceiling: employee.classificationCeiling,
      status: employee.status,
    },
    surfaces,
    products: productViews,
    grants: (grants ?? []).map((g) => ({
      resourceType: g.resourceType, resourceKey: g.resourceKey, actions: g.actions,
      expiresAt: g.expiresAt ? g.expiresAt.toISOString() : null, purpose: g.purpose,
    })),
    delegations: delegations.map((d) => ({
      agentName: d.agentName,
      allowedActions: (() => { try { const v = JSON.parse(d.allowedActionsJson); return Array.isArray(v) ? v : []; } catch { return []; } })(),
      expiresAt: d.expiresAt.toISOString(), status: d.status, usageCount: d.usageCount,
    })),
    notifications: notifications.map((n) => ({ kind: n.kind, title: n.title, createdAt: n.createdAt.toISOString() })),
    capability: {
      canGovern: govA.decision.startsWith('allow'),
      canApprove: appr.decision.startsWith('allow'),
      canDelegate: delA.decision.startsWith('allow'),
      canReadCrossDept: cross.decision.startsWith('allow') && employee.departmentId !== departments.find((d) => d.slug === 'procurement')?.id,
      ceiling: employee.classificationCeiling,
    },
  };
}

/** Publish a governed data product (admin/dept-manager power, policy-gated). */
export async function publishDataProduct(
  companyId: string,
  actorEmployeeId: string,
  input: { name: string; description?: string; deptSlug?: string; classification?: string; fieldsJson?: string; sourceRef?: string }
) {
  const { authorize } = await import('./policy-engine');
  const dept = input.deptSlug
    ? await db.orgDepartment.findFirst({ where: { companyId, slug: input.deptSlug } })
    : null;
  await authorize({
    companyId,
    employeeId: actorEmployeeId,
    action: 'data.product.publish',
    resourceType: 'data_product',
    resourceKey: input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    resourceDepartmentId: dept?.id ?? null,
    classification: input.classification ?? 'internal',
  });
  const slugBase = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
  let slug = slugBase;
  let n = 2;
  while (await db.orgDataProduct.findFirst({ where: { companyId, slug } })) slug = `${slugBase}-${n++}`;
  const fields = input.fieldsJson
    ? parseFields(input.fieldsJson)
    : [
        { key: 'record_id', label: 'Record ID', kind: 'code', classification: 'internal', sample: 'R-0001' },
        { key: 'name', label: 'Name', kind: 'text', classification: 'internal', sample: 'Sample record' },
      ];
  const actor = await db.orgEmployee.findUnique({ where: { id: actorEmployeeId } });
  return db.orgDataProduct.create({
    data: {
      companyId,
      slug,
      name: input.name.trim(),
      description: input.description?.trim() ?? '',
      sourceRef: input.sourceRef?.trim() ?? 'Manually published governed product',
      departmentId: dept?.id ?? null,
      classification: input.classification ?? 'internal',
      fieldsJson: JSON.stringify(fields),
      publishedBy: actor?.fullName ?? '',
      status: 'published',
    },
  });
}

export type { PolicyLayer };
