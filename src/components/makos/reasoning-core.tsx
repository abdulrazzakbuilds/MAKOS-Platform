'use client';

/**
 * reasoning-core.tsx — the MAKOS Decision & Reasoning Core surface (v0.18).
 *
 * The base architecture of MAKOS operations: the KEV decision model at the
 * center — every answer the system gives is formed, verified and logged
 * here. One product surface, the way the desk reads:
 *   Console    — run the deterministic audit end-to-end, watch steps verify
 *   Knowledge  — typed facts, truth status, contradictions, evidence refs
 *   Rules      — the expert system: rule set, regression bench, evaluation
 *   Decisions  — the KEV decision provider chain (model-optional)
 *   Trace      — the append-only, hash-chained decision ledger
 *   Capabilities — typed capability registry with risk + autonomy
 */

import * as React from 'react';
import {
  Activity,
  BadgeCheck,
  Ban,
  BookOpenCheck,
  Boxes,
  BrainCircuit,
  CheckCircle2,
  ChevronRight,
  Cpu,
  FileCheck2,
  FlaskConical,
  Gauge,
  GitBranch,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  Scale,
  ScrollText,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import type {
  MdrcCapabilityView,
  MdrcFactView,
  MdrcHealthView,
  MdrcRuleView,
  MdrcRunResultView,
  MdrcTaskDetailView,
  MdrcTaskListItemView,
} from '@/lib/makos-client';

/* ── shared chip + card language (matches the deck) ───────────────── */

const TRUTH_COLOR: Record<string, string> = {
  ASSERTED: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  DERIVED: 'text-sky-300 border-sky-400/30 bg-sky-400/10',
  CONFLICT: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
  SUPERSEDED: 'text-zinc-400 border-zinc-500/30 bg-zinc-500/10',
  RETRACTED: 'text-rose-300 border-rose-400/30 bg-rose-400/10',
};

const STATUS_COLOR: Record<string, string> = {
  SUCCEEDED: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  PASS: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  RUNNING: 'text-sky-300 border-sky-400/30 bg-sky-400/10',
  PLANNED: 'text-sky-300 border-sky-400/30 bg-sky-400/10',
  DRAFT: 'text-zinc-400 border-zinc-500/30 bg-zinc-500/10',
  BLOCKED: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
  INTERRUPTED: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
  FAILED: 'text-rose-300 border-rose-400/30 bg-rose-400/10',
  CANCELLED: 'text-zinc-400 border-zinc-500/30 bg-zinc-500/10',
  PENDING: 'text-zinc-400 border-zinc-500/30 bg-zinc-500/10',
  INSUFFICIENT_EVIDENCE: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
  ACCEPTED: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  PROVIDER_UNAVAILABLE: 'text-zinc-400 border-zinc-500/30 bg-zinc-500/10',
  NEEDS_HUMAN: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
};

const LAYER_COLOR: Record<string, string> = {
  intake: '#2dd4bf',
  knowledge: '#10b981',
  expert: '#a78bfa',
  reasoner: '#c084fc',
  planner: '#f59e0b',
  policy: '#f43f5e',
  capability: '#38bdf8',
  execution: '#22d3ee',
  verification: '#4ade80',
  recovery: '#fb923c',
  decision: '#facc15',
  memory: '#94a3b8',
};

function Chip({ tone, children }: { tone?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide',
        tone ?? 'text-zinc-300 border-zinc-500/30 bg-zinc-500/10',
      )}
    >
      {children}
    </span>
  );
}

function Stat({ label, value, hint, icon: Icon, accent }: { label: string; value: React.ReactNode; hint?: string; icon: React.ElementType; accent: string }) {
  return (
    <div className="mk-surface flex items-center gap-3 rounded-xl border border-white/5 px-3.5 py-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg" style={{ background: `${accent}1a`, color: accent }}>
        <Icon className="h-4.5 w-4.5" size={18} />
      </div>
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{label}</div>
        <div className="truncate text-[15px] font-semibold text-zinc-100">{value}</div>
        {hint && <div className="truncate text-[10px] text-zinc-500">{hint}</div>}
      </div>
    </div>
  );
}

const TABS = [
  { id: 'console', label: 'Console', icon: Gauge },
  { id: 'knowledge', label: 'Knowledge', icon: BookOpenCheck },
  { id: 'rules', label: 'Rules', icon: BrainCircuit },
  { id: 'decisions', label: 'Decisions', icon: Scale },
  { id: 'trace', label: 'Trace', icon: ScrollText },
  { id: 'capabilities', label: 'Capabilities', icon: Boxes },
] as const;
type TabId = (typeof TABS)[number]['id'];

/* ── the surface ──────────────────────────────────────────────────── */

