/**
 * Role Experience engine E2E (v0.16).
 *
 * Verifies the architecture line end to end against the REAL engines:
 *   1. seeds              - data products, suspended persona, Atlas delegation,
 *                           expired grant, admin oversight grant
 *   2. probe expectations - every canonical probe, per persona, with exact
 *                           reason codes and 8-layer trace shape
 *   3. lens               - surface entitlement + product field visibility
 *                           (masked/locked/visible) per persona
 *   4. publish            - the data-steward power, policy-gated
 *   5. journey            - request → notification≠permission → approve with
 *                           masking → grant allows → revoke → deny again
 */
import { db } from '../src/lib/db';
import { ensureOrgBoot, seedExperienceAssets, seedRolePolicies } from '../src/lib/makos/org/org-service';
import { decide } from '../src/lib/makos/org/policy-engine';
import { PROBE_CATALOG, resolveProbeContext, runProbe } from '../src/lib/makos/org/probes';
import { computeLens, publishDataProduct } from '../src/lib/makos/org/lens';
import { createExchangeRequest, approveExchangeRequest, accessExchangePackage, revokeGrant } from '../src/lib/makos/org/exchange';

let pass = 0;
let fail = 0;
function ok(cond: boolean, label: string, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra !== undefined ? ` - got ${JSON.stringify(extra)}` : ''}`);
  }
}

async function main() {
  console.log('══ 1. Boot + seeds ══');
  await ensureOrgBoot();
  const { companyId } = await ensureOrgBoot();
  // cold-restart safe: re-run seeds idempotently
  const seededNow = await seedExperienceAssets(companyId);
  console.log(`  seed run created ${seededNow} new rows (idempotent on re-runs)`);

  const employees = await db.orgEmployee.findMany({ where: { companyId } });
  const byEmail = (e: string) => employees.find((x) => x.email === e)!;
  const layla = byEmail('admin@marz.makos');
  const sami = byEmail('sami.ops@marz.makos');
  const omar = byEmail('omar.haddad@marz.makos');
  const dana = byEmail('dana.vendor@marz.makos');
  const amina = byEmail('amina.yusuf@marz.makos');
  const rana = byEmail('rana.sabbagh@marz.makos');
  ok(Boolean(rana), 'suspended persona seeded (Rana Sabbagh)');

  const products = await db.orgDataProduct.count({ where: { companyId } });
  ok(products >= 6, `6 governed data products seeded`, products);

  const ctx = await resolveProbeContext(companyId);
  ok(Boolean(ctx.atlasCredentialId), 'Atlas delegated credential live');

  console.log('══ 2. Probe expectations (real decisions + traces) ══');
  const expect = async (
    probeId: string,
    actorEmployeeId: string | null,
    wantDecision: string,
    wantReason: string,
    label: string
  ) => {
    const probe = PROBE_CATALOG.find((p) => p.id === probeId)!;
    const result = await runProbe(companyId, probe, ctx, { employeeId: actorEmployeeId ?? '__none__' });
    ok(
      result.decision === wantDecision && result.reasonCode === wantReason,
      label,
      `${result.decision}/${result.reasonCode}`
    );
    if (result.layers) {
      ok(result.layers.length >= 1 && result.layers.length <= 8, `  trace has 1–8 layers for ${label}`, result.layers?.length);
    }
    return result;
  };

  // everyday
  const d1 = await expect('doc-read-internal', dana.id, 'allow', 'ALLOWED_BY_RULE', 'Dana reads internal doc → ALLOW');
  ok((d1.layers ?? []).length === 8, '  full 8-layer trace on a happy path', (d1.layers ?? []).length);
  await expect('knowledge-query', amina.id, 'allow', 'ALLOWED_BY_RULE', 'Amina queries knowledge → ALLOW');
  await expect('task-create', dana.id, 'allow', 'ALLOWED_BY_RULE', 'Dana creates task → ALLOW');
  await expect('exchange-request', amina.id, 'allow', 'ALLOWED_BY_RULE', 'Amina opens exchange request → ALLOW');
  await expect('agent-delegate', dana.id, 'allow', 'ALLOWED_BY_RULE', 'Dana delegates an agent → ALLOW');
  await expect('doc-read-internal', sami.id, 'deny', 'DEFAULT_DENY', 'Sami (sysadmin) reads business doc → DENY (separation of powers)');
  await expect('doc-read-internal', rana.id, 'deny', 'ACCOUNT_NOT_ACTIVE', 'Suspended Rana reads doc → DENY at principal layer');
  await expect('knowledge-query', rana.id, 'deny', 'ACCOUNT_NOT_ACTIVE', 'Suspended Rana queries knowledge → DENY');

  // boundary
  await expect('doc-restricted', dana.id, 'deny', 'CEILING_EXCEEDED', 'Dana reads RESTRICTED doc → DENY at ceiling');
  await expect('doc-restricted', omar.id, 'deny', 'CEILING_EXCEEDED', 'Omar reads RESTRICTED doc → DENY at ceiling');
  const laylaRestricted = await expect('doc-restricted', layla.id, 'deny', 'DEFAULT_DENY', 'Layla reads RESTRICTED doc → ceiling passes, DENY at baseline (admin ≠ content)');
  const laylaCeiling = (laylaRestricted.layers ?? []).find((l) => l.id === 'ceiling');
  ok(laylaCeiling?.status === 'pass', '  Layla\'s ceiling layer PASSES (restricted ceiling) - the trace shows exactly where the deny comes from');
  await expect('crossdept-datasource', omar.id, 'allow', 'ALLOWED_BY_RULE', 'Omar reads own-dept confidential vendor source → ALLOW');
  await expect('crossdept-datasource', dana.id, 'deny', 'DEFAULT_DENY', 'Dana (employee, internal baseline) reads confidential source → DENY');
  await expect('crossdept-datasource', amina.id, 'deny', 'DEFAULT_DENY', 'Amina (Technical) reads Procurement source → DENY at department boundary');
  await expect('approve-exchange', omar.id, 'allow', 'ALLOWED_BY_RULE', 'Omar approves incoming exchange → ALLOW');
  await expect('approve-exchange', dana.id, 'deny', 'DEFAULT_DENY', 'Dana approves exchange → DENY (approval is a manager power)');
  await expect('policy-manage', layla.id, 'allow', 'ALLOWED_BY_RULE', 'Layla creates policy rule → ALLOW');
  await expect('policy-manage', omar.id, 'deny', 'CEILING_EXCEEDED', 'Omar creates policy rule → DENY (restricted governance stops at his ceiling)');
  await expect('employee-invite', layla.id, 'allow', 'ALLOWED_BY_RULE', 'Layla invites employee → ALLOW');
  await expect('employee-invite', dana.id, 'deny', 'CEILING_EXCEEDED', 'Dana invites employee → DENY (restricted action, confidential ceiling)');
  await expect('publish-product', layla.id, 'allow', 'ALLOWED_BY_RULE', 'Layla publishes data product → ALLOW');
  await expect('publish-product', omar.id, 'allow', 'ALLOWED_BY_RULE', 'Omar (dept manager) publishes in scope → ALLOW');
  await expect('publish-product', dana.id, 'deny', 'DEFAULT_DENY', 'Dana publishes data product → DENY');
  await expect('runtime-ops', sami.id, 'allow', 'ALLOWED_BY_RULE', 'Sami runs runtime operation → ALLOW');
  await expect('runtime-ops', dana.id, 'deny', 'DEFAULT_DENY', 'Dana runs runtime operation → DENY');
  await expect('data-product-read', omar.id, 'allow', 'ALLOWED_BY_RULE', 'Omar reads own-dept confidential product → ALLOW');
  await expect('data-product-read', dana.id, 'deny', 'DEFAULT_DENY', 'Dana reads confidential product (employee baseline) → DENY');
  await expect('data-product-read', layla.id, 'allow', 'ALLOWED_BY_GRANT', 'Layla reads product via EXPLICIT oversight grant → ALLOW');
  await expect('data-product-read', amina.id, 'deny', 'DEFAULT_DENY', 'Amina reads Procurement product cross-dept → DENY');

  // break-in
  await expect('agent-bare', dana.id, 'deny', 'NO_DELEGATION', 'Agent with no credential → DENY at principal layer');
  await expect('agent-inscope', dana.id, 'allow', 'ALLOWED_BY_DELEGATION', 'Atlas in delegated scope → ALLOW via credential');
  await expect('agent-outscope', dana.id, 'deny', 'DELEGATION_ACTION_SCOPE', 'Atlas out of scope action → DENY at delegation gate');
  await expect('suspended-account', dana.id, 'deny', 'ACCOUNT_NOT_ACTIVE', 'Suspended contractor probe → DENY (forced subject)');
  await expect('anonymous', dana.id, 'deny', 'NO_SUBJECT', 'Anonymous request → DENY');
  await expect('expired-grant', dana.id, 'deny', 'DEFAULT_DENY', 'Expired grant no longer allows → DENY');
  await expect('self-approval', amina.id, 'deny', 'DEFAULT_DENY', 'Requester approves own request → DENY');

  console.log('══ 3. Workspace lens (abstraction) ══');
  const danaLens = await computeLens(companyId, dana.id);
  const danaPO = danaLens.products.find((p) => p.slug === 'purchase-orders')!;
  ok(danaPO.accessible, 'Dana sees Purchase Orders (internal, own dept)');
  ok(danaPO.fields.every((f) => !f.masked), '  all internal fields visible to Dana');
  const danaVD = danaLens.products.find((p) => p.slug === 'vendor-directory')!;
  ok(!danaVD.accessible, 'Dana locked out of confidential Vendor Directory (employee baseline)');

  const omarLens = await computeLens(companyId, omar.id);
  const omarVD = omarLens.products.find((p) => p.slug === 'vendor-directory')!;
  ok(omarVD.accessible, 'Omar (manager) sees Vendor Directory');
  const iban = omarVD.fields.find((f) => f.key === 'bank_iban')!;
  ok(iban.masked, '  bank_iban masked for Omar (restricted field, confidential ceiling)', iban);
  const taxId = omarVD.fields.find((f) => f.key === 'tax_id')!;
  ok(!taxId.masked, '  tax_id (confidential) visible to Omar');
  ok(!omarVD.sourceVisible, '  substrate NOT visible to a department manager');
  const omarHR = omarLens.products.find((p) => p.slug === 'employee-directory')!;
  ok(!omarHR.accessible, 'Omar locked out of HR Employee Directory (cross-department)');

  const laylaLens = await computeLens(companyId, layla.id);
  const laylaVD = laylaLens.products.find((p) => p.slug === 'vendor-directory')!;
  ok(laylaVD.accessible, 'Layla sees Vendor Directory via oversight grant');
  const laylaIban = laylaVD.fields.find((f) => f.key === 'bank_iban')!;
  ok(!laylaIban.masked, '  bank_iban visible to Layla (restricted ceiling)');
  ok(laylaVD.sourceVisible && laylaVD.sourceRef?.includes('PostgreSQL'), '  raw substrate lineage visible to admin only');

  const samiLens = await computeLens(companyId, sami.id);
  ok(samiLens.products.every((p) => !p.accessible), 'Sami (sysadmin) sees NO business products (infrastructure ≠ content)');
  const samiRuntime = samiLens.surfaces.find((s) => s.surface === 'Models')!;
  ok(samiRuntime.granted, '  Sami still gets Models (provider.register)');
  const danaCommand = danaLens.surfaces.find((s) => s.surface === 'Command Center')!;
  ok(danaCommand.granted, 'Dana gets Command Center (knowledge.query)');
  const danaOrg = danaLens.surfaces.find((s) => s.surface === 'Organization')!;
  ok(!danaOrg.granted, 'Dana does NOT get the Organization console (org.employee.read)');
  ok(danaLens.capability.canDelegate && !danaLens.capability.canGovern && !danaLens.capability.canApprove, 'Dana capability map: delegate yes, govern/approve no');

  console.log('══ 4. Publish flow (data-steward power) ══');
  // clean previous test-run publications (idempotent re-runs)
  const oldPubs = await db.orgDataProduct.findMany({ where: { companyId, OR: [{ name: { startsWith: 'Logistics Rates' } }, { name: { startsWith: 'Supplier Scorecards' } }] } });
  if (oldPubs.length) await db.orgDataProduct.deleteMany({ where: { id: { in: oldPubs.map((p) => p.id) } } });
  try {
    await publishDataProduct(companyId, dana.id, { name: 'Dana Private Dump' });
    ok(false, 'Dana cannot publish (should have thrown)');
  } catch (e) {
    ok(String((e as Error).message).includes('AUTHZ_DENIED'), 'Dana cannot publish - policy-gated');
  }
  const pub = await publishDataProduct(companyId, layla.id, {
    name: 'Logistics Rates',
    description: 'Freight rates by lane and carrier.',
    classification: 'internal',
  });
  ok(Boolean(pub.id), 'Layla publishes "Logistics Rates" (company-level product)');
  const danaAfter = await computeLens(companyId, dana.id);
  ok(danaAfter.products.some((p) => p.slug === 'logistics-rates' && p.accessible), 'Dana now sees the new internal company product');
  const omarPub = await publishDataProduct(companyId, omar.id, {
    name: 'Supplier Scorecards',
    description: 'Quarterly supplier performance.',
    deptSlug: 'procurement',
    classification: 'internal',
  });
  ok(Boolean(omarPub.id), 'Omar (dept manager) publishes into his own department');
  try {
    await publishDataProduct(companyId, layla.id, { name: 'Forced Dept Product', deptSlug: 'procurement' });
    ok(false, 'departmentless admin cannot publish INTO a department (should have thrown)');
  } catch (e) {
    ok(String((e as Error).message).includes('AUTHZ_DENIED'), 'department boundary holds on publish - even for the company admin');
  }

  console.log('══ 5. Communication journey (end to end, real engine) ══');
  const depts = await db.orgDepartment.findMany({ where: { companyId } });
  const technical = depts.find((d) => d.slug === 'technical')!;
  const procurement = depts.find((d) => d.slug === 'procurement')!;

  const request = await createExchangeRequest(companyId, amina.id, {
    fromDepartmentId: technical.id,
    toDepartmentId: procurement.id,
    requestType: 'question',
    title: 'GPU supplier options - engine E2E',
    purpose: 'Compare GPU suppliers for the Q1 training batch.',
    classificationCeiling: 'internal',
  });
  ok(request.status === 'submitted', 'request created as Amina');

  // notification ≠ permission: Amina still denied
  const crossProbe = PROBE_CATALOG.find((p) => p.id === 'crossdept-datasource')!;
  const before = await runProbe(companyId, crossProbe, ctx, { employeeId: amina.id });
  ok(before.decision === 'deny', 'notification did NOT grant Amina access (still DENY)', before.decision);

  const grant = await approveExchangeRequest(companyId, omar.id, request.id, {
    mode: 'temporary_data_access',
    scope: { resourceType: 'datasource', resourceKey: 'vendor-catalog', masking: ['bank_iban'] },
    packageContent: {
      suppliers: [{ vendor: 'Arctic Components GmbH', gpu: 'A100-SXM4-80G', qty: 16 }],
      bank_iban: 'DE89 3704 0044 0532 0130 00',
    },
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    note: 'engine e2e',
  });
  ok(grant.status === 'active', 'Omar approved - scoped, expiring grant issued');

  const during = await runProbe(companyId, crossProbe, ctx, { employeeId: amina.id });
  ok(during.decision === 'allow' && during.reasonCode === 'ALLOWED_BY_GRANT', 'same probe now ALLOW via grant', `${during.decision}/${during.reasonCode}`);

  const pkg = await accessExchangePackage(companyId, amina.id, grant.id);
  ok((pkg.package as Record<string, unknown>).bank_iban === '[REDACTED]', 'package shows bank_iban REDACTED (masked before storage)');

  try {
    await accessExchangePackage(companyId, dana.id, grant.id);
    ok(false, 'another employee cannot open the package (should have thrown)');
  } catch (e) {
    ok(String((e as Error).message).includes('different employee'), 'package bound to its recipient only');
  }

  await revokeGrant(companyId, omar.id, grant.id);
  const after = await runProbe(companyId, crossProbe, ctx, { employeeId: amina.id });
  ok(after.decision === 'deny', 'after revocation the same probe DENIES again', after.decision);
  try {
    await accessExchangePackage(companyId, amina.id, grant.id);
    ok(false, 'revoked package refuses reads (should have thrown)');
  } catch (e) {
    ok(String((e as Error).message).includes('revoked'), 'revoked package refuses reads');
  }

  console.log('══ 6. Trace shape deep-check ══');
  const layered = await decide({
    companyId, employeeId: dana.id, action: 'doc.read', resourceType: 'document',
    classification: 'restricted', trace: true, audit: false,
  });
  const ids = (layered.layers ?? []).map((l) => l.id);
  ok(ids[0] === 'principal' && ids.includes('ceiling'), 'ceiling-fail trace starts at principal and shows the ceiling layer', ids);
  const ceilingLayer = (layered.layers ?? []).find((l) => l.id === 'ceiling')!;
  ok(ceilingLayer.status === 'fail', 'ceiling layer marked FAIL');

  console.log(`\n══ RESULT: ${pass} passed, ${fail} failed ══`);
  await db.$disconnect();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
