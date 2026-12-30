'use client';

/**
 * Workforce - the agent registry.
 * The agent-workforce foundation: assistants with tools, pipelines and runs.
 * Real status, real models, real capabilities.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { Bot, Loader2, Play, Wrench } from 'lucide-react';
import { Panel, PanelHeader, SectionLabel, Btn, Dot, Empty, Loading, StateBadge } from '../primitives';
import { ArtifactView } from '../Artifacts';
import { getAgents, runAgent, getAgentRuns, getPipelineRuns, runPipeline } from '@/components/makos/api';
import type { AgentRun } from '@/components/makos/types';
import { fmtAgo } from '../store';
import type { AgentDefinition, AgentRunResult, PipelineRunDef } from '@/types/makos';
import { cn } from '@/lib/utils';

export function WorkforceView() {
  const [agents, setAgents] = React.useState<AgentDefinition[] | null>(null);
  const [runs, setRuns] = React.useState<AgentRun[]>([]);
  const [pipelines, setPipelines] = React.useState<PipelineRunDef[]>([]);
  const [prompt, setPrompt] = React.useState('');
  const [selected, setSelected] = React.useState<'analyst' | 'scientist' | null>(null);
  const [result, setResult] = React.useState<AgentRunResult | null>(null);
  const [busy, setBusy] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      const [a, r, p] = await Promise.all([
        getAgents(),
        getAgentRuns().catch(() => [] as AgentRun[]),
        getPipelineRuns().catch(() => [] as PipelineRunDef[]),
      ]);
      setAgents(a);
      setRuns(r);
      setPipelines(p);
    } catch {
      setAgents([]);
    }
  }, []);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  const dispatch = async () => {
    if (!selected || !prompt.trim() || busy) return;
    setBusy(true);
    setResult(null);
    try {
      setResult(await runAgent(selected, prompt.trim()));
      refresh();
    } catch (e) {
      setResult({ runId: 'err', agentId: selected, answer: (e as Error).message, steps: [], artifacts: [], durationMs: 0 } as AgentRunResult);
    } finally {
      setBusy(false);
    }
  };

  const runPipelineNow = async (dataset: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await runPipeline(dataset);
      refresh();
    } catch {
      /* non-fatal */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1160px] px-4 py-6 md:px-8">
      <div className="mb-5">
        <h2 className="text-[20px] font-semibold tracking-tight text-foreground">Workforce</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          The agent registry - specialists with tools, models and pipelines. Dispatch work, watch it run.
        </p>
      </div>

      {/* Agent cards */}
      {agents === null ? (
        <Loading label="Loading agents" />
      ) : (
        <div className="mb-6 grid gap-3 md:grid-cols-2">
          {agents.map((a) => (
            <motion.button
              key={a.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => setSelected(a.id)}
              className={cn(
                'console-focus panel p-4 text-left transition-colors',
                selected === a.id ? 'border-primary/50 shadow-sm' : 'hover:border-primary/30'
              )}
              aria-pressed={selected === a.id}
            >
              <div className="flex items-start gap-3">
                <div
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-md border',
                    a.id === 'analyst'
                      ? 'border-primary/30 bg-accent text-primary'
                      : 'border-violet-300/50 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950/40 dark:text-violet-400'
                  )}
                >
                  <Bot className="h-4.5 w-4.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold text-foreground">{a.name}</span>
                    <span className="kbd">{a.model}</span>
                    <span className="ml-auto flex items-center gap-1.5 text-[11px] font-medium capitalize text-muted-foreground">
                      <Dot tone={a.status === 'online' ? 'ok' : a.status === 'busy' ? 'run' : 'idle'} pulse={a.status === 'online'} />
                      {a.status}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">
                    {a.description}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {a.tools.slice(0, 5).map((t) => (
                      <span
                        key={t.id}
                        className="rounded border border-border bg-sunken px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                        title={t.description}
                      >
                        {t.name}
                      </span>
                    ))}
                    {a.tools.length > 5 && (
                      <span className="px-1 py-0.5 text-[10px] text-muted-foreground">
                        +{a.tools.length - 5} more
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </motion.button>
          ))}
        </div>
      )}

      {/* Dispatch console */}
      {selected && (
        <Panel className="mb-6">
          <PanelHeader
            title={`Dispatch to ${agents?.find((a) => a.id === selected)?.name}`}
            desc="One task, full tool access, streamed artifacts."
          />
          <div className="flex items-center gap-1.5 p-3.5 pb-0">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && dispatch()}
              placeholder="Give the agent a task…"
              aria-label="Agent task"
              className="console-focus h-10 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
            <Btn variant="primary" size="md" onClick={dispatch} disabled={!prompt.trim() || busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Run
            </Btn>
          </div>
          {result && (
            <div className="space-y-4 p-3.5">
              {result.steps && result.steps.length > 0 && (
                <details className="panel px-3 py-2">
                  <summary className="cursor-pointer text-[12px] font-medium text-muted-foreground">
                    {result.steps.length} tool steps
                  </summary>
                  <ol className="mt-2 space-y-1.5">
                    {result.steps.map((s) => (
                      <li key={s.id} className="flex items-baseline gap-2 text-[12px]">
                        <Dot tone={s.status === 'ok' ? 'ok' : 'fail'} />
                        <span className="font-mono text-[11px] text-foreground">{s.tool}</span>
                        <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground">
                          {s.durationMs}ms
                        </span>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {result.artifacts?.map((a, i) => (
                <ArtifactView key={i} artifact={a} />
              ))}
              {result.answer && (
                <div className="prose-answer whitespace-pre-wrap text-foreground">{result.answer}</div>
              )}
            </div>
          )}
        </Panel>
      )}

      {/* Pipelines + runs */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Pipelines"
            desc="Saved analysis pipelines - runnable on any connected dataset."
          />
          {pipelines.length === 0 ? (
            <Empty icon={<Wrench className="h-4 w-4" />} title="No pipeline runs yet" hint="Dispatch a dataset pipeline to populate this log." />
          ) : (
            <ul className="console-scroll max-h-80 divide-y divide-border/60 overflow-y-auto">
              {pipelines.slice(0, 8).map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Dot tone={p.status === 'done' ? 'ok' : p.status === 'error' ? 'fail' : 'run'} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium text-foreground">
                      {p.goal || p.dataset}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {p.dataset} · {p.stages?.length ?? 0} stages · {fmtAgo(p.createdAt)}
                    </div>
                  </div>
                  <Btn
                    size="xs"
                    variant="ghost"
                    onClick={() => runPipelineNow(p.dataset)}
                    aria-label="Rerun pipeline"
                  >
                    <Play className="h-3 w-3" />
                  </Btn>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <PanelHeader title="Recent runs" desc="Everything the workforce executed." />
          {runs.length === 0 ? (
            <Empty icon={<Bot className="h-4 w-4" />} title="No runs yet" />
          ) : (
            <ul className="console-scroll max-h-80 divide-y divide-border/60 overflow-y-auto">
              {runs.slice(0, 10).map((r) => (
                <li key={r.runId} className="px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <StateBadge state={r.status ?? (r.answer ? 'done' : 'idle')} />
                    <span className="text-[12px] font-medium text-foreground">{r.title || r.agentId}</span>
                    <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
                      {r.durationMs != null ? `${Math.round(r.durationMs)}ms` : ''}{r.createdAt ? ` · ${fmtAgo(r.createdAt)}` : ''}
                    </span>
                  </div>
                  {r.answer && (
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                      {r.answer}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
