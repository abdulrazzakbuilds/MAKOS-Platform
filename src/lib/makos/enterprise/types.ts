// ═══════════════════════════════════════════════════════════════════════════
// MAKOS Enterprise Demo — the MARZ Enterprises workload on real BPI 2019
// procurement data. types.ts — the company simulation catalog: departments,
// personas, channels, capabilities, policy corpus and the KRN rule catalog.
//
// Provenance contract (PRD §0 / §3.6): every object in the demo carries one
// of four origin labels — REAL_SOURCE, DERIVED, SYNTHETIC_DEMO,
// SIMULATED_ACTION. The UI renders these labels persistently, never as
// tiny footnotes.
// ═══════════════════════════════════════════════════════════════════════════

export type OriginType = 'REAL_SOURCE' | 'DERIVED' | 'SYNTHETIC_DEMO' | 'SIMULATED_ACTION';

export const ORIGIN_LABEL: Record<OriginType, string> = {
  REAL_SOURCE: 'REAL SOURCE — BPI 2019',
  DERIVED: 'DERIVED FROM REAL EVENTS',
  SYNTHETIC_DEMO: 'SYNTHETIC DEMO CONTEXT',
  SIMULATED_ACTION: 'SIMULATED ACTION — NO LIVE ERP WRITE',
};

// ── Tenant identity (PRD §3.2) ─────────────────────────────────────────────

export const TENANT = {
  // NOTE: the key is a stable storage identifier — display identity lives in
  // `name`. One company everywhere: this is the same MARZ Enterprises the
  // gateway promises, the organization core seeds, and the gate seats.
  key: 'coatings-group',
  name: 'MARZ Enterprises',
  subtitle: 'MAKOS Demonstration Company',
  tagline: 'A working company environment on anonymised BPI Challenge 2019 procurement data — governed departments, deterministic reasoning, human approvals.',
  profileVersion: '1.0.0',
} as const;

// ── Departments (PRD §3.3) ──────────────────────────────────────────────────

export interface DepartmentSpec {
  code: string;
  name: string;
  description: string;
  mission: string;
}

export const DEPARTMENTS: DepartmentSpec[] = [
  { code: 'exec', name: 'Executive Office', description: 'Organisation-level oversight and escalation', mission: 'Keep the company view honest: escalations, exceptions, and the numbers behind them.' },
  { code: 'procurement', name: 'Procurement Operations', description: 'Purchase order and supplier process investigation', mission: 'Own every purchase item from order to exception resolution.' },
  { code: 'finance', name: 'Accounts Payable & Finance', description: 'Invoice matching, payment readiness, financial review', mission: 'Pay the right amount, at the right time, with evidence on file.' },
  { code: 'receiving', name: 'Receiving & Warehouse', description: 'Receipt confirmation and goods-receipt investigation', mission: 'Confirm what actually arrived, when, and in what quantity.' },
  { code: 'supplier', name: 'Supplier Management', description: 'Supplier records, risk review, vendor follow-up', mission: 'Know every vendor before money moves.' },
  { code: 'compliance', name: 'Risk & Compliance', description: 'Policy evidence, audit review, exception governance', mission: 'Every flagged case ends with a defensible, evidence-backed decision.' },
  { code: 'it', name: 'IT & MAKOS Administration', description: 'User setup, services, system configuration, demo support', mission: 'Keep the environment trusted, governed and running.' },
];

// ── Personas (PRD §3.4) — synthetic demo employees ─────────────────────────

export interface PersonaSpec {
  demoCode: string;
  displayName: string;
  title: string;
  role: string;
  departmentCode: string;
  capabilities: string[];
  delegationBand: number; // synthetic approval ceiling, anonymised dataset units
  avatarHue: number;
}

export const CAPABILITIES = {
  caseViewOwn: 'case.view.own',
  caseViewOrg: 'case.view.org',
  caseCreate: 'case.create',
  taskAssign: 'task.assign',
  taskWork: 'task.work',
  evidenceView: 'evidence.view',
  actionPropose: 'action.propose',
  actionApprove: 'action.approve',
  escalationApprove: 'escalation.approve',
  adminConfigure: 'admin.configure',
  facilitatorControl: 'facilitator.control',
} as const;

