'use client';

/**
 * setup-wizard.tsx — the Clean Fresh Setup (v0.17).
 *
 * The provisioning flow a real company walks: license → company →
 * departments → people & roles → data providers → access & abstraction →
 * communication → launch. Every step does real work against the
 * organization core (the same APIs the console uses); nothing here is
 * decoration. The operator who finishes this wizard has provisioned an
 * actual MAKOS organization: hierarchy, policies, connections, seats.
 *
 * Design laws: one screen, one decision at a time; the left rail is the
 * map; animation only explains movement. Calm, credible, premium.
 */

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Database,
  KeyRound,
  Loader2,
  Plus,
  RadioTower,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import type {
  OrgCompanyState,
  OrgConnectorCatalogEntry,
  OrgEmployeeRow,
  OrgProviderCatalogEntry,
  OrgProviderConnectionRow,
} from '@/lib/makos-client';
import { useOsStore } from '../os/os-store';
import { tierForPersona, TIER_META, ROLE_SURFACE_MATRIX, type RoleTier } from '../os/role-scope';
import { APP_BY_ID } from '../os/app-registry';
import { MakosMark } from '../MakosLogo';

const EASE = [0.22, 1, 0.36, 1] as const;

/* ── the step map ─────────────────────────────────────────────── */

interface StepMeta {
  key: string;
  title: string;
  caption: string;
  icon: React.ComponentType<{ className?: string }>;
  /** server onboarding key advanced when this step completes */
  serverStep: 'company' | 'org' | 'access' | 'providers' | 'policies' | 'complete' | null;
}

const STEPS: StepMeta[] = [
  { key: 'license', title: 'License', caption: 'Edition, seats and the license key', icon: KeyRound, serverStep: null },
  { key: 'company', title: 'Company', caption: 'Legal entity and deployment identity', icon: Building2, serverStep: 'company' },
  { key: 'org', title: 'Departments', caption: 'The org structure, department by department', icon: Users, serverStep: 'org' },
  { key: 'people', title: 'People & roles', caption: 'Main Admin, Department Admins, employees', icon: UserPlus, serverStep: null },
  { key: 'providers', title: 'Data providers', caption: 'Internal knowledge + 24+ external providers', icon: Database, serverStep: 'providers' },
  { key: 'access', title: 'Access & abstraction', caption: 'What each seat will see of the system', icon: ShieldCheck, serverStep: 'access' },
  { key: 'comms', title: 'Communication', caption: 'Inside departments and across them', icon: RadioTower, serverStep: 'policies' },
  { key: 'launch', title: 'Launch', caption: 'Review and open the console', icon: Rocket, serverStep: 'complete' },
];

const LICENSE_TIERS = [
  { id: 'team', label: 'Team', seats: 25, price: 'for small crews', blurb: 'One department, the full kernel, up to 25 seats.' },
  { id: 'business', label: 'Business', seats: 100, price: 'for growing companies', blurb: 'Multi-department with the exchange and governance suite, up to 100 seats.' },
  { id: 'enterprise', label: 'Enterprise', seats: 500, price: 'for the whole company', blurb: 'Every plane, connector packs, SSO hooks and audit exports, 500+ seats.' },
] as const;

const DEPT_TEMPLATES: Array<{ name: string; moduleKind: string; color: string; blurb: string }> = [
  { name: 'Procurement', moduleKind: 'procurement', color: 'amber', blurb: 'Vendors, purchase orders, approvals' },
  { name: 'Technical', moduleKind: 'technical', color: 'teal', blurb: 'Engineering, data and integrations' },
  { name: 'Sales', moduleKind: 'sales', color: 'sky', blurb: 'Pipeline, accounts, proposals' },
  { name: 'People & HR', moduleKind: 'hr', color: 'violet', blurb: 'Talent, onboarding, policies' },
  { name: 'Finance', moduleKind: 'finance', color: 'emerald', blurb: 'Invoices, budgets, ledgers' },
  { name: 'Operations', moduleKind: 'custom', color: 'rose', blurb: 'Everything that keeps the lights on' },
];

const ROLE_OPTIONS: Array<{ key: string; label: string; blurb: string; needsDept: boolean }> = [
  { key: 'company_admin', label: 'Main Administrator', blurb: 'Sees and controls everything — all departments, all Department Admins, models and system health.', needsDept: false },
  { key: 'system_admin', label: 'System Administrator', blurb: 'Infrastructure seat: models, runtime, system observatory. No business content by default.', needsDept: false },
  { key: 'dept_admin', label: 'Department Administrator', blurb: 'Governs one department: its people, policies, approvals and data products.', needsDept: true },
  { key: 'dept_manager', label: 'Department Manager', blurb: 'Head of a department — approves exchanges and leads the team.', needsDept: true },
  { key: 'employee', label: 'Employee', blurb: 'The working surface: ask, work missions, request what the role needs.', needsDept: true },
];

const COMM_MODEL: Array<{ title: string; body: string }> = [
  {
    title: 'Inside a department — always on',
    body: 'Every department has its channels: messages, shared missions, its knowledge and its data. Members talk freely inside the boundary — no approvals needed for what the department already owns.',
  },
  {
    title: 'Across departments — the governed exchange',
    body: 'Cross-department work travels through exchange requests: a stated purpose, a receiving department, an approver. Approved packages can mask restricted fields and expire on schedule; every grant is visible and revocable.',
  },
  {
    title: 'Operators feel it, not see it',
    body: 'An employee asks, a manager approves, an admin oversees. The communication channel is the workflow itself — with a notification trail instead of a chat nobody audits.',
  },
];

/* ── shared bits ──────────────────────────────────────────────── */

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11.5px] font-medium text-[var(--mk-ink-soft)]">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11px] leading-snug text-[var(--mk-ink-soft)] opacity-80">{hint}</span>}
    </label>
  );
}

