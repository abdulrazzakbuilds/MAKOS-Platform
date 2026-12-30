'use client';

/**
 * organization.tsx — the Organization Core surface (v0.13).
 *
 * Company registration, the department structure, the access-control engine
 * (roles, policies, grants, delegated agent authority), the Department
 * Exchange and the organization's data providers — the governance plane of
 * MAKOS in one panel. Every action here runs through the REAL policy engine:
 * the header switcher selects the acting employee, and the server enforces
 * authorization with that subject.
 */

import * as React from 'react';
import {
  ArrowRightLeft,
  BadgeCheck,
  Building2,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Database,
  FileCheck2,
  FlaskConical,
  KeyRound,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import { useOsStore } from './os/os-store';
import type {
  OrgCompanyState,
  OrgDecisionLogRow,
  OrgEmployeeRow,
  OrgExchangeRow,
  OrgGrantRow,
  OrgPackageAccess,
  OrgPolicyRow,
  OrgProviderCatalogEntry,
  OrgProviderConnectionRow,
  OrgProviderRows,
  OrgProviderTestResult,
  OrgTreeData,
  OrgValidationReport,
} from '@/lib/makos-client';
import { Section } from './legacy-shared';

type Tab = 'company' | 'structure' | 'access' | 'exchange' | 'providers' | 'security';

const TABS: Array<{ id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'company', label: 'Company', icon: Building2 },
  { id: 'structure', label: 'Org Chart', icon: Users },
  { id: 'access', label: 'Access Control', icon: KeyRound },
  { id: 'exchange', label: 'Exchange', icon: ArrowRightLeft },
  { id: 'providers', label: 'Data Providers', icon: Database },
  { id: 'security', label: 'Security', icon: ShieldCheck },
];

const ROLE_LABEL: Record<string, string> = {
  company_owner: 'Company Owner',
  company_admin: 'Company Administrator',
  system_admin: 'System Administrator',
  dept_admin: 'Department Administrator',
  dept_manager: 'Department Manager',
  team_leader: 'Team Leader',
  employee: 'Employee',
  agent: 'Agent Identity',
};

const STATUS_TONE: Record<string, string> = {
  allow: 'bg-emerald-400/15 text-emerald-300',
  allow_with_obligations: 'bg-sky-400/15 text-sky-300',
  deny: 'bg-rose-400/15 text-rose-300',
  require_approval: 'bg-amber-400/15 text-amber-300',
};

const EXCHANGE_STATUS_TONE: Record<string, string> = {
  submitted: 'bg-sky-400/15 text-sky-300',
  received: 'bg-sky-400/15 text-sky-300',
  assigned: 'bg-violet-400/15 text-violet-300',
  approved: 'bg-teal-400/15 text-teal-300',
  package_prepared: 'bg-emerald-400/15 text-emerald-300',
  requester_review: 'bg-amber-400/15 text-amber-300',
  completed: 'bg-emerald-400/15 text-emerald-300',
  rejected: 'bg-rose-400/15 text-rose-300',
  revoked: 'bg-rose-400/15 text-rose-300',
  needs_clarification: 'bg-amber-400/15 text-amber-300',
};

const EXCHANGE_TYPE_LABEL: Record<string, string> = {
  question: 'Question / Answer',
  document_package: 'Document Package',
  scoped_record_package: 'Scoped Record Package',
  task_delegation: 'Task Delegation',
  controlled_operation: 'Controlled Operation',
};

function Chip({ children, tone = '' }: { children: React.ReactNode; tone?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wide', tone || 'bg-zinc-400/10 text-zinc-300')}>
      {children}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="mt-0.5 text-lg font-semibold text-zinc-100">{value}</div>
    </div>
  );
}

export function OrganizationView() {
  const [tab, setTab] = React.useState<Tab>('company');
  const [company, setCompany] = React.useState<OrgCompanyState | null>(null);
  const [employees, setEmployees] = React.useState<OrgEmployeeRow[]>([]);
  const [actingId, setActingId] = React.useState<string>('');
  const [actingHeader, setActingHeader] = React.useState<string>('');
  const [busy, setBusy] = React.useState(false);

  const refreshCompany = React.useCallback(() => {
    makos.orgCompany().then(setCompany).catch(() => undefined);
  }, []);

  const refreshEmployees = React.useCallback(() => {
    makos.orgEmployees().then((rows) => {
      setEmployees(rows);
      // v0.16: the persona switcher is global — Organisation and Role
      // Experience act as the same person. Restore from the store first.
      const saved = useOsStore.getState().orgActingId;
      setActingId((prev) => prev || saved || rows.find((r) => r.roleKey === 'company_admin')?.id || rows[0]?.id || '');
    }).catch(() => undefined);
  }, []);

  React.useEffect(() => {
    refreshCompany();
    refreshEmployees();
  }, [refreshCompany, refreshEmployees]);

  // keep the acting-employee header fresh whenever the switcher changes
  React.useEffect(() => {
    setActingHeader(actingId);
    if (actingId) useOsStore.getState().setOrgActingId(actingId);
  }, [actingId]);

  const acting = employees.find((e) => e.id === actingId) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header: company + acting-as switcher */}
      <header className="flex flex-wrap items-center gap-3 border-b border-white/5 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-teal-400/15 text-teal-300">
            <Network className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-zinc-100">{company?.company.name ?? 'Organization'}</div>
            <div className="truncate text-[11px] text-zinc-500">
              {company ? `${company.counts.departments} departments · ${company.counts.employees} people · ${company.counts.policies} policies` : 'loading…'}
            </div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-wider text-zinc-500">Acting as</span>
          <select
            value={actingId}
            onChange={(e) => setActingId(e.target.value)}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-xs text-zinc-200 outline-none focus:border-teal-400/40"
          >
            {employees.map((e) => (
              <option key={e.id} value={e.id} className="bg-zinc-900">
                {e.fullName} — {ROLE_LABEL[e.roleKey] ?? e.roleKey}
              </option>
            ))}
          </select>
          {acting && <Chip tone="bg-teal-400/10 text-teal-300">{acting.classificationCeiling} ceiling</Chip>}
        </div>
      </header>

      {/* tabs */}
      <nav className="flex gap-1 overflow-x-auto border-b border-white/5 px-3 py-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              tab === t.id ? 'bg-teal-400/15 text-teal-200' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
            )}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
          </button>
        ))}
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === 'company' && <CompanyTab company={company} onChanged={refreshCompany} />}
        {tab === 'structure' && <StructureTab actingHeader={actingHeader} onChanged={refreshCompany} />}
        {tab === 'access' && <AccessTab actingHeader={actingHeader} employees={employees} actingId={actingId} />}
        {tab === 'exchange' && <ExchangeTab actingHeader={actingHeader} actingId={actingId} />}
        {tab === 'providers' && <ProvidersTab actingHeader={actingHeader} />}
        {tab === 'security' && <SecurityTab />}
      </div>
    </div>
  );
}

