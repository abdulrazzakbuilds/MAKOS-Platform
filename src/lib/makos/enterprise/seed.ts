// ═══════════════════════════════════════════════════════════════════════════
// enterprise/seed.ts — deterministic seeding of the demonstration tenant:
// the company shell (departments, personas, channels, policy corpus), the
// real BPI 2019 import (stratified sample with full-log measured stats),
// curated demo cases and the cold-start state. Idempotent: a seeded
// tenant is never re-seeded; the data import is skipped if present.
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import { db, appendAudit, sha256 } from './db';
import { postMessage, createTask, requireTenantId } from './comms';
import {
  TENANT, DEPARTMENTS, PERSONAS, CHANNELS, POLICY_DOCUMENTS, INTERNAL_CLAUSES,
  REFERENCE_CLAUSES, BPI_SOURCE_REPORTED,
} from './types';

const SUBSET_PATH = '/tmp/bpi/subset.jsonl';
const AGGREGATE_PATH = '/tmp/bpi/aggregate.json';

export interface BootState {
  booted: boolean;
  dataReady: boolean;
  dataReadyMessage?: string;
}

/** Fast boot check used by every API route. */
export async function ensureEnterpriseBooted(): Promise<BootState> {
  // v0.19 — the shell upserts are idempotent, so boot always reconciles the
  // company identity (one company everywhere) before answering.
  await seedOrgShell().catch(() => undefined);
  const manifest = await db.entDatasetManifest.findFirst({ where: { name: BPI_SOURCE_REPORTED.dataset } });
  return { booted: true, dataReady: !!manifest };
}

// ── Company shell ───────────────────────────────────────────────────────────

export async function seedOrgShell() {
  const tenant = await db.entTenant.upsert({
    where: { key: TENANT.key },
    create: {
      key: TENANT.key, name: TENANT.name, subtitle: TENANT.subtitle,
      provenanceNote: TENANT.tagline, profileVersion: TENANT.profileVersion,
    },
    // v0.19 — the display identity follows the catalog, so a renamed company
    // (one company everywhere) propagates to an already-seeded database.
    update: { name: TENANT.name, subtitle: TENANT.subtitle, provenanceNote: TENANT.tagline },
  });

  for (let i = 0; i < DEPARTMENTS.length; i++) {
    const d = DEPARTMENTS[i];
    await db.entDepartment.upsert({
      where: { tenantId_code: { tenantId: tenant.id, code: d.code } },
      create: { tenantId: tenant.id, code: d.code, name: d.name, description: d.description, mission: d.mission, sortOrder: i },
      update: { name: d.name, description: d.description, mission: d.mission },
    });
  }

  for (const p of PERSONAS) {
    await db.entEmployee.upsert({
      where: { tenantId_demoCode: { tenantId: tenant.id, demoCode: p.demoCode } },
      create: {
        tenantId: tenant.id, demoCode: p.demoCode, displayName: p.displayName, title: p.title,
        role: p.role, departmentCode: p.departmentCode, permissions: JSON.stringify(p.capabilities),
        delegationBand: p.delegationBand, avatarHue: p.avatarHue,
      },
      update: { permissions: JSON.stringify(p.capabilities), delegationBand: p.delegationBand, title: p.title, displayName: p.displayName },
    });
  }

  for (let i = 0; i < CHANNELS.length; i++) {
    const c = CHANNELS[i];
    const channel = await db.entChannel.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: c.name } },
      create: {
        tenantId: tenant.id, name: c.name, channelType: c.channelType, description: c.description,
        departmentCode: c.departmentCode ?? null, visibility: c.visibility, sortOrder: i,
      },
      update: { description: c.description },
    });
    for (const p of PERSONAS.filter((m) => c.memberDepartments.includes(m.departmentCode))) {
      await db.entChannelMember.upsert({
        where: { channelId_employeeCode: { channelId: channel.id, employeeCode: p.demoCode } },
        create: { channelId: channel.id, employeeCode: p.demoCode, memberRole: p.demoCode === 'DEMO-EMP-002' && c.departmentCode === 'procurement' ? 'owner' : 'member' },
        update: {},
      });
    }
  }

  for (const doc of POLICY_DOCUMENTS) {
    await db.entPolicyDocument.upsert({
      where: { profile_edition: { profile: doc.profile, edition: doc.edition } },
      create: {
        profile: doc.profile, title: doc.title, edition: doc.edition, jurisdiction: doc.jurisdiction,
        publicationDate: doc.publicationDate, effectiveFrom: doc.effectiveFrom, sourceUrl: doc.sourceUrl,
        documentHash: sha256(`${doc.title}|${doc.edition}|${doc.effectiveFrom}`).slice(0, 24),
        caveat: doc.caveat, originType: doc.originType, sortOrder: doc.sortOrder,
      },
      update: { caveat: doc.caveat },
    });
  }
  for (const cl of [...INTERNAL_CLAUSES, ...REFERENCE_CLAUSES]) {
    await db.entPolicyClause.upsert({
      where: { documentEdition_clauseCode: { documentEdition: cl.documentEdition, clauseCode: cl.clauseCode } },
      create: {
        documentEdition: cl.documentEdition, clauseCode: cl.clauseCode, heading: cl.heading,
        text: cl.text, pageNo: cl.pageNo, sectionPath: cl.sectionPath, originType: cl.originType,
      },
      update: { heading: cl.heading, text: cl.text },
    });
  }

  // Genesis audit event
  const existing = await db.entAuditEvent.count({ where: { tenantKey: TENANT.key } });
  if (existing === 0) {
    await appendAudit({
      actorType: 'system', actorCode: 'makos-runtime', eventType: 'demo_seeded',
      payload: { tenant: TENANT.key, profileVersion: TENANT.profileVersion, policyProfiles: ['A', 'B'] },
      originType: 'SYNTHETIC_DEMO',
    });
    await seedInitialMessages();
    await seedAmbientTasks();
  }
  return tenant;
}

