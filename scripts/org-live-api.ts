// ═══════════════════════════════════════════════════════════════════════════
// Organization Core LIVE API test — exercises the real HTTP surface of the
// running dev server (org boot, providers against live DBs, exchange flow,
// security validation) exactly as the SPA does.
//   npx tsx scripts/org-live-api.ts
// ═══════════════════════════════════════════════════════════════════════════
const BASE = 'http://localhost:3000/api/makos';

let passed = 0, failed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; failures.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function section(t: string) { console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 66 - t.length))}`); }

interface Env { data?: any; error?: string; ok?: boolean }

async function api(path: string, init?: RequestInit): Promise<Env> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  try { return (await res.json()) as Env; } catch { return { ok: false, error: `HTTP ${res.status}` }; }
}

async function main() {
  section('1 · Live org state');
  const company = await api('/org/company');
  check('company state', Boolean(company.data?.company?.id), company.data?.company?.name);
  const employees = await api('/org/employees');
  check('employees seeded', (employees.data?.length ?? 0) >= 10, `${employees.data?.length} people`);
  const admin = employees.data.find((e: any) => e.roleKey === 'company_admin');
  const engineer = employees.data.find((e: any) => e.email === 'amina.yusuf@marz.makos');
  const procManager = employees.data.find((e: any) => e.email === 'omar.haddad@marz.makos');
  check('admin + engineer + procurement manager present', Boolean(admin && engineer && procManager));
  const tree = await api('/org/departments');
  const tech = tree.data.departments.find((d: any) => d.slug === 'technical');
  const proc = tree.data.departments.find((d: any) => d.slug === 'procurement');
  check('starter departments present', Boolean(tech && proc), `${tree.data.totals.departments} departments`);
  check('baseline policies loaded', (await api('/org/policies')).data.length >= 15);

  section('2 · Provider onboarding (real PostgreSQL 17)');
  const stamp = Date.now();
  const connRes = await api('/org/providers/connections', {
    method: 'POST',
    headers: { 'x-makos-employee': admin.id },
    body: JSON.stringify({ kind: 'postgres', name: `Vendor DB ${stamp}`, departmentId: proc.id, host: '127.0.0.1', port: 5433, database: 'business', username: 'postgres', password: '' }),
  });
  const connId = connRes.data?.id;
  check('connection registered (policy-gated)', Boolean(connId), connRes.data?.name);
  const testRes = await api(`/org/providers/connections/${connId}/test`, { method: 'POST', headers: { 'x-makos-employee': admin.id }, body: '{}' });
  check('live connectivity test', testRes.data?.ok === true, `${testRes.data?.message} ${testRes.data?.serverVersion ?? ''}`);
  const discRes = await api(`/org/providers/connections/${connId}/discover`, { method: 'POST', headers: { 'x-makos-employee': admin.id }, body: '{}' });
  check('schema discovery (vendors table)', (discRes.data?.assets ?? []).some((a: any) => a.name === 'vendors'));
  const queryRes = await api(`/org/providers/connections/${connId}/query`, {
    method: 'POST', headers: { 'x-makos-employee': admin.id },
    body: JSON.stringify({ statement: 'SELECT name, rating FROM vendors ORDER BY rating DESC LIMIT 3' }),
  });
  check('real query through policy gate', queryRes.data?.rows?.[0]?.[0] === 'Vendor C', JSON.stringify(queryRes.data?.rows?.[0]));
  const writeRes = await api(`/org/providers/connections/${connId}/query`, {
    method: 'POST', headers: { 'x-makos-employee': admin.id },
    body: JSON.stringify({ statement: 'DELETE FROM vendors' }),
  });
  check('write blocked (read-only engine)', writeRes.ok === false, writeRes.error?.slice(0, 60));
  // cross-department: technical engineer cannot query procurement's connection
  const crossRes = await api(`/org/providers/connections/${connId}/query`, {
    method: 'POST', headers: { 'x-makos-employee': engineer.id },
    body: JSON.stringify({ statement: 'SELECT * FROM vendors' }),
  });
  check('cross-department query denied (403)', crossRes.ok === false && /another department/i.test(String(crossRes.error)), String(crossRes.error).slice(0, 60));

  section('3 · Provider policy — delegated agent query');
  const delegation = await api('/org/delegations', {
    method: 'POST', headers: { 'x-makos-employee': admin.id },
    body: JSON.stringify({
      agentName: 'vendor-db-agent', taskRef: 'live-api-test',
      allowedActions: ['provider.query'],
      resourceScopes: [{ type: 'provider', key: connId }],
      classificationCeiling: 'internal', ttlMinutes: 10,
    }),
  });
  check('delegation issued via API', Boolean(delegation.data?.token));
  const listDel = await api('/org/delegations');
  check('delegations listed', (listDel.data?.length ?? 0) >= 1, `${listDel.data?.length} credentials`);

  section('4 · Department Exchange via HTTP (GPU scenario)');
  const created = await api('/org/exchange/requests', {
    method: 'POST', headers: { 'x-makos-employee': engineer.id },
    body: JSON.stringify({
      fromDepartmentId: tech.id, toDepartmentId: proc.id, requestType: 'scoped_record_package',
      title: `GPU supplier options (${stamp})`, purpose: 'Price, delivery, warranty for 4 GPUs.',
      payload: { gpu: 'A100-80GB', quantity: 4 }, requestedFields: ['vendor_name', 'price'],
      classificationCeiling: 'internal', priority: 'high',
    }),
  });
  const requestId = created.data?.id;
  check('exchange request created via API', Boolean(requestId), created.data?.title);
  // plain employee of receiving dept cannot review
  const dana = employees.data.find((e: any) => e.email === 'dana.vendor@marz.makos');
  const deniedReview = await api(`/org/exchange/requests/${requestId}/review`, { method: 'POST', headers: { 'x-makos-employee': dana.id }, body: JSON.stringify({ status: 'received' }) });
  check('plain employee review denied', deniedReview.ok === false, deniedReview.error?.slice(0, 70));
  // manager reviews + approves
  await api(`/org/exchange/requests/${requestId}/review`, { method: 'POST', headers: { 'x-makos-employee': procManager.id }, body: JSON.stringify({ status: 'received' }) });
  await api(`/org/exchange/requests/${requestId}/review`, { method: 'POST', headers: { 'x-makos-employee': procManager.id }, body: JSON.stringify({ status: 'assigned', note: 'Vendor research' }) });
  const approved = await api(`/org/exchange/requests/${requestId}/approve`, {
    method: 'POST', headers: { 'x-makos-employee': procManager.id },
    body: JSON.stringify({
      mode: 'information_response',
      scope: { resourceType: 'exchange', resourceKey: requestId, masking: ['contact_email'] },
      packageContent: { vendors: [{ vendor_name: 'Vendor A', price: 18500, contact_email: 'x@y.z' }, { vendor_name: 'Vendor C', price: 19200 }] },
      expiresAt: new Date(Date.now() + 24 * 36e5).toISOString(),
    }),
  });
  check('package approved via API', Boolean(approved.data?.digest));
  const grantId = approved.data?.id;
  const accessed = await api(`/org/exchange/grants/${grantId}/access`, { method: 'POST', headers: { 'x-makos-employee': engineer.id }, body: '{}' });
  check('requester reads package via broker', (accessed.data?.package?.vendors?.length ?? 0) === 2);
  check('masking applied over HTTP', JSON.stringify(accessed.data?.package).includes('[REDACTED]'));
  const foreign = await api(`/org/exchange/grants/${grantId}/access`, { method: 'POST', headers: { 'x-makos-employee': dana.id }, body: '{}' });
  check('unrelated employee denied package', foreign.ok === false, foreign.error?.slice(0, 60));
  const completed = await api(`/org/exchange/requests/${requestId}/complete`, { method: 'POST', headers: { 'x-makos-employee': engineer.id }, body: '{}' });
  check('request completed', completed.ok === true);

  section('5 · Policy simulator + security validation via HTTP');
  const sim = await api('/org/policies/test', {
    method: 'POST', headers: { 'x-makos-employee': admin.id },
    body: JSON.stringify({ employeeId: engineer.id, action: 'doc.read', resourceType: 'document', resourceKey: 'board-notes', classification: 'restricted' }),
  });
  check('simulator denies above ceiling', sim.data?.decision === 'deny', sim.data?.reason?.slice(0, 60));
  const validation = await api('/org/security-validation', { method: 'POST', headers: { 'x-makos-employee': admin.id }, body: '{}' });
  check('security validation runs', Boolean(validation.data?.verdict), `${validation.data?.summary?.passed}/${validation.data?.summary?.total} ${validation.data?.verdict}`);
  const decisions = await api('/org/decisions?limit=10');
  check('decision log populated', (decisions.data?.length ?? 0) > 0, `${decisions.data?.length} recent decisions`);

  section('6 · Cleanup');
  const del = await api(`/org/providers/connections/${connId}`, { method: 'DELETE', headers: { 'x-makos-employee': admin.id } });
  check('connection removed', del.ok === true);

  console.log(`\n${'═'.repeat(72)}`);
  console.log(`LIVE API RESULT: ${passed} passed · ${failed} failed`);
  if (failures.length) { console.log('Failures:', failures); process.exit(1); }
  process.exit(0);
}

main().catch((e) => { console.error('CRASH:', e); process.exit(1); });
