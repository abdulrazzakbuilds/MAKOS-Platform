'use client';

/**
 * AgentsView - the agent mesh centerpiece. ATLAS (AI Analyst) and NOVA
 * (AI Scientist) consoles: streaming SSE runs with live stage / step / delta /
 * artifact events, run history, cross-agent hand-offs, and the NOVA science
 * pipeline lab (profiling → cleaning → EDA → mining → evaluation → report).
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRightLeft,
  Brain,
  ChevronDown,
  FlaskConical,
  LineChart,
  Play,
  Radio,
  Sparkles,
  Square,
  Workflow,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type {
  AgentDefinition,
  AgentId,
  AgentRunStep,
  AgentTool,
  Artifact,
  DatasetMeta,
  PipelineRunDef,
  PipelineStage,
} from '@/types/makos';
import type { AgentRun } from './types';
import {
  getAgentRuns,
  getAgents,
  getDatasets,
  getPipelineRuns,
  runAgent,
  runPipeline,
  streamAgentRun,
  getSessionId,
} from './api';
import { ArtifactRenderer } from './ArtifactRenderer';
import {
  EmptyState,
  ErrorLine,
  FadeIn,
  KernelLabel,
  Panel,
  Skeleton,
  Spinner,
  StatusDot,
  ViewHeader,
  QUIET_EASE,
} from './shared';
import { useMakosStore } from './store';
import { accent } from './theme';

const AGENT_ICON: Record<AgentId, React.ElementType> = {
  analyst: LineChart,
  scientist: FlaskConical,
};

/* ---------------------------- agent tool catalog ---------------------------- */

const TOOL_CATEGORY_ORDER: string[] = ['data', 'viz', 'mining', 'knowledge', 'action'];

const CATEGORY_LABEL: Record<string, string> = {
  data: 'Data',
  viz: 'Visualization',
  mining: 'Mining',
  knowledge: 'Knowledge',
  action: 'Action',
};

/** Group the agent's tool catalog by category (known order first, unknown tails). */
function groupToolsByCategory(tools: AgentTool[]): { category: string; tools: AgentTool[] }[] {
  const byCategory = new Map<string, AgentTool[]>();
  for (const tool of tools) {
    const key = typeof tool?.category === 'string' && tool.category ? tool.category : 'other';
    const bucket = byCategory.get(key);
    if (bucket) bucket.push(tool);
    else byCategory.set(key, [tool]);
  }
  const known = TOOL_CATEGORY_ORDER.filter((c) => byCategory.has(c)).map((c) => ({
    category: c,
    tools: byCategory.get(c)!,
  }));
  const extras = [...byCategory.entries()]
    .filter(([c]) => !TOOL_CATEGORY_ORDER.includes(c))
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([category, ts]) => ({ category, tools: ts }));
  return [...known, ...extras];
}

const STAGES = [
  'Parsing intent',
  'Planning tool sequence',
  'Executing tools',
  'Cross-checking mesh',
  'Synthesizing answer',
];

const PIPE_STAGES = ['Profiling', 'Cleaning', 'EDA', 'Mining', 'Evaluation', 'Report'] as const;