async function seedInitialMessages() {
  const t = Date.now();
  const at = (minAgo: number) => new Date(t - minAgo * 60000);
  await postMessage({
    channelName: '#company-announcements', senderType: 'system', senderName: 'MAKOS Runtime',
    messageType: 'SYSTEM_EVENT',
    body: 'Welcome to MARZ Enterprises — the MAKOS demonstration company. This environment is a synthetic organisational simulation built around anonymised BPI Challenge 2019 procurement data. Departments, employees and messages are synthetic demo context; purchase events are real source records.',
    at: at(300),
  });
  await postMessage({
    channelName: '#company-announcements', senderType: 'employee', senderCode: 'DEMO-EMP-010',
    senderName: 'Ravi Menon', messageType: 'TEXT',
    body: 'Team — year-end close is approaching. Procurement and Finance: please clear your exception queues early; anything above 500,000 in dataset units still needs my co-approval under the delegation table.',
    at: at(240),
  });
  await postMessage({
    channelName: '#makos-system', senderType: 'system', senderName: 'MAKOS Runtime',
    messageType: 'SYSTEM_EVENT',
    body: 'Dataset import bpi2019-1.0.0 verified: BPI Challenge 2019 event log loaded through the read-only import pipeline. Source counts and loaded counts are visible in the Data Explorer manifest.',
    at: at(280),
  });
  await postMessage({
    channelName: '#procurement-operations', senderType: 'employee', senderCode: 'DEMO-EMP-002',
    senderName: 'Omar Haddad', messageType: 'TEXT',
    body: 'Priya — the 2019 purchase-to-pay history is loaded. Start with the flagged three-way items; anything with invoice-before-receipt patterns goes through a full MAKOS assessment before we involve Receiving and Finance.',
    at: at(180),
  });
  await postMessage({
    channelName: '#finance-ap', senderType: 'employee', senderCode: 'DEMO-EMP-003',
    senderName: 'Sofia Reyes', messageType: 'TEXT',
    body: 'Reminder for the new cycle: proposed holds need explicit evidence references — the governance engine rejects proposals without an evidence snapshot.',
    at: at(150),
  });
  await postMessage({
    channelName: '#receiving-warehouse', senderType: 'employee', senderCode: 'DEMO-EMP-006',
    senderName: 'Lars Bakker', messageType: 'TEXT',
    body: 'Shift notes: receipt confirmations for the companyID_0001 cluster are current. If an investigation task lands here, quote the source event IDs in your reply.',
    at: at(120),
  });
  await postMessage({
    channelName: '#risk-compliance', senderType: 'employee', senderCode: 'DEMO-EMP-008',
    senderName: 'Elena Petrova', messageType: 'TEXT',
    body: 'Policy profile B edition 2024-1 is active for assessments. The government reference library stays in read-only comparison mode — jurisdiction caveat applies.',
    at: at(90),
  });
}

