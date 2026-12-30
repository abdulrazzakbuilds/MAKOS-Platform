'use client';

/**
 * role-experience.tsx — the Role Experience surface (v0.16).
 *
 * The client-demo line for three architecture pillars:
 *
 *   · ACCESS CONTROL  — fire real authorization probes as the acting person
 *     and watch the 8-layer decision pipeline (principal → ceiling →
 *     delegation → department → deny scan → baseline → grants → decision)
 *     with matched rules and reason codes.
 *   · COMMUNICATION  — the guided cross-department journey: request →
 *     notification (which is NOT permission) → receiving-side approval with
 *     masking and expiry → package access → revocation kills access.
 *   · ABSTRACTION    — the workspace lens: which surfaces and which governed
 *     data products THIS person sees, with field-level masking — and the
 *     same record through several pairs of eyes.
 *
 * Selecting a persona switches the globally acting subject (os-store), so
 * every governance surface and every API call acts as that person.
 */

import * as React from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Ban,
  Bell,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Eye,
  EyeOff,
  FlaskConical,
  IdCard,
  Layers,
  Lock,
  MinusCircle,
  Package,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserRoundSearch,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import type {
  LensProductView,
  RoleExperienceOverview,
  RoleLens,
  RoleProbeLayer,
  RoleProbeResult,
  OrgExchangeRow,
  OrgTreeData,
} from '@/lib/makos-client';
import { useOsStore } from './os/os-store';
import { Section } from './legacy-shared';

type Tab = 'brief' | 'access' | 'comms' | 'abstraction';

const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: 'brief', label: 'The Role', hint: 'Who this person is in the architecture' },
  { id: 'access', label: 'Access Control', hint: 'Live decisions through the real engine' },
  { id: 'comms', label: 'Communication', hint: 'The cross-department journey, end to end' },
  { id: 'abstraction', label: 'Abstraction', hint: 'What this person actually sees' },
];

/** Architecture copy for the eight platform roles (Blueprint §2.2). */
const ROLE_ARCH: Record<string, { domain: string; summary: string; boundary: string; fits: string }> = {
  company_owner: {
    domain: 'Governance',
    summary: 'Owns the company licence and the highest organisational authority.',
    boundary: 'Licence ownership is not technical root — the owner does not automatically read every restricted business record.',
    fits: 'Sets the envelope: what the company licensed, who administers it, and which boundaries nobody may cross.',
  },
  company_admin: {
    domain: 'Governance',
    summary: 'Configures departments, people, policies, providers and company structure.',
    boundary: 'Cannot silently bypass document-level restrictions or approval separation — admin power is configuration power, not content power.',
    fits: 'Runs the three-phase onboarding: company → organisation → people, and owns the policy rulebook.',
  },
  system_admin: {
    domain: 'Infrastructure',
    summary: 'Manages local infrastructure, models, providers, updates and health.',
    boundary: 'Infrastructure privilege is deliberately separate from business-content privilege — the sysadmin runs the platform, not the business data.',
    fits: 'Keeps the deployment healthy; business content access must be granted separately.',
  },
  dept_admin: {
    domain: 'Department',
    summary: 'Configures a department workspace, its users and permitted services.',
    boundary: 'Cannot grant anything outside the delegated department authority.',
    fits: 'The department-scoped mirror of the company admin.',
  },
  dept_manager: {
    domain: 'Department',
    summary: 'Manages departmental work, reviews and approves cross-department requests.',
    boundary: 'Approval scope is bounded by policy — and a requester can never approve their own request.',
    fits: 'The receiving-side authority in every Exchange: decides exactly what leaves the department.',
  },
  team_leader: {
    domain: 'Team',
    summary: 'Coordinates assigned projects, people and data within the team scope.',
    boundary: 'No company-wide permissions by default.',
    fits: 'Runs the team queue and escalates through Exchange like everyone else.',
  },
  employee: {
    domain: 'Team',
    summary: 'Uses authorised departmental tools, information and agents.',
    boundary: 'No implicit access to other departments — membership is not permission.',
    fits: 'The daily driver: works with governed data products, asks questions, opens Exchange requests.',
  },
  agent: {
    domain: 'Runtime',
    summary: 'A machine identity that executes tasks under delegated permissions.',
    boundary: 'Never inherits a human session — bounded entirely by the delegated credential scope.',
    fits: 'Does precisely what it was scoped to do; the credential IS the permission.',
  },
};

const STATUS_TONE: Record<string, string> = {
  allow: 'bg-emerald-400/15 text-emerald-300',
  allow_with_obligations: 'bg-sky-400/15 text-sky-300',
  deny: 'bg-rose-400/15 text-rose-300',
  require_approval: 'bg-amber-400/15 text-amber-300',
};

const CLASS_TONE: Record<string, string> = {
  public: 'bg-zinc-400/10 text-zinc-300',
  internal: 'bg-sky-400/15 text-sky-300',
  confidential: 'bg-amber-400/15 text-amber-300',
  restricted: 'bg-rose-400/15 text-rose-300',
};

const CEILING_LABEL: Record<string, string> = {
  public: 'Public only',
  internal: 'Internal',
  confidential: 'Confidential',
  restricted: 'Restricted (max)',
};

function Chip({ children, tone = '', title }: { children: React.ReactNode; tone?: string; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium tracking-wide', tone || 'bg-zinc-400/10 text-zinc-300')}>
      {children}
    </span>
  );
}