export const PERSONAS: PersonaSpec[] = [
  { demoCode: 'DEMO-EMP-001', displayName: 'Priya Nair', title: 'Procurement Analyst', role: 'analyst', departmentCode: 'procurement', capabilities: ['case.view.own', 'case.create', 'evidence.view', 'action.propose', 'task.work'], delegationBand: 0, avatarHue: 168 },
  { demoCode: 'DEMO-EMP-002', displayName: 'Omar Haddad', title: 'Head of Procurement', role: 'dept_manager', departmentCode: 'procurement', capabilities: ['case.view.own', 'case.create', 'evidence.view', 'task.assign', 'action.propose', 'task.work'], delegationBand: 0, avatarHue: 42 },
  { demoCode: 'DEMO-EMP-003', displayName: 'Sofia Reyes', title: 'AP Analyst', role: 'analyst', departmentCode: 'finance', capabilities: ['case.view.own', 'case.create', 'evidence.view', 'action.propose', 'task.work'], delegationBand: 0, avatarHue: 200 },
  { demoCode: 'DEMO-EMP-004', displayName: 'Daniel Okafor', title: 'Finance Approver', role: 'approver', departmentCode: 'finance', capabilities: ['case.view.own', 'evidence.view', 'action.approve'], delegationBand: 500000, avatarHue: 262 },
  { demoCode: 'DEMO-EMP-005', displayName: 'Hannah Vos', title: 'Receiving Coordinator', role: 'contributor', departmentCode: 'receiving', capabilities: ['case.view.own', 'evidence.view', 'task.work'], delegationBand: 0, avatarHue: 18 },
  { demoCode: 'DEMO-EMP-006', displayName: 'Lars Bakker', title: 'Warehouse Lead', role: 'dept_manager', departmentCode: 'receiving', capabilities: ['case.view.own', 'evidence.view', 'task.assign', 'task.work'], delegationBand: 0, avatarHue: 88 },
  { demoCode: 'DEMO-EMP-007', displayName: 'Amara Diallo', title: 'Supplier Analyst', role: 'analyst', departmentCode: 'supplier', capabilities: ['case.view.own', 'evidence.view', 'task.work'], delegationBand: 0, avatarHue: 320 },
  { demoCode: 'DEMO-EMP-008', displayName: 'Elena Petrova', title: 'Compliance Reviewer', role: 'reviewer', departmentCode: 'compliance', capabilities: ['case.view.own', 'evidence.view', 'task.work'], delegationBand: 0, avatarHue: 300 },
  { demoCode: 'DEMO-EMP-009', displayName: 'James Whitfield', title: 'Compliance Approver', role: 'approver', departmentCode: 'compliance', capabilities: ['case.view.own', 'evidence.view', 'action.approve'], delegationBand: 250000, avatarHue: 8 },
  { demoCode: 'DEMO-EMP-010', displayName: 'Ravi Menon', title: 'Operations Director', role: 'executive', departmentCode: 'exec', capabilities: ['case.view.org', 'evidence.view', 'escalation.approve'], delegationBand: 1000000, avatarHue: 230 },
  { demoCode: 'DEMO-EMP-011', displayName: 'Layla Rahal', title: 'Main Administrator', role: 'admin', departmentCode: 'it', capabilities: ['case.view.org', 'evidence.view', 'admin.configure', 'facilitator.control'], delegationBand: 0, avatarHue: 190 },
  { demoCode: 'DEMO-EMP-012', displayName: 'Demo Facilitator', title: 'Facilitation Station', role: 'facilitator', departmentCode: 'it', capabilities: ['case.view.org', 'case.create', 'evidence.view', 'facilitator.control'], delegationBand: 0, avatarHue: 58 },
  { demoCode: 'DEMO-EMP-013', displayName: 'Sami Baraka', title: 'System Administrator', role: 'admin', departmentCode: 'it', capabilities: ['case.view.org', 'evidence.view', 'admin.configure'], delegationBand: 0, avatarHue: 205 },
];

export function personaByCode(code: string): PersonaSpec | undefined {
  return PERSONAS.find((p) => p.demoCode === code);
}

export function hasCapability(code: string, cap: string): boolean {
  const p = personaByCode(code);
  return !!p && p.capabilities.includes(cap);
}

// ── Channels (PRD §4.2) ─────────────────────────────────────────────────────

export interface ChannelSpec {
  name: string;
  channelType: 'company' | 'department' | 'system';
  departmentCode?: string;
  description: string;
  /** Departments whose members may join (department channels). */
  memberDepartments: string[];
  visibility: 'open' | 'members';
}