async function seedAmbientTasks() {
  const t = Date.now();
  const due = (days: number) => new Date(t + days * 86400000);
  await createTask({
    caseCode: 'AMBIENT-001', stepKey: 'ambient_supplier_refresh',
    title: 'Refresh supplier record — vendorID_0101 cluster',
    description: 'Quarterly supplier profile refresh for the vendorID_0101 cluster. Confirm spend classification and sub-spend area against the latest import.',
    requesterCode: 'DEMO-EMP-002', requestDeptCode: 'procurement', targetDeptCode: 'supplier',
    assigneeCode: 'DEMO-EMP-007', requiredRole: 'analyst', priority: 'normal', dueAt: due(3),
    acceptanceCriteria: 'Supplier profile fields confirmed or corrected; note posted to #supplier-management.',
  });
  await createTask({
    caseCode: 'AMBIENT-002', stepKey: 'ambient_mapping_review',
    title: 'Quarterly review — policy-to-rule mappings CG-PUR-01…10',
    description: 'Two-person review of the clause mapping for the active policy edition 2024-1. Confirm rule-to-clause references are current.',
    requesterCode: 'DEMO-EMP-009', requestDeptCode: 'compliance', targetDeptCode: 'compliance',
    assigneeCode: 'DEMO-EMP-008', requiredRole: 'reviewer', priority: 'normal', dueAt: due(5),
    acceptanceCriteria: 'Mapping review note recorded; discrepancies raised to #risk-compliance.',
  });
  await createTask({
    caseCode: 'AMBIENT-003', stepKey: 'ambient_delivery_notes',
    title: 'Confirm open delivery notes — subsidiary companyID_0001',
    description: 'Cross-check open delivery notes for the companyID_0001 subsidiary against recorded goods receipts.',
    requesterCode: 'DEMO-EMP-006', requestDeptCode: 'receiving', targetDeptCode: 'receiving',
    assigneeCode: 'DEMO-EMP-005', requiredRole: 'contributor', priority: 'low', dueAt: due(7),
    acceptanceCriteria: 'Open notes reconciled or escalated to the Warehouse Lead.',
  });
}

// ── BPI import ──────────────────────────────────────────────────────────────

interface SubsetCase {
  case_id: string;
  attrs: Record<string, string>;
  amount: number | null;
  events: { activity: string; ts: string; actor: string; actor_kind: string; cum_net: number | null }[];
}

export interface DemoCasePick {
  kind: 'R3' | 'R1' | 'clean';
  caseId: string;
  vendor: string;
  company: string;
  amount: number | null;
  reason: string;
  detail: { firstIr?: string; firstGr?: string; irCum?: number; grCum?: number; category: string; events: number };
}