export function ReasoningCoreView() {
  const [tab, setTab] = React.useState<TabId>('console');
  const [health, setHealth] = React.useState<MdrcHealthView | null>(null);
  const [booting, setBooting] = React.useState(false);
  const [loadedHealth, setLoadedHealth] = React.useState(false);

  const loadHealth = React.useCallback(() => {
    makos
      .mdrcHealth()
      .then((d) => setHealth(d))
      .catch(() => setHealth(null))
      .finally(() => setLoadedHealth(true));
  }, []);

  React.useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  const runBootstrap = async () => {
    setBooting(true);
    try {
      const r = await makos.mdrcBootstrap(false);
      toast.success('Reasoning Core armed', {
        description: `Domain ${r.domain.key} v${r.domain.version} · ${r.facts} facts · ${r.rules} rules · bench ${r.bench.passed ? 'passed' : 'failed'}`,
      });
      loadHealth();
    } catch (err) {
      toast.error('Bootstrap failed', { description: err instanceof Error ? err.message : 'unknown error' });
    } finally {
      setBooting(false);
    }
  };

  const domainReady = (health?.domains ?? []).some((d) => d.status === 'active');

  return (
    <div className="space-y-4">
      {/* surface header */}
      <div className="mk-surface relative overflow-hidden rounded-2xl">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px"
          style={{ background: 'linear-gradient(to right, #a78bfa66, #a78bfa18 60%, transparent)' }}
        />
        <div className="flex flex-wrap items-center gap-4 px-5 pb-4 pt-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-400/10 text-violet-300">
            <BrainCircuit size={22} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[17px] font-semibold tracking-tight text-zinc-100">Reasoning Core</h1>
            <p className="text-[12px] text-zinc-500">
              The Decision &amp; Reasoning Core (MDRC) — the base architecture of MAKOS operations,
              running the <span className="font-semibold text-violet-300">KEV decision model</span>:
              knowledge, rules, verified decisions and a decision ledger.
              {health && (
                <>
                  {' '}Knowledge snapshot <span className="text-zinc-300">{health.domains[0]?.knowledgeVersion ?? '—'}</span>
                  {' '}· decision core{' '}
                  <span className={health.decisionProvider.available ? 'text-emerald-300' : 'text-zinc-400'}>
                    {health.decisionProvider.available ? 'KEV model online' : 'KEV deterministic core'}
                  </span>.
                </>
              )}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden items-center gap-1.5 rounded-full border border-violet-400/30 bg-violet-400/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-violet-300 sm:inline-flex">
              <BrainCircuit className="h-3 w-3" />
              KEV decision model — the center of every answer
            </span>
            {loadedHealth && !domainReady && (
              <button
                onClick={runBootstrap}
                disabled={booting}
                className="mk-accent-btn inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px] font-semibold"
              >
                {booting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Arm the Core
              </button>
            )}
            <button
              onClick={loadHealth}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
        </div>
        {/* tab rail */}
        <div className="flex flex-wrap gap-1 border-t border-white/5 px-4 pb-3 pt-2.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors',
                tab === t.id
                  ? 'bg-violet-400/15 text-violet-300 dark:text-violet-200'
                  : 'text-zinc-500 hover:bg-white/5 hover:text-zinc-300',
              )}
            >
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {!loadedHealth ? (
        <div className="flex items-center justify-center py-20 text-zinc-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reaching the core…
        </div>
      ) : !domainReady ? (
        <EmptyCore onArm={runBootstrap} booting={booting} />
      ) : (
        <>
          {tab === 'console' && <ConsoleTab health={health} onTaskActivity={loadHealth} />}
          {tab === 'knowledge' && <KnowledgeTab />}
          {tab === 'rules' && <RulesTab />}
          {tab === 'decisions' && <DecisionsTab />}
          {tab === 'trace' && <TraceTab />}
          {tab === 'capabilities' && <CapabilitiesTab />}
        </>
      )}
    </div>
  );
}

/* ── empty state ──────────────────────────────────────────────────── */

