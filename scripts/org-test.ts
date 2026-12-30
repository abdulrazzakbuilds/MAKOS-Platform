// ═══════════════════════════════════════════════════════════════════════════
// Organization Core E2E test — v0.13.0
//
//   npx tsx scripts/org-test.ts
//
// Runs the Blueprint §24 acceptance scenario (Technical→Procurement GPU
// exchange) against the REAL policy engine, exchange broker and provider
// adapters, plus live local database servers:
//   PostgreSQL 17 :5433 · MariaDB 11.8 :3307 · Redis 8 :6391 · DuckDB · SQLite
// (launch with scripts/dev-db-servers.sh first; provider checks that need a
// server are skipped with a warning if it is not listening).
// Exits 1 on any failure.
// ═══════════════════════════════════════════════════════════════════════════
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title: string): void {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 66 - title.length))}`);
}

async function portOpen(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 900 });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}

async function main() {
  // ── dynamic imports of the product runtime ──
  const { db } = await import('../src/lib/db');
  const { ensureOrgBoot, ensureStarterDepartments, createEmployee, setDepartmentManager, registerCompany, getPrimaryCompany } =
    await import('../src/lib/makos/org/org-service');
  const { decide } = await import('../src/lib/makos/org/policy-engine');
  const { createExchangeRequest, reviewExchangeRequest, approveExchangeRequest, accessExchangePackage, revokeGrant, completeExchangeRequest } =
    await import('../src/lib/makos/org/exchange');
  const { issueDelegation, assertDelegatedAction, revokeDelegation } = await import('../src/lib/makos/org/delegation');
  const { runSecurityValidation } = await import('../src/lib/makos/org/security-validation');
  const providers = await import('../src/lib/makos/org/providers');
  const crypto = await import('../src/lib/makos/org/crypto');
  const duckdbAdapter = (await import('../src/lib/makos/org/providers/duckdb')).duckdbAdapter;

  // ═══════════ 1. ORG BOOT ═══════════
  section('1 · Organization boot');
  const boot = await ensureOrgBoot();
  check('ensureOrgBoot returns company', Boolean(boot.companyId));
  const company = await getPrimaryCompany();
  check('company registered', Boolean(company?.name), String(company?.name));
  check('baseline policies seeded', (await db.orgPolicyRule.count({ where: { companyId: company!.id } })) >= 15);
  const seededDepts = await ensureStarterDepartments(company!.id);
  check('starter departments exist', (await db.orgDepartment.count({ where: { companyId: company!.id } })) >= 4, `+${seededDepts}`);

  // ═══════════ 2. PEOPLE & STRUCTURE ═══════════
  section('2 · People & structure');
  const stamp = Date.now();
  const techDept = (await db.orgDepartment.findFirst({ where: { companyId: company!.id, slug: 'technical' } }))!;
  const procDept = (await db.orgDepartment.findFirst({ where: { companyId: company!.id, slug: 'procurement' } }))!;
  const engineer = await createEmployee(company!.id, {
    fullName: 'Amina Yusuf', email: `amina.${stamp}@makos.test`, title: 'ML Engineer',
    roleKey: 'employee', departmentId: techDept.id, classificationCeiling: 'internal',
  });
  const hrAnalyst = await createEmployee(company!.id, {
    fullName: 'Rania Kareem', email: `rania.${stamp}@makos.test`, title: 'HR Analyst',
    roleKey: 'employee', departmentId: procDept.id, classificationCeiling: 'internal',
  });
  const procManager = await createEmployee(company!.id, {
    fullName: 'Omar Haddad', email: `omar.${stamp}@makos.test`, title: 'Head of Procurement',
    roleKey: 'dept_manager', departmentId: procDept.id,
  });
  const companyAdmin = await createEmployee(company!.id, {
    fullName: 'Layla Rahal', email: `layla.${stamp}@makos.test`, title: 'Company Administrator',
    roleKey: 'company_admin', classificationCeiling: 'restricted',
  });
  check('employees created with roles', Boolean(engineer && procManager && companyAdmin));
  await setDepartmentManager(company!.id, procDept.id, procManager.id);
  check('department manager set', (await db.orgDepartment.findUnique({ where: { id: procDept.id } }))?.managerEmployeeId === procManager.id);

  // ═══════════ 3. POLICY ENGINE — ALLOW PATHS ═══════════
  section('3 · Policy engine — authorized operations');
  const allowKnowledge = await decide({ companyId: company!.id, employeeId: engineer.id, action: 'knowledge.query', resourceType: 'knowledge', resourceKey: '*' });
  check('employee can query internal knowledge', allowKnowledge.decision.startsWith('allow'), allowKnowledge.reason);
  const allowExchange = await decide({ companyId: company!.id, employeeId: engineer.id, action: 'org.exchange.request', resourceType: 'exchange', resourceKey: procDept.id });
  check('employee can create exchange requests', allowExchange.decision.startsWith('allow'), allowExchange.reason);
  const allowProviderAdmin = await decide({ companyId: company!.id, employeeId: companyAdmin.id, action: 'provider.manage', resourceType: 'provider', resourceKey: 'postgres' });
  check('company admin can onboard providers', allowProviderAdmin.decision.startsWith('allow'), allowProviderAdmin.reason);
  const allowMgrReview = await decide({ companyId: company!.id, employeeId: procManager.id, action: 'org.exchange.review', resourceType: 'exchange', resourceKey: '*' });
  check('dept manager can review requests', allowMgrReview.decision.startsWith('allow'), allowMgrReview.reason);

  // ═══════════ 4. POLICY ENGINE — DENY PATHS ═══════════
  section('4 · Policy engine — boundaries (fail closed)');
  const denyCrossDept = await decide({ companyId: company!.id, employeeId: engineer.id, action: 'data.source.read', resourceType: 'datasource', resourceKey: 'procurement-vendor-db', classification: 'internal', resourceDepartmentId: procDept.id });
  check('cross-department datasource DENIED', denyCrossDept.decision === 'deny', denyCrossDept.reason);
  const denyClass = await decide({ companyId: company!.id, employeeId: engineer.id, action: 'doc.read', resourceType: 'document', resourceKey: 'board-notes', classification: 'restricted' });
  check('classification ceiling DENIED', denyClass.decision === 'deny', denyClass.reason);
  const denyUnknown = await decide({ companyId: company!.id, employeeId: 'no-such-id', action: 'doc.read', resourceType: 'document' });
  check('unknown subject DENIED', denyUnknown.decision === 'deny', denyUnknown.reason);
  const denyAgentNoCred = await decide({ companyId: company!.id, agentName: 'rogue-agent', action: 'data.source.read', resourceType: 'datasource', resourceKey: '*' });
  check('agent without delegation DENIED', denyAgentNoCred.decision === 'deny', denyAgentNoCred.reason);
  const sysAdmin = await createEmployee(company!.id, { fullName: 'Sami Ops', email: `sami.${stamp}@makos.test`, roleKey: 'system_admin' });
  const denySysAdminDocs = await decide({ companyId: company!.id, employeeId: sysAdmin.id, action: 'doc.read', resourceType: 'document', resourceKey: 'hr-records', classification: 'internal' });
  check('system admin blocked from business docs', denySysAdminDocs.decision === 'deny', denySysAdminDocs.reason);
  const sysAdminProviders = await decide({ companyId: company!.id, employeeId: sysAdmin.id, action: 'provider.manage', resourceType: 'provider', resourceKey: 'mysql' });
  check('system admin CAN manage providers', sysAdminProviders.decision.startsWith('allow'), sysAdminProviders.reason);
  // every decision logged
  const logged = await db.orgPolicyDecision.count({ where: { companyId: company!.id } });
  check('decisions are audit-logged', logged >= 8, `${logged} decisions logged`);

  // ═══════════ 5. DELEGATED AGENT CREDENTIALS ═══════════
  section('5 · Delegated agent authority');
  const delegation = await issueDelegation({
    companyId: company!.id, employeeId: engineer.id, agentName: 'vendor-research-agent',
    taskRef: 'gpu-procurement-research',
    allowedTools: ['web.search', 'knowledge.query'],
    allowedActions: ['knowledge.query', 'provider.query'],
    resourceScopes: [{ type: 'knowledge', key: '*' }, { type: 'provider', key: 'conn-proc-vendors' }],
    classificationCeiling: 'internal',
    ttlMinutes: 30,
  });
  check('delegation issued with token', Boolean(delegation.token));
  const agentInScope = await assertDelegatedAction({
    companyId: company!.id, agentName: 'vendor-research-agent', delegatedCredentialId: delegation.id,
    action: 'knowledge.query', resourceType: 'knowledge', resourceKey: '*', classification: 'internal',
  });
  check('agent in-scope action allowed', agentInScope.decision.startsWith('allow'), agentInScope.reason);
  let outOfScopeDenied = false;
  try {
    await assertDelegatedAction({
      companyId: company!.id, agentName: 'vendor-research-agent', delegatedCredentialId: delegation.id,
      action: 'doc.read', resourceType: 'document', resourceKey: 'secret-plan', classification: 'internal',
    });
  } catch (e) { outOfScopeDenied = (e as Error).message.startsWith('DELEGATION_DENIED'); }
  check('agent out-of-scope action DENIED', outOfScopeDenied);
  let aboveCeilingDenied = false;
  try {
    await assertDelegatedAction({
      companyId: company!.id, agentName: 'vendor-research-agent', delegatedCredentialId: delegation.id,
      action: 'knowledge.query', resourceType: 'knowledge', resourceKey: 'hr-policies', classification: 'confidential',
    });
  } catch { aboveCeilingDenied = true; }
  check('agent classification ceiling DENIED', aboveCeilingDenied);
  await revokeDelegation(company!.id, engineer.id, delegation.id);
  let revokedDenied = false;
  try {
    await assertDelegatedAction({
      companyId: company!.id, agentName: 'vendor-research-agent', delegatedCredentialId: delegation.id,
      action: 'knowledge.query', resourceType: 'knowledge', resourceKey: '*',
    });
  } catch (e) { revokedDenied = (e as Error).message.startsWith('DELEGATION_DENIED'); }
  check('revoked delegation immediately DENIED', revokedDenied);

  // ═══════════ 6. DEPARTMENT EXCHANGE — §24 GPU SCENARIO ═══════════
  section('6 · Department Exchange — GPU procurement scenario');
  const gpuRequest = await createExchangeRequest(company!.id, engineer.id, {
    fromDepartmentId: techDept.id,
    toDepartmentId: procDept.id,
    requestType: 'scoped_record_package',
    title: `GPU vendor evaluation for Project Alpha`,
    purpose: 'Need supplier options: price, delivery estimate and warranty for 4× A100-80GB GPUs.',
    payload: { gpu: 'A100-80GB', quantity: 4, project: 'Project Alpha', urgency: 'high', requiredBy: new Date(Date.now() + 7 * 864e5).toISOString() },
    requestedResources: [{ resource_type: 'vendor_quote_summary', scope: { project_id: 'project_alpha' } }],
    requestedFields: ['vendor_name', 'price', 'delivery_estimate', 'warranty_summary'],
    classificationCeiling: 'internal',
    priority: 'high',
  });
  check('exchange request created', Boolean(gpuRequest.id), gpuRequest.title);
  const notif = await db.orgNotification.findFirst({ where: { companyId: company!.id, kind: 'exchange_received' } });
  check('procurement manager notified', Boolean(notif), notif?.title ?? '');
  // a plain employee of the receiving dept cannot review (role tightening)
  let plainEmployeeReviewBlocked = false;
  try {
    await reviewExchangeRequest(company!.id, hrAnalyst.id, gpuRequest.id, { status: 'received' });
  } catch { plainEmployeeReviewBlocked = true; }
  check('plain employee cannot review (needs manager/admin)', plainEmployeeReviewBlocked);
  // a system admin outside the receiving dept cannot review either
  let wrongReviewerBlocked = false;
  try {
    await reviewExchangeRequest(company!.id, sysAdmin.id, gpuRequest.id, { status: 'received' });
  } catch { wrongReviewerBlocked = true; }
  check('out-of-department reviewer cannot review', wrongReviewerBlocked);
  // the requester cannot approve their own request either
  let selfApproveBlocked = false;
  try {
    await approveExchangeRequest(company!.id, engineer.id, gpuRequest.id, {
      mode: 'information_response',
      scope: { resourceType: 'datasource', resourceKey: 'procurement-vendor-db' },
      packageContent: { hack: true },
      expiresAt: new Date(Date.now() + 36e5).toISOString(),
    });
  } catch { selfApproveBlocked = true; }
  check('requester cannot approve own request', selfApproveBlocked);
  // proper review flow by procurement manager
  await reviewExchangeRequest(company!.id, procManager.id, gpuRequest.id, { status: 'received' });
  await reviewExchangeRequest(company!.id, procManager.id, gpuRequest.id, { status: 'assigned', note: 'Assigning vendor research agent.' });
  check('lifecycle: submitted → received → assigned', true);
  // invalid transition rejected
  let badTransition = false;
  try {
    await reviewExchangeRequest(company!.id, procManager.id, gpuRequest.id, { status: 'package_prepared' });
  } catch { badTransition = true; }
  check('invalid lifecycle transition rejected', badTransition);
  // approve package — information response mode with masking
  const grant = await approveExchangeRequest(company!.id, procManager.id, gpuRequest.id, {
    mode: 'information_response',
    scope: { resourceType: 'datasource', resourceKey: 'procurement-vendor-db', fields: ['vendor_name', 'price', 'delivery_estimate', 'warranty_summary'], masking: ['contact_email', 'internal_margin'] },
    packageContent: {
      vendors: [
        { vendor_name: 'Vendor A', price: 18500, delivery_estimate: '6 weeks', warranty_summary: '3yr NBD', contact_email: 'sales@vendora.com', internal_margin: 0.12 },
        { vendor_name: 'Vendor C', price: 19200, delivery_estimate: '4 weeks', warranty_summary: '5yr standard', contact_email: 'info@vendorc.io', internal_margin: 0.09 },
      ],
      prepared_by: 'Vendor Research agent (Procurement)',
      uncertainty: 'Prices exclude import duties (unverified).',
    },
    expiresAt: new Date(Date.now() + 72 * 36e5).toISOString(),
    note: 'Approved summary package; contact details masked.',
  });
  check('data package approved with digest', grant.digest.length === 32);
  const pkg = JSON.parse(grant.packageJson);
  check('sensitive fields masked', JSON.stringify(pkg).includes('[REDACTED]') && !JSON.stringify(pkg).includes('sales@vendora.com'));
  // requester accesses via broker
  const accessed = await accessExchangePackage(company!.id, engineer.id, grant.id);
  check('requester reads package through broker', accessed.package.vendors.length === 2);
  // a different employee (HR) cannot read the package
  let foreignDenied = false;
  try { await accessExchangePackage(company!.id, hrAnalyst.id, grant.id); } catch { foreignDenied = true; }
  check('unrelated employee DENIED package access', foreignDenied);
  // tamper detection
  await db.exchangeGrant.update({ where: { id: grant.id }, data: { packageJson: JSON.stringify({ tampered: true }) } });
  let tamperDenied = false;
  try { await accessExchangePackage(company!.id, engineer.id, grant.id); } catch (e) { tamperDenied = (e as Error).message.includes('integrity'); }
  check('tampered package refused by integrity digest', tamperDenied);
  // revoke → access stops
  await db.exchangeGrant.update({ where: { id: grant.id }, data: { packageJson: JSON.stringify(pkg) } });
  await revokeGrant(company!.id, procManager.id, grant.id);
  let revokedAccessDenied = false;
  try { await accessExchangePackage(company!.id, engineer.id, grant.id); } catch (e) { revokedAccessDenied = (e as Error).message.includes('revoked'); }
  check('revoked grant immediately blocks access', revokedAccessDenied);
  // temporary_data_access mode creates an expiring resource grant
  const gpu2 = await createExchangeRequest(company!.id, engineer.id, {
    fromDepartmentId: techDept.id, toDepartmentId: procDept.id, requestType: 'scoped_record_package',
    title: `Vendor DB read access (time-boxed)`, purpose: 'Direct comparison query.', classificationCeiling: 'internal',
  });
  const grant2 = await approveExchangeRequest(company!.id, procManager.id, gpu2.id, {
    mode: 'temporary_data_access',
    scope: { resourceType: 'datasource', resourceKey: 'procurement-vendor-db' },
    packageContent: { note: 'Read access granted 1h' },
    expiresAt: new Date(Date.now() + 36e5).toISOString(),
  });
  const tempGrant = await db.orgResourceGrant.findFirst({ where: { exchangeId: gpu2.id, revokedAt: null } });
  check('temporary access created real resource grant', Boolean(tempGrant && tempGrant.expiresAt));
  const withGrant = await decide({ companyId: company!.id, employeeId: engineer.id, action: 'data.source.read', resourceType: 'datasource', resourceKey: 'procurement-vendor-db', classification: 'internal' });
  check('granted datasource now ALLOWED for requester', withGrant.decision.startsWith('allow'), withGrant.reason);
  await revokeGrant(company!.id, procManager.id, grant2.id);
  const afterRevoke = await decide({ companyId: company!.id, employeeId: engineer.id, action: 'data.source.read', resourceType: 'datasource', resourceKey: 'procurement-vendor-db', classification: 'internal', resourceDepartmentId: procDept.id });
  check('revocation removes the grant (back to deny)', afterRevoke.decision === 'deny', afterRevoke.reason);
  check('exchange audit trail recorded', (await db.auditLog.count({ where: { plane: 'org', action: { contains: 'exchange' } } })) >= 3);

  // ═══════════ 7. SECRETS VAULT ═══════════
  section('7 · Secrets vault');
  const blob = { password: 's3cr3t-password' };
  const sealed = crypto.sealSecret(blob);
  check('seal/open roundtrip', (crypto.openSecret<{ password: string }>(sealed)?.password ?? '') === 's3cr3t-password');
  check('sealed at rest is not plaintext', !sealed.includes('s3cr3t'));
  check('tampered blob rejected', crypto.openSecret(sealed.slice(0, -4) + 'AAAA') === null);
  const maskedVal = crypto.maskSecret('superlongsecret');
  check('maskSecret hides value', maskedVal.startsWith('su') && maskedVal.endsWith('et') && !maskedVal.includes('superlongsecret'), maskedVal);

  // ═══════════ 8. REAL DATA PROVIDERS ═══════════
  section('8 · Data providers — adapters in isolation');
  // DuckDB (embedded — always available)
  const duckFile = '/tmp/makos-duck-test.duckdb';
  try { fs.unlinkSync(duckFile); } catch { /* fresh */ }
  {
    const duckdbMod = await import('duckdb');
    const duckdb = (duckdbMod as any).default ?? duckdbMod;
    const ddb = new duckdb.Database(duckFile);
    await new Promise<void>((resolve, reject) => ddb.exec('CREATE TABLE metrics(k STRING, v DOUBLE); INSERT INTO metrics VALUES (\'gpu_count\', 4), (\'rack_units\', 10);', (e: Error | null) => (e ? reject(e) : resolve())));
    ddb.close();
  }
  const duckTest = await duckdbAdapter.test({ file: duckFile });
  check('duckdb: test connection', duckTest.ok, duckTest.message);
  const duckAssets = await duckdbAdapter.discover({ file: duckFile });
  check('duckdb: discover tables', duckAssets.some((a) => a.name === 'metrics'), duckAssets.map((a) => a.name).join(','));
  const duckRows = await duckdbAdapter.query({ file: duckFile }, 'SELECT k, v FROM metrics ORDER BY k', 10);
  check('duckdb: real query returns rows', duckRows.rows.length === 2 && duckRows.rows[0][0] === 'gpu_count');
  let duckWriteBlocked = false;
  try { await duckdbAdapter.query({ file: duckFile }, "INSERT INTO metrics VALUES ('x', 1)", 10); } catch { duckWriteBlocked = true; }
  check('duckdb: write statement BLOCKED', duckWriteBlocked);
  // SQLite adapter (derive file path from DATABASE_URL when set)
  const dbPath = (process.env.DATABASE_URL ?? 'file:db/custom.db').replace(/^file:/, '');
  const sqliteTest = await (await import('../src/lib/makos/org/providers/duckdb')).sqliteAdapter.test({ file: dbPath });
  check('sqlite: test connection to MAKOS db', Boolean(sqliteTest?.ok), sqliteTest?.message ?? '');
  // PostgreSQL
  if (await portOpen(5433)) {
    const pgTest = await providers.PROVIDER_ADAPTERS.postgres.test({ host: '127.0.0.1', port: 5433, database: 'business', username: 'postgres', password: '' });
    check('postgres 17: live connection', pgTest.ok, pgTest.message + (pgTest.serverVersion ? ` ${pgTest.serverVersion}` : ''));
    const pgAssets = await providers.PROVIDER_ADAPTERS.postgres.discover({ host: '127.0.0.1', port: 5433, database: 'business', username: 'postgres', password: '' });
    check('postgres: discover vendors table', pgAssets.some((a) => a.name === 'vendors'));
    const pgRows = await providers.PROVIDER_ADAPTERS.postgres.query({ host: '127.0.0.1', port: 5433, database: 'business', username: 'postgres', password: '' }, 'SELECT name, rating FROM vendors ORDER BY rating DESC LIMIT 3', 10);
    check('postgres: real query (top-rated vendor)', pgRows.rows[0]?.[0] === 'Vendor C', JSON.stringify(pgRows.rows));
    let pgWriteBlocked = false;
    try { await providers.PROVIDER_ADAPTERS.postgres.query({ host: '127.0.0.1', port: 5433, database: 'business', username: 'postgres', password: '' }, 'DELETE FROM vendors', 10); } catch { pgWriteBlocked = true; }
    check('postgres: DELETE blocked (read-only)', pgWriteBlocked);
  } else {
    console.log('  SKIP  postgres (server not listening on :5433 — run scripts/dev-db-servers.sh)');
  }
  // MariaDB via mysql2
  if (await portOpen(3307)) {
    const myTest = await providers.PROVIDER_ADAPTERS.mysql.test({ host: '127.0.0.1', port: 3307, database: 'crm', username: 'root', password: '' });
    check('mariadb 11.8: live connection via mysql2', myTest.ok, myTest.message + ` ${myTest.serverVersion ?? ''}`);
    const myAssets = await providers.PROVIDER_ADAPTERS.mysql.discover({ host: '127.0.0.1', port: 3307, database: 'crm', username: 'root', password: '' });
    check('mariadb: discover leads table', myAssets.some((a) => a.name === 'leads'), myAssets.map((a) => a.name).join(','));
    const myRows = await providers.PROVIDER_ADAPTERS.mysql.query({ host: '127.0.0.1', port: 3307, database: 'crm', username: 'root', password: '' }, 'SELECT company, value_eur FROM leads ORDER BY value_eur DESC LIMIT 3', 10);
    check('mariadb: real query (top lead)', myRows.rows[0]?.[0] === 'Globex', JSON.stringify(myRows.rows));
    let myWriteBlocked = false;
    try { await providers.PROVIDER_ADAPTERS.mysql.query({ host: '127.0.0.1', port: 3307, database: 'crm', username: 'root', password: '' }, 'DROP TABLE leads', 10); } catch { myWriteBlocked = true; }
    check('mariadb: DROP blocked (read-only)', myWriteBlocked);
  } else {
    console.log('  SKIP  mariadb (server not listening on :3307 — run scripts/dev-db-servers.sh)');
  }
  // Redis
  if (await portOpen(6391)) {
    const rTest = await providers.PROVIDER_ADAPTERS.redis.test({ host: '127.0.0.1', port: 6391 });
    check('redis 8: live connection', rTest.ok, `${rTest.message} ${rTest.serverVersion ?? ''}`);
    const rAssets = await providers.PROVIDER_ADAPTERS.redis.discover({ host: '127.0.0.1', port: 6391 });
    check('redis: discover keyspaces', rAssets.some((a) => a.kind === 'keyspace'));
    const rRows = await providers.PROVIDER_ADAPTERS.redis.query({ host: '127.0.0.1', port: 6391 }, 'GET makos:feature:gpu-procurement', 10);
    check('redis: real GET command', rRows.rows[0]?.[0] === 'approved', JSON.stringify(rRows.rows));
    let rWriteBlocked = false;
    try { await providers.PROVIDER_ADAPTERS.redis.query({ host: '127.0.0.1', port: 6391 }, 'FLUSHALL', 10); } catch { rWriteBlocked = true; }
    check('redis: FLUSHALL blocked (read-only allowlist)', rWriteBlocked);
    const rHget = await providers.PROVIDER_ADAPTERS.redis.query({ host: '127.0.0.1', port: 6391 }, 'HGETALL makos:vendor:ratings', 10);
    check('redis: HGETALL renders field/value', rHget.rows.length === 2, JSON.stringify(rHget.rows));
  } else {
    console.log('  SKIP  redis (server not listening on :6391 — run scripts/dev-db-servers.sh)');
  }

  // ═══════════ 9. PROVIDER SERVICE (policy-gated, dept-scoped) ═══════════
  section('9 · Provider service — governed connections');
  const pgConn = await providers.createConnection(company!.id, sysAdmin.id, {
    kind: 'postgres', name: `Procurement Vendor DB (${stamp})`, departmentId: procDept.id,
    host: '127.0.0.1', port: 5433, database: 'business', username: 'postgres', password: '',
    description: 'Vendor ratings — Procurement owned.', classification: 'internal',
  });
  check('connection created by system admin', Boolean(pgConn.id));
  check('secret sealed at rest', !(await db.providerConnection.findUnique({ where: { id: pgConn.id } }))!.secretEnc.includes('password'));
  if (await portOpen(5433)) {
    const testRes = await providers.testConnection(company!.id, sysAdmin.id, pgConn.id);
    check('policy-gated test → live postgres', testRes.ok, testRes.message);
    const disc = await providers.discoverSchema(company!.id, sysAdmin.id, pgConn.id);
    check('schema discovery stored', disc.assets.some((a) => a.name === 'vendors'));
    const q = await providers.runProviderQuery(company!.id, sysAdmin.id, pgConn.id, 'SELECT name, rating FROM vendors ORDER BY rating DESC', 5);
    check('policy-gated real query', q.rows[0]?.[0] === 'Vendor C', `${q.connectionName}: ${q.rows.length} rows in ${q.ms}ms`);
    let deptBoundaryBlocked = false;
    try { await providers.runProviderQuery(company!.id, engineer.id, pgConn.id, 'SELECT * FROM vendors', 5); } catch (e) { deptBoundaryBlocked = (e as Error).message.includes('another department'); }
    check('cross-department provider query DENIED', deptBoundaryBlocked);
    const sameDeptQuery = await providers.runProviderQuery(company!.id, hrAnalyst.id, pgConn.id, 'SELECT name FROM vendors LIMIT 2', 5);
    check('same-department employee CAN query (positive path)', sameDeptQuery.rows.length === 2, `${sameDeptQuery.rowCount} rows for the owning department`);
    let employeeWriteBlocked = false;
    try { await providers.runProviderQuery(company!.id, sysAdmin.id, pgConn.id, "UPDATE vendors SET rating = 1", 5); } catch { employeeWriteBlocked = true; }
    check('write via provider service BLOCKED', employeeWriteBlocked);
  } else {
    console.log('  SKIP  live postgres provider-service checks (server not listening on :5433 — run scripts/dev-db-servers.sh)');
  }

  // ═══════════ 10. SECURITY VALIDATION SUITE ═══════════
  section('10 · Security validation suite (negative tests)');
  const report = await runSecurityValidation(company!.id);
  for (const c of report.checks) {
    check(`boundary: ${c.name}`, c.passed, c.detail.slice(0, 90));
  }
  check('validation verdict PASS', report.verdict === 'PASS', `${report.summary.passed}/${report.summary.total}`);

  // ═══════════ 11. ONBOARDING STATE ═══════════
  section('11 · Onboarding wizard state');
  const state = await import('../src/lib/makos/org/org-service');
  const companyState = await state.getCompanyState(company!.id);
  check('company state exposes counts', companyState.counts.departments >= 4 && companyState.counts.employees >= 4);
  check('onboarding steps present', companyState.onboarding.steps.length === 7);
  const reg = await registerCompany({ name: company!.name, industry: 'AI' }); // idempotent update
  check('re-registration updates, does not duplicate', (await db.orgCompany.count()) === 1, reg.name);

  // ── cleanup scratch artifacts (keep the seeded org) ──
  await db.orgEmployee.deleteMany({ where: { email: { contains: `${stamp}@makos.test` } } }).catch(() => {});
  await db.exchangeRequest.deleteMany({ where: { companyId: company!.id, title: { contains: String(stamp) } } }).catch(() => {});
  await db.exchangeRequest.deleteMany({ where: { id: { in: [gpuRequest.id, gpu2.id] } } }).catch(() => {});
  await db.providerConnection.deleteMany({ where: { id: pgConn.id } }).catch(() => {});

  console.log(`\n${'═'.repeat(72)}`);
  console.log(`RESULT: ${passed} passed · ${failed} failed`);
  if (failures.length) {
    console.log('Failed checks:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('SUITE CRASHED:', e);
  process.exit(1);
});