export async function importBpiData() {
  const existing = await db.entDatasetManifest.findFirst({ where: { name: BPI_SOURCE_REPORTED.dataset } });
  if (existing) return { imported: false, manifest: existing, picks: await demoCasePicks() };

  if (!fs.existsSync(SUBSET_PATH) || !fs.existsSync(AGGREGATE_PATH)) {
    throw new Error('BPI_EXTRACT_NOT_FOUND: run scripts/bpi_parse.py first (subset.jsonl + aggregate.json in /tmp/bpi)');
  }
  const aggregate = JSON.parse(fs.readFileSync(AGGREGATE_PATH, 'utf-8')) as Record<string, unknown>;

  const vendors = new Set<string>();
  const subsidiaries = new Set<string>();
  const documents = new Set<string>();
  const items: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const picks: DemoCasePick[] = [];

  const lines = fs.readFileSync(SUBSET_PATH, 'utf-8').split('\n').filter(Boolean);
  const parsed: SubsetCase[] = lines.map((l) => JSON.parse(l) as SubsetCase);

  // Per-case derived analysis + demo case selection
  const analyses: Record<string, Record<string, unknown>> = {};
  const r3: DemoCasePick[] = [];
  const r1: DemoCasePick[] = [];
  const clean: DemoCasePick[] = [];
  for (const c of parsed) {
    const cat = c.attrs['Item Category'] ?? '';
    const grRequired = (c.attrs['Goods Receipt'] ?? '') === 'true';
    const evs = c.events;
    const gr = evs.filter((e) => e.activity === 'Record Goods Receipt');
    const ir = evs.filter((e) => e.activity === 'Record Invoice Receipt');
    const clear = evs.filter((e) => e.activity === 'Clear Invoice');
    const firstGr = gr[0]?.ts ?? null;
    const firstIr = ir[0]?.ts ?? null;
    const firstClear = clear[0]?.ts ?? null;
    const grCum = gr.length ? gr[gr.length - 1].cum_net : null;
    const irCum = ir.length ? ir[ir.length - 1].cum_net : null;
    const poAmount = c.amount ?? evs[0]?.cum_net ?? null;
    const irBeforeGr = !!(firstGr && firstIr && firstIr < firstGr);
    const grMissing = cat.startsWith('3-way match') && gr.length === 0;
    const clearedBeforeGr = !!(firstClear && firstGr && firstClear < firstGr);
    analyses[c.case_id] = {
      ir_before_gr: irBeforeGr, gr_missing: grMissing, cleared_before_gr: clearedBeforeGr,
      n_ir: ir.length, n_gr: gr.length, n_clear: clear.length, n_events: evs.length,
      first_ir: firstIr, first_gr: firstGr, ir_cum: irCum, gr_cum: grCum, po_amount: poAmount,
    };
    const base = { vendor: c.attrs['Vendor'] ?? '', company: c.attrs['Company'] ?? '', amount: poAmount, category: cat, events: evs.length };
    const mk = (kind: DemoCasePick['kind'], reason: string): DemoCasePick => ({
      kind, caseId: c.case_id, vendor: base.vendor, company: base.company, amount: base.amount, reason,
      detail: { firstIr: firstIr ?? undefined, firstGr: firstGr ?? undefined, irCum: irCum ?? undefined, grCum: grCum ?? undefined, category: cat, events: evs.length },
    });
    if (cat === '3-way match, invoice after GR' && irBeforeGr) {
      r3.push(mk('R3', clearedBeforeGr
        ? `STRONG R3 — invoice-after-GR category, but invoice recorded before receipt AND cleared ${Math.round((new Date(firstGr!).getTime() - new Date(firstClear!).getTime()) / 86400000)} days before the receipt`
        : 'R3 — invoice-after-GR category, invoice recorded before the goods receipt'));
    } else if (cat === '3-way match, invoice before GR' && irBeforeGr && clearedBeforeGr) {
      r3.push(mk('R3', 'R3 — invoice-before-GR category, invoice cleared before the receipt was confirmed (blocked-state violation)'));
    }
    if (irCum !== null && grCum !== null && grCum > 0 && irCum / grCum > 1.15 && cat.startsWith('3-way')) {
      r1.push(mk('R1', `R1 — invoice cumulative ${irCum.toFixed(0)} vs receipt cumulative ${grCum.toFixed(0)} (×${(irCum / grCum).toFixed(2)})`));
    }
    if (cat === '3-way match, invoice after GR' && ir.length === 1 && gr.length === 1 && clear.length >= 1 &&
        irCum !== null && grCum !== null && poAmount !== null &&
        Math.abs(irCum - grCum) < 0.01 && Math.abs(irCum - poAmount) < 0.01 && !irBeforeGr) {
      clean.push(mk('clean', 'CLEAN — textbook 3-way: order → receipt → invoice → clear, values aligned'));
    }
    if (c.attrs['Vendor']) vendors.add(c.attrs['Vendor']);
    if (c.attrs['Company']) subsidiaries.add(c.attrs['Company']);
    if (c.attrs['Purchasing Document']) documents.add(c.attrs['Purchasing Document']);
  }

  const pickBest = (arr: DemoCasePick[], prefer: (p: DemoCasePick) => number, n = 3): DemoCasePick[] =>
    [...arr].sort((a, b) => prefer(b) - prefer(a)).slice(0, n);
  // Flagship R3: visible receipt lag + presentable history + meaningful amount
  const r3Best = pickBest(r3, (p) => {
    const gap = p.detail.firstGr && p.detail.firstIr
      ? Math.min(Math.round((new Date(p.detail.firstGr).getTime() - new Date(p.detail.firstIr).getTime()) / 86400000), 30)
      : 0;
    const eventsFit = p.detail.events >= 5 && p.detail.events <= 25 ? 40 : 0;
    const amountFit = (p.amount ?? 0) > 500 ? 20 : 0;
    return gap * 10 + eventsFit + amountFit;
  }, 3);
  // R1: real value mismatch with a timeline that stays presentable
  const r1Best = pickBest(r1, (p) => {
    const ratio = (p.detail.irCum ?? 0) / Math.max(p.detail.grCum ?? 1, 1);
    const eventsFit = p.detail.events >= 6 && p.detail.events <= 60 ? 100 : 0;
    const amountFit = (p.amount ?? 0) > 200 ? 30 : 0;
    return eventsFit + amountFit + ratio;
  }, 3);
  const cleanBest = pickBest(clean, (p) =>
    (p.detail.events >= 5 && p.detail.events <= 15 ? 100 : 0) + ((p.amount ?? 0) > 500 ? 20 : 0), 2);
  picks.push(...r3Best, ...r1Best, ...cleanBest);

  // Bulk inserts
  const chunk = <T>(arr: T[], n: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
  };

  if (subsidiaries.size) {
    await db.entBpiSubsidiary.createMany({
      data: [...subsidiaries].map((code) => ({ code, label: '', originType: 'REAL_SOURCE' })),
    });
  }
  if (vendors.size) {
    for (const batch of chunk([...vendors], 500)) {
      await db.entBpiVendor.createMany({ data: batch.map((code) => ({ code, originType: 'REAL_SOURCE' })) });
    }
  }
  if (documents.size) {
    for (const batch of chunk([...documents], 500)) {
      await db.entPurchaseDocument.createMany({
        data: batch.map((code) => ({ docCode: code, originType: 'REAL_SOURCE' })),
      });
    }
  }

  // Items + events
  let eventCount = 0;
  for (const c of parsed) {
    const cat = c.attrs['Item Category'] ?? '';
    const amount = c.amount ?? c.events[0]?.cum_net ?? 0;
    items.push({
      caseId: c.case_id,
      docCode: c.attrs['Purchasing Document'] ?? '',
      itemCategory: cat,
      spendParent: c.attrs['Spend area text'] ?? '',
      spendChild: c.attrs['Sub spend area text'] ?? '',
      vendorCode: c.attrs['Vendor'] ?? '',
      companyCode: c.attrs['Company'] ?? '',
      requesterCode: '',
      amount,
      flagsJson: JSON.stringify({
        'Goods Receipt': c.attrs['Goods Receipt'] ?? '',
        'GR-Based Inv. Verif.': c.attrs['GR-Based Inv. Verif.'] ?? '',
        'Item Type': c.attrs['Item Type'] ?? '',
        'Document Type': c.attrs['Document Type'] ?? '',
      }),
      sourceVersion: 'bpi2019-1.0.0',
      originType: 'REAL_SOURCE',
      isDemoStar: picks.some((p) => p.caseId === c.case_id),
      analysisJson: JSON.stringify(analyses[c.case_id] ?? {}),
    });
    c.events
      .slice()
      .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
      .forEach((e, idx) => {
        events.push({
          caseId: c.case_id, seq: idx + 1, activity: e.activity,
          eventTime: new Date(e.ts), actorCode: e.actor || '', actorKind: e.actor_kind,
          cumNet: e.cum_net, attrsJson: '{}', originType: 'REAL_SOURCE',
        });
        eventCount++;
      });
  }
  for (const batch of chunk(items, 400)) {
    await db.entPurchaseItem.createMany({ data: batch });
  }
  for (const batch of chunk(events, 1000)) {
    await db.entBpiEvent.createMany({ data: batch });
  }

  // Manifest: source-reported + full-log measured + loaded
  const manifest = await db.entDatasetManifest.create({
    data: {
      name: BPI_SOURCE_REPORTED.dataset,
      publisher: BPI_SOURCE_REPORTED.publisher,
      sourceUrl: BPI_SOURCE_REPORTED.sourceUrl,
      doi: BPI_SOURCE_REPORTED.doi,
      licence: BPI_SOURCE_REPORTED.licence,
      downloadedAt: new Date(),
      fileSha256: String(aggregate.source_file_sha256 ?? ''),
      fileBytes: 728558680,
      sourceCountsJson: JSON.stringify({
        purchaseDocuments: BPI_SOURCE_REPORTED.purchaseDocuments,
        purchaseItemCases: BPI_SOURCE_REPORTED.purchaseItemCases,
        events: BPI_SOURCE_REPORTED.events,
        activities: BPI_SOURCE_REPORTED.activities,
        actorIds: BPI_SOURCE_REPORTED.actorIds,
        humanActors: BPI_SOURCE_REPORTED.humanActors,
        batchActors: BPI_SOURCE_REPORTED.batchActors,
        subsidiaries: BPI_SOURCE_REPORTED.subsidiaries,
      }),
      loadedCountsJson: JSON.stringify({
        note: 'The demo loads a deterministic 1-in-40 stratified sample of the full event log; every full-log statistic below was measured from the imported file.',
        fullLogMeasured: {
          purchaseItemCases: aggregate.traces,
          events: aggregate.events,
          activities: Object.keys(aggregate.activities ?? {}).length,
          distinctResourceIds: aggregate.n_actors,
          distinctVendors: aggregate.n_vendors,
          distinctSubsidiaries: aggregate.n_subsidiaries,
        },
        explorerWorkload: {
          purchaseItemCases: parsed.length,
          events: eventCount,
          distinctVendorsInSample: vendors.size,
          distinctSubsidiariesInSample: subsidiaries.size,
        },
      }),
      notes: 'Anonymised IEEE event log. Company, vendor, user, system and document identities are anonymised; monetary values are anonymised dataset units (never real currency).',
      importVersion: 'bpi2019-1.0.0',
    },
  });

  await appendAudit({
    actorType: 'system', actorCode: 'makos-import', eventType: 'dataset_imported',
    payload: { manifestId: manifest.id, cases: parsed.length, events: eventCount, importVersion: 'bpi2019-1.0.0' },
    originType: 'REAL_SOURCE',
  });

  return { imported: true, manifest, picks };
}