function EmptyCore({ onArm, booting }: { onArm: () => void; booting: boolean }) {
  return (
    <div className="mk-surface rounded-2xl px-6 py-16 text-center">
      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-400/10 text-violet-300">
        <BrainCircuit size={28} />
      </div>
      <h2 className="text-[15px] font-semibold text-zinc-100">The Core is not armed yet</h2>
      <p className="mx-auto mt-2 max-w-md text-[12px] leading-relaxed text-zinc-500">
        Arm it to load the procurement compliance domain — a typed ontology, evidence-backed facts,
        a bench-gated rule set, an audit method and the internal capability registry. Everything
        runs deterministically on this machine.
      </p>
      <button
        onClick={onArm}
        disabled={booting}
        className="mk-accent-btn mt-5 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-[12.5px] font-semibold"
      >
        {booting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
        {booting ? 'Arming — compiling rules, running the bench…' : 'Arm the Core'}
      </button>
    </div>
  );
}

/* ── Console: run the deterministic audit ─────────────────────────── */

function ConsoleTab({ health, onTaskActivity }: { health: MdrcHealthView | null; onTaskActivity: () => void }) {
  const [period, setPeriod] = React.useState(() => new Date().toISOString().slice(0, 7));
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<MdrcRunResultView | null>(null);
  const [tasks, setTasks] = React.useState<MdrcTaskListItemView[]>([]);
  const [selectedTask, setSelectedTask] = React.useState<MdrcTaskDetailView | null>(null);
  const [reportHtml, setReportHtml] = React.useState<string | null>(null);

  const loadTasks = React.useCallback(() => {
    makos.mdrcListTasks().then(setTasks).catch(() => undefined);
  }, []);
  React.useEffect(loadTasks, [loadTasks]);

  const openTask = React.useCallback((id: string) => {
    makos
      .mdrcTaskDetail(id)
      .then(setSelectedTask)
      .catch(() => undefined);
  }, []);

  const runAudit = async () => {
    setRunning(true);
    setResult(null);
    setSelectedTask(null);
    try {
      const r = await makos.mdrcCreateTask({
        title: `Vendor invoice compliance audit — ${period}`,
        domainKey: 'procurement',
        goalPredicate: 'audit.completed',
        goalArgs: { period },
        run: true,
      });
      setResult(r);
      loadTasks();
      onTaskActivity();
      if (r.task?.id) {
        const detail = await makos.mdrcTaskDetail(r.task.id);
        setSelectedTask(detail);
        // fetch report content from the artifact gallery
        try {
          const arts = await makos.artifacts();
          const mdrcArts = arts.filter((a) => a.plane === 'mdrc' && a.format === 'html');
          const compileOut = r.execution?.outputs?.compile_report as { artifactId?: string } | undefined;
          const found = mdrcArts.find((a) => a.id === compileOut?.artifactId) ?? mdrcArts[0];
          if (found) setReportHtml(found.content);
        } catch {
          /* preview optional */
        }
      }
      if (r.task?.status === 'SUCCEEDED') {
        toast.success('Audit complete — verified deterministically', {
          description: `${r.execution?.stepsDone ?? 0} steps executed and independently verified.`,
        });
      } else {
        toast.warning(`Audit ended: ${r.task?.status}`, { description: r.execution?.lastError ?? undefined });
      }
    } catch (err) {
      toast.error('Audit run failed', { description: err instanceof Error ? err.message : 'unknown error' });
    } finally {
      setRunning(false);
    }
  };

  const c = health?.counts ?? {};
  return (
    <div className="space-y-4">
      {/* stats row */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Domain" value={health?.domains[0]?.key ?? '—'} hint={health?.domains[0]?.knowledgeVersion} icon={BookOpenCheck} accent="#10b981" />
        <Stat label="Typed facts" value={c.facts ?? '—'} hint={`${c.evidence ?? 0} evidence records`} icon={Link2} accent="#2dd4bf" />
        <Stat label="Active rules" value={c.activeRules ?? '—'} hint="bench-gated versions" icon={BrainCircuit} accent="#a78bfa" />
        <Stat label="Capabilities" value={c.capabilities ?? '—'} hint="typed contracts" icon={Boxes} accent="#38bdf8" />
        <Stat label="Tasks" value={c.tasks ?? '—'} hint={`${c.executions ?? 0} executions`} icon={Activity} accent="#f59e0b" />
        <Stat label="Trace events" value={c.traces ?? '—'} hint="hash-chained ledger" icon={ScrollText} accent="#94a3b8" />
      </div>

      {/* audit runner */}
      <div className="mk-surface rounded-2xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3.5">
          <ShieldCheck className="h-4 w-4 text-emerald-300" />
          <div>
            <h2 className="text-[13px] font-semibold text-zinc-100">Deterministic Audit Runner</h2>
            <p className="text-[11px] text-zinc-500">
              Goal → compiled plan → governed execution → independent verification. Zero model calls on the compliance path.
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <input
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              placeholder="YYYY-MM"
              className="w-28 rounded-lg border border-white/10 bg-black/20 px-3 py-1.5 font-mono text-[12px] text-zinc-200 outline-none focus:border-violet-400/40"
            />
            <button
              onClick={runAudit}
              disabled={running}
              className="mk-accent-btn inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold"
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              {running ? 'Running the pipeline…' : 'Run audit'}
            </button>
          </div>
        </div>

        {running && <RunnerProgress />}

        {result && (
          <div className="space-y-4 p-5">
            {/* verdict summary */}
            <RunSummary result={result} />
            {/* steps */}
            {selectedTask && (
              <div>
                <div className="mb-2 text-[10px] uppercase tracking-[0.14em] text-zinc-500">Plan execution — {selectedTask.execution?.status ?? '—'}</div>
                <div className="space-y-1.5">
                  {(selectedTask.steps ?? []).map((s) => (
                    <div key={s.id} className="flex items-center gap-3 rounded-lg border border-white/5 bg-black/20 px-3 py-2">
                      {s.status === 'SUCCEEDED' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : s.status === 'FAILED' ? (
                        <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                      ) : (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                      )}
                      <span className="font-mono text-[11.5px] text-zinc-300">{s.nodeKey}</span>
                      <span className="text-[11px] text-zinc-500">{s.capability}</span>
                      <span className="ml-auto flex items-center gap-1.5">
                        {s.verified === 'PASS' && <Chip tone={STATUS_COLOR.PASS}><FileCheck2 className="h-2.5 w-2.5" /> verified</Chip>}
                        {s.attempt > 1 && <Chip>attempt {s.attempt}</Chip>}
                        <Chip tone={STATUS_COLOR[s.status] ?? undefined}>{s.status}</Chip>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* task-level verification */}
            {result.verification && (
              <div>
                <div className="mb-2 text-[10px] uppercase tracking-[0.14em] text-zinc-500">Independent verification</div>
                <div className="grid gap-1.5 md:grid-cols-2">
                  {result.verification.results.map((r) => (
                    <div key={r.requirement} className="flex items-center gap-2 rounded-lg border border-white/5 bg-black/20 px-3 py-2">
                      {r.met ? <BadgeCheck className="h-3.5 w-3.5 text-emerald-400" /> : <TriangleAlert className="h-3.5 w-3.5 text-amber-400" />}
                      <span className="font-mono text-[11px] text-zinc-300">{r.requirement}</span>
                      <Chip tone={r.met ? STATUS_COLOR.PASS : STATUS_COLOR.FAILED} >{r.met ? 'MET' : 'NOT MET'}</Chip>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* report preview */}
            {reportHtml && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">Formal report (white paper)</span>
                  <button
                    onClick={() => {
                      const w = window.open('', '_blank');
                      if (w) {
                        w.document.write(reportHtml);
                        w.document.close();
                      }
                    }}
                    className="text-[11px] text-violet-300 hover:text-violet-200"
                  >
                    Open full report ↗
                  </button>
                </div>
                <div className="overflow-hidden rounded-xl border border-white/10">
                  <iframe title="audit report" srcDoc={reportHtml} className="h-[420px] w-full bg-white" sandbox="" />
                </div>
              </div>
            )}
            {result.memoryProposals.length > 0 && (
              <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                <Link2 className="h-3 w-3" /> A memory proposal was created from the verified conclusion — it waits for approval, never auto-learned.
              </p>
            )}
          </div>
        )}
      </div>

      {/* recent tasks */}
      <div className="mk-surface rounded-2xl">
        <div className="border-b border-white/5 px-5 py-3.5">
          <h2 className="text-[13px] font-semibold text-zinc-100">Task ledger</h2>
          <p className="text-[11px] text-zinc-500">Every task with its state, resume points and governance.</p>
        </div>
        {tasks.length === 0 ? (
          <p className="px-5 py-6 text-[12px] text-zinc-500">No tasks yet — run the audit above.</p>
        ) : (
          <div className="divide-y divide-white/5">
            {tasks.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 hover:bg-white/[0.02]">
                <button onClick={() => openTask(t.id)} className="min-w-0 flex-1 text-left">
                  <div className="truncate text-[12.5px] font-medium text-zinc-200">{t.title}</div>
                  <div className="truncate font-mono text-[10.5px] text-zinc-500">
                    {t.goalPredicate} · {Object.values(t.goalArgs).join(', ') || '—'}
                  </div>
                </button>
                <Chip tone={STATUS_COLOR[t.status] ?? undefined}>{t.status}</Chip>
                {t.status === 'BLOCKED' && (
                  <button
                    onClick={async () => {
                      try {
                        const r = await makos.mdrcResumeTask(t.id);
                        openTask(t.id);
                        loadTasks();
                        toast[r.task.status === 'SUCCEEDED' ? 'success' : 'warning'](`Resumed: ${r.task.status}`);
                      } catch (err) {
                        toast.error('Resume failed', { description: err instanceof Error ? err.message : undefined });
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[11px] text-amber-300 hover:bg-white/5"
                  >
                    <RefreshCw className="h-3 w-3" /> Resume
                  </button>
                )}
                {(t.status === 'RUNNING' || t.status === 'BLOCKED') && (
                  <button
                    onClick={async () => {
                      await makos.mdrcCancelTask(t.id).catch(() => undefined);
                      loadTasks();
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[11px] text-zinc-400 hover:bg-white/5"
                  >
                    <Ban className="h-3 w-3" /> Cancel
                  </button>
                )}
                <span className="hidden font-mono text-[10px] text-zinc-600 md:inline">{t.id}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function RunnerProgress() {
  const stages = ['Intake & goal compile', 'Knowledge snapshot', 'Forward chaining', 'Plan validation', 'Policy gate', 'Capability execution', 'Independent verification'];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 px-5 py-3">
      {stages.map((s, i) => (
        <span key={s} className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Loader2 className="h-3 w-3 animate-spin text-violet-400" style={{ animationDelay: `${i * 120}ms` }} />
          {s}
        </span>
      ))}
    </div>
  );
}

function RunSummary({ result }: { result: MdrcRunResultView }) {
  const outputs = result.execution?.outputs ?? {};
  const compile = Object.values(outputs).find(
    (o) => o && typeof o === 'object' && 'violations' in (o as object),
  ) as { passed?: number; violations?: number; insufficient?: number; totalAmountMinor?: string } | undefined;
  const evaluate = Object.values(outputs).find(
    (o) => o && typeof o === 'object' && 'verdicts' in (o as object),
  ) as { verdicts?: Array<{ invoice: string; status: string; checks: Record<string, string> }> } | undefined;
  const verdicts = evaluate?.verdicts ?? [];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <SummaryCard label="Invoices audited" value={verdicts.length} tone="text-zinc-100" />
        <SummaryCard label="Compliant" value={compile?.passed ?? '—'} tone="text-emerald-300" />
        <SummaryCard label="Violations" value={compile?.violations ?? '—'} tone="text-rose-300" />
        <SummaryCard label="Insufficient evidence" value={compile?.insufficient ?? '—'} tone="text-amber-300" />
      </div>
      {verdicts.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-white/5">
          <table className="w-full text-left text-[11.5px]">
            <thead>
              <tr className="border-b border-white/5 bg-white/[0.02] text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="px-3 py-2 font-medium">Invoice</th>
                <th className="px-3 py-2 font-medium">Amount check</th>
                <th className="px-3 py-2 font-medium">Supplier</th>
                <th className="px-3 py-2 font-medium">Receipt</th>
                <th className="px-3 py-2 text-right font-medium">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {verdicts.map((v) => (
                <tr key={v.invoice} className="border-b border-white/5 last:border-0">
                  <td className="px-3 py-1.5 font-mono text-zinc-300">{v.invoice}</td>
                  <td className="px-3 py-1.5 text-zinc-400">{short(v.checks, 'amount_check')}</td>
                  <td className="px-3 py-1.5 text-zinc-400">{short(v.checks, 'supplier_check')}</td>
                  <td className="px-3 py-1.5 text-zinc-400">{short(v.checks, 'receipt_check')}</td>
                  <td className="px-3 py-1.5 text-right">
                    <Chip tone={STATUS_COLOR[v.status] ?? undefined}>{v.status}</Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function short(checks: Record<string, string>, key: string): string {
  const v = Object.entries(checks).find(([k]) => k.endsWith(key))?.[1];
  if (!v) return '—';
  return v === 'PASS' ? 'PASS' : v === 'FAIL' ? 'FAIL' : v === 'INSUFFICIENT_EVIDENCE' ? 'NO PROOF' : v;
}

function SummaryCard({ label, value, tone }: { label: string; value: React.ReactNode; tone: string }) {
  return (
    <div className="rounded-xl border border-white/5 bg-black/20 px-3.5 py-2.5">
      <div className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{label}</div>
      <div className={cn('text-[20px] font-semibold', tone)}>{value}</div>
    </div>
  );
}

/* ── Knowledge tab ───────────────────────────────────────────────── */

function KnowledgeTab() {
  const [facts, setFacts] = React.useState<MdrcFactView[]>([]);
  const [predicate, setPredicate] = React.useState('');
  const [subject, setSubject] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [conflicts, setConflicts] = React.useState<Array<{ predicate: string; subject: string; claims: MdrcFactView[] }>>([]);

  const load = React.useCallback(() => {
    setLoading(true);
    makos
      .mdrcQueryFacts({ predicate: predicate || undefined, subject: subject || undefined })
      .then((d) => setFacts(d.facts))
      .catch(() => setFacts([]))
      .finally(() => setLoading(false));
    makos.mdrcContradictions().then(setConflicts).catch(() => setConflicts([]));
  }, [predicate, subject]);

  React.useEffect(load, [load]);

  const predicates = [...new Set(facts.map((f) => f.predicate))].sort();

  return (
    <div className="space-y-4">
      <div className="mk-surface rounded-2xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3.5">
          <BookOpenCheck className="h-4 w-4 text-emerald-300" />
          <div>
            <h2 className="text-[13px] font-semibold text-zinc-100">Knowledge explorer</h2>
            <p className="text-[11px] text-zinc-500">Typed facts with truth status, evidence references and temporal validity. Unknown is never false.</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="subject contains…"
              className="w-40 rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5 font-mono text-[11px] text-zinc-200 outline-none focus:border-emerald-400/40"
            />
            <select
              value={predicate}
              onChange={(e) => setPredicate(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5 text-[11px] text-zinc-200 outline-none"
            >
              <option value="">all predicates</option>
              {predicates.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <button onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-400 hover:text-zinc-200">
              {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Query
            </button>
          </div>
        </div>
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-left text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-[var(--mk-panel)]">
              <tr className="border-b border-white/5 text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2 font-medium">Subject</th>
                <th className="px-3 py-2 font-medium">Predicate</th>
                <th className="px-3 py-2 font-medium">Value</th>
                <th className="px-3 py-2 font-medium">Truth</th>
                <th className="px-3 py-2 font-medium">Provenance</th>
              </tr>
            </thead>
            <tbody>
              {facts.map((f) => (
                <tr key={f.id} className="border-b border-white/5 hover:bg-white/[0.02]">
                  <td className="max-w-[220px] truncate px-4 py-1.5 font-mono text-zinc-400" title={f.subject}>
                    {f.subject.split('/').pop()}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-zinc-300">{f.predicate}</td>
                  <td className="max-w-[200px] truncate px-3 py-1.5 text-zinc-200">{f.object.value}</td>
                  <td className="px-3 py-1.5"><Chip tone={TRUTH_COLOR[f.truthStatus]}>{f.truthStatus}</Chip></td>
                  <td className="px-3 py-1.5 text-[10.5px] text-zinc-500">
                    {f.derivedByRule ? (
                      <span className="font-mono">{f.derivedByRule}</span>
                    ) : (
                      <span>{f.sourceType}{f.evidenceRefs.length > 0 ? ` · ${f.evidenceRefs.length} evidence` : ''}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div className="mk-surface rounded-2xl">
          <div className="border-b border-white/5 px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-zinc-100">
              <TriangleAlert className="h-4 w-4 text-amber-300" /> Contradictions — preserved, awaiting resolution
            </h2>
          </div>
          <div className="divide-y divide-white/5">
            {conflicts.map((c) => (
              <div key={`${c.subject}|${c.predicate}`} className="px-5 py-3">
                <div className="mb-2 font-mono text-[11px] text-zinc-400">
                  {c.subject.split('/').pop()} · {c.predicate}
                </div>
                <div className="flex flex-wrap gap-2">
                  {c.claims.map((claim) => (
                    <button
                      key={claim.id}
                      onClick={async () => {
                        try {
                          await makos.mdrcResolveContradiction(claim.id);
                          toast.success('Contradiction resolved — other claims superseded, not deleted');
                          load();
                        } catch (err) {
                          toast.error('Resolution failed', { description: err instanceof Error ? err.message : undefined });
                        }
                      }}
                      className="group flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-1.5 hover:border-amber-400/50"
                      title="Keep this claim (operator decision)"
                    >
                      <span className="font-mono text-[12px] text-zinc-200">{claim.object.value}</span>
                      <span className="text-[10px] text-zinc-500">{claim.sourceType}</span>
                      <ChevronRight className="h-3 w-3 text-amber-300/50 group-hover:text-amber-300" />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Rules tab ────────────────────────────────────────────────────── */

function RulesTab() {
  const [rules, setRules] = React.useState<MdrcRuleView[]>([]);
  const [benching, setBenching] = React.useState(false);
  const [bench, setBench] = React.useState<Awaited<ReturnType<typeof makos.mdrcRunBench>> | null>(null);
  const [evaluating, setEvaluating] = React.useState(false);
  const [chain, setChain] = React.useState<Awaited<ReturnType<typeof makos.mdrcEvaluateRules>> | null>(null);

  React.useEffect(() => {
    makos.mdrcListRules().then(setRules).catch(() => undefined);
  }, []);

  const runBench = async () => {
    setBenching(true);
    try {
      const r = await makos.mdrcRunBench();
      setBench(r);
      toast[r.passed ? 'success' : 'error'](
        r.passed ? 'Regression bench passed' : 'Regression bench failed',
        { description: `${r.results.filter((x) => x.passed).length}/${r.results.length} fixtures green` },
      );
    } catch (err) {
      toast.error('Bench failed', { description: err instanceof Error ? err.message : undefined });
    } finally {
      setBenching(false);
    }
  };

  const evaluate = async () => {
    setEvaluating(true);
    try {
      const r = await makos.mdrcEvaluateRules();
      setChain(r);
      toast.success('Forward chain complete', { description: `${r.firedRules} rules fired · ${r.gaps.length} gaps recorded` });
    } catch (err) {
      toast.error('Evaluation failed', { description: err instanceof Error ? err.message : undefined });
    } finally {
      setEvaluating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="mk-surface rounded-2xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3.5">
          <BrainCircuit className="h-4 w-4 text-violet-300" />
          <div>
            <h2 className="text-[13px] font-semibold text-zinc-100">Expert system</h2>
            <p className="text-[11px] text-zinc-500">Declarative, typed, versioned rules. Compiled to a restricted AST — no arbitrary code can ever run from a rule.</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={runBench} disabled={benching} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/5">
              {benching ? <Loader2 className="h-3 w-3 animate-spin" /> : <FlaskConical className="h-3 w-3" />} Run test bench
            </button>
            <button onClick={evaluate} disabled={evaluating} className="mk-accent-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold">
              {evaluating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} Evaluate forward chain
            </button>
          </div>
        </div>

        {bench && (
          <div className="flex flex-wrap gap-2 px-5 py-3">
            {bench.results.map((r) => (
              <span
                key={r.fixture}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px]',
                  r.passed ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' : 'border-rose-400/30 bg-rose-400/10 text-rose-300',
                )}
              >
                {r.passed ? <CheckCircle2 className="h-3 w-3" /> : <TriangleAlert className="h-3 w-3" />}
                {r.fixture} · {r.firedRules} rules fired
              </span>
            ))}
          </div>
        )}
        {chain && (
          <div className="flex flex-wrap items-center gap-3 border-t border-white/5 px-5 py-3 text-[11.5px]">
            <span className="inline-flex items-center gap-1.5 text-emerald-300"><Activity className="h-3 w-3" /> {chain.firedRules} rules fired</span>
            <span className="inline-flex items-center gap-1.5 text-sky-300"><GitBranch className="h-3 w-3" /> {chain.derivedFactIds.length} derivations</span>
            <span className="inline-flex items-center gap-1.5 text-amber-300"><TriangleAlert className="h-3 w-3" /> {chain.gaps.length} evidence gaps</span>
            <span className="font-mono text-[10px] text-zinc-500">snapshot {chain.knowledgeVersion} · {chain.durationMs}ms · {chain.passes} passes</span>
          </div>
        )}

        <div className="divide-y divide-white/5">
          {rules.map((r) => (
            <details key={`${r.id}@${r.version}`} className="group">
              <summary className="flex cursor-pointer flex-wrap items-center gap-3 px-5 py-2.5 hover:bg-white/[0.02]">
                <span className="font-mono text-[11.5px] text-violet-300">{r.id.replace('rule:procurement.', '')}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-300">{r.name}</span>
                <Chip>p{r.priority}</Chip>
                <Chip>v{r.version}</Chip>
              </summary>
              <div className="space-y-2 px-5 pb-4 pt-1">
                {r.explanation && <p className="text-[12px] italic text-zinc-400">{r.explanation}</p>}
                <div className="grid gap-2 md:grid-cols-2">
                  <div className="rounded-lg border border-white/5 bg-black/20 p-3">
                    <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">WHEN</div>
                    <ConditionsPreview node={r.when?.group ?? r.when} />
                  </div>
                  <div className="rounded-lg border border-white/5 bg-black/20 p-3">
                    <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-500">ROLES</div>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(r.when?.roles ?? {}).map(([role, cls]) => (
                        <Chip key={role} tone="text-sky-300 border-sky-400/30 bg-sky-400/10">{role} : {cls}</Chip>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}

function ConditionsPreview({ node }: { node: unknown }) {
  const rec = (n: unknown, depth = 0): React.ReactNode => {
    if (!n || typeof n !== 'object') return null;
    const obj = n as Record<string, unknown>;
    if ('all' in obj || 'any' in obj) {
      const isAll = 'all' in obj;
      return (
        <div key={depth} style={{ marginLeft: depth * 8 }}>
          {obj.all ? 'ALL of:' : 'ANY of:'}
          <div className="ml-2 border-l border-white/10 pl-2">
            {((obj.all ?? obj.any) as unknown[]).map((c, i) => (
              <div key={i}>{rec(c, depth + 1)}</div>
            ))}
          </div>
        </div>
      );
    }
    const fact = String(obj.fact ?? '?');
    const op = String(obj.operator ?? '');
    const val = obj.value !== undefined ? JSON.stringify(obj.value) : obj.valueFrom ? `↔ ${obj.valueFrom}` : '';
    return (
      <div key={depth} className="font-mono text-[10.5px] leading-relaxed text-zinc-400">
        {fact} <span className="text-violet-300">{op}</span> <span className="text-zinc-300">{val}</span>
      </div>
    );
  };
  return <div className="space-y-0.5">{rec(node)}</div>;
}

/* ── Decisions tab ────────────────────────────────────────────────── */

function DecisionsTab() {
  const [question, setQuestion] = React.useState('Which resource should run the external vendor research?');
  const [candidates, setCandidates] = React.useState<Array<{ id: string; label: string; attributes?: Record<string, string> }>>([
    { id: 'cap:knowledge.grounded_query', label: 'Grounded knowledge query (internal)', attributes: { local: 'true', risk: 'READ_ONLY' } },
    { id: 'cap:agent.delegate_task', label: 'Delegate to research employee', attributes: { local: 'false', risk: 'REVERSIBLE_EXTERNAL_WRITE' } },
  ]);
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<Awaited<ReturnType<typeof makos.mdrcDecide>> | null>(null);

  const run = async () => {
    setRunning(true);
    try {
      const r = await makos.mdrcDecide({ question, candidates });
      setResult(r);
      toast[r.status === 'ACCEPTED' ? 'success' : 'default'](`Decision: ${r.status}`, {
        description: r.selected ? `Selected ${r.selected}` : 'No selection — escalated honestly',
      });
    } catch (err) {
      toast.error('Decision failed', { description: err instanceof Error ? err.message : undefined });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="mk-surface rounded-2xl">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3.5">
        <Scale className="h-4 w-4 text-amber-300" />
        <div>
          <h2 className="text-[13px] font-semibold text-zinc-100">Decision provider</h2>
          <p className="text-[11px] text-zinc-500">
            A learned model may only rank pre-filtered candidates — it can never authorize. Without a local model the deterministic tie-break policy decides.
          </p>
        </div>
      </div>
      <div className="space-y-3 p-5">
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={2}
          className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-[12px] text-zinc-200 outline-none focus:border-amber-400/40"
        />
        <div className="flex flex-wrap gap-2">
          {candidates.map((c, i) => (
            <span key={c.id} className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-1.5 text-[11.5px] text-zinc-300">
              {c.label}
              <button
                onClick={() => setCandidates(candidates.filter((_, j) => j !== i))}
                className="text-zinc-500 hover:text-rose-300"
                title="remove"
              >
                <Ban className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            onClick={() => {
              const id = prompt('Candidate id?');
              if (id) setCandidates([...candidates, { id, label: id }]);
            }}
            className="rounded-lg border border-dashed border-white/15 px-3 py-1.5 text-[11.5px] text-zinc-500 hover:text-zinc-300"
          >
            + candidate
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={run} disabled={running} className="mk-accent-btn inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Decide
          </button>
        </div>
        {result && (
          <div className="rounded-xl border border-white/5 bg-black/20 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={STATUS_COLOR[result.status] ?? undefined}>{result.status}</Chip>
              <Chip>provider: {result.providerId}</Chip>
              {result.selected && (
                <span className="font-mono text-[11.5px] text-emerald-300">→ {result.selected}</span>
              )}
            </div>
            {Object.keys(result.probabilities ?? {}).length > 0 && (
              <div className="mt-3 space-y-1.5">
                {Object.entries(result.probabilities).map(([k, p]) => (
                  <div key={k} className="flex items-center gap-2">
                    <span className="w-44 truncate font-mono text-[10.5px] text-zinc-400">{k}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                      <div className="h-full rounded-full bg-amber-400/70" style={{ width: `${Math.round(p * 100)}%` }} />
                    </div>
                    <span className="w-10 text-right text-[10.5px] text-zinc-400">{(p * 100).toFixed(0)}%</span>
                  </div>
                ))}
              </div>
            )}
            {result.detail?.note ? <p className="mt-2 text-[11px] text-zinc-500">{String(result.detail.note)}</p> : null}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Trace tab ────────────────────────────────────────────────────── */

function TraceTab() {
  const [tasks, setTasks] = React.useState<MdrcTaskListItemView[]>([]);
  const [taskId, setTaskId] = React.useState('');
  const [detail, setDetail] = React.useState<MdrcTaskDetailView | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    makos.mdrcListTasks().then((t) => {
      setTasks(t);
      if (t[0]) setTaskId(t[0].id);
    }).catch(() => undefined);
  }, []);

  React.useEffect(() => {
    if (!taskId) return;
    setLoading(true);
    makos
      .mdrcTaskDetail(taskId)
      .then(setDetail)
      .catch(() => setDetail(null))
      .finally(() => setLoading(false));
  }, [taskId]);

  return (
    <div className="mk-surface rounded-2xl">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3.5">
        <ScrollText className="h-4 w-4 text-sky-300" />
        <div>
          <h2 className="text-[13px] font-semibold text-zinc-100">Decision trace</h2>
          <p className="text-[11px] text-zinc-500">Every step from intake to verification, hash-chained and append-only.</p>
        </div>
        <select
          value={taskId}
          onChange={(e) => setTaskId(e.target.value)}
          className="ml-auto max-w-xs rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5 text-[11px] text-zinc-200 outline-none"
        >
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>{t.title}</option>
          ))}
        </select>
      </div>
      {loading ? (
        <div className="flex items-center justify-center py-12 text-zinc-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> reading the ledger…
        </div>
      ) : detail ? (
        <div className="p-5">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Chip tone={detail.traceIntegrity.intact ? STATUS_COLOR.PASS : STATUS_COLOR.FAILED}>
              <ShieldCheck className="h-2.5 w-2.5" />
              {detail.traceIntegrity.intact ? `hash chain intact · ${detail.traceIntegrity.events} events` : `chain broken at ${detail.traceIntegrity.brokenAt}`}
            </Chip>
            <Chip tone={STATUS_COLOR[detail.task.status] ?? undefined}>{detail.task.status}</Chip>
            {detail.execution && <Chip>{detail.execution.stepsDone}/{detail.execution.stepsTotal} steps</Chip>}
          </div>
          <div className="space-y-1">
            {detail.trace.map((e) => (
              <details key={e.id} className="group">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-white/[0.02]">
                  <span
                    className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider"
                    style={{ background: `${LAYER_COLOR[e.layer] ?? '#94a3b8'}1a`, color: LAYER_COLOR[e.layer] ?? '#94a3b8' }}
                  >
                    {e.layer}
                  </span>
                  <span className="font-mono text-[11px] text-zinc-300">{e.eventType}</span>
                  <span className="ml-auto font-mono text-[9.5px] text-zinc-600">
                    {new Date(e.at).toLocaleTimeString()}
                  </span>
                </summary>
                <pre className="ml-11 max-h-44 overflow-auto rounded-lg border border-white/5 bg-black/30 p-2.5 font-mono text-[10px] leading-relaxed text-zinc-400">
                  {JSON.stringify(e.payload, null, 2)}
                </pre>
              </details>
            ))}
          </div>
        </div>
      ) : (
        <p className="px-5 py-8 text-[12px] text-zinc-500">No trace yet — run a task from the Console.</p>
      )}
    </div>
  );
}

/* ── Capabilities tab ─────────────────────────────────────────────── */

function CapabilitiesTab() {
  const [caps, setCaps] = React.useState<MdrcCapabilityView[]>([]);
  React.useEffect(() => {
    makos.mdrcCapabilities().then(setCaps).catch(() => undefined);
  }, []);

  const RISK_TONE: Record<string, string> = {
    READ_ONLY: 'text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
    REVERSIBLE_LOCAL_WRITE: 'text-sky-300 border-sky-400/30 bg-sky-400/10',
    REVERSIBLE_EXTERNAL_WRITE: 'text-amber-300 border-amber-400/30 bg-amber-400/10',
    IRREVERSIBLE_OR_HIGH_IMPACT: 'text-rose-300 border-rose-400/30 bg-rose-400/10',
    PRIVILEGED_SYSTEM_OPERATION: 'text-rose-300 border-rose-400/30 bg-rose-400/10',
  };

  return (
    <div className="mk-surface rounded-2xl">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/5 px-5 py-3.5">
        <Boxes className="h-4 w-4 text-cyan-300" />
        <div>
          <h2 className="text-[13px] font-semibold text-zinc-100">Capability registry</h2>
          <p className="text-[11px] text-zinc-500">Typed contracts with permissions, risk class, autonomy ceiling and postconditions. Every side effect goes through this gate.</p>
        </div>
      </div>
      <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">
        {caps.map((c) => (
          <div key={c.key} className="rounded-xl border border-white/5 bg-black/20 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[12.5px] font-semibold text-zinc-100">{c.label}</div>
                <div className="font-mono text-[10px] text-zinc-500">{c.key}</div>
              </div>
              {c.deterministic ? (
                <Chip tone="text-emerald-300 border-emerald-400/30 bg-emerald-400/10">deterministic</Chip>
              ) : (
                <Chip tone="text-amber-300 border-amber-400/30 bg-amber-400/10">model-backed</Chip>
              )}
            </div>
            <p className="mt-2 line-clamp-2 text-[11px] text-zinc-500">{c.description}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Chip tone={RISK_TONE[c.riskClass] ?? undefined}>{c.riskClass.replace(/_/g, ' ').toLowerCase()}</Chip>
              <Chip>autonomy {c.autonomyLevel}</Chip>
              <Chip>{c.kind.toLowerCase()}</Chip>
              {c.sideEffects && <Chip tone="text-rose-300 border-rose-400/30 bg-rose-400/10">side effects</Chip>}
            </div>
            <div className="mt-3 flex items-center gap-1 border-t border-white/5 pt-2 text-[10px] text-zinc-500">
              <Cpu className="h-3 w-3" /> in: {Object.keys(c.inputSchema).join(', ') || '—'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