export const CHANNELS: ChannelSpec[] = [
  { name: '#company-announcements', channelType: 'company', description: 'Company updates and facilitator notices', memberDepartments: ['exec', 'procurement', 'finance', 'receiving', 'supplier', 'compliance', 'it'], visibility: 'open' },
  { name: '#procurement-operations', channelType: 'department', departmentCode: 'procurement', description: 'Procurement cases, PO questions, supplier coordination', memberDepartments: ['procurement', 'exec', 'it'], visibility: 'members' },
  { name: '#finance-ap', channelType: 'department', departmentCode: 'finance', description: 'Invoice investigation and proposed holds', memberDepartments: ['finance', 'exec', 'it'], visibility: 'members' },
  { name: '#receiving-warehouse', channelType: 'department', departmentCode: 'receiving', description: 'Goods receipt and receipt discrepancy discussion', memberDepartments: ['receiving', 'procurement', 'exec', 'it'], visibility: 'members' },
  { name: '#supplier-management', channelType: 'department', departmentCode: 'supplier', description: 'Supplier follow-up and screening results', memberDepartments: ['supplier', 'compliance', 'exec', 'it'], visibility: 'members' },
  { name: '#risk-compliance', channelType: 'department', departmentCode: 'compliance', description: 'Policy interpretation, evidence review, exception escalation', memberDepartments: ['compliance', 'exec', 'it'], visibility: 'members' },
  { name: '#makos-system', channelType: 'system', description: 'Agent run status, service availability, demo notices', memberDepartments: ['exec', 'procurement', 'finance', 'receiving', 'supplier', 'compliance', 'it'], visibility: 'open' },
];

// ── Policy corpus ──────────────────────────────────────────────────────────

export interface PolicyDocSpec {
  profile: 'A' | 'B';
  title: string;
  edition: string;
  jurisdiction: string;
  publicationDate: string;
  effectiveFrom: string;
  sourceUrl: string;
  caveat: string;
  originType: OriginType;
  sortOrder: number;
}

export const POLICY_DOCUMENTS: PolicyDocSpec[] = [
  // Profile A — Government Procurement Reference Library (REAL_SOURCE)
  { profile: 'A', title: 'Manual for Procurement of Goods', edition: '2017', jurisdiction: 'India — Department of Expenditure', publicationDate: '2017', effectiveFrom: '2017-07-01', sourceUrl: 'https://doe.gov.in/en/manuals', caveat: 'Reference library — Indian public procurement manuals are not binding on the BPI source company. Entries are navigational summaries, not verbatim clause text.', originType: 'REAL_SOURCE', sortOrder: 1 },
  { profile: 'A', title: 'Manual for Procurement of Goods (Updated)', edition: '2022', jurisdiction: 'India — Department of Expenditure', publicationDate: '2022-06', effectiveFrom: '2022-07-01', sourceUrl: 'https://doe.gov.in/en/manuals', caveat: 'Reference library — Indian public procurement manuals are not binding on the BPI source company. Entries are navigational summaries, not verbatim clause text.', originType: 'REAL_SOURCE', sortOrder: 2 },
  { profile: 'A', title: 'Manual for Procurement of Goods (Second Edition)', edition: '2024', jurisdiction: 'India — Department of Expenditure', publicationDate: '2024-08-16', effectiveFrom: '2024-08-16', sourceUrl: 'https://doe.gov.in/en/manual-procurement-goods-second-edition-2024', caveat: 'Reference library — Indian public procurement manuals are not binding on the BPI source company. Entries are navigational summaries, not verbatim clause text.', originType: 'REAL_SOURCE', sortOrder: 3 },
  { profile: 'A', title: 'General Financial Rules 2017 (updated through 31 January 2026)', edition: 'GFR-2026', jurisdiction: 'India — Department of Expenditure', publicationDate: '2026-01-31', effectiveFrom: '2026-01-31', sourceUrl: 'https://doe.gov.in/files/acts_rules_documents/GFRupdatedupto31012026.pdf', caveat: 'Reference library — Indian public procurement manuals are not binding on the BPI source company. Entries are navigational summaries, not verbatim clause text.', originType: 'REAL_SOURCE', sortOrder: 4 },
  // Profile B — MARZ Enterprises internal demonstration policy (SYNTHETIC)
  { profile: 'B', title: 'MARZ Procurement & Payment Policy', edition: '2024-1', jurisdiction: 'Synthetic — demonstration company', publicationDate: '2024-01-15', effectiveFrom: '2024-01-01', sourceUrl: '', caveat: 'SYNTHETIC DEMONSTRATION POLICY — NOT A REAL COMPANY POLICY. Created by the MAKOS team to drive the simulated departmental workflow with transparent, configurable thresholds.', originType: 'SYNTHETIC_DEMO', sortOrder: 1 },
];