/* ════════════════════════ COMPANY / ONBOARDING ════════════════════════ */

function CompanyTab({ company, onChanged }: { company: OrgCompanyState | null; onChanged: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState({ name: '', legalName: '', industry: '' });
  React.useEffect(() => {
    if (company) setForm({ name: company.company.name, legalName: company.company.legalName, industry: company.company.industry });
  }, [company]);

  if (!company) return <div className="grid h-24 place-items-center text-zinc-500"><Loader2 className="h-4 w-4 animate-spin" /></div>;

  const save = async () => {
    setBusy(true);
    try {
      await makos.orgRegisterCompany(form);
      toast.success('Company profile saved');
      onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const advance = async (step: string) => {
    setBusy(true);
    try {
      await makos.orgAdvanceOnboarding(step);
      toast.success(`Onboarding advanced: ${step}`);
      onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const current = company.onboarding.currentIndex;

  return (
    <div className="space-y-4">
      <Section title="Company Registration" plane="ORG" subtitle="Enterprise identity, deployment and license">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">Company name</span>
            <input
              className="w-full rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40"
              value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">Legal entity</span>
            <input
              className="w-full rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40"
              value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">Industry</span>
            <input
              className="w-full rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40"
              value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })}
            />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button onClick={save} disabled={busy} className="mk-accent-btn rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50">
            Save profile
          </button>
          <Chip>deployment {company.company.deploymentId}</Chip>
          <Chip>license {company.company.licenseTier} · {company.company.licenseSeats} seats</Chip>
        </div>
      </Section>

      <Section title="Setup Wizard" plane="ORG" subtitle="The company onboarding sequence — every step performs real actions">
        <ol className="space-y-1.5">
          {company.onboarding.steps.map((step, i) => {
            const done = i < current || company.onboarding.done;
            const active = i === current;
            const isNext = i === current + 1 || (i === current && !company.onboarding.done);
            return (
              <li
                key={step.key}
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-3 py-2',
                  active ? 'border-teal-400/30 bg-teal-400/[0.06]' : done ? 'border-emerald-400/15 bg-emerald-400/[0.03]' : 'border-white/5 bg-white/[0.01]'
                )}
              >
                <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px]', done ? 'bg-emerald-400/20 text-emerald-300' : active ? 'bg-teal-400/20 text-teal-300' : 'bg-white/5 text-zinc-500')}>
                  {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={cn('text-xs font-medium', active ? 'text-teal-200' : 'text-zinc-200')}>{step.title}</div>
                  <div className="truncate text-[11px] text-zinc-500">{step.detail}</div>
                </div>
                {active && !company.onboarding.done && step.key !== 'company' && (
                  <button
                    onClick={() => advance(step.key === 'org' ? 'access' : step.key === 'access' ? 'providers' : step.key === 'providers' ? 'policies' : step.key === 'policies' ? 'validation' : 'complete')}
                    disabled={busy}
                    className="mk-accent-btn shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                  >
                    Mark done <ChevronRight className="inline h-3 w-3" />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          <Stat label="Departments" value={company.counts.departments} />
          <Stat label="People" value={company.counts.employees} />
          <Stat label="Policies" value={company.counts.policies} />
          <Stat label="Grants" value={company.counts.grants} />
          <Stat label="Providers" value={company.counts.providers} />
          <Stat label="Exchanges" value={company.counts.exchanges} />
        </div>
      </Section>
    </div>
  );
}

/* ════════════════════════ STRUCTURE ════════════════════════ */

function StructureTab({ actingHeader, onChanged }: { actingHeader: string; onChanged: () => void }) {
  const [tree, setTree] = React.useState<OrgTreeData | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [newDept, setNewDept] = React.useState({ name: '', moduleKind: 'custom' });
  const [newEmp, setNewEmp] = React.useState({ fullName: '', email: '', title: '', roleKey: 'employee', departmentId: '' });

  const load = React.useCallback(() => {
    makos.orgTree().then(setTree).catch(() => undefined);
  }, []);
  React.useEffect(load, [load]);

  const createDept = async () => {
    if (!newDept.name.trim()) return;
    setBusy(true);
    try {
      await fetch('/api/makos/org/departments', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(actingHeader ? { 'x-makos-employee': actingHeader } : {}) },
        body: JSON.stringify(newDept),
      }).then(async (r) => {
        const j = await r.json();
        if (!j.ok) throw new Error(j.error);
      });
      toast.success(`Department "${newDept.name}" created`);
      setNewDept({ name: '', moduleKind: 'custom' });
      load(); onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const createEmp = async () => {
    if (!newEmp.fullName.trim() || !newEmp.email.trim()) return;
    setBusy(true);
    try {
      await fetch('/api/makos/org/employees', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(actingHeader ? { 'x-makos-employee': actingHeader } : {}) },
        body: JSON.stringify({ ...newEmp, departmentId: newEmp.departmentId || null }),
      }).then(async (r) => {
        const j = await r.json();
        if (!j.ok) throw new Error(j.error);
      });
      toast.success(`${newEmp.fullName} onboarded`);
      setNewEmp({ fullName: '', email: '', title: '', roleKey: 'employee', departmentId: '' });
      load(); onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  if (!tree) return <div className="grid h-24 place-items-center text-zinc-500"><Loader2 className="h-4 w-4 animate-spin" /></div>;

  return (
    <div className="space-y-4">
      <Section title="Create" plane="ORG" subtitle="Add a department or onboard a person (runs as the acting employee)">
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-white/5 p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300"><Plus className="h-3.5 w-3.5 text-teal-300" /> New department</div>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input placeholder="Department name" value={newDept.name}
                onChange={(e) => setNewDept({ ...newDept, name: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <button onClick={createDept} disabled={busy || !newDept.name.trim()} className="mk-accent-btn rounded-md px-3 text-xs font-medium disabled:opacity-50">Create</button>
            </div>
          </div>
          <div className="space-y-2 rounded-lg border border-white/5 p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-300"><UserPlus className="h-3.5 w-3.5 text-teal-300" /> Onboard person</div>
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Full name" value={newEmp.fullName} onChange={(e) => setNewEmp({ ...newEmp, fullName: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <input placeholder="email@company" value={newEmp.email} onChange={(e) => setNewEmp({ ...newEmp, email: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <input placeholder="Title" value={newEmp.title} onChange={(e) => setNewEmp({ ...newEmp, title: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <select value={newEmp.roleKey} onChange={(e) => setNewEmp({ ...newEmp, roleKey: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
                {Object.entries(ROLE_LABEL).filter(([k]) => k !== 'agent').map(([k, v]) => <option key={k} value={k} className="bg-zinc-900">{v}</option>)}
              </select>
              <select value={newEmp.departmentId} onChange={(e) => setNewEmp({ ...newEmp, departmentId: e.target.value })}
                className="col-span-1 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
                <option value="" className="bg-zinc-900">No department</option>
                {tree.departments.map((d) => <option key={d.id} value={d.id} className="bg-zinc-900">{d.name}</option>)}
              </select>
              <button onClick={createEmp} disabled={busy || !newEmp.fullName || !newEmp.email} className="mk-accent-btn rounded-md px-3 text-xs font-medium disabled:opacity-50">Onboard</button>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Organization Chart" plane="ORG" subtitle={`${tree.totals.departments} departments · ${tree.totals.employees} people · ${tree.totals.managers} managers`}>
        <div className="grid gap-3 md:grid-cols-2">
          {tree.departments.map((d) => (
            <div key={d.id} className="rounded-lg border border-white/5 bg-white/[0.02] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-zinc-100">{d.name}</div>
                  <div className="text-[11px] text-zinc-500">{d.description || d.moduleKind}</div>
                </div>
                <Chip tone="bg-teal-400/10 text-teal-300">{d.employees.length + (d.manager ? 0 : 0)} members</Chip>
              </div>
              {d.manager && (
                <div className="mt-2 flex items-center gap-2 rounded-md bg-teal-400/[0.06] px-2 py-1">
                  <BadgeCheck className="h-3.5 w-3.5 text-teal-300" />
                  <span className="text-[11px] text-zinc-200">{d.manager.fullName}</span>
                  <span className="text-[10px] text-zinc-500">{d.manager.title || ROLE_LABEL[d.manager.roleKey]}</span>
                </div>
              )}
              <ul className="mt-2 space-y-1">
                {d.employees.filter((e) => e.id !== d.managerEmployeeId).map((e) => (
                  <li key={e.id} className="flex items-center gap-2 rounded-md bg-white/[0.02] px-2 py-1">
                    <span className="grid h-5 w-5 place-items-center rounded bg-white/5 text-[9px] text-zinc-400">{e.avatarSeed}</span>
                    <span className="text-[11px] text-zinc-200">{e.fullName}</span>
                    <span className="text-[10px] text-zinc-500">{e.title || ROLE_LABEL[e.roleKey]}</span>
                    <Chip tone={e.classificationCeiling === 'restricted' ? 'bg-rose-400/10 text-rose-300' : e.classificationCeiling === 'confidential' ? 'bg-amber-400/10 text-amber-300' : 'bg-emerald-400/10 text-emerald-300'}>
                      {e.classificationCeiling}
                    </Chip>
                  </li>
                ))}
                {d.employees.length === 0 && <li className="px-2 py-1 text-[11px] text-zinc-600">No members yet.</li>}
              </ul>
            </div>
          ))}
        </div>
        {tree.unassigned.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-400/15 bg-amber-400/[0.03] p-3">
            <div className="text-[11px] text-amber-300">Unassigned ({tree.unassigned.length}): {tree.unassigned.map((e) => e.fullName).join(', ')}</div>
          </div>
        )}
      </Section>
    </div>
  );
}

/* ════════════════════════ ACCESS CONTROL ════════════════════════ */

function AccessTab({ actingHeader, employees, actingId }: { actingHeader: string; employees: OrgEmployeeRow[]; actingId: string }) {
  const [policies, setPolicies] = React.useState<OrgPolicyRow[]>([]);
  const [grants, setGrants] = React.useState<OrgGrantRow[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [newRule, setNewRule] = React.useState({ name: '', action: 'doc.read', effect: 'deny', subjectRole: 'employee', resourceKey: '*' });
  // simulator
  const [sim, setSim] = React.useState({ employeeId: actingId, action: 'doc.read', resourceType: 'document', resourceKey: '*', classification: 'internal' });
  const [simResult, setSimResult] = React.useState<{ decision: string; reason: string } | null>(null);

  const load = React.useCallback(() => {
    makos.orgPolicies().then(setPolicies).catch(() => undefined);
    makos.orgGrants().then(setGrants).catch(() => undefined);
  }, []);
  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { setSim((s) => ({ ...s, employeeId: actingId })); }, [actingId]);

  const api = async (path: string, init: RequestInit) => {
    const res = await fetch(`/api/makos/org${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(actingHeader ? { 'x-makos-employee': actingHeader } : {}), ...(init.headers ?? {}) },
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error);
    return j.data;
  };

  const addRule = async () => {
    if (!newRule.name.trim()) return;
    setBusy(true);
    try {
      await api('/policies', { method: 'POST', body: JSON.stringify(newRule) });
      toast.success(`Rule "${newRule.name}" created`);
      setNewRule({ name: '', action: 'doc.read', effect: 'deny', subjectRole: 'employee', resourceKey: '*' });
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const runSim = async () => {
    setBusy(true);
    try {
      const result = await api('/policies/test', { method: 'POST', body: JSON.stringify(sim) });
      setSimResult(result);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Section title="Policy Simulator" plane="ORG" subtitle="Run a decision through the live policy engine — no side effects beyond the audit log">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <select value={sim.employeeId} onChange={(e) => setSim({ ...sim, employeeId: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            {employees.map((e) => <option key={e.id} value={e.id} className="bg-zinc-900">{e.fullName}</option>)}
          </select>
          <input value={sim.action} onChange={(e) => setSim({ ...sim, action: e.target.value })} placeholder="action (doc.read)"
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
          <input value={sim.resourceType} onChange={(e) => setSim({ ...sim, resourceType: e.target.value })} placeholder="resource type"
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
          <select value={sim.classification} onChange={(e) => setSim({ ...sim, classification: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            {['public', 'internal', 'confidential', 'restricted'].map((c) => <option key={c} value={c} className="bg-zinc-900">{c}</option>)}
          </select>
          <button onClick={runSim} disabled={busy} className="mk-accent-btn rounded-md px-3 text-xs font-medium disabled:opacity-50">
            <FlaskConical className="mr-1 inline h-3 w-3" /> Decide
          </button>
        </div>
        {simResult && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2">
            <Chip tone={STATUS_TONE[simResult.decision] ?? ''}>{simResult.decision.toUpperCase()}</Chip>
            <span className="text-[11px] text-zinc-300">{simResult.reason}</span>
          </div>
        )}
      </Section>

      <Section title={`Policy Rules (${policies.length})`} plane="ORG" subtitle="RBAC + ABAC — role baselines and company rules; deny always dominates">
        <div className="grid grid-cols-[1fr_1fr_auto_auto_auto] gap-2">
          <input placeholder="Rule name" value={newRule.name} onChange={(e) => setNewRule({ ...newRule, name: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
          <input placeholder="action pattern (doc.read / org.*)" value={newRule.action} onChange={(e) => setNewRule({ ...newRule, action: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
          <select value={newRule.subjectRole} onChange={(e) => setNewRule({ ...newRule, subjectRole: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            <option value="*" className="bg-zinc-900">any role</option>
            {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k} className="bg-zinc-900">{v}</option>)}
          </select>
          <select value={newRule.effect} onChange={(e) => setNewRule({ ...newRule, effect: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            <option value="deny" className="bg-zinc-900">deny</option>
            <option value="allow" className="bg-zinc-900">allow</option>
            <option value="require_approval" className="bg-zinc-900">require approval</option>
          </select>
          <button onClick={addRule} disabled={busy || !newRule.name.trim()} className="mk-accent-btn rounded-md px-3 text-xs font-medium disabled:opacity-50">Add</button>
        </div>
        <div className="mt-3 max-h-72 space-y-1 overflow-y-auto pr-1">
          {policies.map((r) => (
            <div key={r.id} className="flex items-center gap-2 rounded-md bg-white/[0.02] px-2 py-1.5">
              <Chip tone={r.effect === 'deny' ? 'bg-rose-400/15 text-rose-300' : r.effect === 'require_approval' ? 'bg-amber-400/15 text-amber-300' : 'bg-emerald-400/15 text-emerald-300'}>
                {r.effect}
              </Chip>
              <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-200">{r.name}</span>
              <Chip>{r.subjectRole === '*' ? 'any' : r.subjectRole}</Chip>
              <code className="text-[10px] text-zinc-400">{r.action} · {r.resourceType}{r.resourceKey !== '*' ? `:${r.resourceKey}` : ''}</code>
              <button
                onClick={async () => { try { await api(`/policies/${r.id}`, { method: r.status === 'active' ? 'PATCH' : 'PATCH', body: JSON.stringify({ status: r.status === 'active' ? 'disabled' : 'active' }) }); load(); } catch (e) { toast.error((e as Error).message); } }}
                className={cn('rounded px-1.5 py-0.5 text-[10px]', r.status === 'active' ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/5 text-zinc-500')}
              >
                {r.status}
              </button>
            </div>
          ))}
        </div>
      </Section>

      <Section title={`Resource Grants (${grants.filter((g) => !g.revokedAt).length})`} plane="ORG" subtitle="Resource-level ACL — scoped, expiring, revocable">
        <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
          {grants.filter((g) => !g.revokedAt).map((g) => (
            <div key={g.id} className="flex items-center gap-2 rounded-md bg-white/[0.02] px-2 py-1.5">
              <Chip tone={g.effect === 'deny' ? 'bg-rose-400/15 text-rose-300' : 'bg-emerald-400/15 text-emerald-300'}>{g.effect}</Chip>
              <code className="text-[10px] text-zinc-300">{g.resourceType}:{g.resourceKey}</code>
              <span className="text-[10px] text-zinc-500">{g.actions}</span>
              <span className="ml-auto text-[10px] text-zinc-500">
                {g.expiresAt ? `expires ${new Date(g.expiresAt).toLocaleDateString()}` : 'no expiry'}
              </span>
              <button
                onClick={async () => { try { await api(`/grants/${g.id}`, { method: 'DELETE' }); toast.success('Grant revoked'); load(); } catch (e) { toast.error((e as Error).message); } }}
                className="rounded bg-rose-400/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-400/20"
              >
                revoke
              </button>
            </div>
          ))}
          {grants.filter((g) => !g.revokedAt).length === 0 && <div className="py-3 text-center text-[11px] text-zinc-600">No active grants.</div>}
        </div>
      </Section>
    </div>
  );
}

/* ════════════════════════ DEPARTMENT EXCHANGE ════════════════════════ */

function ExchangeTab({ actingHeader, actingId }: { actingHeader: string; actingId: string }) {
  const [rows, setRows] = React.useState<OrgExchangeRow[]>([]);
  const [employees, setEmployees] = React.useState<OrgEmployeeRow[]>([]);
  const [tree, setTree] = React.useState<OrgTreeData | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [selected, setSelected] = React.useState<OrgExchangeRow | null>(null);
  const [packageView, setPackageView] = React.useState<OrgPackageAccess | null>(null);
  const [form, setForm] = React.useState({ toDepartmentId: '', requestType: 'question', title: '', purpose: '' });

  const load = React.useCallback(() => {
    makos.orgExchangeRequests().then(setRows).catch(() => undefined);
    makos.orgEmployees().then(setEmployees).catch(() => undefined);
    makos.orgTree().then(setTree).catch(() => undefined);
  }, []);
  React.useEffect(load, [load]);

  const api = async (path: string, init: RequestInit) => {
    const res = await fetch(`/api/makos/org${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(actingHeader ? { 'x-makos-employee': actingHeader } : {}), ...(init.headers ?? {}) },
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error);
    return j.data;
  };

  const acting = employees.find((e) => e.id === actingId);
  const myDept = tree?.departments.find((d) => d.id === acting?.departmentId);

  const submit = async () => {
    if (!form.title.trim() || !form.toDepartmentId || !myDept) {
      toast.error('Pick a target department and a title (the acting employee must belong to a department).');
      return;
    }
    setBusy(true);
    try {
      await api('/exchange/requests', {
        method: 'POST',
        body: JSON.stringify({ ...form, fromDepartmentId: myDept.id }),
      });
      toast.success('Request submitted to the receiving department');
      setForm({ toDepartmentId: '', requestType: 'question', title: '', purpose: '' });
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const review = async (id: string, status: string) => {
    setBusy(true);
    try {
      await api(`/exchange/requests/${id}/review`, { method: 'POST', body: JSON.stringify({ status }) });
      toast.success(`Request moved to ${status.replace(/_/g, ' ')}`);
      load();
      const fresh = rows.find((r) => r.id === id);
      if (fresh) setSelected(null);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const approveDemo = async (row: OrgExchangeRow) => {
    setBusy(true);
    try {
      const grant = await api(`/exchange/requests/${row.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'information_response',
          scope: { resourceType: 'exchange', resourceKey: row.id, masking: ['contact_email'] },
          packageContent: {
            summary: `Response prepared for "${row.title}"`,
            note: 'Approved via the Organization panel.',
          },
          expiresAt: new Date(Date.now() + 48 * 36e5).toISOString(),
        }),
      });
      toast.success(`Package approved — digest ${String(grant.digest).slice(0, 12)}…`);
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const openPackage = async (grantId: string) => {
    setBusy(true);
    try {
      const data = await api(`/exchange/grants/${grantId}/access`, { method: 'POST', body: JSON.stringify({}) });
      setPackageView(data);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Section title="New Cross-Department Request" plane="ORG" subtitle={`From ${myDept?.name ?? '—'} — a notification is not permission; the receiving department approves exactly what is shared`}>
        <div className="grid gap-2 md:grid-cols-[1fr_1fr_2fr_auto]">
          <select value={form.toDepartmentId} onChange={(e) => setForm({ ...form, toDepartmentId: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            <option value="" className="bg-zinc-900">Receiving department…</option>
            {tree?.departments.filter((d) => d.id !== myDept?.id).map((d) => <option key={d.id} value={d.id} className="bg-zinc-900">{d.name}</option>)}
          </select>
          <select value={form.requestType} onChange={(e) => setForm({ ...form, requestType: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            {Object.entries(EXCHANGE_TYPE_LABEL).map(([k, v]) => <option key={k} value={k} className="bg-zinc-900">{v}</option>)}
          </select>
          <input placeholder="What do you need? (title)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
          <button onClick={submit} disabled={busy || !form.title.trim() || !form.toDepartmentId} className="mk-accent-btn rounded-md px-3 text-xs font-medium disabled:opacity-50">Submit</button>
        </div>
        <input placeholder="Business purpose (why is this required?)" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })}
          className="mt-2 w-full rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
      </Section>

      <Section title={`Exchange Inbox (${rows.length})`} plane="ORG" subtitle="Requests between departments — review, approve and share scoped packages">
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.id} className={cn('rounded-lg border px-3 py-2', r.toDepartmentId === myDept?.id ? 'border-teal-400/20 bg-teal-400/[0.04]' : 'border-white/5 bg-white/[0.02]')}>
              <div className="flex flex-wrap items-center gap-2">
                <Chip tone={EXCHANGE_STATUS_TONE[r.status] ?? ''}>{r.status.replace(/_/g, ' ')}</Chip>
                <span className="text-xs font-medium text-zinc-100">{r.title}</span>
                <Chip>{EXCHANGE_TYPE_LABEL[r.requestType] ?? r.requestType}</Chip>
                <span className="text-[10px] text-zinc-500">{r.fromDepartment} → {r.toDepartment} · by {r.requester}</span>
                <span className="ml-auto text-[10px] text-zinc-600">{new Date(r.createdAt).toLocaleString()}</span>
              </div>
              {r.purpose && <div className="mt-1 text-[11px] text-zinc-400">{r.purpose}</div>}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {r.toDepartmentId === myDept?.id && ['received', 'assigned', 'needs_clarification', 'rejected', 'in_progress'].includes(r.status) && (
                  <>
                    {(r.status === 'submitted' || r.status === 'received') && (
                      <button onClick={() => review(r.id, 'received')} disabled={busy} className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10">receive</button>
                    )}
                    <button onClick={() => review(r.id, 'assigned')} disabled={busy} className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10">assign</button>
                    <button onClick={() => approveDemo(r)} disabled={busy} className="rounded bg-teal-400/15 px-2 py-0.5 text-[10px] text-teal-200 hover:bg-teal-400/25">prepare package</button>
                    <button onClick={() => review(r.id, 'rejected')} disabled={busy} className="rounded bg-rose-400/10 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-400/20">reject</button>
                  </>
                )}
                {r.grants.length > 0 && (
                  r.grants.map((g) => (
                    <button key={g.id} onClick={() => openPackage(g.id)} disabled={busy}
                      className={cn('rounded px-2 py-0.5 text-[10px]', g.status === 'active' ? 'bg-emerald-400/15 text-emerald-200 hover:bg-emerald-400/25' : 'bg-white/5 text-zinc-500')}>
                      open package ({g.mode === 'information_response' ? 'info' : g.mode === 'temporary_data_access' ? 'data' : g.mode}) · {g.status}
                    </button>
                  ))
                )}
                {r.fromDepartmentId === myDept?.id && r.status === 'package_prepared' && (
                  <button onClick={async () => { try { await api(`/exchange/requests/${r.id}/complete`, { method: 'POST', body: '{}' }); toast.success('Exchange completed'); load(); } catch (e) { toast.error((e as Error).message); } }}
                    className="rounded bg-emerald-400/15 px-2 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-400/25">
                    mark complete
                  </button>
                )}
              </div>
            </div>
          ))}
          {rows.length === 0 && <div className="py-4 text-center text-[11px] text-zinc-600">No exchange requests yet — create the first one above.</div>}
        </div>
      </Section>

      {packageView && (
        <Section title="Approved Data Package" plane="ORG" subtitle={`Delivered by the Data Exchange Broker · mode: ${packageView.grant.mode} · expires ${new Date(packageView.grant.expiresAt).toLocaleString()}`}>
          <pre className="max-h-64 overflow-auto rounded-lg border border-white/5 bg-black/30 p-3 text-[10px] leading-relaxed text-zinc-300">
            {JSON.stringify(packageView.package, null, 2)}
          </pre>
          <button onClick={() => setPackageView(null)} className="mt-2 rounded bg-white/5 px-2.5 py-1 text-[10px] text-zinc-300 hover:bg-white/10">close</button>
        </Section>
      )}
    </div>
  );
}

/* ════════════════════════ DATA PROVIDERS ════════════════════════ */

function ProvidersTab({ actingHeader }: { actingHeader: string }) {
  const [catalog, setCatalog] = React.useState<OrgProviderCatalogEntry[]>([]);
  const [connections, setConnections] = React.useState<OrgProviderConnectionRow[]>([]);
  const [tree, setTree] = React.useState<OrgTreeData | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [form, setForm] = React.useState<{ kind: string; name: string; departmentId: string; host: string; port: string; database: string; username: string; password: string; file: string }>({
    kind: 'postgres', name: '', departmentId: '', host: '127.0.0.1', port: '5432', database: '', username: '', password: '', file: '',
  });
  const [activeConn, setActiveConn] = React.useState<OrgProviderConnectionRow | null>(null);
  const [assets, setAssets] = React.useState<Array<{ name: string; kind: string; columns?: Array<{ name: string; type: string }>; rowCount?: number }>>([]);
  const [rows, setRows] = React.useState<OrgProviderRows | null>(null);
  const [statement, setStatement] = React.useState('');

  const load = React.useCallback(() => {
    makos.orgProviderCatalog().then(setCatalog).catch(() => undefined);
    makos.orgProviderConnections().then(setConnections).catch(() => undefined);
    makos.orgTree().then(setTree).catch(() => undefined);
  }, []);
  React.useEffect(load, [load]);

  const api = async (path: string, init: RequestInit) => {
    const res = await fetch(`/api/makos/org${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(actingHeader ? { 'x-makos-employee': actingHeader } : {}), ...(init.headers ?? {}) },
    });
    const j = await res.json();
    if (!j.ok && j.error) throw new Error(j.error);
    return j.data ?? j;
  };

  const selectedKind = catalog.find((c) => c.kind === form.kind);

  const connect = async () => {
    if (!form.name.trim()) { toast.error('Name the connection first.'); return; }
    setBusy(true);
    try {
      await api('/providers/connections', {
        method: 'POST',
        body: JSON.stringify({
          kind: form.kind,
          name: form.name,
          departmentId: form.departmentId || null,
          host: form.host,
          port: Number(form.port) || undefined,
          database: form.database,
          username: form.username,
          password: form.password,
          file: form.file || undefined,
        }),
      });
      toast.success(`${selectedKind?.label ?? form.kind} connection registered`);
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const test = async (id: string) => {
    setBusy(true);
    try {
      const result = await api(`/providers/connections/${id}/test`, { method: 'POST', body: '{}' }) as OrgProviderTestResult;
      if (result.ok) toast.success(`${result.message}${result.serverVersion ? ` — ${result.serverVersion}` : ''} (${result.latencyMs}ms)`);
      else toast.error(result.message);
      load();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const discover = async (id: string) => {
    setBusy(true);
    try {
      const result = await api(`/providers/connections/${id}/discover`, { method: 'POST', body: '{}' });
      setAssets(result.assets ?? []);
      toast.success(`Discovered ${result.assets?.length ?? 0} assets`);
      load();
      const conn = connections.find((c) => c.id === id);
      if (conn) setActiveConn({ ...conn, assets: result.assets?.length ?? 0 });
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const preview = async (id: string, asset: string) => {
    setBusy(true);
    try {
      const result = await api(`/providers/connections/${id}/preview`, { method: 'POST', body: JSON.stringify({ asset, limit: 25 }) });
      setRows(result);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  const runQuery = async (id: string) => {
    if (!statement.trim()) return;
    setBusy(true);
    try {
      const result = await api(`/providers/connections/${id}/query`, { method: 'POST', body: JSON.stringify({ statement, limit: 100 }) });
      setRows(result);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Section title="Connect Business Data" plane="ORG" subtitle="The databases your company already runs on — real drivers, read-only, policy-gated">
        <div className="flex flex-wrap gap-2">
          {catalog.map((c) => (
            <button
              key={c.kind}
              onClick={() => setForm({ ...form, kind: c.kind, port: String(c.defaultPort || '') })}
              className={cn(
                'flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors',
                form.kind === c.kind ? 'border-teal-400/40 bg-teal-400/[0.07]' : 'border-white/5 bg-white/[0.02] hover:border-white/10'
              )}
            >
              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: c.brandColor }} />
              <span>
                <span className="block text-[11px] font-medium text-zinc-100">{c.label}</span>
                <span className="block text-[9px] uppercase tracking-wider text-zinc-500">{c.family}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-4">
          <input placeholder="Connection name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
          <select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-xs text-zinc-200 outline-none">
            <option value="" className="bg-zinc-900">Shared (no department)</option>
            {tree?.departments.map((d) => <option key={d.id} value={d.id} className="bg-zinc-900">{d.name}</option>)}
          </select>
          {form.kind !== 'duckdb' && form.kind !== 'sqlite' && (
            <>
              <input placeholder="host" value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <input placeholder="port" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <input placeholder="database" value={form.database} onChange={(e) => setForm({ ...form, database: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <input placeholder="user" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
              <input placeholder="password (sealed at rest)" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40" />
            </>
          )}
          {(form.kind === 'duckdb' || form.kind === 'sqlite') && (
            <input placeholder="database file path (or :memory:)" value={form.file} onChange={(e) => setForm({ ...form, file: e.target.value })}
              className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400/40 md:col-span-2" />
          )}
          <button onClick={connect} disabled={busy || !form.name.trim()} className="mk-accent-btn rounded-md px-3 text-xs font-medium disabled:opacity-50">
            <Plus className="mr-1 inline h-3 w-3" /> Register
          </button>
        </div>
      </Section>

      <Section title={`Connections (${connections.length})`} plane="ORG" subtitle="Owned by departments · credentials sealed with AES-256-GCM · read-only enforcement">
        <div className="space-y-2">
          {connections.map((c) => (
            <div key={c.id} className={cn('rounded-lg border px-3 py-2', activeConn?.id === c.id ? 'border-teal-400/30 bg-teal-400/[0.05]' : 'border-white/5 bg-white/[0.02]')}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: catalog.find((k) => k.kind === c.kind)?.brandColor ?? '#888' }} />
                <span className="text-xs font-medium text-zinc-100">{c.name}</span>
                <Chip tone={c.status === 'connected' ? 'bg-emerald-400/15 text-emerald-300' : c.status === 'error' ? 'bg-rose-400/15 text-rose-300' : 'bg-zinc-400/10 text-zinc-400'}>{c.status}</Chip>
                <Chip>{c.kind}</Chip>
                <span className="text-[10px] text-zinc-500">
                  {c.host ? `${c.host}:${c.port}` : c.file ? c.file : c.uri || '—'}{c.database ? ` / ${c.database}` : ''}
                </span>
                <span className="ml-auto text-[10px] text-zinc-500">{c.lastMessage || 'never tested'}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <button onClick={() => test(c.id)} disabled={busy} className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10">test</button>
                <button onClick={() => discover(c.id)} disabled={busy} className="rounded bg-white/5 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10">discover schema</button>
                {assets.length > 0 && activeConn?.id === c.id && (
                  <select onChange={(e) => e.target.value && preview(c.id, e.target.value)} defaultValue=""
                    className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-200 outline-none">
                    <option value="" className="bg-zinc-900">preview asset…</option>
                    {assets.map((a) => <option key={a.name} value={a.name} className="bg-zinc-900">{a.name} ({a.kind})</option>)}
                  </select>
                )}
                <input
                  placeholder={c.kind === 'mongodb' ? '{"collection":"orders","filter":{}}' : c.kind === 'redis' ? 'GET makos:key' : 'SELECT … (read-only)'}
                  value={activeConn?.id === c.id ? statement : ''}
                  onChange={(e) => { setActiveConn(c); setStatement(e.target.value); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') runQuery(c.id); }}
                  className="min-w-52 flex-1 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] text-zinc-100 outline-none focus:border-teal-400/40"
                />
                <button onClick={() => { setActiveConn(c); runQuery(c.id); }} disabled={busy || !statement.trim()} className="rounded bg-teal-400/15 px-2 py-0.5 text-[10px] text-teal-200 hover:bg-teal-400/25 disabled:opacity-40">query</button>
                <button
                  onClick={async () => { try { await api(`/providers/connections/${c.id}`, { method: 'DELETE' }); toast.success('Connection removed'); load(); setAssets([]); } catch (e) { toast.error((e as Error).message); } }}
                  className="rounded bg-rose-400/10 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-400/20"
                >
                  <Trash2 className="inline h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
          {connections.length === 0 && <div className="py-4 text-center text-[11px] text-zinc-600">No provider connections yet — register your first database above.</div>}
        </div>
      </Section>

      {rows && (
        <Section title="Result" plane="ORG" subtitle={`${rows.connectionName ?? ''} · ${rows.command} · ${rows.rowCount} rows · ${rows.ms}ms${rows.truncated ? ' (truncated)' : ''}`}>
          <div className="max-h-72 overflow-auto rounded-lg border border-white/5">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-zinc-900/95 text-zinc-400">
                <tr>{rows.columns.map((c) => <th key={c} className="px-2.5 py-1.5 font-medium">{c}</th>)}</tr>
              </thead>
              <tbody>
                {rows.rows.map((r, i) => (
                  <tr key={i} className="border-t border-white/5 text-zinc-300">
                    {r.map((cell, j) => <td key={j} className="max-w-64 truncate px-2.5 py-1">{cell === null ? <span className="text-zinc-600">null</span> : String(cell)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </div>
  );
}

/* ════════════════════════ SECURITY ════════════════════════ */

function SecurityTab() {
  const [report, setReport] = React.useState<OrgValidationReport | null>(null);
  const [running, setRunning] = React.useState(false);
  const [decisions, setDecisions] = React.useState<OrgDecisionLogRow[]>([]);

  const loadDecisions = React.useCallback(() => {
    makos.orgDecisions(60).then(setDecisions).catch(() => undefined);
  }, []);
  React.useEffect(loadDecisions, [loadDecisions]);

  const run = async () => {
    setRunning(true);
    try {
      const data = await makos.orgRunSecurityValidation();
      setReport(data);
      if (data.verdict === 'PASS') toast.success(`Security validation PASS — ${data.summary.passed}/${data.summary.total} boundaries hold`);
      else toast.error(`Security validation FAILED — ${data.summary.failed} boundary(ies) broken`);
    } catch (e) { toast.error((e as Error).message); } finally { setRunning(false); }
  };

  return (
    <div className="space-y-4">
      <Section title="Security Validation" plane="ORG" subtitle="The negative-test matrix: cross-department denial, classification ceilings, expired/revoked grants, agent isolation">
        <button onClick={run} disabled={running} className="mk-accent-btn rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50">
          {running ? <Loader2 className="mr-1 inline h-3 w-3 animate-spin" /> : <ShieldCheck className="mr-1 inline h-3 w-3" />}
          Run boundary validation
        </button>
        {report && (
          <div className="mt-3 space-y-1.5">
            <div className={cn('flex items-center gap-2 rounded-lg px-3 py-2', report.verdict === 'PASS' ? 'bg-emerald-400/10 text-emerald-300' : 'bg-rose-400/10 text-rose-300')}>
              {report.verdict === 'PASS' ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
              <span className="text-xs font-semibold">{report.verdict} — {report.summary.passed}/{report.summary.total} checks · {new Date(report.ranAt).toLocaleString()}</span>
            </div>
            {report.checks.map((c) => (
              <div key={c.id} className="flex items-start gap-2 rounded-md bg-white/[0.02] px-2.5 py-1.5">
                {c.passed ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />}
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-zinc-200">{c.name}</div>
                  <div className="text-[10px] text-zinc-500">{c.expectation}</div>
                  <div className="truncate text-[10px] text-zinc-600">{c.detail}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Decision Log" plane="ORG" subtitle="Every authorization decision — who, what, and why (audit trail)">
        <div className="max-h-96 space-y-1 overflow-y-auto pr-1">
          {decisions.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-md bg-white/[0.02] px-2.5 py-1.5">
              <Chip tone={STATUS_TONE[d.decision] ?? ''}>{d.decision}</Chip>
              <code className="text-[10px] text-zinc-300">{d.action}</code>
              <span className="text-[10px] text-zinc-500">{d.resourceType}:{d.resourceKey}</span>
              {d.agentName && <Chip tone="bg-violet-400/10 text-violet-300">agent {d.agentName}</Chip>}
              <span className="ml-auto text-[10px] text-zinc-600">{new Date(d.createdAt).toLocaleTimeString()}</span>
              <div className="w-full truncate text-[10px] text-zinc-600">{d.reason}</div>
            </div>
          ))}
          {decisions.length === 0 && <div className="py-3 text-center text-[11px] text-zinc-600">No decisions yet.</div>}
        </div>
      </Section>
    </div>
  );
}
