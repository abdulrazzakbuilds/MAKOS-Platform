'use client';

/**
 * MissionsView - the governed mission workspace.
 *
 * The architecture control surface: an operator states an objective; MAKOS
 * compiles the Task Contract and demand graph; a reviewer approves the
 * typed plan; the plan executes through registered capabilities with live
 * progress and durable evidence; a separate reviewer accepts the outcome.
 * State machine: contract → plan & approval → execute & verify → acceptance.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  ChevronRight,
  Circle,
  FileCheck2,
  Loader2,
  Plus,
  Play,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorLine, KernelLabel, Panel, QUIET_EASE, Skeleton, ViewHeader } from './shared';
import {
  acceptMission,
  approveMission,
  createMission,
  deleteMission,
  getMission,
  listMissions,
  planMission,
  runMission,
  type MissionContract,
  type MissionDemandNode,
  type MissionDetail,
  type MissionListItem,
  type MissionPlanNode,
  type MissionStreamEvent,
} from './api';

/* ------------------------------ static helpers ----------------------------- */

const PHASES = [
  { key: 'Contract', states: ['draft', 'qualified', 'authorisation_pending', 'contracted'] },
  { key: 'Plan & approval', states: ['planned', 'approval_pending', 'scheduled'] },
  { key: 'Execute & verify', states: ['running', 'verification'] },
  { key: 'Acceptance', states: ['acceptance_pending', 'completed'] },
] as const;

function phaseIndex(state: string): number {
  for (let i = 0; i < PHASES.length; i++) {
    if ((PHASES[i].states as readonly string[]).includes(state)) return i;
  }
  return -1; // terminal failure states render as no active phase
}

const DEMAND_STATUS: Record<string, string> = {
  available: 'text-emerald-400 border-emerald-400/25 bg-emerald-400/[0.05]',
  internal: 'text-amber-400 border-amber-400/25 bg-amber-400/[0.05]',
  missing: 'text-[#ff4d2e] border-[#ff4d2e]/25 bg-[#ff4d2e]/[0.05]',
  uncertain: 'text-zinc-400 border-white/10 bg-white/[0.03]',
};

const NODE_STATUS: Record<string, { icon: React.ReactNode; box: string }> = {
  pending: { icon: <Circle className="size-2.5 text-zinc-600" />, box: 'border-white/[0.08]' },
  running: {
    icon: <Loader2 className="size-3 animate-spin text-amber-400" />,
    box: 'border-amber-400/30',
  },
  done: {
    icon: <Check className="size-3 text-emerald-400" />,
    box: 'border-emerald-400/25',
  },
  failed: {
    icon: <X className="size-3 text-[#ff4d2e]" />,
    box: 'border-[#ff4d2e]/30',
  },
};

function parse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