export interface ClauseSpec {
  documentEdition: string;
  clauseCode: string;
  heading: string;
  text: string;
  pageNo: number;
  sectionPath: string;
  originType: OriginType;
}

/** Profile B clause pack (synthetic, verbatim for the demo workflow). */
export const INTERNAL_CLAUSES: ClauseSpec[] = [
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-01', heading: 'Invoice and receipt value tolerance', pageNo: 14, sectionPath: '§4.2 Three-way match', originType: 'SYNTHETIC_DEMO',
    text: 'For purchase items subject to goods-receipt-based invoice verification, the cumulative invoiced amount must not deviate from the cumulative goods-receipt amount by more than 1% of the received value. Deviations beyond the tolerance must be escalated to Accounts Payable and recorded as a value-mismatch exception with both amounts attached.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-02', heading: 'Invoice before goods receipt', pageNo: 15, sectionPath: '§4.3 Invoice recording', originType: 'SYNTHETIC_DEMO',
    text: 'Where an item is flagged for goods-receipt-based invoice verification, an invoice may be recorded before the physical goods receipt, but it must remain blocked for payment until the receipt has been confirmed. Recording an invoice before the goods receipt is permitted only as a blocked state; clearing such an invoice before confirmation is a process exception and must be reviewed by Accounts Payable within five working days.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-03', heading: 'Missing goods receipt for three-way items', pageNo: 16, sectionPath: '§4.4 Receipt confirmation', originType: 'SYNTHETIC_DEMO',
    text: 'Purchase items classified as three-way match require a recorded goods receipt before invoice clearance. Where no goods receipt exists at the time of invoice clearance, the item is flagged as a missing-receipt exception and the Receiving & Warehouse department must confirm receipt status before payment proceeds.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-04', heading: 'Invoiced amount versus purchase order value', pageNo: 17, sectionPath: '§4.5 Order values', originType: 'SYNTHETIC_DEMO',
    text: 'The cumulative invoiced amount for a purchase item must not exceed the purchase order item value by more than 1%. Over-invoicing beyond this tolerance must be rejected by Accounts Payable and re-issued by the supplier.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-05', heading: 'Invoice-to-order linkage', pageNo: 18, sectionPath: '§4.6 Document matching', originType: 'SYNTHETIC_DEMO',
    text: 'Every invoice must reference a purchase order item recorded in the procurement system. Invoices that cannot be matched to an order item must be returned to the supplier and recorded as unmatched exceptions.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-06', heading: 'Duplicate invoice handling', pageNo: 19, sectionPath: '§4.7 Duplicate detection', originType: 'SYNTHETIC_DEMO',
    text: 'Two or more invoice receipts for the same purchase item with identical cumulative amounts recorded within seven calendar days are treated as duplicate-invoice candidates. A candidate is a review lead only — it is not by itself evidence of duplicate payment and must be confirmed against the payment ledger before any action is proposed.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-07', heading: 'Approval authority bands', pageNo: 26, sectionPath: '§7.1 Delegation of authority', originType: 'SYNTHETIC_DEMO',
    text: 'Proposed payment holds and release actions follow the synthetic delegation table: amounts up to 250,000 anonymised dataset units may be approved by a Compliance Approver; amounts up to 500,000 by a Finance Approver; amounts above 500,000 additionally require the Operations Director. An approver may never decide an action they proposed. All approvals are recorded against the evidence snapshot taken at request time.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-08', heading: 'Record retention and audit', pageNo: 31, sectionPath: '§8.2 Audit trail', originType: 'SYNTHETIC_DEMO',
    text: 'Every assessment, decision, approval and action must be appended to the case history. Prior decisions are never silently rewritten; corrections are new entries that reference the entry they correct. The audit log is hash-chained and tamper-evident, with periodic external checkpoints.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-09', heading: 'Exception aggregation and severity', pageNo: 33, sectionPath: '§9.1 Severity model', originType: 'SYNTHETIC_DEMO',
    text: 'When multiple exceptions fire for one purchase item, the case severity is the highest severity among fired rules. Cases rated HIGH or above require a cross-department investigation with a named owner in Procurement Operations before any proposed action.',
  },
  {
    documentEdition: '2024-1', clauseCode: 'CG-PUR-10', heading: 'Supplier screening', pageNo: 35, sectionPath: '§10.2 Screening', originType: 'SYNTHETIC_DEMO',
    text: 'Supplier names are screened against a dated debarment-list snapshot as a separate benchmark capability. A name match is a review lead, not an automatic finding of identity or wrongdoing. Debarment screening is never joined against the anonymised BPI vendor identifiers.',
  },
];

