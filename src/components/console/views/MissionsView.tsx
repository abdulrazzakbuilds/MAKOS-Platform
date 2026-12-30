'use client';

/**
 * Missions — governed objectives.
 * Every consequential request becomes a mission: intent → contract →
 * demand → typed plan → approval → execution → verification → acceptance.
 * This surface makes the governance visible without drowning the operator.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Ban,
  Check,
  ChevronRight,
  CircleDot,
  FileSignature,
  ListChecks,
  Loader2,
  Play,
  Plus,
  ShieldCheck,
  Workflow,
  X,
} from 'lucide-react';
import { Panel, PanelHeader, SectionLabel, Btn, StateBadge, Empty, Loading, Dot, KV } from '../primitives';
import {
  listMissions,
  getMission,
  createMission,
  planMission,
  approveMission,
  acceptMission,
  runMission,
  deleteMission,
  type MissionDetail,
  type MissionListItem,
  type MissionStreamEvent,
} from '@/components/makos/api';
import { fmtAgo } from '../store';
import { cn } from '@/lib/utils';

const ORDER = [
  'draft', 'qualified', 'authorisation_pending', 'contracted', 'planned',
  'approval_pending', 'scheduled', 'running', 'verifying', 'acceptance_pending',
  'completed', 'failed', 'cancelled', 'rejected',
];

function stateProgress(state: string): number {
  const i = ORDER.indexOf(state);
  if (i < 0) return 0;
  if (state === 'completed') return 100;
  return Math.round((i / 10) * 100);
}

export function MissionsView() {
  const [missions, setMissions] = React.useState<MissionListItem[] | null>(null);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<MissionDetail | null>(null);
  const [intent, setIntent] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [runEvents, setRunEvents] = React.useState<MissionStreamEvent[]>([]);
  const [running, setRunning] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      setMissions(await listMissions());
    } catch {
      setMissions([]);
    }
  }, []);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  React.useEffect(() => {
    if (!selected) {
      setDetail(null);
      setRunEvents([]);
      return;
    }
    getMission(selected).then(setDetail).catch(() => setDetail(null));
  }, [selected, running]);

  const submitIntent = async () => {
    if (!intent.trim()) return;
    setCreating(true);
    try {
      const m = await createMission(intent.trim());
      setIntent('');
      await refresh();
      setSelected(m.id);
    } catch (e) {
      // surface inline
      console.error(e);
    } finally {
      setCreating(false);
    }
  };

  const doPlan = async (id: string) => {
    try {
      setDetail(await planMission(id));
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const doApprove = async (id: string, decision: 'approve' | 'reject') => {
    try {
      setDetail(await approveMission(id, decision));
      refresh();
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const doAccept = async (id: string, decision: 'accept' | 'reject') => {
    try {
      setDetail(await acceptMission(id, decision, 'accepted from console'));
      refresh();
    } catch (e) {
      alert((e as Error).message);
    }
  };

  const doRun = async (id: string) => {
    setRunning(true);
    setRunEvents([]);
    try {
      await runMission(id, (evt) => {
        setRunEvents((prev) => [...prev, evt]);
      });
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setRunning(false);
      refresh();
      getMission(id).then(setDetail).catch(() => {});
    }
  };

  /* ── Detail drawer ── */
  if (selected && detail) {
    return (
      <div className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8">
        <button
          onClick={() => setSelected(null)}
          className="console-focus mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All missions
        </button>

        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          {/* Main column */}
          <div className="min-w-0 space-y-4">
            {/* Header */}
            <Panel className="p-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <StateBadge state={detail.state} />
                <span className="font-mono text-[11px] text-muted-foreground">
                  {detail.id.slice(-8)}
                </span>
                <span className="ml-auto text-[11.5px] text-muted-foreground">
                  {fmtAgo(detail.createdAt)}
                </span>
              </div>
              <h2 className="mt-3 text-[16px] font-semibold leading-snug tracking-tight text-foreground">
                {detail.intent}
              </h2>
              {/* Progress */}
              <div className="mt-4 h-1 overflow-hidden rounded-full bg-sunken">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-500"
                  style={{ width: `${stateProgress(detail.state)}%` }}
                />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] uppercase tracking-wide text-muted-foreground">
                {['Intent', 'Contract', 'Plan', 'Approve', 'Execute', 'Accept'].map((s, i) => (
                  <span key={s}>{s}</span>
                ))}
              </div>
            </Panel>

            {/* Plan DAG */}
            <Panel>
              <PanelHeader
                title="Execution plan"
                desc="Typed capability nodes — each runs, verifies and records evidence."
                actions={
                  !detail.planJson && detail.state !== 'draft' && (
                    <Btn size="xs" variant="outline" onClick={() => doPlan(detail.id)}>
                      <Workflow className="h-3.5 w-3.5" /> Compile plan
                    </Btn>
                  )
                }
              />
              {!detail.planJson ? (
                <Empty
                  icon={<Workflow className="h-4 w-4" />}
                  title="No plan yet"
                  hint={
                    detail.state === 'draft'
                      ? 'Qualify the intent first, then compile the plan.'
                      : 'Compile a plan to see the execution graph.'
                  }
                  action={
                    ['draft', 'qualified', 'contracted'].includes(detail.state) && (
                      <Btn size="sm" variant="primary" onClick={() => doPlan(detail.id)}>
                        <Workflow className="h-3.5 w-3.5" /> Compile plan
                      </Btn>
                    )
                  }
                />
              ) : (
                <ol className="p-2">
                  {(detail.nodes ?? []).map((n, i) => {
                    const status = n.status ?? 'pending';
                    return (
                      <li key={n.id ?? n.key} className="relative flex gap-3 pb-4 last:pb-0">
                        {i < (detail.nodes?.length ?? 0) - 1 && (
                          <span className="absolute left-[11px] top-6 h-full w-px bg-border" />
                        )}
                        <span
                          className={cn(
                            'z-10 mt-0.5 flex h-[23px] w-[23px] shrink-0 items-center justify-center rounded-full border',
                            status === 'succeeded' || status === 'done'
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-400'
                              : status === 'running'
                                ? 'border-primary/40 bg-accent text-primary'
                                : status === 'failed'
                                  ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400'
                                  : 'border-border bg-sunken text-muted-foreground'
                          )}
                        >
                          {status === 'succeeded' || status === 'done' ? (
                            <Check className="h-3 w-3" />
                          ) : status === 'running' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <span className="font-mono text-[10px] font-semibold">{i + 1}</span>
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] font-medium text-foreground">{n.title}</span>
                            <span className="rounded border border-border bg-sunken px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {n.capabilityId}
                            </span>
                            <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                              {n.riskTier}
                            </span>
                          </div>
                          {n.description && (
                            <p className="mt-1 line-clamp-2 text-[12px] text-muted-foreground">
                              {n.description}
                            </p>
                          )}
                          {n.resultJson && (
                            <pre className="console-scroll mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-sunken px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                              {(() => {
                                try {
                                  return JSON.stringify(JSON.parse(n.resultJson), null, 1).slice(0, 1500);
                                } catch {
                                  return String(n.resultJson).slice(0, 1500);
                                }
                              })()}
                            </pre>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Panel>

            {/* Live run events */}
            {runEvents.length > 0 && (
              <Panel>
                <PanelHeader title="Run log" desc="Live execution events from the kernel." />
                <ul className="max-h-72 space-y-1.5 overflow-y-auto p-3">
                  {runEvents.map((e, i) => (
                    <li key={i} className="flex items-baseline gap-2 text-[12px]">
                      <Dot tone={e.type === 'node_fail' ? 'fail' : e.type === 'node_done' ? 'ok' : 'run'} />
                      <span className="text-foreground">
                        {e.type === 'mission_state' && `state → ${e.state}`}
                        {e.type === 'node_start' && `start: ${e.nodeTitle}`}
                        {e.type === 'node_done' && `done: ${e.nodeTitle} (${e.durationMs}ms)`}
                        {e.type === 'node_fail' && `failed: ${e.nodeTitle}`}
                        {e.type === 'summary' && (e.summary ?? 'summary')}
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>

          {/* Side column */}
          <div className="space-y-4">
            {/* Actions */}
            <Panel>
              <PanelHeader title="Actions" />
              <div className="flex flex-col gap-2 p-3">
                {detail.state === 'draft' && (
                  <p className="text-[12px] text-muted-foreground">
                    Qualify this intent from the Agent console, or let the kernel route it.
                  </p>
                )}
                {['qualified', 'contracted'].includes(detail.state) && (
                  <Btn variant="primary" onClick={() => doPlan(detail.id)}>
                    <Workflow className="h-4 w-4" /> Compile plan
                  </Btn>
                )}
                {detail.state === 'planned' && (
                  <>
                    <Btn variant="primary" onClick={() => doApprove(detail.id, 'approve')}>
                      <ShieldCheck className="h-4 w-4" /> Approve plan
                    </Btn>
                    <Btn variant="outline" onClick={() => doApprove(detail.id, 'reject')}>
                      <X className="h-4 w-4" /> Reject
                    </Btn>
                  </>
                )}
                {detail.state === 'scheduled' && (
                  <Btn variant="primary" onClick={() => doRun(detail.id)} disabled={running}>
                    {running ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                    {running ? 'Executing…' : 'Execute mission'}
                  </Btn>
                )}
                {detail.state === 'acceptance_pending' && (
                  <>
                    <Btn variant="primary" onClick={() => doAccept(detail.id, 'accept')}>
                      <Check className="h-4 w-4" /> Accept outcome
                    </Btn>
                    <Btn variant="outline" onClick={() => doAccept(detail.id, 'reject')}>
                      <Ban className="h-4 w-4" /> Request rework
                    </Btn>
                  </>
                )}
                {detail.state === 'completed' && (
                  <p className="flex items-center gap-2 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="h-4 w-4" /> Mission accepted and closed.
                  </p>
                )}
                {['failed', 'cancelled', 'rejected'].includes(detail.state) && (
                  <p className="flex items-center gap-2 text-[12.5px] font-medium text-red-700 dark:text-red-400">
                    <X className="h-4 w-4" /> Mission {detail.state}.
                  </p>
                )}
                <div className="mt-1 border-t border-border pt-2">
                  <button
                    onClick={async () => {
                      await deleteMission(detail.id).catch(() => {});
                      setSelected(null);
                      refresh();
                    }}
                    className="console-focus text-[11.5px] text-muted-foreground hover:text-red-600"
                  >
                    Delete mission
                  </button>
                </div>
              </div>
            </Panel>

            {/* Contract */}
            {detail.contractJson && (
              <Panel>
                <PanelHeader title="Task contract" desc="The compiled objective, scope and budget." />
                <div className="console-scroll max-h-72 overflow-auto px-3.5 py-2">
                  <pre className="whitespace-pre-wrap font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                    {(() => {
                      try {
                        const c = JSON.parse(detail.contractJson);
                        return JSON.stringify(
                          {
                            objective: c.objective,
                            scope: c.scope,
                            acceptance: c.acceptance,
                            budget: c.budget,
                            riskTier: c.riskTier,
                            hash: detail.contractHash?.slice(0, 16),
                          },
                          null,
                          1
                        );
                      } catch {
                        return detail.contractJson.slice(0, 1200);
                      }
                    })()}
                  </pre>
                </div>
              </Panel>
            )}

            {/* Evidence */}
            {(detail.evidence ?? []).length > 0 && (
              <Panel>
                <PanelHeader title="Evidence" desc="What the system did and can prove." />
                <ul className="divide-y divide-border/60">
                  {(detail.evidence ?? []).map((e, i) => (
                    <li key={e.id ?? i} className="px-3.5 py-2.5">
                      <div className="text-[12px] font-medium text-foreground">
                        {e.kind || 'evidence'}
                      </div>
                      <pre className="mt-1 whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-muted-foreground">
                        {(e.content ?? '').slice(0, 300)}
                      </pre>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        </div>
      </div>
    );
  }

  /* ── List ── */
  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8">
      {/* New mission */}
      <Panel className="mb-5 p-1 pl-2">
        <div className="flex items-center gap-2">
          <Plus className="ml-1 h-4 w-4 shrink-0 text-primary" />
          <input
            value={intent}
            onChange={(e) => setIntent(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submitIntent()}
            placeholder="State an objective — the kernel compiles it into a governed mission…"
            aria-label="New mission intent"
            className="console-focus h-11 min-w-0 flex-1 bg-transparent px-2.5 text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <Btn variant="primary" size="md" onClick={submitIntent} disabled={!intent.trim() || creating}>
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSignature className="h-4 w-4" />}
            Create
          </Btn>
        </div>
      </Panel>

      {missions === null ? (
        <Loading label="Loading missions" />
      ) : missions.length === 0 ? (
        <Panel>
          <Empty
            icon={<ListChecks className="h-4 w-4" />}
            title="No missions yet"
            hint="A mission is a governed objective — the agent's consequential work always becomes one. State an objective above to begin."
          />
        </Panel>
      ) : (
        <div className="grid gap-2.5">
          {missions.map((m) => (
            <button
              key={m.id}
              onClick={() => setSelected(m.id)}
              className="console-focus panel group flex items-center gap-3.5 px-4 py-3 text-left transition-colors hover:border-primary/40"
            >
              <CircleDot
                className={cn(
                  'h-4 w-4 shrink-0',
                  m.state === 'completed'
                    ? 'text-emerald-600'
                    : ['failed', 'cancelled', 'rejected'].includes(m.state)
                      ? 'text-red-600'
                      : 'text-primary'
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-medium text-foreground">{m.intent}</div>
                <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-muted-foreground">
                  <span className="capitalize">{m.state.replace(/_/g, ' ')}</span>
                  <span aria-hidden>·</span>
                  <span>{fmtAgo(m.createdAt)}</span>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