function fmtDuration(ms: number | null): string {
  if (ms == null) return ' - ';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

/* --------------------------------- component ------------------------------- */

export function MissionsView() {
  const [missions, setMissions] = React.useState<MissionListItem[] | null>(null);
  const [listError, setListError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<MissionDetail | null>(null);
  const [intent, setIntent] = React.useState('');
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [liveEvents, setLiveEvents] = React.useState<MissionStreamEvent[]>([]);
  const [acceptNote, setAcceptNote] = React.useState('');

  const refreshList = React.useCallback(async () => {
    try {
      setMissions(await listMissions());
      setListError(null);
    } catch (e) {
      setListError(e instanceof Error ? e.message : 'mission list unavailable');
    }
  }, []);

  const loadDetail = React.useCallback(async (id: string) => {
    try {
      setDetail(await getMission(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'mission detail unavailable');
    }
  }, []);

  React.useEffect(() => {
    void refreshList();
  }, [refreshList]);

  React.useEffect(() => {
    if (selected) void loadDetail(selected);
  }, [selected, loadDetail]);

  /* ------------------------------ lifecycle ops ---------------------------- */

  const onCreate = async () => {
    const text = intent.trim();
    if (!text) return;
    setBusy('create');
    setError(null);
    try {
      const created = await createMission(text);
      setIntent('');
      await refreshList();
      setSelected(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'creation failed');
    } finally {
      setBusy(null);
    }
  };

  const withBusy = (key: string, fn: () => Promise<void>) => async () => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'operation failed');
    } finally {
      setBusy(null);
    }
  };

  const onExecute = async () => {
    if (!detail) return;
    setBusy('execute');
    setError(null);
    setLiveEvents([]);
    try {
      await runMission(detail.id, (evt) => {
        setLiveEvents((prev) => [...prev.slice(-40), evt]);
      });
      await loadDetail(detail.id);
      await refreshList();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'execution failed');
      await loadDetail(detail.id).catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  const onDelete = async (id: string) => {
    setBusy(`del:${id}`);
    try {
      await deleteMission(id);
      if (selected === id) {
        setSelected(null);
        setDetail(null);
      }
      await refreshList();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'delete failed');
    } finally {
      setBusy(null);
    }
  };

  /* ------------------------------ derived data ----------------------------- */

  const contract: MissionContract | null = detail
    ? parse<MissionContract | null>(detail.contractJson, null)
    : null;
  const demand: MissionDemandNode[] = detail
    ? parse<{ nodes?: MissionDemandNode[] }>(detail.demandJson, {}).nodes ?? []
    : [];
  const planNodes: MissionPlanNode[] = detail
    ? parse<{ nodes?: MissionPlanNode[] }>(detail.planJson, {}).nodes ?? []
    : [];
  const nodeRows = detail?.nodes ?? [];
  const state = detail?.state ?? '';
  const activePhase = phaseIndex(state);

  /* -------------------------------- render -------------------------------- */

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-10 pt-6 sm:px-6">
      <div className="mb-5">
        <ViewHeader
          icon={ShieldCheck}
          title="Mission control"
          subtitle="State an objective. MAKOS compiles the Task Contract and demand graph, plans the capability DAG, executes under governance and records evidence - acceptance is a separate human decision."
        />
      </div>

      {error && (
        <div className="mb-4">
          <ErrorLine>{error}</ErrorLine>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* ------------------------------ left rail ----------------------------- */}
        <div className="space-y-4">
          <Panel className="animate-fade-rise p-4">
            <KernelLabel>New mission</KernelLabel>
            <textarea
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              placeholder="e.g. Assess Meridian Group FY2024 performance and produce a board-ready review with charts"
              rows={3}
              maxLength={4000}
              className="mt-2 w-full resize-none rounded-lg border border-white/[0.08] bg-[var(--mk-panel)] px-3 py-2.5 text-[13px] leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-amber-400/30 focus:outline-none focus:ring-1 focus:ring-amber-400/25"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void onCreate();
              }}
            />
            <Button
              onClick={() => void onCreate()}
              disabled={busy === 'create' || intent.trim().length === 0}
              className="mt-2.5 w-full gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
              size="sm"
            >
              {busy === 'create' ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Plus className="size-3.5" />
              )}
              Compile contract
            </Button>
          </Panel>

          <Panel className="animate-fade-rise p-2">
            <div className="px-2 pb-1.5 pt-1">
              <KernelLabel>Mission log</KernelLabel>
            </div>
            <div className="max-h-96 space-y-1 overflow-y-auto pr-1">
              {missions === null && (
                <div className="space-y-1.5 p-2">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-11" />
                  ))}
                </div>
              )}
              {missions?.length === 0 && (
                <EmptyState
                  className="px-2 py-6"
                  icon={Circle}
                  title="No missions yet"
                  description="Start one from the chat with a deep objective."
                />
              )}
              {missions?.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelected(m.id)}
                  className={cn(
                    'group relative w-full rounded-lg px-2.5 py-2 text-left transition-colors',
                    selected === m.id
                      ? 'bg-white/[0.06]'
                      : 'hover:bg-white/[0.035]'
                  )}
                >
                  {selected === m.id && (
                    <span className="absolute left-0 top-1/2 h-7 w-[2px] -translate-y-1/2 bg-amber-400" />
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-[12px] leading-snug text-zinc-300">
                      {m.intent}
                    </span>
                    <Trash2
                      role="button"
                      tabIndex={0}
                      aria-label="Delete mission"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDelete(m.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.stopPropagation();
                          void onDelete(m.id);
                        }
                      }}
                      className="mt-0.5 size-3 shrink-0 cursor-pointer text-zinc-600 opacity-0 transition-opacity hover:text-[#ff4d2e] group-hover:opacity-100"
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full border px-1.5 py-px text-[10.5px] font-medium',
                        m.state === 'completed'
                          ? 'border-emerald-400/25 text-emerald-400'
                          : m.state === 'failed' || m.state === 'rejected'
                            ? 'border-[#ff4d2e]/25 text-[#ff8a70]'
                            : m.state === 'running'
                              ? 'border-amber-400/25 text-amber-300'
                              : 'border-white/[0.08] text-zinc-500'
                      )}
                    >
                      {m.state.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[10.5px] text-zinc-600">{m.riskTier}</span>
                    {m.verdict === 'accepted' && (
                      <span className="text-[10.5px] font-medium text-emerald-400">accepted</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </Panel>
        </div>

        {/* ------------------------------ detail pane ---------------------------- */}
        <div className="min-w-0 space-y-4">
          {!detail && (
            <Panel className="animate-fade-rise flex min-h-[320px] items-center justify-center p-8">
              <EmptyState
                icon={FileCheck2}
                title="No mission selected"
                description="Select a mission from the log, or compile a new contract to begin the governed lifecycle: contract → plan → approval → execution → acceptance."
              />
            </Panel>
          )}

          {detail && (
            <>
              {/* lifecycle stepper */}
              <Panel className="animate-fade-rise p-4">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
                  {PHASES.map((phase, i) => {
                    const done = activePhase > i || state === 'completed';
                    const active = activePhase === i;
                    return (
                      <React.Fragment key={phase.key}>
                        <div
                          className={cn(
                            'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium',
                            active
                              ? 'border border-amber-400/25 bg-amber-400/[0.06] text-amber-200'
                              : done
                                ? 'text-emerald-400'
                                : 'text-zinc-600'
                          )}
                        >
                          {done ? (
                            <Check className="size-3" />
                          ) : active ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Circle className="size-2.5" />
                          )}
                          {phase.key}
                        </div>
                        {i < PHASES.length - 1 && (
                          <ChevronRight className="size-3 text-zinc-700" aria-hidden />
                        )}
                      </React.Fragment>
                    );
                  })}
                  <span className="ml-auto text-[11.5px] text-zinc-500">
                    {state.replace(/_/g, ' ')} ·{' '}
                    <span className="font-mono">v{detail.stateVersion ?? 1}</span> ·{' '}
                    <span className="font-mono tabular-nums">{fmtDuration(detail.durationMs)}</span>
                  </span>
                </div>
              </Panel>

              {/* task contract */}
              {contract && (
                <Panel className="animate-fade-rise p-4">
                  <div className="flex items-center justify-between">
                    <KernelLabel>Task contract v{contract.version}</KernelLabel>
                    <span
                      className={cn(
                        'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                        contract.riskTier === 'R0'
                          ? 'text-emerald-400 border-emerald-400/25'
                          : contract.riskTier === 'R1'
                            ? 'text-amber-400 border-amber-400/25'
                            : 'text-[#ff4d2e] border-[#ff4d2e]/25'
                      )}
                    >
                      Risk {contract.riskTier}
                    </span>
                  </div>
                  <p className="mt-2 text-[14px] font-medium leading-snug text-zinc-100">
                    {contract.objective}
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {(
                      [
                        ['Scope', contract.scope],
                        ['Deliverables', contract.deliverables],
                        ['Acceptance criteria', contract.acceptanceCriteria],
                        ['Assumptions', contract.assumptions],
                      ] as const
                    ).map(
                      ([label, items]) =>
                        items.length > 0 && (
                          <div key={label}>
                            <KernelLabel>{label}</KernelLabel>
                            <ul className="mt-1 space-y-1">
                              {items.slice(0, 5).map((s, i) => (
                                <li
                                  key={i}
                                  className="flex gap-1.5 text-[12px] leading-snug text-zinc-400"
                                >
                                  <span className="mt-[7px] size-[3px] shrink-0 rounded-full bg-zinc-600" />
                                  {s}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )
                    )}
                  </div>
                  <p
                    className="mt-3 truncate font-mono text-[10.5px] text-zinc-600"
                    title={detail.contractHash}
                  >
                    hash {detail.contractHash || ' - '}
                  </p>
                </Panel>
              )}

              {/* demand graph */}
              {demand.length > 0 && (
                <Panel className="animate-fade-rise p-4">
                  <KernelLabel>Demand graph - demand beneath demand</KernelLabel>
                  <div className="mt-2.5 grid gap-2.5 md:grid-cols-3">
                    {([2, 1, 3] as const).map((order) => {
                      const tier = demand.filter((n) => n.order === order);
                      if (tier.length === 0) return null;
                      const label =
                        order === 1 ? 'First-order outcome' : order === 2 ? 'Second-order capabilities' : 'Third-order enablers';
                      return (
                        <div key={order} className="rounded-lg border border-white/[0.05] p-2.5">
                          <KernelLabel className="mb-1.5 block">{label}</KernelLabel>
                          <div className="space-y-1.5">
                            {tier.slice(0, 6).map((n) => (
                              <div
                                key={n.id}
                                className="rounded-md border border-white/[0.05] px-2 py-1.5"
                                title={n.detail}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="line-clamp-2 text-[11.5px] leading-snug text-zinc-300">
                                    {n.label}
                                  </span>
                                  <span
                                    className={cn(
                                      'shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium',
                                      DEMAND_STATUS[n.status] ?? DEMAND_STATUS.uncertain
                                    )}
                                  >
                                    {n.status}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Panel>
              )}

              {/* plan / nodes */}
              {nodeRows.length > 0 && (
                <Panel className="animate-fade-rise p-4">
                  <div className="flex items-center justify-between">
                    <KernelLabel>Capability plan (typed DAG)</KernelLabel>
                    {detail.state === 'approval_pending' && (
                      <div className="flex gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy === 'approve' || busy === 'reject'}
                          onClick={() =>
                            void withBusy('reject', async () => {
                              await approveMission(detail.id, 'reject');
                              await loadDetail(detail.id);
                              await refreshList();
                            })()
                          }
                          className="h-7 rounded-lg border-white/10 px-2.5 text-[12px] font-medium hover:border-[#ff4d2e]/40 hover:text-[#ff8a75]"
                        >
                          Reject plan
                        </Button>
                        <Button
                          size="sm"
                          disabled={busy === 'approve' || busy === 'reject'}
                          onClick={() =>
                            void withBusy('approve', async () => {
                              await approveMission(detail.id, 'approve');
                              await loadDetail(detail.id);
                              await refreshList();
                            })()
                          }
                          className="h-7 gap-1 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] px-2.5 text-[12px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
                        >
                          {busy === 'approve' ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <ShieldCheck className="size-3" />
                          )}
                          Approve plan
                        </Button>
                      </div>
                    )}
                  </div>
                  <div className="relative mt-3">
                    <span
                      aria-hidden
                      className="absolute bottom-5 left-[9px] top-5 w-px bg-white/[0.07]"
                    />
                    <div className="space-y-0.5">
                    {nodeRows.map((n) => {
                      const status = NODE_STATUS[n.status] ?? NODE_STATUS.pending;
                      const deps = parse<string[]>(n.dependsOnJson, []);
                      return (
                        <motion.div
                          key={n.id}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.24, ease: QUIET_EASE }}
                          className="flex items-start gap-3 rounded-lg py-2.5 pr-3 transition-colors hover:bg-white/[0.02]"
                        >
                          <span
                            className={cn(
                              'relative z-10 mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border bg-[var(--mk-void)]',
                              status.box
                            )}
                          >
                            {status.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-x-2">
                              <span className="font-mono text-[11px] text-zinc-500">{n.key}</span>
                              <span className="text-[12.5px] font-medium text-zinc-200">
                                {n.title}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-zinc-500">
                              <span className="font-mono">{n.capabilityId}</span>
                              <span>risk {n.riskTier}</span>
                              {deps.length > 0 && <span>after {deps.join(', ')}</span>}
                              {n.durationMs != null && (
                                <span className="font-mono tabular-nums">
                                  {fmtDuration(n.durationMs)}
                                </span>
                              )}
                            </div>
                            {n.status !== 'pending' && (
                              <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-zinc-500">
                                {parse<{ summary?: string; error?: string }>(n.resultJson, {})
                                  .summary ??
                                  parse<{ summary?: string; error?: string }>(n.resultJson, {})
                                    .error ??
                                  ''}
                              </p>
                            )}
                          </div>
                        </motion.div>
                      );
                    })}
                    </div>
                  </div>
                </Panel>
              )}

              {/* execution controls */}
              {detail.state === 'contracted' && (
                <Panel className="animate-fade-rise flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <KernelLabel>Plan</KernelLabel>
                    <p className="mt-1 text-[12.5px] text-zinc-500">
                      Compile the typed capability DAG from the approved contract.
                    </p>
                  </div>
                  <Button
                    disabled={busy === 'plan'}
                    onClick={() =>
                      void withBusy('plan', async () => {
                        await planMission(detail.id);
                        await loadDetail(detail.id);
                        await refreshList();
                      })()
                    }
                    className="gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
                  >
                    {busy === 'plan' ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ChevronRight className="size-3.5" />
                    )}
                    Compile plan
                  </Button>
                </Panel>
              )}

              {detail.state === 'scheduled' && (
                <Panel className="animate-fade-rise flex flex-wrap items-center justify-between gap-3 p-4">
                  <div>
                    <KernelLabel>Execute</KernelLabel>
                    <p className="mt-1 text-[12.5px] text-zinc-500">
                      Plan approved by {detail.approvedBy ?? 'reviewer'} - execution runs the DAG
                      through governed capabilities.
                    </p>
                  </div>
                  <Button
                    disabled={busy === 'execute'}
                    onClick={() => void onExecute()}
                    className="gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
                  >
                    {busy === 'execute' ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                    Execute mission
                  </Button>
                </Panel>
              )}

              {/* live execution stream */}
              {liveEvents.length > 0 && (
                <Panel className="animate-fade-rise p-4">
                  <KernelLabel>Execution stream</KernelLabel>
                  <div className="mt-2 max-h-64 space-y-1 overflow-y-auto font-mono text-[11px] leading-relaxed">
                    {liveEvents.map((evt, i) => (
                      <div key={i} className="flex gap-2">
                        <span
                          className={cn(
                            'shrink-0',
                            evt.type === 'node_done'
                              ? 'text-emerald-400'
                              : evt.type === 'node_fail'
                                ? 'text-[#ff4d2e]'
                                : evt.type === 'node_start'
                                  ? 'text-amber-400'
                                  : 'text-zinc-500'
                          )}
                        >
                          {evt.type === 'node_done'
                            ? 'done'
                            : evt.type === 'node_fail'
                              ? 'fail'
                              : evt.type === 'node_start'
                                ? 'start'
                                : 'state'}
                        </span>
                        <span className="min-w-0 text-zinc-400">
                          {evt.nodeKey ? `${evt.nodeKey} · ` : ''}
                          {evt.summary ?? evt.message ?? evt.state ?? ''}
                          {evt.artifacts && evt.artifacts.length > 0
                            ? ` [+${evt.artifacts.length} artifacts]`
                            : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </Panel>
              )}

              {/* acceptance */}
              {detail.state === 'acceptance_pending' && (
                <Panel className="animate-fade-rise p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <KernelLabel>Acceptance - reviewer decision</KernelLabel>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">
                        {detail.summary ||
                          'Execution and verification complete. A reviewer distinct from the creator records the acceptance decision.'}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy === 'accept' || busy === 'reject-final'}
                        onClick={() =>
                          void withBusy('reject-final', async () => {
                            await acceptMission(detail.id, 'reject', acceptNote);
                            await loadDetail(detail.id);
                            await refreshList();
                          })()
                        }
                        className="h-7 rounded-lg border-white/10 px-2.5 text-[12px] font-medium hover:border-[#ff4d2e]/40 hover:text-[#ff8a75]"
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy === 'accept' || busy === 'reject-final'}
                        onClick={() =>
                          void withBusy('accept', async () => {
                            await acceptMission(detail.id, 'accept', acceptNote);
                            await loadDetail(detail.id);
                            await refreshList();
                          })()
                        }
                        className="h-7 gap-1 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] px-2.5 text-[12px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
                      >
                        {busy === 'accept' ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <Check className="size-3" />
                        )}
                        Accept outcome
                      </Button>
                    </div>
                  </div>
                  <input
                    value={acceptNote}
                    onChange={(e) => setAcceptNote(e.target.value)}
                    placeholder="Acceptance note (optional) - rationale recorded with the evidence"
                    className="mt-3 w-full rounded-lg border border-white/[0.08] bg-[var(--mk-panel)] px-3 py-2 text-[12.5px] text-zinc-200 placeholder:text-zinc-600 focus:border-amber-400/30 focus:outline-none focus:ring-1 focus:ring-amber-400/25"
                  />
                </Panel>
              )}

              {/* evidence timeline */}
              {detail.evidence.length > 0 && (
                <Panel className="animate-fade-rise p-4">
                  <KernelLabel>Evidence timeline</KernelLabel>
                  <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-1">
                    {detail.evidence.map((ev) => (
                      <div
                        key={ev.id}
                        className="flex items-start gap-2.5 rounded-lg border border-white/[0.05] px-3 py-2"
                      >
                        <span
                          className={cn(
                            'mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium',
                            ev.kind === 'artifact'
                              ? 'border-amber-400/25 text-amber-400'
                              : ev.kind === 'verification'
                                ? 'border-emerald-400/25 text-emerald-400'
                                : ev.kind === 'acceptance'
                                  ? 'border-emerald-400/40 text-emerald-300'
                                  : 'border-white/10 text-zinc-500'
                          )}
                        >
                          {ev.kind}
                        </span>
                        <div className="min-w-0 flex-1">
                          {ev.nodeKey && (
                            <span className="mr-1.5 font-mono text-[10.5px] text-zinc-600">
                              {ev.nodeKey}
                            </span>
                          )}
                          <p className="whitespace-pre-wrap break-words text-[11.5px] leading-snug text-zinc-400">
                            {ev.content.slice(0, 400)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