/** Profile A reference entries — navigational summaries of the India
 *  procurement manuals (topic + location), used for the edition-comparison
 *  journey. Clearly NOT verbatim clause text. */
export const REFERENCE_CLAUSES: ClauseSpec[] = [
  { documentEdition: '2017', clauseCode: 'GOI-MAN-01', heading: 'Receipt and inspection of goods', pageNo: 0, sectionPath: 'Inspection & Quality', originType: 'REAL_SOURCE', text: 'The 2017 Goods Manual sets out receipt and inspection obligations for government purchases, including recording of receipt before payment stages. Topic reference — see the official manual PDF for binding text.' },
  { documentEdition: '2017', clauseCode: 'GOI-MAN-02', heading: 'Certification and payment', pageNo: 0, sectionPath: 'Payment', originType: 'REAL_SOURCE', text: 'The 2017 manual describes certification of bills against receipted quantities before payment. Topic reference — see the official manual PDF for binding text.' },
  { documentEdition: '2022', clauseCode: 'GOI-MAN-2022-01', heading: 'Receipt verification and three-way matching', pageNo: 0, sectionPath: 'Inspection', originType: 'REAL_SOURCE', text: 'The June 2022 update restates and tightens receipt-verification duties for goods procurement. Topic reference — see the official manual page for binding text.' },
  { documentEdition: '2022', clauseCode: 'GOI-MAN-2022-02', heading: 'Digital processes and e-procurement', pageNo: 0, sectionPath: 'e-Procurement', originType: 'REAL_SOURCE', text: 'The 2022 update expands digital-process provisions for tendering and payment workflows. Topic reference — see the official manual page for binding text.' },
  { documentEdition: '2024', clauseCode: 'GOI-MAN-2024-01', heading: 'Receipt verification and inspection duties', pageNo: 0, sectionPath: 'Chapter 5 — Inspection', originType: 'REAL_SOURCE', text: 'The Second Edition 2024 manual (OM dated 16 August 2024) consolidates receipt-verification and inspection duties. Topic reference — see the official manual PDF for binding text.' },
  { documentEdition: '2024', clauseCode: 'GOI-MAN-2024-02', heading: 'Payment certification', pageNo: 0, sectionPath: 'Chapter 7 — Payment', originType: 'REAL_SOURCE', text: 'The 2024 Second Edition restates bill certification against receipted goods before payment. Topic reference — see the official manual PDF for binding text.' },
  { documentEdition: 'GFR-2026', clauseCode: 'GOI-GFR-01', heading: 'General financial principles', pageNo: 0, sectionPath: 'General Rules', originType: 'REAL_SOURCE', text: 'GFR 2017 as updated through 31 January 2026 contains the general financial rules for procurement and payment certification. Topic reference — see the official compiled PDF for binding text.' },
  { documentEdition: 'GFR-2026', clauseCode: 'GOI-GFR-02', heading: 'Maintenance of records', pageNo: 0, sectionPath: 'Records', originType: 'REAL_SOURCE', text: 'GFR requires maintenance of procurement and payment records for audit. Topic reference — see the official compiled PDF for binding text.' },
];

// ── KRN rule catalog (PRD §11.3) ────────────────────────────────────────────

export interface RuleSpec {
  id: string;
  title: string;
  check: string;
  clause: string; // Profile B clause code
  severityOnFire: 'info' | 'low' | 'medium' | 'high';
  notes: string;
}