export async function demoCasePicks(): Promise<DemoCasePick[]> {
  const stars = await db.entPurchaseItem.findMany({ where: { isDemoStar: true } });
  const picks: DemoCasePick[] = [];
  for (const s of stars) {
    const a = JSON.parse(s.analysisJson || '{}') as Record<string, number | string | null>;
    let kind: DemoCasePick['kind'] = 'clean';
    let reason = '';
    if (a.ir_before_gr === true && s.itemCategory.startsWith('3-way match')) {
      kind = 'R3';
      reason = a.cleared_before_gr === true
        ? 'invoice cleared before the receipt was confirmed (blocked-state violation)'
        : 'invoice recorded before the goods receipt on a goods-receipt-verified item';
    }
    else if (a.ir_cum != null && a.gr_cum != null && Number(a.gr_cum) > 0 && Number(a.ir_cum) / Number(a.gr_cum) > 1.15) { kind = 'R1'; reason = 'invoice cumulative exceeds receipt cumulative beyond tolerance'; }
    else { kind = 'clean'; reason = 'textbook 3-way flow, values aligned'; }
    picks.push({
      kind, caseId: s.caseId, vendor: s.vendorCode, company: s.companyCode, amount: s.amount, reason,
      detail: { firstIr: String(a.first_ir ?? '') || undefined, firstGr: String(a.first_gr ?? '') || undefined, irCum: Number(a.ir_cum ?? 0) || undefined, grCum: Number(a.gr_cum ?? 0) || undefined, category: s.itemCategory, events: Number(a.n_events ?? 0) },
    });
  }
  const order = { R3: 0, R1: 1, clean: 2 };
  return picks.sort((a, b) => order[a.kind] - order[b.kind]);
}

// ── Full seed (script entry) ────────────────────────────────────────────────

export async function fullSeed() {
  await seedOrgShell();
  const result = await importBpiData();
  return result;
}