function genId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `mk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AgentsView() {
  const [agents, setAgents] = React.useState<AgentDefinition[] | null>(null);
  const [agentsError, setAgentsError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<AgentId>('analyst');
  const [handoff, setHandoff] = React.useState<{ agentId: AgentId; message: string } | null>(null);

  const agentDraft = useMakosStore((s) => s.agentDraft);
  const setAgentDraft = useMakosStore((s) => s.setAgentDraft);

  React.useEffect(() => {
    (async () => {
      try {
        setAgents(await getAgents());
      } catch (e) {
        setAgentsError(e instanceof Error ? e.message : 'Mesh link failure');
      }
    })();
  }, []);

  // Consume cross-view draft (e.g. "Ask Analyst about this" from Data Studio).
  React.useEffect(() => {
    if (agentDraft) {
      setSelected(agentDraft.agentId);
      setAgentDraft(null);
    }
  }, [agentDraft, setAgentDraft]);

  const atlas = agents?.find((a) => a.id === 'analyst');
  const nova = agents?.find((a) => a.id === 'scientist');
  const sharedTools = React.useMemo(() => {
    if (!atlas || !nova) return 0;
    const novaIds = new Set(nova.tools.map((t) => t.id));
    return atlas.tools.filter((t) => novaIds.has(t.id)).length;
  }, [atlas, nova]);

  return (
    <div className="flex h-full flex-col overflow-y-auto pr-1">
      <ViewHeader
        tag="AGENTS"
        title="Agents"
        subtitle="Two specialists, one shared toolbelt"
        accentName="amber"
        right={
          <span className="flex items-center gap-2 rounded-full border border-white/[0.06] bg-white/[0.02] px-3 py-1 text-[12px] text-zinc-500">
            <Radio className="size-3 text-amber-400/80" />
            ATLAS ⇄ NOVA · <span className="font-mono tabular-nums">{sharedTools}</span> shared tools
          </span>
        }
      />

      {agentsError && (
        <div className="mt-4">
          <ErrorLine>{agentsError}</ErrorLine>
        </div>
      )}

      {/* HUMAIN master agent banner */}
      <HumainBanner />

      {/* agent cards */}
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
        {agents === null && !agentsError && (
          <>
            <Skeleton className="h-44 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </>
        )}
        {agents?.map((agent, i) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            active={selected === agent.id}
            index={i}
            onSelect={() => setSelected(agent.id)}
          />
        ))}
      </div>

      {agents && agents.some((a) => a.id === selected) && (
        <AgentConsole
          key={selected}
          agentId={selected}
          agents={agents}
          handoff={handoff?.agentId === selected ? handoff.message : null}
          onHandoffConsumed={() => setHandoff(null)}
          onHandoff={(target, message) => {
            setHandoff({ agentId: target, message });
            setSelected(target);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------ HUMAIN banner ------------------------------ */

function HumainBanner() {
  const setChatDraft = useMakosStore((s) => s.setChatDraft);
  const setView = useMakosStore((s) => s.setView);
  return (
    <FadeIn className="quiet-card relative mt-4 overflow-hidden rounded-xl">
      <div className="relative flex flex-col gap-4 p-5 md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-xl border border-rose-400/25 bg-rose-400/[0.06]">
            <Brain className="size-6 text-rose-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[15px] font-semibold tracking-tight text-zinc-100">HUMAIN</p>
              <span className="rounded-full border border-rose-400/25 bg-rose-400/[0.06] px-2 py-0.5 text-[11px] text-rose-300/90">
                Master agent
              </span>
              <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/[0.05] px-2 py-0.5 text-[11px] text-emerald-300/90">
                <span className="animate-pulse-dot inline-block size-1.5 rounded-full bg-emerald-400" />
                Awake
              </span>
            </div>
            <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-zinc-500">
              The autonomous front door of MAKOS. Reasons step by step in the open, commands every
              plane through tools, and remembers between sessions.
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {[
                'Autonomous reasoning loop',
                'Tools · all planes',
                'Live web search + read',
                'Persistent memory',
                'Self-written skills',
                'Sub-agent delegation',
              ].map((cap) => (
                <span
                  key={cap}
                  className="rounded-full border border-white/[0.06] bg-white/[0.02] px-2 py-0.5 text-[11px] text-zinc-500"
                >
                  {cap}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col gap-2 md:w-52">
          <Button
            onClick={() => {
              setChatDraft(
                'Research the current AI agent landscape and brief me with sources'
              );
              setView('humain');
            }}
            className="h-11 gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
          >
            <Sparkles className="size-3.5" />
            Command HUMAIN
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setView('humain');
            }}
            className="h-10 gap-2 rounded-lg border border-white/[0.07] text-[12px] text-zinc-400 transition-colors hover:border-white/15 hover:bg-white/[0.03] hover:text-zinc-200"
          >
            <Brain className="size-3.5" />
            Open HUMAIN console
          </Button>
        </div>
      </div>
    </FadeIn>
  );
}

/* -------------------------------- agent card ------------------------------- */

function AgentCard({
  agent,
  active,
  index,
  onSelect,
}: {
  agent: AgentDefinition;
  active: boolean;
  index: number;
  onSelect: () => void;
}) {
  const Icon = AGENT_ICON[agent.id] ?? LineChart;
  const a = accent(agent.accent);
  const statusAcc = agent.status === 'online' ? 'emerald' : agent.status === 'busy' ? 'amber' : 'neutral';
  const [toolboxOpen, setToolboxOpen] = React.useState(false);
  const tools = Array.isArray(agent.tools) ? agent.tools : [];
  const capabilities = Array.isArray(agent.capabilities) ? agent.capabilities : [];
  const grouped = React.useMemo(() => groupToolsByCategory(tools), [tools]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.04, 0.32), duration: 0.24, ease: QUIET_EASE }}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      aria-pressed={active}
      onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        'relative rounded-xl border bg-white/[0.026] p-4 text-left transition-colors duration-150',
        active
          ? cn(a.border, 'bg-white/[0.045]')
          : 'border-white/[0.05] hover:border-white/[0.1] hover:bg-white/[0.04]'
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={cn('flex size-10 items-center justify-center rounded-xl border', a.border, a.bgSoft)}>
            <Icon className={cn('size-5', a.text)} />
          </span>
          <div>
            <p className={cn('text-[17px] font-semibold tracking-tight', a.text)}>{agent.codename}</p>
            <p className="text-[12px] text-zinc-500">{agent.name}</p>
          </div>
        </div>
        <span className={cn('flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] capitalize', a.chip)}>
          <StatusDot name={statusAcc} pulse={agent.status === 'busy'} />
          {agent.status}
        </span>
      </div>

      <p className="mt-3 text-[12px] leading-relaxed text-zinc-500">{agent.tagline}</p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {capabilities.slice(0, 4).map((cap) => (
          <span
            key={cap}
            className="rounded-full border border-white/[0.06] bg-white/[0.02] px-2 py-0.5 text-[11px] text-zinc-500"
          >
            {cap}
          </span>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-white/[0.05] pt-2.5 text-[12px] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <Wrench className="size-3" />
          <span className="font-mono tabular-nums">{tools.length}</span> tools
        </span>
        <span className="truncate font-mono text-[11px] text-zinc-500">{agent.model}</span>
      </div>

      {/* toolbox disclosure - full tool catalog, grouped by category */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setToolboxOpen((v) => !v);
        }}
        aria-expanded={toolboxOpen}
        className="focus-quiet mt-2.5 flex w-full items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/15 hover:text-zinc-200"
      >
        <Wrench className="size-3 shrink-0" />
        <span>Toolbox · {tools.length} tools</span>
        <ChevronDown
          className={cn(
            'ml-auto size-3.5 shrink-0 text-white/30 transition-transform duration-200',
            toolboxOpen && 'rotate-180'
          )}
        />
      </button>

      <AnimatePresence initial={false}>
        {toolboxOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: QUIET_EASE }}
            className="overflow-hidden"
          >
            <div className="mt-2 space-y-3">
              {grouped.map((group) => (
                <div key={group.category}>
                  <KernelLabel className="flex items-center gap-1.5">
                    {CATEGORY_LABEL[group.category] ?? group.category} · {group.tools.length}
                  </KernelLabel>
                  <div className="mt-1.5 space-y-1">
                    {group.tools.map((tool) => (
                      <div
                        key={tool.id}
                        className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg border border-white/[0.05] bg-white/[0.015] px-2.5 py-1.5"
                      >
                        <span className={cn('shrink-0 font-mono text-[11px]', a.text)}>
                          {tool.id}
                        </span>
                        <span className="shrink-0 text-[12px] text-zinc-300">{tool.name}</span>
                        {tool.description ? (
                          <span
                            className="min-w-[150px] flex-1 text-[12px] leading-relaxed text-zinc-500"
                            title={tool.description}
                          >
                            {tool.description}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {tools.length === 0 && (
                <p className="rounded-lg border border-white/[0.05] bg-white/[0.015] px-2.5 py-2 text-[12px] text-zinc-500">
                  No tools registered yet.
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/* ------------------------------ agent console ------------------------------ */

/** Live state assembled from AgentStreamEvent frames while a run streams. */
interface LiveRunState {
  runId: string;
  stage: string;
  stageDetail: string | null;
  steps: AgentRunStep[];
  artifacts: Artifact[];
  answer: string;
  durationMs: number | null;
}

function AgentConsole({
  agentId,
  agents,
  handoff,
  onHandoffConsumed,
  onHandoff,
}: {
  agentId: AgentId;
  agents: AgentDefinition[];
  handoff: string | null;
  onHandoffConsumed: () => void;
  onHandoff: (target: AgentId, message: string) => void;
}) {
  const { toast } = useToast();
  const agent = agents.find((a) => a.id === agentId)!;
  const a = accent(agent.accent);
  const [input, setInput] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const [runs, setRuns] = React.useState<AgentRun[] | null>(null);
  const [runsError, setRunsError] = React.useState<string | null>(null);
  const [activeRun, setActiveRun] = React.useState<AgentRun | null>(null);
  const [runError, setRunError] = React.useState<string | null>(null);
  const [syncNote, setSyncNote] = React.useState<string | null>(null);

  const liveRef = React.useRef<LiveRunState | null>(null);
  const [live, setLive] = React.useState<LiveRunState | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const startRef = React.useRef(0);
  const titleRef = React.useRef('');

  const loadRuns = React.useCallback(async () => {
    try {
      setRunsError(null);
      setRuns(await getAgentRuns(agentId));
    } catch (e) {
      setRunsError(e instanceof Error ? e.message : 'Run log unavailable');
    }
  }, [agentId]);

  React.useEffect(() => {
    setActiveRun(null);
    setLive(null);
    liveRef.current = null;
    setSyncNote(null);
    void loadRuns();
  }, [loadRuns]);

  // Consume a hand-off draft (from the sibling agent console) into the input.
  React.useEffect(() => {
    if (handoff) {
      setInput(handoff);
      onHandoffConsumed();
    }
  }, [handoff, onHandoffConsumed]);

  // Elapsed timer while a run is in flight (drives heuristic stage rotation).
  React.useEffect(() => {
    if (!running) return;
    const start = performance.now();
    startRef.current = start;
    setElapsed(0);
    const t = setInterval(() => setElapsed(performance.now() - start), 100);
    return () => clearInterval(t);
  }, [running]);

  const stageIndex = Math.min(STAGES.length - 1, Math.floor(elapsed / 1400));

  const finalizeLive = React.useCallback(
    (final?: LiveRunState) => {
      const cur = final ?? liveRef.current;
      if (!cur) return;
      liveRef.current = null;
      setLive(null);
      const persisted: AgentRun = {
        runId: cur.runId || genId(),
        agentId,
        answer: cur.answer,
        steps: cur.steps,
        artifacts: cur.artifacts,
        durationMs: cur.durationMs ?? Math.max(0, Math.round(performance.now() - startRef.current)),
        status: 'done',
        title: titleRef.current,
        createdAt: new Date().toISOString(),
      };
      if (persisted.answer.trim() || persisted.steps.length > 0 || persisted.artifacts.length > 0) {
        setActiveRun(persisted);
      }
      setInput('');
      void loadRuns();
    },
    [agentId, loadRuns]
  );

  const halt = () => abortRef.current?.abort();

  const run = async () => {
    const message = input.trim();
    if (!message || running) return;
    titleRef.current = message.slice(0, 64);
    setRunning(true);
    setRunError(null);
    setActiveRun(null);
    setSyncNote(null);

    const initial: LiveRunState = {
      runId: '',
      stage: STAGES[0],
      stageDetail: null,
      steps: [],
      artifacts: [],
      answer: '',
      durationMs: null,
    };
    liveRef.current = initial;
    setLive(initial);

    const controller = new AbortController();
    abortRef.current = controller;
    let streamErrorMessage: string | null = null;
    let gotDone = false;

    const advance = (next: LiveRunState) => {
      liveRef.current = next;
      setLive(next);
    };

    try {
      await streamAgentRun(
        agentId,
        message,
        (ev) => {
          const cur = liveRef.current;
          if (!cur) return;
          if (ev.type === 'meta') {
            advance({ ...cur, runId: ev.runId });
          } else if (ev.type === 'stage') {
            advance({ ...cur, stage: ev.name, stageDetail: ev.detail ?? null });
          } else if (ev.type === 'tool') {
            advance({ ...cur, steps: [...cur.steps, ev.step] });
          } else if (ev.type === 'artifact') {
            advance({ ...cur, artifacts: [...cur.artifacts, ev.artifact] });
          } else if (ev.type === 'delta') {
            advance({ ...cur, answer: cur.answer + ev.text });
          } else if (ev.type === 'done') {
            gotDone = true;
            advance({ ...cur, durationMs: ev.durationMs });
            finalizeLive({ ...cur, durationMs: ev.durationMs });
          } else if (ev.type === 'error') {
            streamErrorMessage = ev.message;
          }
        },
        { sessionId: getSessionId(), signal: controller.signal }
      );

      if (liveRef.current) {
        if (streamErrorMessage) throw new Error(streamErrorMessage);
        if (!gotDone) finalizeLive(); // stream ended without a done event
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        finalizeLive(); // HALT - keep whatever streamed
      } else {
        // Stream unavailable → fall back to the synchronous agent run.
        liveRef.current = null;
        setLive(null);
        try {
          const result = await runAgent(agentId, message);
          const persisted: AgentRun = {
            ...result,
            status: 'done',
            title: titleRef.current,
            createdAt: new Date().toISOString(),
          };
          setActiveRun(persisted);
          setInput('');
          await loadRuns();
          setSyncNote(
            `stream unavailable - sync mode (${e instanceof Error ? e.message : 'link failure'})`
          );
        } catch (e2) {
          const msg = e2 instanceof Error ? e2.message : 'Agent run failed';
          setRunError(msg);
          toast({ title: `${agent.codename} run failed`, description: msg, variant: 'destructive' });
        }
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  };

  return (
    <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_300px]">
      {/* console */}
      <div className="space-y-4">
        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <KernelLabel className={a.text}>{agent.codename} console</KernelLabel>
            <div className="flex items-center gap-2">
              {syncNote && (
                <span
                  className="hidden truncate rounded-full border border-white/[0.06] bg-white/[0.02] px-2 py-0.5 text-[11px] text-zinc-500 sm:block"
                  title={syncNote}
                >
                  Stream unavailable - sync mode
                </span>
              )}
              <KernelLabel>{agent.model}</KernelLabel>
            </div>
          </div>

          <div className="mt-3">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void run();
                }
              }}
              placeholder={`Task ${agent.codename}…`}
              rows={3}
              className="resize-none rounded-lg border-white/[0.07] bg-white/[0.015] text-sm text-zinc-200 placeholder:text-white/25 focus-visible:ring-amber-400/30"
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {agentId === 'analyst' ? (
                <button
                  onClick={() =>
                    onHandoff(
                      'scientist',
                      'Mine the Mercury datasets for hidden customer segments and anomalies. Recommend clustering features and surface one pattern ATLAS should visualize.'
                    )
                  }
                  className="focus-quiet flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/[0.05] px-2.5 py-1 text-[12px] text-emerald-300/90 transition-colors hover:border-emerald-400/40 hover:bg-emerald-400/[0.1]"
                >
                  <ArrowRightLeft className="size-3" />
                  Ask NOVA to mine this dataset
                </button>
              ) : (
                <button
                  onClick={() =>
                    onHandoff(
                      'analyst',
                      'Visualize the latest NOVA mining results - build a chart of the discovered clusters and their key differentiators.'
                    )
                  }
                  className="focus-quiet flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/[0.05] px-2.5 py-1 text-[12px] text-amber-300/90 transition-colors hover:border-amber-400/40 hover:bg-amber-400/[0.1]"
                >
                  <ArrowRightLeft className="size-3" />
                  Ask ATLAS to visualize results
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {running && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={halt}
                  className="h-8 gap-1.5 rounded-lg border border-[#ff4d2e]/30 bg-[#ff4d2e]/[0.06] text-[12px] text-[#ff8a70] transition-colors hover:bg-[#ff4d2e]/[0.12]"
                >
                  <Square className="size-3" />
                  Halt
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => void run()}
                disabled={running || !input.trim()}
                className="h-8 gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] text-[12px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
              >
                {running ? <Spinner /> : <Play className="size-3" />}
                Run {agent.codename}
              </Button>
            </div>
          </div>

          {runError && (
            <div className="mt-3">
              <ErrorLine>{runError}</ErrorLine>
            </div>
          )}
        </Panel>

        {/* live streaming run */}
        <AnimatePresence>
          {running && live && (
            <motion.div
              key="live-run"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: QUIET_EASE }}
              className="space-y-4"
            >
              <Panel className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <KernelLabel className={a.text}>{agent.codename} · live run</KernelLabel>
                  <span className="text-[11px] text-zinc-500">
                    {live.runId ? (
                      <span className="font-mono tabular-nums">#{live.runId.slice(0, 8)}</span>
                    ) : (
                      'linking…'
                    )}{' '}
                    · <span className="font-mono tabular-nums">{(elapsed / 1000).toFixed(1)}s</span>
                  </span>
                </div>

                <div className="mt-3 flex items-center gap-3 rounded-lg border border-white/[0.06] bg-white/[0.015] px-3 py-2.5">
                  <StatusDot name={agent.accent} pulse />
                  <span className="truncate text-[13px] text-zinc-400">
                    Reasoning · {live.stage || STAGES[stageIndex]}
                  </span>
                  <span className="ml-auto shrink-0 text-[12px] text-zinc-500">
                    <span className="font-mono tabular-nums">{live.steps.length}</span> steps ·{' '}
                    <span className="font-mono tabular-nums">{live.artifacts.length}</span> artifacts
                  </span>
                </div>

                {live.answer && (
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
                    {live.answer}
                    <span className="animate-boot-blink ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] bg-amber-400/90" />
                  </p>
                )}
              </Panel>

              {live.steps.length > 0 && (
                <Panel className="p-4">
                  <KernelLabel>Execution timeline · live</KernelLabel>
                  <div className="mt-3 space-y-1.5">
                    {live.steps.map((step, i) => (
                      <FadeIn key={step.id ?? i} index={i}>
                        <StepRow step={step} />
                      </FadeIn>
                    ))}
                  </div>
                </Panel>
              )}

              {live.artifacts.map((artifact, i) => (
                <FadeIn key={`live-artifact-${i}`} index={i}>
                  <ArtifactRenderer artifact={artifact} />
                </FadeIn>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* active run detail */}
        <AnimatePresence mode="wait">
          {activeRun && !running && (
            <motion.div
              key={activeRun.runId}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: QUIET_EASE }}
              className="space-y-4"
            >
              <Panel className="p-4">
                <div className="flex items-center justify-between">
                  <KernelLabel>Response</KernelLabel>
                  <span className="text-[12px] text-zinc-500">
                    <span className="font-mono tabular-nums">{activeRun.durationMs}ms</span> ·{' '}
                    {activeRun.steps.length} steps · {activeRun.artifacts.length} artifacts
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
                  {activeRun.answer}
                </p>
              </Panel>

              {activeRun.steps.length > 0 && (
                <Panel className="p-4">
                  <KernelLabel>Execution timeline</KernelLabel>
                  <div className="mt-3 space-y-1.5">
                    {activeRun.steps.map((step) => (
                      <StepRow key={step.id} step={step} />
                    ))}
                  </div>
                </Panel>
              )}

              {activeRun.artifacts.map((artifact, i) => (
                <ArtifactRenderer key={`${activeRun.runId}-${i}`} artifact={artifact} />
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* NOVA pipeline lab */}
        {agentId === 'scientist' && <NovaPipelineLab />}
      </div>

      {/* recent runs */}
      <div className="space-y-2">
        <KernelLabel>Recent runs · {agent.codename}</KernelLabel>
        {runsError && <ErrorLine>{runsError}</ErrorLine>}
        {runs === null && !runsError && (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 rounded-lg" />
            ))}
          </div>
        )}
        <div className="max-h-[52vh] space-y-1.5 overflow-y-auto pr-1">
          {runs?.map((r) => (
            <button
              key={r.runId}
              onClick={() => setActiveRun(r)}
              className={cn(
                'w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                activeRun?.runId === r.runId
                  ? cn(a.border, 'bg-white/[0.03]')
                  : 'border-white/[0.06] bg-white/[0.02] hover:border-white/15'
              )}
            >
              <p className="truncate text-[13px] text-zinc-300">{r.title ?? r.answer.slice(0, 64)}</p>
              <p className="mt-1 text-[12px] text-zinc-500">
                <span className="font-mono tabular-nums">{r.steps?.length ?? 0}</span> steps ·{' '}
                <span className="font-mono tabular-nums">{(r.durationMs ?? 0)}ms</span>
                {r.createdAt ? (
                  <>
                    {' · '}
                    <span className="font-mono">{new Date(r.createdAt).toLocaleTimeString()}</span>
                  </>
                ) : null}
              </p>
            </button>
          ))}
          {runs?.length === 0 && (
            <EmptyState
              icon={Radio}
              title="No runs yet"
              description={`Send ${agent.codename} a task from the console above - results land here.`}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* --------------------------- NOVA pipeline lab ----------------------------- */

function NovaPipelineLab() {
  const { toast } = useToast();
  const [datasets, setDatasets] = React.useState<DatasetMeta[] | null>(null);
  const [dataset, setDataset] = React.useState('');
  const [goal, setGoal] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const [active, setActive] = React.useState<PipelineRunDef | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [recent, setRecent] = React.useState<PipelineRunDef[] | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await getDatasets();
        if (cancelled) return;
        const safe = Array.isArray(list) ? list : [];
        setDatasets(safe);
        if (safe[0]) setDataset(safe[0].table);
      } catch {
        if (!cancelled) setDatasets([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadRecent = React.useCallback(async () => {
    try {
      const list = await getPipelineRuns();
      setRecent(Array.isArray(list) ? list : []);
    } catch {
      setRecent([]);
    }
  }, []);

  React.useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  React.useEffect(() => {
    if (!running) return;
    const start = performance.now();
    setElapsed(0);
    const t = setInterval(() => setElapsed(performance.now() - start), 100);
    return () => clearInterval(t);
  }, [running]);

  // Heuristic stage animation while the synchronous POST is in flight.
  const heuristicDone = Math.min(PIPE_STAGES.length - 1, Math.floor(elapsed / 1600));

  const runFull = async () => {
    if (!dataset || running) return;
    setRunning(true);
    setError(null);
    setActive(null);
    try {
      const result = await runPipeline(dataset, goal.trim() || undefined);
      setActive(result);
      toast({
        title: 'Pipeline complete',
        description: `${result.stages?.length ?? 0} stages · ${result.durationMs ?? 0}ms · ${result.status}`,
      });
      await loadRecent();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Pipeline failed';
      setError(msg);
      toast({ title: 'Pipeline failed', description: msg, variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <Workflow className="size-4 text-emerald-400/80" />
          <KernelLabel>Pipeline · science lab</KernelLabel>
        </span>
        <KernelLabel className="text-zinc-600">
          Profiling → Cleaning → EDA → Mining → Evaluation → Report
        </KernelLabel>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-[180px] flex-1">
          <KernelLabel className="mb-1 block">Dataset</KernelLabel>
          <Select value={dataset || '__none__'} onValueChange={setDataset}>
            <SelectTrigger className="h-8 w-full rounded-lg border-white/[0.07] bg-white/[0.03] text-[13px]">
              <SelectValue placeholder={datasets === null ? 'Scanning…' : 'Select dataset'} />
            </SelectTrigger>
            <SelectContent className="max-h-56 border-white/[0.08] bg-[var(--mk-panel)]">
              {(datasets ?? []).map((d) => (
                <SelectItem key={d.id ?? d.table} value={d.table} className="text-[13px]">
                  {d.name}
                </SelectItem>
              ))}
              {datasets !== null && datasets.length === 0 && (
                <SelectItem value="__none__" disabled className="text-[13px]">
                  No datasets yet
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-[200px] flex-[2]">
          <KernelLabel className="mb-1 block">Goal (optional)</KernelLabel>
          <Input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g. find churn drivers and customer segments"
            className="h-8 rounded-lg border-white/[0.07] bg-white/[0.03] text-[13px]"
          />
        </div>
        <Button
          size="sm"
          onClick={() => void runFull()}
          disabled={running || !dataset}
          className="h-8 gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] text-[12px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
        >
          {running ? <Spinner /> : <Play className="size-3" />}
          Run full pipeline
        </Button>
      </div>

      {running && (
        <div className="mt-3 space-y-1.5 rounded-lg border border-white/[0.06] bg-white/[0.015] p-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[13px] text-zinc-400">
              <StatusDot name="emerald" pulse />
              Running pipeline
            </span>
            <span className="font-mono text-[12px] tabular-nums text-zinc-500">
              {(elapsed / 1000).toFixed(1)}s
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
            {PIPE_STAGES.map((stage, i) => (
              <div
                key={stage}
                className={cn(
                  'rounded-lg border px-2 py-1.5 text-[11px] transition-colors',
                  i < heuristicDone
                    ? 'border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-300'
                    : i === heuristicDone
                      ? 'border-amber-400/30 bg-amber-400/[0.07] text-amber-200'
                      : 'border-white/[0.05] bg-white/[0.02] text-zinc-600'
                )}
              >
                {stage}
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="mt-3">
          <ErrorLine>{error}</ErrorLine>
        </div>
      )}

      {active && <PipelineRunDetail run={active} />}

      {/* recent pipelines */}
      {recent !== null && recent.length > 0 && (
        <div className="mt-4 border-t border-white/[0.05] pt-3">
          <KernelLabel>Recent pipelines · {recent.length}</KernelLabel>
          <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto pr-1">
            {recent.map((p) => (
              <button
                key={p.id}
                onClick={() => setActive(p)}
                className={cn(
                  'w-full rounded-lg border px-3 py-2 text-left transition-colors',
                  active?.id === p.id
                    ? 'border-emerald-400/30 bg-emerald-400/[0.07]'
                    : 'border-white/[0.06] bg-white/[0.02] hover:border-white/15'
                )}
              >
                <p className="truncate text-[13px] text-zinc-300">
                  {p.goal || `pipeline · ${p.dataset}`}
                </p>
                <p className="mt-1 text-[12px] text-zinc-500">
                  <span className="font-mono">{p.dataset}</span> ·{' '}
                  <span className="font-mono tabular-nums">{p.stages?.length ?? 0}</span> stages · {p.status}
                  {p.durationMs ? (
                    <>
                      {' · '}
                      <span className="font-mono tabular-nums">{p.durationMs}ms</span>
                    </>
                  ) : null}
                  {p.createdAt ? (
                    <>
                      {' · '}
                      <span className="font-mono">{new Date(p.createdAt).toLocaleDateString()}</span>
                    </>
                  ) : null}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

function PipelineRunDetail({ run }: { run: PipelineRunDef }) {
  const stages = Array.isArray(run.stages) ? run.stages : [];
  const artifacts = Array.isArray(run.artifacts) ? run.artifacts : [];
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: QUIET_EASE }}
      className="mt-4 space-y-4"
    >
      <div className="quiet-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] text-zinc-300">
            Pipeline{' '}
            <span className="font-mono text-[12px] text-zinc-500">#{String(run.id).slice(0, 8)}</span>
          </span>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-[11px] capitalize',
              run.status === 'done'
                ? 'border-emerald-400/25 bg-emerald-400/[0.06] text-emerald-300'
                : run.status === 'error'
                  ? 'border-[#ff4d2e]/25 bg-[#ff4d2e]/[0.06] text-[#ff8a70]'
                  : 'border-white/[0.07] bg-white/[0.03] text-zinc-400'
            )}
          >
            {run.status}
          </span>
        </div>
        {run.goal && <p className="mt-1.5 text-[12px] text-zinc-500">{run.goal}</p>}
        <div className="mt-2.5 space-y-1.5">
          {stages.map((stage: PipelineStage, i) => (
            <div key={`${stage.name}-${i}`} className="flex items-center gap-2.5 rounded-lg border border-white/[0.05] bg-white/[0.015] px-2.5 py-1.5">
              <StatusDot
                name={stage.status === 'done' ? 'emerald' : stage.status === 'error' ? 'vermilion' : 'neutral'}
                pulse={false}
              />
              <span className="shrink-0 text-[12px] text-zinc-300 capitalize">
                {stage.name}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500" title={stage.output}>
                {stage.output}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">
                {stage.durationMs}ms
              </span>
            </div>
          ))}
          {stages.length === 0 && (
            <p className="text-[12px] text-zinc-500">No stage records yet.</p>
          )}
        </div>
        {run.durationMs !== undefined && (
          <p className="mt-2 text-[12px] text-zinc-500">
            Total <span className="font-mono tabular-nums">{run.durationMs}ms</span>
          </p>
        )}
      </div>

      {artifacts.length > 0 && (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {artifacts.map((artifact, i) => (
            <ArtifactRenderer key={`${run.id}-artifact-${i}`} artifact={artifact} />
          ))}
        </div>
      )}

      {run.report && (
        <Panel className="p-4">
          <KernelLabel>Pipeline report</KernelLabel>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">{run.report}</p>
        </Panel>
      )}
    </motion.div>
  );
}

/* --------------------------------- step row -------------------------------- */

function StepRow({
  step,
}: {
  step: { id: string; index: number; tool: string; input: string; output: string; durationMs: number; status: 'ok' | 'error' };
}) {
  const [open, setOpen] = React.useState(false);
  const ok = step.status === 'ok';
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div
        className={cn(
          'rounded-lg border transition-colors',
          ok ? 'border-white/[0.06] bg-white/[0.015]' : 'border-[#ff4d2e]/25 bg-[#ff4d2e]/[0.04]'
        )}
      >
        <CollapsibleTrigger className="flex w-full items-center gap-2.5 px-3 py-2 text-left">
          <StatusDot name={ok ? 'emerald' : 'vermilion'} pulse={false} />
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-600">
            {String(step.index + 1).padStart(2, '0')}
          </span>
          <span className="shrink-0 font-mono text-[11px] text-amber-200/80">{step.tool}</span>
          <span className="truncate font-mono text-[11px] text-zinc-500">{step.input}</span>
          <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">
            {step.durationMs}ms
          </span>
          <ChevronDown
            className={cn('size-3.5 shrink-0 text-white/30 transition-transform', open && 'rotate-180')}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid grid-cols-1 gap-2 border-t border-white/[0.06] p-2.5 sm:grid-cols-2">
            <div>
              <KernelLabel>INPUT</KernelLabel>
              <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap rounded border border-white/[0.06] bg-black/40 p-2 font-mono text-[10px] leading-relaxed text-white/55">
                {step.input || ' - '}
              </pre>
            </div>
            <div>
              <KernelLabel>OUTPUT</KernelLabel>
              <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap rounded border border-white/[0.06] bg-black/40 p-2 font-mono text-[10px] leading-relaxed text-white/55">
                {step.output || ' - '}
              </pre>
            </div>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