export const RULE_CATALOG: RuleSpec[] = [
  { id: 'R1', title: 'Invoice vs goods-receipt value', check: 'Cumulative invoice value deviates from cumulative goods-receipt value beyond the 1% policy tolerance', clause: 'CG-PUR-01', severityOnFire: 'high', notes: 'Compares cumulative event amounts; respects partial receipts — never assumes one invoice per receipt.' },
  { id: 'R2', title: 'Over-invoicing against order value', check: 'Cumulative invoiced amount exceeds the purchase order item value beyond tolerance', clause: 'CG-PUR-04', severityOnFire: 'high', notes: 'Cumulative consumption semantics; amounts are anonymised dataset units.' },
  { id: 'R3', title: 'Invoice booked before goods receipt', check: 'First invoice receipt precedes first goods receipt on a goods-receipt-verified item', clause: 'CG-PUR-02', severityOnFire: 'medium', notes: 'GR-based invoice verification required (source item flags); clearing before receipt raises severity to HIGH.' },
  { id: 'R4', title: 'Goods receipt missing for three-way item', check: 'No goods receipt recorded for an item that requires three-way matching', clause: 'CG-PUR-03', severityOnFire: 'high', notes: 'Distinguishes a missing source record from a delayed event; synthetic scenario overlays are visible separately.' },
  { id: 'R5', title: 'Invoice without order linkage', check: 'Invoice events exist but no purchasing document is linked', clause: 'CG-PUR-05', severityOnFire: 'medium', notes: 'BPI items are order-linked by construction; N/A unless linkage data is absent.' },
  { id: 'R6', title: 'Duplicate invoice candidate', check: 'Multiple invoice receipts with identical cumulative amounts within 7 days', clause: 'CG-PUR-06', severityOnFire: 'low', notes: 'Candidate lead only — never treated as proof of duplicate payment.' },
  { id: 'R7', title: 'Supplier debarment screening', check: 'Track B benchmark — not joined to BPI company records', clause: 'CG-PUR-10', severityOnFire: 'info', notes: 'Runs in the separate screening laboratory only; anonymised vendors are never screened in this flow.' },
  { id: 'R8', title: 'Policy edition in force', check: 'Resolves the applicable policy edition for the assessment date', clause: 'CG-PUR-08', severityOnFire: 'info', notes: 'Edition-aware retrieval; no clause borrowing across editions.' },
  { id: 'R9', title: 'Exception aggregation and severity', check: 'Aggregates fired exceptions and computes case severity', clause: 'CG-PUR-09', severityOnFire: 'info', notes: 'Versioned MAKOS aggregation rule — case severity = highest fired severity.' },
  { id: 'R10', title: 'Approver delegated authority', check: 'Approver holds synthetic delegation for the amount band', clause: 'CG-PUR-07', severityOnFire: 'info', notes: 'Evaluated at approval time in the governance engine, with separation of duties.' },
];

export const SEVERITY_ORDER = ['none', 'info', 'low', 'medium', 'high'] as const;
export type Severity = (typeof SEVERITY_ORDER)[number] | 'critical';

// ── Message types (PRD §4.3) ────────────────────────────────────────────────

export const MESSAGE_TYPE_META: Record<string, { label: string; hint: string }> = {
  TEXT: { label: 'Message', hint: 'Employee-written conversation' },
  SYSTEM_EVENT: { label: 'System event', hint: 'System-generated status event' },
  AGENT_INSIGHT: { label: 'MAKOS insight', hint: 'Structured AI result with evidence references' },
  TASK_CARD: { label: 'Task card', hint: 'Work item create / assign / update / complete' },
  APPROVAL_CARD: { label: 'Approval card', hint: 'Approval request / decision' },
  EVIDENCE_CARD: { label: 'Evidence card', hint: 'Source record, policy clause or proof link' },
  SCENARIO_EVENT: { label: 'Scenario change', hint: 'Facilitator-injected synthetic change' },
};

// ── Dataset manifest: published source counts (BPI Challenge 2019 docs) ────

export const BPI_SOURCE_REPORTED = {
  publisher: 'B.F. van Dongen, Eindhoven University of Technology',
  dataset: 'BPI Challenge 2019 (IEEE task force event log)',
  doi: '10.4121/uuid:d06aff4b-79f0-45e6-8ec8-e19730c248f1',
  licence: 'CC BY 4.0 (per the team plan; licence evidence retained in data register)',
  sourceUrl: 'https://doi.org/10.4121/uuid:d06aff4b-79f0-45e6-8ec8-e19730c248f1',
  purchaseDocuments: 76349,
  purchaseItemCases: 251734,
  events: 1595923,
  activities: 42,
  actorIds: 627,
  humanActors: 607,
  batchActors: 20,
  subsidiaries: 60,
  originCompany: 'Anonymised multinational coatings & paints company, Netherlands',
  amountNote: 'Monetary values are anonymised through a linear transformation and are displayed as anonymised dataset units — never as real currency.',
};