const inputCls =
  'w-full rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input)] px-3 py-2 text-[13.5px] text-[var(--mk-ink)] placeholder:text-[var(--mk-ink-soft)] outline-none transition-colors focus:border-[color-mix(in_oklab,var(--mk-accent)_50%,var(--mk-line))]';

/* ── the wizard ────────────────────────────────────────────────── */

export function SetupWizard() {
  const router = useRouter();
  const reduce = useReducedMotion();

  const [step, setStep] = React.useState(0);
  const [busy, setBusy] = React.useState(false);

  /* license */
  const [tier, setTier] = React.useState<'team' | 'business' | 'enterprise'>('enterprise');
  const [licenseKey, setLicenseKey] = React.useState('');
  const [seats, setSeats] = React.useState(500);

  /* company */
  const [cName, setCName] = React.useState('');
  const [cLegal, setCLegal] = React.useState('');
  const [cIndustry, setCIndustry] = React.useState('Technology & AI');
  const [cleanSlate, setCleanSlate] = React.useState(true);
  const [companyState, setCompanyState] = React.useState<OrgCompanyState | null>(null);

  /* org + people */
  const [departments, setDepartments] = React.useState<Array<{ id: string; name: string; moduleKind: string; color: string; managerEmployeeId: string | null }>>([]);
  const [employees, setEmployees] = React.useState<OrgEmployeeRow[]>([]);
  const [deptForm, setDeptForm] = React.useState({ name: '', moduleKind: 'custom', color: 'teal' });
  const [showDeptForm, setShowDeptForm] = React.useState(false);
  const [personForm, setPersonForm] = React.useState({ fullName: '', email: '', title: '', roleKey: 'employee', departmentId: '', asManager: true });
  const [showPersonForm, setShowPersonForm] = React.useState(false);

  /* providers */
  const [connectors, setConnectors] = React.useState<OrgConnectorCatalogEntry[] | null>(null);
  const [provCatalog, setProvCatalog] = React.useState<OrgProviderCatalogEntry[] | null>(null);
  const [connections, setConnections] = React.useState<OrgProviderConnectionRow[] | null>(null);
  const [connForm, setConnForm] = React.useState<{ meta: OrgConnectorCatalogEntry; values: Record<string, string> } | null>(null);
  const [connBusy, setConnBusy] = React.useState(false);

  /* load existing company state up front */
  React.useEffect(() => {
    let alive = true;
    makos.orgCompany().then((state) => {
      if (!alive) return;
      setCompanyState(state);
      if (state.company.name && state.company.name !== 'MARZ Enterprises') {
        setCName(state.company.name);
        setCLegal(state.company.legalName || '');
        setCIndustry(state.company.industry || '');
      }
      if (state.company.licenseSeats) setSeats(state.company.licenseSeats);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const refreshOrg = React.useCallback(async () => {
    try {
      const [tree, emps] = await Promise.all([makos.orgTree(), makos.orgEmployees()]);
      setDepartments(tree.departments.filter((d) => d.status !== 'archived').map((d) => ({ id: d.id, name: d.name, moduleKind: d.moduleKind, color: d.color, managerEmployeeId: d.managerEmployeeId })));
      setEmployees(emps);
    } catch {
      toast.error('Could not load the organization');
    }
  }, []);

  const refreshConnections = React.useCallback(async () => {
    try {
      setConnections(await makos.orgProviderConnections());
    } catch {
      setConnections([]);
    }
  }, []);

  /* load per-step data */
  React.useEffect(() => {
    if (step === 2 || step === 3) void refreshOrg();
    if (step === 4) {
      void refreshConnections();
      if (!connectors) makos.orgConnectorCatalog().then(setConnectors).catch(() => setConnectors([]));
      if (!provCatalog) makos.orgProviderCatalog().then(setProvCatalog).catch(() => setProvCatalog([]));
    }
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  /* step completion gates */
  const stepComplete = (i: number): boolean => {
    switch (STEPS[i]?.key) {
      case 'license':
        return true;
      case 'company':
        return !!cName.trim();
      case 'org':
        return departments.length > 0;
      case 'people':
        return employees.length > 0 && employees.some((e) => ['company_admin', 'company_owner'].includes(e.roleKey));
      case 'providers':
        return true;
      case 'access':
        return true;
      case 'comms':
        return true;
      case 'launch':
        return true;
      default:
        return false;
    }
  };

  const advanceServer = async (serverStep: StepMeta['serverStep']) => {
    if (!serverStep) return;
    try {
      const state = await makos.orgAdvanceOnboarding(serverStep);
      setCompanyState(state);
    } catch {
      /* onboarding trace is best-effort */
    }
  };

  const goNext = () => {
    const s = STEPS[step];
    if (s.serverStep) void advanceServer(s.serverStep);
    if (step < STEPS.length - 1) setStep((x) => x + 1);
  };

  const meta = STEPS[step];

  /* ── actions ─────────────────────────────────────────────────── */

  const applyCompany = async () => {
    if (!cName.trim()) {
      toast.error('The company needs a name');
      return;
    }
    setBusy(true);
    try {
      const input = {
        name: cName.trim(),
        legalName: cLegal.trim() || undefined,
        industry: cIndustry.trim() || undefined,
        licenseKey: licenseKey.trim() || undefined,
        licenseTier: tier,
        licenseSeats: seats,
      };
      const state = cleanSlate
        ? await makos.orgResetCompany(input)
        : await makos.orgRegisterCompany(input);
      setCompanyState(state);
      toast.success(cleanSlate ? 'Company provisioned on a clean slate' : 'Company profile saved');
      goNext();
    } catch (e) {
      toast.error((e as Error).message || 'Provisioning failed');
    } finally {
      setBusy(false);
    }
  };

  const addDepartment = async (t: { name: string; moduleKind: string; color: string }) => {
    setBusy(true);
    try {
      await makos.orgCreateDepartment(t);
      await refreshOrg();
      toast.success(`${t.name} department created`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const removeDepartment = async (id: string) => {
    setBusy(true);
    try {
      await makos.orgArchiveDepartment(id);
      await refreshOrg();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addPerson = async () => {
    const f = personForm;
    if (!f.fullName.trim() || !f.email.trim()) {
      toast.error('Name and email are required');
      return;
    }
    const role = ROLE_OPTIONS.find((r) => r.key === f.roleKey);
    if (role?.needsDept && !f.departmentId) {
      toast.error(`${role.label} needs a department`);
      return;
    }
    setBusy(true);
    try {
      const created = await makos.orgCreateEmployee({
        fullName: f.fullName.trim(),
        email: f.email.trim(),
        title: f.title.trim() || role?.label || 'Employee',
        roleKey: f.roleKey,
        departmentId: f.departmentId || null,
        classificationCeiling:
          f.roleKey === 'company_admin' || f.roleKey === 'system_admin'
            ? 'restricted'
            : f.roleKey === 'employee'
              ? 'internal'
              : 'confidential',
      });
      if (f.asManager && f.departmentId && (f.roleKey === 'dept_admin' || f.roleKey === 'dept_manager')) {
        await makos.orgSetManager(f.departmentId, created.id).catch(() => undefined);
      }
      await refreshOrg();
      toast.success(`${created.fullName} added`);
      setPersonForm({ fullName: '', email: '', title: '', roleKey: 'employee', departmentId: f.departmentId, asManager: true });
      setShowPersonForm(false);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startConnect = (entry: OrgConnectorCatalogEntry) => {
    if (entry.status !== 'live') {
      toast.info(entry.note);
      return;
    }
    const fields = provCatalog?.find((p) => p.kind === entry.kind)?.fields ?? [];
    const values: Record<string, string> = {};
    for (const f of fields) values[f.key] = '';
    setConnForm({ meta: entry, values });
  };

  const submitConnection = async () => {
    if (!connForm) return;
    const v = connForm.values;
    if (!v.name?.trim()) {
      toast.error('Give the connection a name');
      return;
    }
    setConnBusy(true);
    try {
      const created = await makos.orgCreateProviderConnection({
        kind: connForm.meta.kind,
        name: v.name.trim(),
        host: v.host?.trim() || undefined,
        port: v.port ? Number(v.port) : undefined,
        database: v.database?.trim() || undefined,
        username: v.username?.trim() || undefined,
        password: v.password || undefined,
        file: v.file?.trim() || undefined,
        uri: v.uri?.trim() || undefined,
        ssl: v.ssl === 'true',
        description: `${connForm.meta.label} — connected during setup`,
      });
      const tested = await makos.orgTestProviderConnection(created.id).catch(() => null);
      await refreshConnections();
      setConnForm(null);
      if (tested?.ok) toast.success(`${connForm.meta.label} connected — ${tested.message}`);
      else toast.message(`${connForm.meta.label} saved as draft${tested ? ` — ${tested.message}` : ' (test pending)'}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setConnBusy(false);
    }
  };

  const launch = async () => {
    setBusy(true);
    try {
      await advanceServer('complete');
    } finally {
      setBusy(false);
    }
    /* enter the console on the default administrator seat — the wizard's
       organization, not a persona left over from an earlier session */
    const store = useOsStore.getState();
    store.setDemoMode(false);
    store.setGateDone(false);
    store.setOrgActingId('');
    store.setOrgPersona(null);
    try {
      localStorage.setItem('makos.demoMode', '0');
      localStorage.removeItem('makos.orgActing');
      localStorage.removeItem('makos.orgPersona');
    } catch {
      /* private mode */
    }
    router.push('/os');
  };

  /* ── render ─────────────────────────────────────────────────── */

  const employeesByTier = React.useMemo(() => {
    const byTier = new Map<RoleTier, OrgEmployeeRow[]>();
    for (const e of employees) {
      const t = tierForPersona({ id: e.id, fullName: e.fullName, title: e.title, roleKey: e.roleKey, departmentName: e.department?.name ?? null, status: e.status });
      if (!byTier.has(t)) byTier.set(t, []);
      byTier.get(t)!.push(e);
    }
    return byTier;
  }, [employees]);

  return (
    <div className="min-h-screen bg-[var(--mk-void)] text-[var(--mk-ink)]">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(40% 34% at 12% 0%, color-mix(in oklab, var(--mk-accent) 12%, transparent), transparent 70%)',
        }}
      />

      {/* top bar */}
      <header className="relative z-10 border-b border-[var(--mk-line)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-5">
          <Link href="/gateway" className="flex items-center gap-2.5" aria-label="MAKOS gateway">
            <MakosMark size={19} />
            <span className="text-[12px] font-semibold tracking-[0.26em]">MAKOS</span>
          </Link>
          <span className="hidden rounded-full border border-[var(--mk-line)] px-2 py-0.5 font-mono text-[10px] text-[var(--mk-ink-soft)] sm:inline">
            company setup
          </span>
          <div className="ml-auto flex items-center gap-2 text-[12px] text-[var(--mk-ink-soft)]">
            {companyState?.company.name ? (
              <span className="hidden sm:inline">
                Provisioning <strong className="font-semibold text-[var(--mk-ink)]">{companyState.company.name}</strong>
              </span>
            ) : null}
            <Link href="/gateway" className="flex items-center gap-1.5 transition-colors hover:text-[var(--mk-ink)]">
              <ArrowLeft className="h-3.5 w-3.5" />
              Gateway
            </Link>
          </div>
        </div>
      </header>

      <div className="relative z-10 mx-auto grid max-w-6xl gap-8 px-5 py-10 lg:grid-cols-[248px_1fr]">
        {/* ── the step rail ────────────────────────────────────── */}
        <nav aria-label="Setup steps" className="lg:sticky lg:top-8 lg:self-start">
          <div className="mb-4 hidden items-center gap-2 lg:flex">
            <span className="mk-live-dot" aria-hidden />
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-[var(--mk-ink-soft)]">
              {step + 1} of {STEPS.length} · provisioning
            </span>
          </div>
          <ol className="flex gap-1.5 overflow-x-auto pb-1 lg:block lg:space-y-0.5 lg:overflow-visible lg:pb-0">
            {STEPS.map((s, i) => {
              const done = i < step || stepComplete(i);
              const active = i === step;
              const reachable = i <= step || STEPS.slice(0, i).every((_, j) => stepComplete(j));
              return (
                <li key={s.key} className="lg:list-item">
                  <button
                    type="button"
                    disabled={!reachable}
                    onClick={() => reachable && setStep(i)}
                    className={cn(
                      'flex w-full min-w-max items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors lg:min-w-0',
                      active
                        ? 'bg-[color-mix(in_oklab,var(--mk-accent)_12%,transparent)]'
                        : reachable
                          ? 'hover:bg-[var(--mk-input-soft)]'
                          : 'opacity-40'
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[10.5px]',
                        done && !active
                          ? 'border-[var(--mk-accent)] bg-[color-mix(in_oklab,var(--mk-accent)_18%,transparent)] text-[var(--mk-accent)]'
                          : active
                            ? 'border-[var(--mk-accent)] text-[var(--mk-accent)]'
                            : 'border-[var(--mk-line)] text-[var(--mk-ink-soft)]'
                      )}
                    >
                      {done && !active ? <Check className="h-3 w-3" /> : i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className={cn('block truncate text-[13px] font-medium', active && 'text-[var(--mk-ink)]')}>
                        {s.title}
                      </span>
                      <span className="hidden truncate text-[10.5px] text-[var(--mk-ink-soft)] lg:block">{s.caption}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* ── the step panel ──────────────────────────────────── */}
        <div className="mk-surface min-h-[560px] rounded-2xl p-6 sm:p-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={meta.key}
              initial={reduce ? false : { opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduce ? undefined : { opacity: 0, x: -18 }}
              transition={{ duration: 0.32, ease: EASE }}
            >
              {/* header */}
              <div className="flex items-start gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[color-mix(in_oklab,var(--mk-accent)_38%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_12%,transparent)]">
                  <meta.icon className="h-5 w-5 text-[var(--mk-accent)]" />
                </div>
                <div>
                  <h1 className="text-[21px] font-semibold leading-tight">{meta.title}</h1>
                  <p className="mt-1 text-[13px] text-[var(--mk-ink-soft)]">{meta.caption}</p>
                </div>
              </div>

              {/* ── STEP 0 · license ───────────────────────────── */}
              {meta.key === 'license' && (
                <div className="mt-7">
                  <div className="grid gap-3 sm:grid-cols-3">
                    {LICENSE_TIERS.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setTier(t.id);
                          setSeats(t.seats);
                        }}
                        className={cn(
                          'relative rounded-xl border p-4 text-left transition-all',
                          tier === t.id
                            ? 'border-[var(--mk-accent)] bg-[color-mix(in_oklab,var(--mk-accent)_9%,transparent)]'
                            : 'border-[var(--mk-line)] bg-[var(--mk-input-soft)] hover:border-[color-mix(in_oklab,var(--mk-accent)_35%,var(--mk-line))]'
                        )}
                      >
                        {tier === t.id && (
                          <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--mk-accent)] text-[var(--mk-void)]">
                            <Check className="h-3 w-3" />
                          </span>
                        )}
                        <div className="text-[15px] font-semibold">{t.label}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--mk-accent)]">{t.price}</div>
                        <div className="mt-2 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">{t.blurb}</div>
                      </button>
                    ))}
                  </div>
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <Field label="License key" hint="Optional during evaluation — the deployment runs in trial mode until a key is entered.">
                      <input
                        className={cn(inputCls, 'font-mono')}
                        placeholder="MAK-ENT-XXXX-XXXX-XXXX"
                        value={licenseKey}
                        onChange={(e) => setLicenseKey(e.target.value)}
                      />
                    </Field>
                    <Field label="Seats" hint="Operator accounts, humans and AI employees count toward seats.">
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        className={inputCls}
                        value={seats}
                        onChange={(e) => setSeats(Number(e.target.value) || 1)}
                      />
                    </Field>
                  </div>
                  <p className="mt-5 rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-3.5 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">
                    Local-first licensing: the deployment identity is generated on this machine and the key is
                    validated offline. Nothing about your usage leaves the deployment.
                  </p>
                </div>
              )}

              {/* ── STEP 1 · company ───────────────────────────── */}
              {meta.key === 'company' && (
                <div className="mt-7 grid gap-4 sm:grid-cols-2">
                  <Field label="Company name">
                    <input className={inputCls} placeholder="Acme Industries" value={cName} onChange={(e) => setCName(e.target.value)} />
                  </Field>
                  <Field label="Legal name" hint="As it should appear on governed documents.">
                    <input className={inputCls} placeholder="Acme Industries LLC" value={cLegal} onChange={(e) => setCLegal(e.target.value)} />
                  </Field>
                  <Field label="Industry">
                    <select className={inputCls} value={cIndustry} onChange={(e) => setCIndustry(e.target.value)}>
                      {['Technology & AI', 'Manufacturing', 'Financial Services', 'Healthcare', 'Logistics & Supply Chain', 'Energy', 'Retail & E-commerce', 'Professional Services', 'Public Sector', 'Other'].map((i) => (
                        <option key={i} value={i}>{i}</option>
                      ))}
                    </select>
                  </Field>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={() => setCleanSlate((v) => !v)}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-xl border p-3.5 text-left transition-colors',
                        cleanSlate
                          ? 'border-[color-mix(in_oklab,var(--mk-accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_8%,transparent)]'
                          : 'border-[var(--mk-line)] bg-[var(--mk-input-soft)]'
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex h-4 w-7 shrink-0 items-center rounded-full border px-0.5 transition-colors',
                          cleanSlate ? 'border-[var(--mk-accent)] bg-[color-mix(in_oklab,var(--mk-accent)_30%,transparent)]' : 'border-[var(--mk-line)]'
                        )}
                      >
                        <span
                          className={cn(
                            'h-3 w-3 rounded-full transition-transform',
                            cleanSlate ? 'translate-x-3 bg-[var(--mk-accent)]' : 'bg-[var(--mk-ink-soft)]'
                          )}
                        />
                      </span>
                      <span>
                        <span className="block text-[12.5px] font-medium">Clean slate</span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-[var(--mk-ink-soft)]">
                          {companyState && companyState.company.name
                            ? `Replace the existing organization (${companyState.company.name}) — departments, people and demo data are removed.`
                            : 'Start from an empty organization — no demo data carried over.'}
                        </span>
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* ── STEP 2 · departments ───────────────────────── */}
              {meta.key === 'org' && (
                <div className="mt-7">
                  <p className="text-[13px] leading-relaxed text-[var(--mk-ink-soft)]">
                    Departments are the first wall of the abstraction: each one owns its people, its data
                    products and its approvals. A standard company starts with these six — add your own, or
                    skip what you don&apos;t run.
                  </p>
                  <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {DEPT_TEMPLATES.map((t) => {
                      const exists = departments.some((d) => d.name.toLowerCase() === t.name.toLowerCase());
                      return (
                        <button
                          key={t.name}
                          type="button"
                          disabled={busy || exists}
                          onClick={() => addDepartment(t)}
                          className={cn(
                            'rounded-xl border p-4 text-left transition-all',
                            exists
                              ? 'border-[var(--mk-accent)] bg-[color-mix(in_oklab,var(--mk-accent)_8%,transparent)]'
                              : 'border-[var(--mk-line)] bg-[var(--mk-input-soft)] hover:border-[color-mix(in_oklab,var(--mk-accent)_35%,var(--mk-line))]'
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[13.5px] font-semibold">{t.name}</span>
                            {exists ? (
                              <CheckCircle2 className="h-4 w-4 text-[var(--mk-accent)]" />
                            ) : (
                              <Plus className="h-4 w-4 text-[var(--mk-ink-soft)]" />
                            )}
                          </div>
                          <div className="mt-1 text-[11.5px] leading-snug text-[var(--mk-ink-soft)]">{t.blurb}</div>
                        </button>
                      );
                    })}
                  </div>

                  {/* custom department */}
                  <div className="mt-4 rounded-xl border border-[var(--mk-line)] p-4">
                    {!showDeptForm ? (
                      <button
                        type="button"
                        onClick={() => setShowDeptForm(true)}
                        className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--mk-accent)]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add a custom department
                      </button>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr_auto_auto] sm:items-end">
                        <Field label="Name">
                          <input className={inputCls} placeholder="Legal & Compliance" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} />
                        </Field>
                        <Field label="Kind">
                          <select className={inputCls} value={deptForm.moduleKind} onChange={(e) => setDeptForm({ ...deptForm, moduleKind: e.target.value })}>
                            {['custom', 'procurement', 'technical', 'sales', 'hr', 'finance'].map((k) => (
                              <option key={k} value={k}>{k}</option>
                            ))}
                          </select>
                        </Field>
                        <div className="pb-0.5">
                          <span className="flex gap-1">
                            {['teal', 'amber', 'sky', 'violet', 'emerald', 'rose'].map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setDeptForm({ ...deptForm, color: c })}
                                className={cn('h-5 w-5 rounded-full border-2', deptForm.color === c ? 'border-[var(--mk-ink)]' : 'border-transparent')}
                                style={{ background: DEPT_COLORS[c] }}
                                aria-label={c}
                              />
                            ))}
                          </span>
                        </div>
                        <div className="flex gap-1.5 pb-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              if (!deptForm.name.trim()) return toast.error('Name the department');
                              void addDepartment({ ...deptForm, name: deptForm.name.trim() });
                              setDeptForm({ name: '', moduleKind: 'custom', color: 'teal' });
                              setShowDeptForm(false);
                            }}
                            className="mk-accent-btn h-9 rounded-lg px-3.5 text-[12.5px] font-medium"
                          >
                            Add
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowDeptForm(false)}
                            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--mk-line)] text-[var(--mk-ink-soft)]"
                            aria-label="Cancel"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {departments.length > 0 && (
                    <div className="mt-5">
                      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--mk-ink-soft)]">
                        {departments.length} department{departments.length === 1 ? '' : 's'} provisioned
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {departments.map((d) => (
                          <span key={d.id} className="flex items-center gap-2 rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input-soft)] py-1.5 pl-2.5 pr-1.5 text-[12px]">
                            <span className="h-2 w-2 rounded-full" style={{ background: DEPT_COLORS[d.color] ?? DEPT_COLORS.teal }} />
                            {d.name}
                            <button
                              type="button"
                              onClick={() => removeDepartment(d.id)}
                              className="flex h-5 w-5 items-center justify-center rounded text-[var(--mk-ink-soft)] transition-colors hover:text-rose-400"
                              aria-label={`Remove ${d.name}`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ── STEP 3 · people ────────────────────────────── */}
              {meta.key === 'people' && (
                <div className="mt-7">
                  {/* the hierarchy visual */}
                  <div className="grid gap-2.5 md:grid-cols-3">
                    <div className="rounded-xl border border-[color-mix(in_oklab,var(--mk-accent)_40%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_8%,transparent)] p-4">
                      <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--mk-accent)]">Tier 1</div>
                      <div className="mt-1 text-[14px] font-semibold">The Main Admin</div>
                      <div className="mt-1 text-[11.5px] leading-snug text-[var(--mk-ink-soft)]">
                        One seat that sees and controls everything — every department, every Department Admin, the models and the system itself.
                      </div>
                    </div>
                    <div className="rounded-xl border border-[color-mix(in_oklab,#38bdf8_40%,transparent)] bg-[color-mix(in_oklab,#38bdf8_7%,transparent)] p-4">
                      <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#38bdf8]">Tier 2</div>
                      <div className="mt-1 text-[14px] font-semibold">Department Admins</div>
                      <div className="mt-1 text-[11.5px] leading-snug text-[var(--mk-ink-soft)]">
                        One governor per department: its people, policies, approvals and data products.
                      </div>
                    </div>
                    <div className="rounded-xl border border-[color-mix(in_oklab,#a78bfa_40%,transparent)] bg-[color-mix(in_oklab,#a78bfa_7%,transparent)] p-4">
                      <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#a78bfa]">Tier 3</div>
                      <div className="mt-1 text-[14px] font-semibold">Employees</div>
                      <div className="mt-1 text-[11.5px] leading-snug text-[var(--mk-ink-soft)]">
                        The working majority — the working surface, nothing more.
                      </div>
                    </div>
                  </div>

                  {/* people list */}
                  <div className="mt-6 space-y-3">
                    {(['admin', 'dept', 'leader', 'employee'] as RoleTier[]).map((t) => {
                      const people = employeesByTier.get(t) ?? [];
                      if (!people.length) return null;
                      return (
                        <div key={t} className="rounded-xl border border-[var(--mk-line)] p-4">
                          <div className="flex items-baseline justify-between">
                            <span className="text-[12.5px] font-semibold">{TIER_META[t].label}s</span>
                            <span className="font-mono text-[10.5px] text-[var(--mk-ink-soft)]">{people.length}</span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {people.map((p) => (
                              <span key={p.id} className="rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-2.5 py-1.5 text-[12px]">
                                {p.fullName}
                                <span className="ml-1.5 text-[10.5px] text-[var(--mk-ink-soft)]">
                                  {p.department?.name ?? p.title}
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {!employees.length && (
                      <div className="rounded-xl border border-dashed border-[var(--mk-line)] p-5 text-center text-[12.5px] text-[var(--mk-ink-soft)]">
                        No people yet — add the Main Admin first.
                      </div>
                    )}
                  </div>

                  {/* add person form */}
                  <div className="mt-4 rounded-xl border border-[var(--mk-line)] p-4">
                    {!showPersonForm ? (
                      <button
                        type="button"
                        onClick={() => setShowPersonForm(true)}
                        className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--mk-accent)]"
                      >
                        <UserPlus className="h-3.5 w-3.5" />
                        Add a person
                      </button>
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <Field label="Full name">
                          <input className={inputCls} placeholder="Layla Rahal" value={personForm.fullName} onChange={(e) => setPersonForm({ ...personForm, fullName: e.target.value })} />
                        </Field>
                        <Field label="Email">
                          <input className={inputCls} placeholder="layla@company.com" value={personForm.email} onChange={(e) => setPersonForm({ ...personForm, email: e.target.value })} />
                        </Field>
                        <Field label="Title">
                          <input className={inputCls} placeholder="Company Administrator" value={personForm.title} onChange={(e) => setPersonForm({ ...personForm, title: e.target.value })} />
                        </Field>
                        <Field label="Role">
                          <select
                            className={inputCls}
                            value={personForm.roleKey}
                            onChange={(e) => setPersonForm({ ...personForm, roleKey: e.target.value })}
                          >
                            {ROLE_OPTIONS.map((r) => (
                              <option key={r.key} value={r.key}>{r.label}</option>
                            ))}
                          </select>
                        </Field>
                        <Field label={ROLE_OPTIONS.find((r) => r.key === personForm.roleKey)?.needsDept ? 'Department (required)' : 'Department (optional)'}>
                          <select
                            className={inputCls}
                            value={personForm.departmentId}
                            onChange={(e) => setPersonForm({ ...personForm, departmentId: e.target.value })}
                          >
                            <option value="">— none —</option>
                            {departments.map((d) => (
                              <option key={d.id} value={d.id}>{d.name}</option>
                            ))}
                          </select>
                        </Field>
                        <div className="flex items-end gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={addPerson}
                            className="mk-accent-btn flex h-10 items-center gap-1.5 rounded-lg px-4 text-[12.5px] font-medium disabled:opacity-60"
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            Add person
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowPersonForm(false)}
                            className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--mk-line)] text-[var(--mk-ink-soft)]"
                            aria-label="Close"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="col-span-full text-[11px] leading-relaxed text-[var(--mk-ink-soft)]">
                          {ROLE_OPTIONS.find((r) => r.key === personForm.roleKey)?.blurb}
                          {(personForm.roleKey === 'dept_admin' || personForm.roleKey === 'dept_manager') &&
                            ' Added as the department manager by default.'}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ── STEP 4 · providers ──────────────────────────── */}
              {meta.key === 'providers' && (
                <div className="mt-7">
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-4">
                      <div className="flex items-center gap-2 text-[13px] font-semibold">
                        <Building2 className="h-4 w-4 text-[var(--mk-accent)]" />
                        Internal knowledge
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">
                        Documents, manuals, contracts and wikis the company uploads into the knowledge base —
                        chunked, embedded and fused by Super RAG so every answer is grounded and cited.
                        The Knowledge workspace handles ingestion after launch.
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-4">
                      <div className="flex items-center gap-2 text-[13px] font-semibold">
                        <Database className="h-4 w-4 text-[var(--mk-accent)]" />
                        External providers
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">
                        The databases and services the company already runs on, connected as governed,
                        read-only, policy-gated sources. Seven live drivers today; connector packs bring the
                        rest.
                      </p>
                    </div>
                  </div>

                  {/* connected list */}
                  {connections && connections.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {connections.map((c) => (
                        <span key={c.id} className="flex items-center gap-1.5 rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-2.5 py-1.5 text-[12px]">
                          <span
                            className={cn('h-1.5 w-1.5 rounded-full', c.status === 'connected' ? 'bg-emerald-500' : c.status === 'error' ? 'bg-rose-500' : 'bg-amber-500')}
                          />
                          {c.name}
                          <span className="text-[10px] uppercase text-[var(--mk-ink-soft)]">{c.kind}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* the catalog */}
                  {!connectors ? (
                    <div className="mt-6 flex items-center gap-2 text-[12.5px] text-[var(--mk-ink-soft)]">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Loading the provider catalog…
                    </div>
                  ) : (
                    <div className="mt-5">
                      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--mk-ink-soft)]">
                          The catalog — {connectors.length} providers
                        </span>
                        <span className="flex items-center gap-3 text-[10.5px] text-[var(--mk-ink-soft)]">
                          <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> live driver</span>
                          <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-sky-500" /> connector pack</span>
                          <span className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-zinc-400" /> roadmap</span>
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
                        {connectors.map((entry) => (
                          <button
                            key={entry.kind}
                            type="button"
                            onClick={() => startConnect(entry)}
                            className="flex items-center gap-2 rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-2.5 py-2 text-left transition-colors hover:border-[color-mix(in_oklab,var(--mk-accent)_40%,var(--mk-line))]"
                          >
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[10px] font-bold text-white" style={{ background: entry.brandColor }}>
                              {entry.label[0]}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[11.5px] font-medium">{entry.label}</span>
                              <span className="block truncate text-[9.5px] text-[var(--mk-ink-soft)]">{entry.family}</span>
                            </span>
                            <span
                              className={cn(
                                'h-1.5 w-1.5 shrink-0 rounded-full',
                                entry.status === 'live' ? 'bg-emerald-500' : entry.status === 'pack' ? 'bg-sky-500' : 'bg-zinc-400'
                              )}
                              title={entry.note}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ── STEP 5 · access & abstraction ──────────────── */}
              {meta.key === 'access' && (
                <div className="mt-7">
                  <p className="text-[13px] leading-relaxed text-[var(--mk-ink-soft)]">
                    The baseline is <strong className="text-[var(--mk-ink)]">default-deny</strong> and it is already
                    enforced by the 8-layer policy engine. This step reviews the abstraction — the part
                    clients feel: each seat sees a different MAKOS. Nothing below is decoration; it is the
                    exact surface matrix the console applies.
                  </p>
                  <div className="mt-5 overflow-hidden rounded-xl border border-[var(--mk-line)]">
                    <div className="grid grid-cols-[1.1fr_2fr] border-b border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--mk-ink-soft)]">
                      <div>Seat</div>
                      <div>What they see of MAKOS</div>
                    </div>
                    {(['admin', 'dept', 'employee'] as RoleTier[]).map((t) => (
                      <div key={t} className="grid grid-cols-[1.1fr_2fr] gap-x-2 border-b border-[var(--mk-line)]/60 px-4 py-3 last:border-0">
                        <div>
                          <div className="text-[12.5px] font-semibold">{TIER_META[t].label}</div>
                          <div className="mt-0.5 text-[10.5px] leading-snug text-[var(--mk-ink-soft)]">{TIER_META[t].authority}</div>
                        </div>
                        <div className="flex flex-wrap content-start gap-1">
                          {ROLE_SURFACE_MATRIX[t].map((id) => (
                            <span key={id} className="rounded-md border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-1.5 py-0.5 text-[10px] text-[var(--mk-ink-soft)]">
                              {APP_BY_ID[id].name}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                    {[
                      { icon: ShieldCheck, title: 'Default-deny egress', body: 'Nothing leaves the deployment without an explicit rule.' },
                      { icon: KeyRound, title: 'Approval gates', body: 'Cross-department data and restricted actions wait for a human yes.' },
                      { icon: Sparkles, title: 'Ceilings, not silos', body: 'Classification ceilings travel with the person, in every surface.' },
                    ].map((c) => (
                      <div key={c.title} className="rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-3.5">
                        <c.icon className="h-4 w-4 text-[var(--mk-accent)]" />
                        <div className="mt-2 text-[12.5px] font-semibold">{c.title}</div>
                        <div className="mt-1 text-[11px] leading-snug text-[var(--mk-ink-soft)]">{c.body}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ── STEP 6 · communication ─────────────────────── */}
              {meta.key === 'comms' && (
                <div className="mt-7 space-y-3">
                  {COMM_MODEL.map((m, i) => (
                    <div key={m.title} className="rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-4">
                      <div className="flex items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--mk-accent)_14%,transparent)] font-mono text-[10.5px] text-[var(--mk-accent)]">
                          {i + 1}
                        </span>
                        <span className="text-[13.5px] font-semibold">{m.title}</span>
                      </div>
                      <p className="mt-2 pl-8 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">{m.body}</p>
                    </div>
                  ))}
                  <p className="rounded-xl border border-[color-mix(in_oklab,var(--mk-accent)_35%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_7%,transparent)] p-3.5 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">
                    Walk it live after launch: the Communication journey inside Role Experience runs the whole
                    governed exchange — request, deny, approve with masking, deliver, revoke — on real data.
                  </p>
                </div>
              )}

              {/* ── STEP 7 · launch ─────────────────────────────── */}
              {meta.key === 'launch' && (
                <div className="mt-7">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {[
                      { label: 'Company', value: cName.trim() || companyState?.company.name || '—' },
                      { label: 'Edition', value: `${tier[0].toUpperCase()}${tier.slice(1)} · ${seats} seats` },
                      { label: 'Departments', value: String(departments.length) },
                      { label: 'People', value: `${employees.length} across ${new Set(employees.map((e) => e.roleKey)).size} roles` },
                      { label: 'Provider connections', value: String(connections?.length ?? 0) },
                      { label: 'Security posture', value: 'Default-deny, approval-gated' },
                    ].map((row) => (
                      <div key={row.label} className="rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-3.5">
                        <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[var(--mk-ink-soft)]">{row.label}</div>
                        <div className="mt-1 text-[14px] font-semibold">{row.value}</div>
                      </div>
                    ))}
                  </div>
                  {stepComplete(3) ? (
                    <p className="mt-4 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                      The organization is provisioned. The console opens on the Main Admin seat — switch
                      personas anytime from the bar to feel each role.
                    </p>
                  ) : (
                    <p className="mt-4 flex items-center gap-2 text-[12.5px] text-amber-500">
                      <CircleAlert className="h-4 w-4" />
                      Add at least one Main Administrator in step 4 before launch.
                    </p>
                  )}
                </div>
              )}

              {/* ── footer nav ─────────────────────────────────── */}
              <div className="mt-8 flex items-center gap-2 border-t border-[var(--mk-line)] pt-5">
                <span className="text-[11.5px] text-[var(--mk-ink-soft)]">
                  Step {step + 1} of {STEPS.length}
                </span>
                <div className="ml-auto flex items-center gap-2">
                  {step > 0 && (
                    <button
                      type="button"
                      onClick={() => setStep((x) => Math.max(0, x - 1))}
                      className="flex h-10 items-center gap-1.5 rounded-lg border border-[var(--mk-line)] px-4 text-[13px] font-medium text-[var(--mk-ink)] transition-colors hover:border-white/25"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </button>
                  )}
                  {meta.key === 'company' ? (
                    <button
                      type="button"
                      disabled={busy || !cName.trim()}
                      onClick={applyCompany}
                      className="mk-accent-btn flex h-10 items-center gap-1.5 rounded-lg px-5 text-[13px] font-medium disabled:opacity-60"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      {cleanSlate ? 'Provision the company' : 'Save the company'}
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  ) : meta.key === 'launch' ? (
                    <button
                      type="button"
                      disabled={busy || !stepComplete(3)}
                      onClick={launch}
                      className="mk-accent-btn flex h-10 items-center gap-1.5 rounded-lg px-5 text-[13px] font-medium disabled:opacity-60"
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
                      Open the console
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || (!stepComplete(step) && meta.key !== 'license' && meta.key !== 'providers' && meta.key !== 'access' && meta.key !== 'comms')}
                      onClick={goNext}
                      className="mk-accent-btn flex h-10 items-center gap-1.5 rounded-lg px-5 text-[13px] font-medium disabled:opacity-60"
                    >
                      Continue
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* ── the connect drawer ─────────────────────────────── */}
          <AnimatePresence>
            {connForm && (
              <motion.div
                key="conn-drawer"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-4 backdrop-blur-sm sm:items-center"
                onClick={() => !connBusy && setConnForm(null)}
                role="dialog"
                aria-modal="true"
              >
                <motion.div
                  initial={reduce ? false : { y: 24, scale: 0.98 }}
                  animate={{ y: 0, scale: 1 }}
                  exit={reduce ? undefined : { y: 24, opacity: 0 }}
                  transition={{ duration: 0.28, ease: EASE }}
                  className="mk-surface w-full max-w-md rounded-2xl p-5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg text-[12px] font-bold text-white" style={{ background: connForm.meta.brandColor }}>
                      {connForm.meta.label[0]}
                    </span>
                    <div>
                      <div className="text-[15px] font-semibold">Connect {connForm.meta.label}</div>
                      <div className="text-[11.5px] text-[var(--mk-ink-soft)]">{connForm.meta.family}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConnForm(null)}
                      className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-[var(--mk-ink-soft)] hover:text-[var(--mk-ink)]"
                      aria-label="Close"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="mt-4 grid gap-3">
                    <Field label="Connection name" hint="How this governed source appears to the company.">
                      <input
                        className={inputCls}
                        placeholder={`${connForm.meta.label} — primary`}
                        value={connForm.values.name ?? ''}
                        onChange={(e) => setConnForm({ ...connForm, values: { ...connForm.values, name: e.target.value } })}
                      />
                    </Field>
                    {(provCatalog?.find((p) => p.kind === connForm.meta.kind)?.fields ?? []).map((f) => (
                      <Field key={f.key} label={f.label} hint={f.secret ? 'Sealed with AES-256-GCM at rest — never returned by APIs.' : undefined}>
                        <input
                          className={cn(inputCls, f.secret && 'font-mono')}
                          type={f.secret ? 'password' : f.key === 'port' ? 'number' : 'text'}
                          placeholder={f.placeholder}
                          value={connForm.values[f.key] ?? ''}
                          onChange={(e) => setConnForm({ ...connForm, values: { ...connForm.values, [f.key]: e.target.value } })}
                        />
                      </Field>
                    ))}
                    <p className="rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-3 text-[11px] leading-relaxed text-[var(--mk-ink-soft)]">
                      Read-only by design: every query is policy-gated, capped and timed out. Credentials are
                      sealed — even the administrator cannot read them back.
                    </p>
                  </div>
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={connBusy}
                      onClick={() => setConnForm(null)}
                      className="h-9 rounded-lg border border-[var(--mk-line)] px-4 text-[12.5px] font-medium text-[var(--mk-ink)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={connBusy}
                      onClick={submitConnection}
                      className="mk-accent-btn flex h-9 items-center gap-1.5 rounded-lg px-4 text-[12.5px] font-medium disabled:opacity-60"
                    >
                      {connBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      Connect &amp; test
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

const DEPT_COLORS: Record<string, string> = {
  teal: '#2dd4bf',
  amber: '#f59e0b',
  sky: '#38bdf8',
  violet: '#a78bfa',
  emerald: '#10b981',
  rose: '#f43f5e',
};