function initials(name: string): string {
  return name.split(/\s+/).map((p) => p[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
}

function DecisionBadge({ decision }: { decision: string }) {
  const label = decision === 'allow' ? 'ALLOW' : decision === 'deny' ? 'DENY' : decision === 'require_approval' ? 'APPROVAL REQUIRED' : 'ALLOW + OBLIGATIONS';
  return <Chip tone={STATUS_TONE[decision] ?? ''}>{label}</Chip>;
}

function LayerIcon({ status }: { status: RoleProbeLayer['status'] }) {
  if (status === 'pass') return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />;
  if (status === 'fail') return <Ban className="h-3.5 w-3.5 shrink-0 text-rose-400" />;
  if (status === 'skipped') return <MinusCircle className="h-3.5 w-3.5 shrink-0 text-zinc-500" />;
  return <Eye className="h-3.5 w-3.5 shrink-0 text-sky-400" />;
}

/* ═════════════════════════════════ ROOT ═════════════════════════════════ */

export function RoleExperienceView() {
  const [tab, setTab] = React.useState<Tab>('brief');
  const orgActingId = useOsStore((s) => s.orgActingId);
  const setOrgActingId = useOsStore((s) => s.setOrgActingId);
  const [overview, setOverview] = React.useState<RoleExperienceOverview | null>(null);
  const [lens, setLens] = React.useState<RoleLens | null>(null);
  const [lensBusy, setLensBusy] = React.useState(false);

  const actingPersona = overview?.personas.find((p) => p.id === orgActingId) ?? null;

  React.useEffect(() => {
    makos.roleExperience().then((data) => {
      setOverview(data);
      // default the global actor to the company administrator persona
      if (!useOsStore.getState().orgActingId) {
        const admin = data.personas.find((p) => p.roleKey === 'company_admin') ?? data.personas[0];
        if (admin) setOrgActingId(admin.id);
      }
    }).catch((e) => toast.error((e as Error).message));
  }, [setOrgActingId]);

  const refreshLens = React.useCallback(() => {
    const id = useOsStore.getState().orgActingId;
    if (!id) return;
    setLensBusy(true);
    makos.roleLens(id)
      .then(setLens)
      .catch((e) => toast.error((e as Error).message))
      .finally(() => setLensBusy(false));
  }, []);

  React.useEffect(() => {
    if (orgActingId) refreshLens();
  }, [orgActingId, refreshLens]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header */}
      <header className="border-b border-white/5 px-4 pb-3 pt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-lg bg-sky-400/15 text-sky-300">
              <UserRoundSearch className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-zinc-100">Role Experience</h1>
              <p className="text-[11px] text-zinc-400">
                Access control · communication · abstraction — felt from inside each role. Every decision below is real.
              </p>
            </div>
          </div>
          {actingPersona && (
            <div className="flex items-center gap-2 rounded-lg border border-sky-400/20 bg-sky-400/[0.06] px-3 py-1.5">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-sky-400/20 text-[10px] font-semibold text-sky-200">{initials(actingPersona.fullName)}</span>
              <div className="leading-tight">
                <div className="text-xs font-semibold text-zinc-100">Acting as {actingPersona.fullName}</div>
                <div className="text-[10px] text-zinc-400">
                  {actingPersona.roleLabel} · {actingPersona.departmentName ?? 'no department'} · ceiling {actingPersona.ceiling}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* persona rail */}
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {overview?.personas.map((p) => {
            const active = p.id === orgActingId;
            return (
              <button
                key={p.id}
                onClick={() => setOrgActingId(p.id)}
                className={cn(
                  'group flex shrink-0 items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all',
                  active
                    ? 'border-sky-400/50 bg-sky-400/[0.08] shadow-[0_0_0_1px_rgba(56,189,248,0.25)]'
                    : 'border-white/8 bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.04]'
                )}
                title={p.status === 'active' ? `${p.title} — ${p.email}` : `Account ${p.status} — lifecycle enforcement demo`}
              >
                <span className={cn(
                  'grid h-8 w-8 place-items-center rounded-full text-[11px] font-semibold',
                  p.status !== 'active' ? 'bg-zinc-500/15 text-zinc-400 line-through' : active ? 'bg-sky-400/25 text-sky-100' : 'bg-zinc-400/10 text-zinc-300'
                )}>
                  {initials(p.fullName)}
                </span>
                <span className="leading-tight">
                  <span className="block text-xs font-medium text-zinc-100">{p.fullName}</span>
                  <span className="block text-[10px] text-zinc-400">
                    {p.roleLabel}{p.departmentName ? ` · ${p.departmentName}` : ''}
                    {p.status !== 'active' ? ` · ${p.status}` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* tabs */}
      <nav className="flex gap-1 overflow-x-auto border-b border-white/5 px-3 py-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            title={t.hint}
            className={cn(
              'flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              tab === t.id ? 'bg-sky-400/15 text-sky-200' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
            )}
          >
            {t.id === 'brief' && <IdCard className="h-3.5 w-3.5" />}
            {t.id === 'access' && <ShieldCheck className="h-3.5 w-3.5" />}
            {t.id === 'comms' && <ArrowRight className="h-3.5 w-3.5" />}
            {t.id === 'abstraction' && <Layers className="h-3.5 w-3.5" />}
            {t.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-1.5">
          {lensBusy && <RefreshCw className="h-3 w-3 animate-spin text-zinc-500" />}
          <button onClick={refreshLens} className="rounded-md px-2 py-1 text-[10px] text-zinc-400 hover:bg-white/5 hover:text-zinc-200">
            refresh lens
          </button>
        </div>
      </nav>

      <div className="makos-scroll min-h-0 flex-1 overflow-y-auto p-4">
        {!overview || !lens ? (
          <div className="grid h-32 place-items-center text-zinc-500">
            <RefreshCw className="h-4 w-4 animate-spin" />
          </div>
        ) : (
          <>
            {lens.employee.status !== 'active' && (
              <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-400/25 bg-rose-400/[0.07] px-3 py-2 text-[11px] text-rose-200">
                <Ban className="h-3.5 w-3.5 shrink-0" />
                This account is <b>{lens.employee.status}</b>. The engine denies every request at the Principal layer — access dies with the account state, not with the password.
              </div>
            )}
            {tab === 'brief' && <BriefTab lens={lens} />}
            {tab === 'access' && <AccessTab overview={overview} actingId={orgActingId} />}
            {tab === 'comms' && <CommsTab overview={overview} actingId={orgActingId} onSelectPersona={setOrgActingId} />}
            {tab === 'abstraction' && <AbstractionTab lens={lens} overview={overview} onRefresh={refreshLens} />}
          </>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════ THE ROLE (BRIEF) ═══════════════════════════ */

function AuthorityCap({ ok, label, yes, no }: { ok: boolean; label: string; yes: string; no: string }) {
  return (
    <div className={cn('flex items-start gap-2 rounded-lg border px-3 py-2', ok ? 'border-emerald-400/25 bg-emerald-400/[0.06]' : 'border-rose-400/20 bg-rose-400/[0.04]')}>
      {ok ? <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />}
      <div className="leading-tight">
        <div className="text-[11px] font-semibold text-zinc-100">{label}</div>
        <div className="mt-0.5 text-[10px] text-zinc-400">{ok ? yes : no}</div>
      </div>
    </div>
  );
}

function BriefTab({ lens }: { lens: RoleLens }) {
  const arch = ROLE_ARCH[lens.employee.roleKey] ?? ROLE_ARCH.employee;
  const cap = lens.capability;
  return (
    <div className="space-y-4">
      <Section title={arch.domain.toUpperCase()} plane="ORG" subtitle={`${lens.employee.fullName} — ${lens.employee.title || arch.summary}`}>
        <p className="max-w-3xl text-xs leading-relaxed text-zinc-300">{arch.summary}</p>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-zinc-400">
          <b className="text-zinc-200">Hard boundary:</b> {arch.boundary}
        </p>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-zinc-400">{arch.fits}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Chip tone="bg-sky-400/15 text-sky-300">{lens.employee.departmentName ? `Department: ${lens.employee.departmentName}` : 'No department'}</Chip>
          <Chip tone={CLASS_TONE[lens.employee.ceiling] ?? ''}>Ceiling: {CEILING_LABEL[lens.employee.ceiling] ?? lens.employee.ceiling}</Chip>
          <Chip tone={lens.employee.status === 'active' ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300'}>Account: {lens.employee.status}</Chip>
        </div>
      </Section>

      <Section title="LIVE AUTHORITY — computed by the engine right now" plane="ORG" subtitle="Quiet policy probes, no audit noise; the Access tab runs the audited versions">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <AuthorityCap ok={cap.canGovern} label="Govern" yes="Creates policy rules and structure." no="Cannot create company policy — governance is a separate power." />
          <AuthorityCap ok={cap.canApprove} label="Approve" yes="Can issue exchange grants within delegated authority." no="No approval authority — requests go to the receiving department's manager." />
          <AuthorityCap ok={cap.canDelegate} label="Delegate to agents" yes="Issues scoped, expiring agent credentials." no="Cannot delegate machine identities." />
          <AuthorityCap ok={cap.canReadCrossDept} label="Read across departments" yes="Holds an active grant beyond their department." no="No cross-department reads — department membership is not permission." />
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title={`Active grants (${lens.grants.length})`} plane="ORG">
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {lens.grants.length === 0 && <div className="py-3 text-center text-[11px] text-zinc-600">No active grants — everything this person can do comes from their role.</div>}
            {lens.grants.map((g, i) => (
              <div key={i} className="rounded-md bg-white/[0.02] px-2 py-1.5">
                <div className="flex items-center gap-2">
                  <code className="text-[10px] text-zinc-300">{g.resourceType}:{g.resourceKey}</code>
                  <Chip tone="bg-emerald-400/15 text-emerald-300">{g.actions}</Chip>
                  <span className="ml-auto text-[10px] text-zinc-500">{g.expiresAt ? `expires ${new Date(g.expiresAt).toLocaleDateString()}` : 'no expiry'}</span>
                </div>
                {g.purpose && <div className="mt-0.5 truncate text-[10px] text-zinc-500" title={g.purpose}>{g.purpose}</div>}
              </div>
            ))}
          </div>
        </Section>
        <Section title={`Agent delegations (${lens.delegations.length})`} plane="ORG">
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {lens.delegations.length === 0 && <div className="py-3 text-center text-[11px] text-zinc-600">No active delegations.</div>}
            {lens.delegations.map((d, i) => (
              <div key={i} className="rounded-md bg-white/[0.02] px-2 py-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-zinc-200">{d.agentName}</span>
                  <Chip tone="bg-teal-400/15 text-teal-300">{d.allowedActions.join(', ') || 'tools only'}</Chip>
                  <span className="ml-auto text-[10px] text-zinc-500">{d.usageCount} uses</span>
                </div>
                <div className="mt-0.5 text-[10px] text-zinc-500">expires {new Date(d.expiresAt).toLocaleDateString()}</div>
              </div>
            ))}
          </div>
        </Section>
        <Section title={`Notifications (${lens.notifications.length})`} plane="ORG">
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
            {lens.notifications.length === 0 && <div className="py-3 text-center text-[11px] text-zinc-600">Inbox empty.</div>}
            {lens.notifications.map((n, i) => (
              <div key={i} className="flex items-start gap-2 rounded-md bg-white/[0.02] px-2 py-1.5">
                <Bell className="mt-0.5 h-3 w-3 shrink-0 text-zinc-500" />
                <div className="min-w-0">
                  <div className="truncate text-[11px] text-zinc-200" title={n.title}>{n.title}</div>
                  <div className="text-[10px] text-zinc-500">{new Date(n.createdAt).toLocaleString()} · {n.kind}</div>
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

/* ═══════════════════════════ ACCESS CONTROL ═══════════════════════════ */

function PipelineTrace({ layers }: { layers?: RoleProbeLayer[] }) {
  if (!layers || layers.length === 0) return null;
  return (
    <div className="mt-2 space-y-1 rounded-lg border border-white/5 bg-[var(--mk-sunken)] p-2.5">
      <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">Decision pipeline — 8 layers, evaluated in order</div>
      {layers.map((l, i) => (
        <div key={l.id} className="flex items-start gap-2">
          <div className="mt-0.5 flex w-4 shrink-0 flex-col items-center">
            <LayerIcon status={l.status} />
            {i < layers.length - 1 && <div className={cn('mt-0.5 h-full w-px', l.status === 'fail' ? 'bg-zinc-600' : 'bg-zinc-600/50')} />}
          </div>
          <div className="min-w-0 flex-1 pb-1.5">
            <div className="flex items-baseline gap-2">
              <span className="text-[11px] font-medium text-zinc-200">{l.title}</span>
              <Chip tone={l.status === 'pass' ? 'bg-emerald-400/15 text-emerald-300' : l.status === 'fail' ? 'bg-rose-400/15 text-rose-300' : l.status === 'skipped' ? 'bg-zinc-400/10 text-zinc-400' : 'bg-sky-400/15 text-sky-300'}>{l.status}</Chip>
            </div>
            <div className="text-[10.5px] leading-snug text-zinc-400">{l.detail}</div>
            {l.matched.length > 0 && (
              <div className="mt-0.5 flex flex-wrap gap-1">
                {l.matched.map((m, j) => <Chip key={j} tone="bg-white/5 text-zinc-300">{m}</Chip>)}
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function ProbeCard({
  probe, actingPersonaId, shared, onResult,
}: {
  probe: RoleExperienceOverview['probes'][number];
  actingPersonaId: string | null;
  /** result produced by a group run (parent state) — used until this card
   *  runs its own probe, so "Run the whole set" paints every card. */
  shared?: RoleProbeResult;
  onResult: (probeId: string, result: RoleProbeResult) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [local, setLocal] = React.useState<RoleProbeResult | null>(null);
  const result = local ?? shared;

  const run = async () => {
    setBusy(true);
    try {
      const r = await makos.roleProbe(probe.id);
      setLocal(r);
      onResult(probe.id, r);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-white/6 bg-white/[0.02] p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-zinc-100">{probe.label}</div>
          <div className="mt-0.5 text-[11px] leading-snug text-zinc-400">{probe.point}</div>
          <code className="mt-1 block text-[10px] text-zinc-500">{probe.action}</code>
        </div>
        <button
          onClick={run}
          disabled={busy}
          className="mk-accent-btn flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
        >
          {busy ? <RefreshCw className="h-3 w-3 animate-spin" /> : <FlaskConical className="h-3 w-3" />}
          {result ? 'Run again' : 'Run'}
        </button>
      </div>
      {result && (
        <div className="mt-2.5 rounded-lg border border-white/6 bg-[var(--mk-raised)] p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <DecisionBadge decision={result.decision} />
            <Chip tone="bg-white/5 text-zinc-300">{result.reasonCode}</Chip>
            {result.obligations.length > 0 && <Chip tone="bg-sky-400/15 text-sky-300">obligations: {result.obligations.join('; ')}</Chip>}
          </div>
          <p className="mt-1.5 text-[11px] leading-snug text-zinc-300">{result.reason}</p>
          <PipelineTrace layers={result.layers} />
          <p className="mt-2 text-[10px] text-zinc-500">
            Real decision · audited in the Organization decision log{actingPersonaId ? '' : ''}. Architecture expectation: {probe.expected}
          </p>
        </div>
      )}
    </div>
  );
}

function AccessTab({ overview, actingId }: { overview: RoleExperienceOverview; actingId: string }) {
  const [results, setResults] = React.useState<Record<string, RoleProbeResult>>({});
  const [runningAll, setRunningAll] = React.useState<string | null>(null);
  const actingPersona = overview.personas.find((p) => p.id === actingId) ?? null;

  const onResult = React.useCallback((probeId: string, r: RoleProbeResult) => {
    setResults((prev) => ({ ...prev, [probeId]: r }));
  }, []);

  const runGroup = async (groupId: 'everyday' | 'boundary' | 'breakin') => {
    const probes = overview.probes.filter((p) => p.group === groupId);
    setRunningAll(groupId);
    for (const p of probes) {
      try {
        const r = await makos.roleProbe(p.id);
        setResults((prev) => ({ ...prev, [p.id]: r }));
      } catch (e) {
        toast.error(`${p.label}: ${(e as Error).message}`);
        // one failed probe must not kill the set — keep going
      }
    }
    setRunningAll(null);
  };

  const groupTally = (groupId: 'everyday' | 'boundary' | 'breakin') => {
    const probes = overview.probes.filter((p) => p.group === groupId);
    const done = probes.filter((p) => results[p.id]);
    return `${done.length}/${probes.length}`;
  };

  return (
    <div className="space-y-4">
      <Section
        title="LIVE PROBES — the real policy engine, no theatre"
        plane="ORG"
        subtitle={`Every run is a genuine, audited authorization decision made as ${actingPersona?.fullName ?? 'the acting person'}. Switch persona above and run the same probe again — the outcome changes with the hat.`}
      >
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
          <CircleDot className="h-3 w-3 text-sky-400" />
          The engine is fail-closed: no matching rule, no matching grant, no access. Deny dominates every allow.
        </div>
      </Section>

      {overview.groups.map((g) => (
        <Section
          key={g.id}
          title={`${g.label.toUpperCase()} — ${groupTally(g.id)} run`}
          plane="ORG"
          subtitle={g.blurb}
          right={
            <button
              onClick={() => runGroup(g.id)}
              disabled={runningAll !== null}
              className="flex items-center gap-1 rounded-md border border-sky-400/30 bg-sky-400/10 px-2.5 py-1 text-[10px] font-medium text-sky-200 hover:bg-sky-400/20 disabled:opacity-50"
            >
              {runningAll === g.id ? <RefreshCw className="h-3 w-3 animate-spin" /> : <PlayCircle className="h-3 w-3" />}
              Run the whole set as {actingPersona?.fullName.split(' ')[0] ?? 'this role'}
            </button>
          }
        >
          <div className="grid gap-2.5 lg:grid-cols-2">
            {overview.probes.filter((p) => p.group === g.id).map((p) => (
              <ProbeCard key={p.id} probe={p} actingPersonaId={actingId} shared={results[p.id]} onResult={onResult} />
            ))}
          </div>
        </Section>
      ))}
    </div>
  );
}

/* ═══════════════════ COMMUNICATION (JOURNEY) + ABSTRACTION — part 2 ═══════════════════ */

/* ═══════════════════════════ COMMUNICATION ═══════════════════════════ */

const JOURNEY_TITLE = 'GPU supplier options for the training cluster';

const JOURNEY_PACKAGE = {
  suppliers: [
    { vendor: 'Arctic Components GmbH', gpu: 'A100-SXM4-80G', qty: 16, unit_price_eur: 12800, lead_weeks: 6 },
    { vendor: 'Helios Systems BV', gpu: 'H100-SXM-80G', qty: 16, unit_price_eur: 24500, lead_weeks: 9 },
    { vendor: 'Nordwave Supply AB', gpu: 'A100-PCIE-40G', qty: 24, unit_price_eur: 8200, lead_weeks: 4 },
  ],
  recommendation:
    'Arctic Components GmbH — best lead time at volume; the H100 premium is not justified for this training batch.',
  prepared_by: 'Omar Haddad (Procurement)',
  bank_iban: 'DE89 3704 0044 0532 0130 00',
};

interface JourneyState {
  rows: OrgExchangeRow[];
  tree: OrgTreeData | null;
  busy: string | null;
  step2: RoleProbeResult | null;
  step4: { package: Record<string, unknown>; grant: { id: string; expiresAt: string; accessCount: number } } | null;
  step4probe: RoleProbeResult | null;
  step5probe: RoleProbeResult | null;
  accessError: string | null;
}

function CommsTab({
  overview,
  actingId,
  onSelectPersona,
}: {
  overview: RoleExperienceOverview;
  actingId: string;
  onSelectPersona: (id: string) => void;
}) {
  const [state, setState] = React.useState<JourneyState>({ rows: [], tree: null, busy: null, step2: null, step4: null, step4probe: null, step5probe: null, accessError: null });
  const personas = overview.personas;
  const amina = personas.find((p) => p.email === 'amina.yusuf@marz.makos') ?? null;
  const omar = personas.find((p) => p.email === 'omar.haddad@marz.makos') ?? null;

  const load = React.useCallback(() => {
    makos.orgExchangeRequests().then((rows) => setState((s) => ({ ...s, rows }))).catch(() => undefined);
    makos.orgTree().then((tree) => setState((s) => ({ ...s, tree }))).catch(() => undefined);
  }, []);
  React.useEffect(load, [load]);

  const journey = React.useMemo(() => {
    const gpu = state.rows.filter((r) => r.title.toLowerCase().includes('gpu supplier'));
    const active = gpu.find((r) => ['submitted', 'received', 'assigned', 'approved', 'in_progress', 'package_prepared', 'requester_review'].includes(r.status));
    return active ?? gpu[0] ?? null;
  }, [state.rows]);

  const technical = state.tree?.departments.find((d) => d.slug === 'technical') ?? null;
  const procurement = state.tree?.departments.find((d) => d.slug === 'procurement') ?? null;
  const activeGrant = journey?.grants.find((g) => g.status === 'active') ?? journey?.grants[0] ?? null;

  const setBusy = (b: string | null) => setState((s) => ({ ...s, busy: b }));

  /* ── actions ── */
  const createRequest = async () => {
    if (!amina || !technical || !procurement) return;
    setBusy('create');
    onSelectPersona(amina.id);
    try {
      await makos.orgCreateExchangeRequest({
        fromDepartmentId: technical.id,
        toDepartmentId: procurement.id,
        requestType: 'question',
        title: JOURNEY_TITLE,
        purpose: 'Compare GPU suppliers for the Q1 training batch — need approved options with lead times and pricing.',
        classificationCeiling: 'internal',
      });
      toast.success('Request created — Procurement was notified. Notified, not opened.');
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const acknowledge = async () => {
    if (!journey || !omar) return;
    setBusy('ack');
    onSelectPersona(omar.id);
    try {
      await makos.orgReviewExchange(journey.id, 'received', 'Seen by Omar — scheduling review.');
      toast.success('Marked received');
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    if (!journey || !omar) return;
    setBusy('approve');
    onSelectPersona(omar.id);
    try {
      const expiresAt = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
      await makos.orgApproveExchange(journey.id, {
        mode: 'temporary_data_access',
        scope: { resourceType: 'datasource', resourceKey: 'vendor-catalog', masking: ['bank_iban'] },
        packageContent: JOURNEY_PACKAGE,
        expiresAt,
        note: 'Sharing approved supplier options for 72 hours. Payment details redacted.',
      });
      toast.success('Approved — scoped grant issued, expiring in 72 hours.');
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runNotificationProbe = async () => {
    if (!amina) return;
    setBusy('probe2');
    onSelectPersona(amina.id);
    try {
      const r = await makos.roleProbe('crossdept-datasource');
      setState((s) => ({ ...s, step2: r }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const accessPackage = async () => {
    if (!activeGrant || !amina) return;
    setBusy('access');
    onSelectPersona(amina.id);
    try {
      const res = await makos.orgAccessPackage(activeGrant.id);
      setState((s) => ({ ...s, step4: { package: res.package, grant: { id: res.grant.id, expiresAt: res.grant.expiresAt, accessCount: res.grant.accessCount } }, accessError: null }));
    } catch (e) {
      setState((s) => ({ ...s, accessError: (e as Error).message }));
    } finally {
      setBusy(null);
    }
  };

  const runGrantedProbe = async () => {
    if (!amina) return;
    setBusy('probe4');
    onSelectPersona(amina.id);
    try {
      const r = await makos.roleProbe('crossdept-datasource');
      setState((s) => ({ ...s, step4probe: r }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const revoke = async () => {
    if (!activeGrant || !omar) return;
    setBusy('revoke');
    onSelectPersona(omar.id);
    try {
      await makos.orgRevokePackage(activeGrant.id);
      toast.success('Grant revoked — every access path it powered is now closed.');
      load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runRevokedProbe = async () => {
    if (!amina) return;
    setBusy('probe5');
    onSelectPersona(amina.id);
    try {
      const r = await makos.roleProbe('crossdept-datasource');
      setState((s) => ({ ...s, step5probe: r }));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  /* ── step model (derived from live state) ── */
  const exists = Boolean(journey);
  const approved = exists && ['package_prepared', 'requester_review', 'completed'].includes(journey!.status);
  const revoked = exists && journey!.grants.some((g) => g.status === 'revoked');
  const stepDone = (n: number) => (n === 1 ? exists : n === 2 ? Boolean(state.step2) : n === 3 ? approved : n === 4 ? Boolean(state.step4) || Boolean(state.accessError) : revoked && Boolean(state.step5probe));

  const PersonaChip = ({ who }: { who: 'amina' | 'omar' }) => {
    const p = who === 'amina' ? amina : omar;
    if (!p) return null;
    return (
      <button
        onClick={() => onSelectPersona(p.id)}
        title={`Switch the acting persona to ${p.fullName}`}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors',
          actingId === p.id ? 'bg-sky-400/20 text-sky-200' : 'bg-sky-400/10 text-sky-300 hover:bg-sky-400/20'
        )}
      >
        <span className="grid h-4 w-4 place-items-center rounded-full bg-sky-400/25 text-[8px] font-bold">{initials(p.fullName)}</span>
        Act as {p.fullName.split(' ')[0]} · {p.roleLabel}
      </button>
    );
  };

  const StepShell = ({ n, title, who, children, done }: { n: number; title: string; who: 'amina' | 'omar'; children: React.ReactNode; done: boolean }) => (
    <div className={cn('rounded-xl border p-3.5 transition-colors', done ? 'border-emerald-400/25 bg-emerald-400/[0.04]' : 'border-white/8 bg-white/[0.02]')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold', done ? 'bg-emerald-400/20 text-emerald-300' : 'bg-white/8 text-zinc-300')}>{done ? <CheckCircle2 className="h-3.5 w-3.5" /> : n}</span>
        <span className="text-xs font-semibold text-zinc-100">{title}</span>
        <span className="ml-auto"><PersonaChip who={who} /></span>
      </div>
      <div className="mt-2.5">{children}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <Section
        title="THE CROSS-DEPARTMENT JOURNEY — one request, five governance moments"
        plane="ORG"
        subtitle="Amina (Technical, employee) needs supplier options that live in Procurement. Walk the full lifecycle: every step is a real API call with real enforcement — and the personas actually switch."
      >
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
          <Chip tone="bg-sky-400/15 text-sky-300">Principle 1 — a notification is not a permission</Chip>
          <Chip tone="bg-teal-400/15 text-teal-300">Principle 2 — the receiving department approves exactly what is shared</Chip>
          <Chip tone="bg-amber-400/15 text-amber-300">Principle 3 — every grant is scoped, expiring and revocable</Chip>
        </div>
        {journey && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-white/6 bg-[var(--mk-sunken)] px-3 py-2 text-[11px] text-zinc-300">
            <Package className="h-3.5 w-3.5 text-teal-300" />
            <span className="font-medium">Live journey request:</span> {journey.title}
            <Chip tone={journey.status === 'completed' ? 'bg-emerald-400/15 text-emerald-300' : 'bg-sky-400/15 text-sky-300'}>{journey.status}</Chip>
            <span className="text-zinc-500">{journey.fromDepartment} → {journey.toDepartment} · by {journey.requester}</span>
            {journey.grants.length > 0 && <Chip tone={journey.grants.some((g) => g.status === 'active') ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300'}>{journey.grants.length} grant(s)</Chip>}
          </div>
        )}
      </Section>

      <div className="space-y-2.5">
        <StepShell n={1} title="Amina opens the request — asking, not accessing" who="amina" done={stepDone(1)}>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            Any employee may ask another department for help. The request declares a business purpose and a classification ceiling.
            Procurement gets a notification — nothing more. <b className="text-zinc-300">The notification grants zero data access.</b>
          </p>
          {!exists || ['rejected', 'completed'].includes(journey?.status ?? '') ? (
            <button onClick={createRequest} disabled={state.busy === 'create' || !amina} className="mk-accent-btn mt-2 flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium disabled:opacity-50">
              {state.busy === 'create' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
              Create the request as Amina (Technical → Procurement)
            </button>
          ) : (
            <div className="text-[11px] text-emerald-300">Request live in state “{journey!.status}” — proceed to step 2.</div>
          )}
        </StepShell>

        <StepShell n={2} title="Proof: the notification did NOT open any door" who="amina" done={stepDone(2)}>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            Amina was just told her request arrived. Watch what happens when she tries to read Procurement&apos;s vendor data source anyway —
            the engine decides at the <b className="text-zinc-300">Department Boundary layer</b>: no grant, no access.
          </p>
          <button onClick={runNotificationProbe} disabled={state.busy === 'probe2'} className="mt-2 flex items-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-400/20 disabled:opacity-50">
            {state.busy === 'probe2' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <EyeOff className="h-3 w-3" />}
            Try Amina&apos;s access now (expect DENY)
          </button>
          {state.step2 && (
            <div className="mt-2 rounded-lg border border-white/6 bg-[var(--mk-raised)] p-2.5">
              <div className="flex items-center gap-2">
                <DecisionBadge decision={state.step2.decision} />
                <Chip tone="bg-white/5 text-zinc-300">{state.step2.reasonCode}</Chip>
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-300">{state.step2.reason}</p>
              <PipelineTrace layers={state.step2.layers} />
            </div>
          )}
        </StepShell>

        <StepShell n={3} title="Omar reviews and approves — the receiving side decides" who="omar" done={stepDone(3)}>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            Only Procurement&apos;s manager can approve. Omar shares an <b className="text-zinc-300">information response</b> — three supplier
            options with pricing and lead times — as a <b className="text-zinc-300">time-boxed grant (72 h)</b>, with the payment IBAN
            <b className="text-zinc-300"> redacted at the source</b>. He never exposes the raw vendor table.
          </p>
          {exists && !approved && journey!.status !== 'rejected' ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {journey!.status === 'submitted' && (
                <button onClick={acknowledge} disabled={state.busy === 'ack'} className="rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-50">
                  {state.busy === 'ack' ? '…' : 'Acknowledge (received)'}
                </button>
              )}
              <button onClick={approve} disabled={state.busy === 'approve'} className="mk-accent-btn flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium disabled:opacity-50">
                {state.busy === 'approve' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3" />}
                Approve & share (mask bank_iban · 72 h expiry)
              </button>
            </div>
          ) : approved ? (
            <div className="text-[11px] text-emerald-300">Approved — scoped grant issued. Amina can now open the package (step 4).</div>
          ) : (
            <div className="text-[11px] text-zinc-500">Waiting for the request (complete step 1 first).</div>
          )}
        </StepShell>

        <StepShell n={4} title="Amina opens the package — and the grant finally allows" who="amina" done={stepDone(4)}>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            The package opens with its integrity digest verified on every read. Look closely: the IBAN inside was <b className="text-zinc-300">redacted before storage</b> —
            even a leak of this package exposes no payment details. Then run the same probe that failed in step 2: it now passes, <b className="text-zinc-300">via the grant</b>.
          </p>
          {activeGrant && activeGrant.status === 'active' ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <button onClick={accessPackage} disabled={state.busy === 'access'} className="mk-accent-btn flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-medium disabled:opacity-50">
                {state.busy === 'access' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Package className="h-3 w-3" />}
                Open the approved package
              </button>
              <button onClick={runGrantedProbe} disabled={state.busy === 'probe4'} className="flex items-center gap-1.5 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-400/20 disabled:opacity-50">
                <Eye className="h-3 w-3" />
                Re-run the step-2 probe (expect ALLOW via grant)
              </button>
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500">{approved ? 'Grant already revoked or expired — this is exactly the designed end state.' : 'Approve in step 3 first.'}</div>
          )}
          {state.step4 && (
            <div className="mt-2 rounded-lg border border-white/6 bg-[var(--mk-raised)] p-2.5">
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[10px] text-zinc-400">
                <Chip tone="bg-emerald-400/15 text-emerald-300">digest verified on read</Chip>
                <Chip>grant {state.step4.grant.id.slice(-6)}</Chip>
                <Chip>expires {new Date(state.step4.grant.expiresAt).toLocaleString()}</Chip>
              </div>
              <pre className="makos-scroll max-h-52 overflow-auto rounded-md bg-[var(--mk-sunken)] p-2 text-[10px] leading-relaxed text-zinc-300">
{JSON.stringify(state.step4.package, null, 2)}
              </pre>
              {state.step4probe && (
                <div className="mt-2 rounded-lg border border-white/6 bg-[var(--mk-raised)] p-2.5">
                  <div className="flex items-center gap-2">
                    <DecisionBadge decision={state.step4probe.decision} />
                    <Chip tone="bg-white/5 text-zinc-300">{state.step4probe.reasonCode}</Chip>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-300">{state.step4probe.reason}</p>
                  <PipelineTrace layers={state.step4probe.layers} />
                </div>
              )}
            </div>
          )}
          {state.accessError && (
            <div className="mt-2 rounded-lg border border-rose-400/25 bg-rose-400/[0.07] p-2.5 text-[11px] text-rose-200">
              Access refused: {state.accessError}
            </div>
          )}
        </StepShell>

        <StepShell n={5} title="Omar revokes — and the access dies with the grant" who="omar" done={stepDone(5)}>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            The training batch decision is made; Omar revokes the grant. No password changed, no account touched — the grant itself was the
            permission, and it is gone. Amina&apos;s next read attempt must fail.
          </p>
          {activeGrant && activeGrant.status === 'active' ? (
            <button onClick={revoke} disabled={state.busy === 'revoke'} className="mt-2 flex items-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-400/20 disabled:opacity-50">
              {state.busy === 'revoke' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />}
              Revoke the grant
            </button>
          ) : revoked ? (
            <div className="mt-2">
              <button onClick={runRevokedProbe} disabled={state.busy === 'probe5'} className="flex items-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-400/10 px-3 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-400/20 disabled:opacity-50">
                {state.busy === 'probe5' ? <RefreshCw className="h-3 w-3 animate-spin" /> : <EyeOff className="h-3 w-3" />}
                Verify as Amina: access is gone (expect DENY)
              </button>
              {state.step5probe && (
                <div className="mt-2 rounded-lg border border-white/6 bg-[var(--mk-raised)] p-2.5">
                  <div className="flex items-center gap-2">
                    <DecisionBadge decision={state.step5probe.decision} />
                    <Chip tone="bg-white/5 text-zinc-300">{state.step5probe.reasonCode}</Chip>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-300">{state.step5probe.reason}</p>
                  <PipelineTrace layers={state.step5probe.layers} />
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500">Open the package in step 4 first.</div>
          )}
        </StepShell>
      </div>

      <Section title="What just happened, in architecture terms" plane="ORG">
        <ul className="grid gap-1.5 text-[11px] leading-relaxed text-zinc-400 sm:grid-cols-2">
          <li>· The requester asked — asking is free, and grants nothing.</li>
          <li>· The receiving department&apos;s manager approved the exact package — not the table.</li>
          <li>· Sensitive fields were masked before storage; the digest binds what was shared.</li>
          <li>· Access was time-boxed (72 h), scoped (one resource), and logged (every read).</li>
          <li>· Revocation closed every path the grant powered — instantly.</li>
          <li>· The same probe flipped DENY → ALLOW → DENY as the grant lifecycle moved.</li>
        </ul>
      </Section>
    </div>
  );
}

/* ═══════════════════════════ ABSTRACTION ═══════════════════════════ */

function FieldValue({ f }: { f: { key: string; value: string | null; masked: boolean; maskedReason?: string; classification: string } }) {
  if (f.masked) {
    return (
      <span className="inline-flex items-center gap-1.5 text-zinc-400" title={f.maskedReason}>
        <Lock className="h-3 w-3 text-amber-300" />
        <span className="font-mono text-[10.5px] tracking-widest">••••••••</span>
      </span>
    );
  }
  return <span className="font-mono text-[10.5px] text-zinc-200">{f.value}</span>;
}

function ProductCard({ p, compact }: { p: LensProductView; compact?: boolean }) {
  const [open, setOpen] = React.useState(true);
  return (
    <div className={cn('rounded-lg border p-3 transition-colors', p.accessible ? 'border-white/8 bg-white/[0.02]' : 'border-amber-400/20 bg-amber-400/[0.03]')}>
      <div className="flex flex-wrap items-center gap-2">
        {p.accessible ? <Package className="h-3.5 w-3.5 text-teal-300" /> : <Lock className="h-3.5 w-3.5 text-amber-300" />}
        <span className="text-xs font-semibold text-zinc-100">{p.name}</span>
        <Chip>{p.department}</Chip>
        <Chip tone={CLASS_TONE[p.classification] ?? ''}>{p.classification}</Chip>
        {p.accessible ? (
          <Chip tone="bg-emerald-400/15 text-emerald-300">readable · {p.fields.length - p.hiddenFieldCount}/{p.fields.length} fields</Chip>
        ) : (
          <Chip tone="bg-rose-400/15 text-rose-300">locked — request via Exchange</Chip>
        )}
        {!compact && (
          <button onClick={() => setOpen((o) => !o)} className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-zinc-500 hover:bg-white/5 hover:text-zinc-300">
            {open ? 'collapse' : 'expand'}
          </button>
        )}
      </div>
      <p className="mt-1 text-[11px] text-zinc-400">{p.description}</p>
      {!p.accessible && <p className="mt-1 text-[10.5px] text-zinc-500">{p.reason}</p>}
      {p.sourceRef && (
        <p className="mt-1.5 rounded-md bg-[var(--mk-sunken)] px-2 py-1 font-mono text-[9.5px] text-zinc-500">
          substrate (admin view): {p.sourceRef}
        </p>
      )}
      {open && (
        <div className="mt-2 divide-y divide-white/4 rounded-md border border-white/6">
          {p.fields.map((f) => (
            <div key={f.key} className="flex items-center gap-2 px-2 py-1.5">
              <span className="w-28 shrink-0 truncate text-[10.5px] text-zinc-400" title={f.label}>{f.label}</span>
              <Chip tone={CLASS_TONE[f.classification] ?? ''}>{f.classification}</Chip>
              <span className="min-w-0 flex-1 text-right"><FieldValue f={f} /></span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AbstractionTab({
  lens,
  overview,
  onRefresh,
}: {
  lens: RoleLens;
  overview: RoleExperienceOverview;
  onRefresh: () => void;
}) {
  const [compareIds, setCompareIds] = React.useState<string[]>([]);
  const [compareLenses, setCompareLenses] = React.useState<RoleLens[]>([]);
  const [compareBusy, setCompareBusy] = React.useState(false);
  const [compareError, setCompareError] = React.useState<string | null>(null);
  const [compareProduct, setCompareProduct] = React.useState('vendor-directory');
  const [tree, setTree] = React.useState<OrgTreeData | null>(null);
  const isAdmin = lens.employee.roleKey === 'company_admin' || lens.employee.roleKey === 'company_owner';
  const [pub, setPub] = React.useState({ name: '', deptSlug: '', classification: 'internal', description: '', sourceRef: '' });
  const [pubBusy, setPubBusy] = React.useState(false);

  React.useEffect(() => {
    makos.orgTree().then(setTree).catch(() => undefined);
  }, []);

  const runCompare = async () => {
    setCompareBusy(true);
    setCompareError(null);
    setCompareLenses([]);
    try {
      const results: RoleLens[] = [];
      for (const id of compareIds) {
        results.push(await makos.roleLens(id)); // only an admin may lens others
      }
      setCompareLenses(results);
    } catch (e) {
      setCompareError((e as Error).message);
    } finally {
      setCompareBusy(false);
    }
  };

  const publish = async () => {
    if (!pub.name.trim()) return;
    setPubBusy(true);
    try {
      await makos.orgPublishDataProduct({
        name: pub.name,
        deptSlug: pub.deptSlug || undefined,
        classification: pub.classification,
        description: pub.description,
        sourceRef: pub.sourceRef,
      });
      toast.success(`Published “${pub.name}” — it is now a governed business object.`);
      setPub({ name: '', deptSlug: '', classification: 'internal', description: '', sourceRef: '' });
      onRefresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPubBusy(false);
    }
  };

  const compareProduct_ = compareLenses.flatMap((l) => l.products).find((p) => p.slug === compareProduct) ?? null;
  const fieldUnion = compareProduct_?.fields ?? [];

  return (
    <div className="space-y-4">
      <Section
        title="THE WORKSPACE LENS — what this person actually sees"
        plane="ORG"
        subtitle="Surface entitlements and governed data products, computed live by the policy engine. Abstraction is not decoration: the same platform, seen through different authority."
      >
        {/* surfaces */}
        <div className="mb-2 text-[10px] uppercase tracking-wider text-zinc-500">Service entitlement — licensed → company-enabled → department-enabled → granted (live)</div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
          {lens.surfaces.map((s) => (
            <div key={s.surface} title={s.reason} className={cn('rounded-lg border px-2.5 py-2', s.granted ? 'border-emerald-400/20 bg-emerald-400/[0.04]' : 'border-white/8 bg-white/[0.02]')}>
              <div className="flex items-center gap-1.5">
                {s.granted ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <MinusCircle className="h-3 w-3 text-zinc-600" />}
                <span className={cn('truncate text-[11px] font-medium', s.granted ? 'text-zinc-100' : 'text-zinc-500')}>{s.surface}</span>
              </div>
              <div className="mt-1 flex gap-1">
                <Chip tone={s.licensed ? 'bg-teal-400/10 text-teal-300' : ''}>licence</Chip>
                <Chip tone={s.orgEnabled ? 'bg-teal-400/10 text-teal-300' : ''}>company</Chip>
                <Chip tone={s.deptEnabled ? 'bg-teal-400/10 text-teal-300' : ''}>dept</Chip>
                <Chip tone={s.granted ? 'bg-emerald-400/15 text-emerald-300' : 'bg-zinc-400/10 text-zinc-500'}>granted</Chip>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[10.5px] text-zinc-500">
          A surface can be licensed and enabled for the company, yet still closed for THIS person — entitlement and permission are different layers,
          and the engine evaluates all of them on every request.
        </p>
      </Section>

      <Section title={`GOVERNED DATA PRODUCTS (${lens.products.length})`} plane="ORG" subtitle="Business objects with per-field classification — employees never see schemas, credentials or infrastructure">
        <div className="grid gap-2.5 lg:grid-cols-2">
          {lens.products.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      </Section>

      <Section
        title="THE SAME RECORD, SEVERAL PAIRS OF EYES"
        plane="ORG"
        subtitle="Pick up to three personas and compare a product field by field — the record never changes; the authority does."
        right={isAdmin ? undefined : <Chip tone="bg-amber-400/15 text-amber-300">acting as a company admin unlocks other people&apos;s lenses</Chip>}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {overview.personas.filter((p) => p.status === 'active').map((p) => {
            const on = compareIds.includes(p.id);
            return (
              <button
                key={p.id}
                onClick={() => setCompareIds((prev) => on ? prev.filter((x) => x !== p.id) : prev.length >= 3 ? prev : [...prev, p.id])}
                className={cn('rounded-full px-2.5 py-1 text-[10px] font-medium transition-colors', on ? 'bg-sky-400/20 text-sky-200' : 'bg-white/5 text-zinc-400 hover:bg-white/10')}
              >
                {p.fullName.split(' ')[0]} · {p.roleLabel.split(' ').pop()}
              </button>
            );
          })}
          <select value={compareProduct} onChange={(e) => setCompareProduct(e.target.value)} className="rounded-md border border-white/10 bg-[var(--mk-input)] px-2 py-1 text-[11px] text-zinc-200 outline-none">
            {lens.products.map((p) => <option key={p.slug} value={p.slug} className="bg-zinc-900">{p.name}</option>)}
          </select>
          <button onClick={runCompare} disabled={compareBusy || compareIds.length === 0} className="mk-accent-btn flex items-center gap-1 rounded-md px-3 py-1 text-[11px] font-medium disabled:opacity-50">
            {compareBusy ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Users className="h-3 w-3" />}
            Compare
          </button>
        </div>
        {compareError && (
          <div className="mt-2 rounded-lg border border-rose-400/25 bg-rose-400/[0.07] p-2.5 text-[11px] text-rose-200">
            {compareError} — that refusal is the architecture working: only company administrators may inspect other people&apos;s lenses.
            Switch to {overview.personas.find((p) => p.roleKey === 'company_admin')?.fullName ?? 'the company admin'} to compare freely.
          </div>
        )}
        {compareLenses.length > 0 && compareProduct_ && (
          <div className="makos-scroll mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-zinc-500">
                  <th className="px-2 py-1.5 font-medium">Field</th>
                  {compareLenses.map((l) => (
                    <th key={l.employee.id} className="px-2 py-1.5 font-medium">
                      {l.employee.fullName.split(' ')[0]} · {l.employee.roleKey.replace('_', ' ')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {fieldUnion.map((f) => (
                  <tr key={f.key} className="border-t border-white/5">
                    <td className="px-2 py-1.5 text-[11px] text-zinc-300">
                      {f.label} <Chip tone={CLASS_TONE[f.classification] ?? ''}>{f.classification}</Chip>
                    </td>
                    {compareLenses.map((l) => {
                      const pv = l.products.find((p) => p.slug === compareProduct);
                      const fv = pv?.fields.find((x) => x.key === f.key);
                      return <td key={l.employee.id} className="px-2 py-1.5">{fv ? <FieldValue f={fv} /> : <span className="text-[10px] text-zinc-600">n/a</span>}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {(lens.capability.canGovern || lens.employee.roleKey === 'dept_manager') && (
        <Section title="PUBLISH A GOVERNED DATA PRODUCT" plane="ORG" subtitle="The data-steward power: wrap a business concept in classification and publish it to the organisation (policy-gated action)">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input value={pub.name} onChange={(e) => setPub({ ...pub, name: e.target.value })} placeholder="Product name (e.g. Logistics Rates)"
              className="rounded-md border border-white/10 bg-[var(--mk-input)] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400/40" />
            <select value={pub.deptSlug} onChange={(e) => setPub({ ...pub, deptSlug: e.target.value })} className="rounded-md border border-white/10 bg-[var(--mk-input)] px-2 py-1.5 text-xs text-zinc-200 outline-none">
              <option value="" className="bg-zinc-900">Owning department…</option>
              {(tree?.departments ?? []).map((d) => <option key={d.id} value={d.slug} className="bg-zinc-900">{d.name}</option>)}
            </select>
            <select value={pub.classification} onChange={(e) => setPub({ ...pub, classification: e.target.value })} className="rounded-md border border-white/10 bg-[var(--mk-input)] px-2 py-1.5 text-xs text-zinc-200 outline-none">
              {['internal', 'confidential', 'restricted'].map((c) => <option key={c} value={c} className="bg-zinc-900">{c}</option>)}
            </select>
            <button onClick={publish} disabled={pubBusy || !pub.name.trim()} className="mk-accent-btn flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium disabled:opacity-50">
              {pubBusy ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
              Publish
            </button>
            <input value={pub.description} onChange={(e) => setPub({ ...pub, description: e.target.value })} placeholder="What this product means (one line)"
              className="rounded-md border border-white/10 bg-[var(--mk-input)] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400/40 sm:col-span-2 lg:col-span-3" />
            <input value={pub.sourceRef} onChange={(e) => setPub({ ...pub, sourceRef: e.target.value })} placeholder="Source substrate (admin-only lineage)"
              className="rounded-md border border-white/10 bg-[var(--mk-input)] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-400/40 sm:col-span-2 lg:col-span-3" />
          </div>
        </Section>
      )}
    </div>
  );
}
