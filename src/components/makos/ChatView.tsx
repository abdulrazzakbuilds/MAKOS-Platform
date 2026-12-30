'use client';

/**
 * ChatView - the HUMAIN Command Center. The single front door of the FLEET OS:
 * the master agent reasons live (thought → action → observation beats streamed
 * over SSE), calls any kernel tool, delegates to ATLAS/NOVA, renders every
 * artifact in-conversation with in-depth expand + data inspection, remembers
 * across sessions, writes its own skills, and answers with slash-command
 * control. Mercury/Venus/Mars fast lanes remain for single-plane questions.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp,
  BarChart3,
  BookMarked,
  Brain,
  CheckCircle2,
  ChevronRight,
  Clock,
  CornerDownLeft,
  FlaskConical,
  Globe,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  MessageSquarePlus,
  Orbit,
  Sparkles,
  Square,
  Table2,
  Terminal,
  Trash2,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type {
  AgentId,
  Artifact,
  ChatMessage,
  ChatStreamEvent,
  FusionStepState,
  HumainSessionSummary,
  HumainSkillDef,
  HumainMemoryEntry,
  HumainStep,
  Plane,
  ToolTrace,
} from '@/types/makos';
import {
  streamChat,
  getSessionId,
  getHumainSessions,
  getHumainSession,
  getHumainSkills,
  getHumainMemories,
  deleteHumainSession,
} from './api';
import { ArtifactRenderer } from './ArtifactRenderer';
import { PlaneBadge } from './PlaneBadge';
import { KernelLabel } from './shared';
import { useMakosStore } from './store';

/* --------------------------------- constants -------------------------------- */

interface StreamState {
  text: string;
  meta: { plane: Plane; router: 'fast' | 'llm'; confidence: number; routedToAgent?: AgentId } | null;
  tools: ToolTrace[];
  team: { agents: AgentId[]; lead: AgentId; mission: string } | null;
  steps: FusionStepState[];
  artifacts: { artifact: Artifact; fromAgent?: AgentId }[];
  humainSteps: HumainStep[];
  memoryChips: { action: 'saved' | 'recalled'; content: string; scope?: string }[];
  skillChips: { action: 'created' | 'used' | 'applied'; name: string; description?: string }[];
  humainSessionId?: string;
}

const AGENT_META: Record<
  AgentId,
  { label: string; icon: typeof BarChart3; chip: string; dot: string; text: string }
> = {
  analyst: {
    label: 'ATLAS',
    icon: BarChart3,
    chip: 'border-amber-400/30 bg-amber-400/[0.08] text-amber-300',
    dot: 'bg-amber-400',
    text: 'text-amber-300',
  },
  scientist: {
    label: 'NOVA',
    icon: FlaskConical,
    chip: 'border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-300',
    dot: 'bg-emerald-400',
    text: 'text-emerald-300',
  },
};

const SUGGESTIONS: { label: string; prompt: string; plane: Plane }[] = [
  {
    label: 'FLEET COMMAND',
    prompt:
      'Run a fleet health sweep across all 50 AI company tenants: rank the lowest health, flag incidents, quantify spend at risk and recommend my first three interventions',
    plane: 'humain',
  },
  {
    label: 'DEEP RESEARCH MISSION',
    prompt:
      'Research Meridian Dynamics 2024 revenue by division end to end: query the finance ledger, visualize it in depth and build me an executive dashboard',
    plane: 'humain',
  },
  {
    label: 'WEB INTELLIGENCE',
    prompt: 'Search the web for the latest enterprise AI agent platforms and brief me with links',
    plane: 'humain',
  },
  {
    label: 'DATA + CHART',
    prompt: 'Show Meridian revenue by division for 2024',
    plane: 'mercury',
  },
  {
    label: 'POLICY GROUNDING',
    prompt: 'What does the expense policy say about client entertainment?',
    plane: 'venus',
  },
  {
    label: 'TEACH HUMAIN',
    prompt: 'Remember that I prefer executive summaries with a clear recommendation at the end',
    plane: 'humain',
  },
];

const SLASH_COMMANDS: {
  cmd: string;
  hint: string;
  desc: string;
}[] = [
  { cmd: '/new', hint: 'start a fresh mission', desc: 'Clear the console and start a new HUMAIN session' },
  { cmd: '/skills', hint: 'browse the skill library', desc: 'List every skill HUMAIN knows - builtin and self-created' },
  { cmd: '/memory', hint: 'inspect long-term memory', desc: 'Show what HUMAIN remembers about you, the company and the fleet' },
  { cmd: '/fleet', hint: 'fleet status sweep', desc: 'Prefill a full fleet health sweep prompt' },
  { cmd: '/insights', hint: 'autonomous insights', desc: 'Ask HUMAIN to mine the kernel for anomalies and opportunities' },
  { cmd: '/help', hint: 'capability briefing', desc: 'What HUMAIN can do and how to command it' },
];

/** Tool → presentation metadata for the reasoning timeline. */
function toolVisual(tool: string): { icon: typeof Brain; tone: string; label: string } {
  if (tool.startsWith('humain')) return { icon: Brain, tone: 'text-rose-300', label: tool };
  if (['sql_query', 'list_datasets', 'profile_dataset'].includes(tool))
    return { icon: Table2, tone: 'text-amber-300', label: tool };
  if (['create_visualization', 'build_dashboard'].includes(tool))
    return { icon: BarChart3, tone: 'text-amber-300', label: tool };
  if (['dispatch_agent'].includes(tool)) return { icon: Layers, tone: 'text-emerald-300', label: tool };
  if (['web_search', 'web_read'].includes(tool)) return { icon: Globe, tone: 'text-[#ff6a4d]', label: tool };
  if (['memory_save', 'memory_search', 'skill_create', 'skill_list'].includes(tool))
    return { icon: BookMarked, tone: 'text-rose-300', label: tool };
  if (['fleet_status'].includes(tool)) return { icon: Orbit, tone: 'text-emerald-300', label: tool };
  if (['knowledge_search', 'knowledge_add'].includes(tool))
    return { icon: BookMarked, tone: 'text-emerald-300', label: tool };
  if (['data_mining'].includes(tool)) return { icon: FlaskConical, tone: 'text-emerald-300', label: tool };
  return { icon: Wrench, tone: 'text-white/60', label: tool };
}

function genId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `mk-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Contextual iteration affordances for a completed turn. */
function followUpsFor(m: ChatMessage): string[] {
  const arts = m.artifacts ?? [];
  const chart = arts.find((a): a is Extract<Artifact, { type: 'chart' }> => a.type === 'chart');
  if (chart) {
    const restylable = ['bar', 'line', 'area', 'pie', 'donut', 'stacked-bar', 'grouped-bar'];
    if (restylable.includes(chart.chartType)) {
      const alt = chart.chartType === 'line' || chart.chartType === 'area' ? 'bar' : 'line';
      return [`Restyle as a ${alt} chart`, 'Add a forecast overlay', 'Break this down one level deeper'];
    }
    return ['Analyze this statistically', 'Detect the outliers here', 'Build a dashboard from this'];
  }
  if (arts.some((a) => a.type === 'metrics')) {
    return ['Visualize these metrics', 'Turn this into a dashboard', 'Explain the drivers'];
  }
  if (arts.length > 0) return ['Visualize this', 'Go deeper on this', 'Summarize the key findings'];
  return [];
}

/* ---------------------------------- ChatView -------------------------------- */

export function ChatView() {
  const { toast } = useToast();
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [input, setInput] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [stream, setStream] = React.useState<StreamState | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const streamRef = React.useRef<StreamState | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const taRef = React.useRef<HTMLTextAreaElement>(null);
  const humainSessionRef = React.useRef<string | null>(null);

  // Sessions sidebar state.
  const [sessions, setSessions] = React.useState<HumainSessionSummary[] | null>(null);
  const [sessionsOpen, setSessionsOpen] = React.useState(false);
  const [activeSessionId, setActiveSessionId] = React.useState<string | null>(null);

  const chatDraft = useMakosStore((s) => s.chatDraft);
  const setChatDraft = useMakosStore((s) => s.setChatDraft);
  const setView = useMakosStore((s) => s.setView);

  const refreshSessions = React.useCallback(async () => {
    try {
      setSessions(await getHumainSessions());
    } catch {
      setSessions([]);
    }
  }, []);

  React.useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  // Cross-view prefill (e.g. Fleet console handing a tenant prompt to chat).
  React.useEffect(() => {
    if (chatDraft) {
      setInput(chatDraft);
      setChatDraft(null);
      taRef.current?.focus();
    }
  }, [chatDraft, setChatDraft]);

  // Auto-scroll to newest content.
  React.useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [
    messages.length,
    stream?.text,
    stream?.tools.length,
    stream?.steps.length,
    stream?.artifacts.length,
    stream?.humainSteps.length,
  ]);

  const autosize = () => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const finalize = React.useCallback((messageId?: string) => {
    const cur = streamRef.current;
    if (!cur) return;
    streamRef.current = null;
    setStream(null);
    if (cur.text.trim() || cur.artifacts.length > 0 || cur.humainSteps.length > 0) {
      setMessages((msgs) => [
        ...msgs,
        {
          id: messageId ?? genId(),
          role: 'assistant',
          content: cur.text,
          plane: cur.meta?.plane,
          agentId: cur.meta?.routedToAgent,
          toolCalls: cur.tools.length ? cur.tools : undefined,
          artifacts: cur.artifacts.length > 0 ? cur.artifacts.map((a) => a.artifact) : undefined,
          team: cur.team?.agents,
          mission: cur.team?.mission,
          humainSteps: cur.humainSteps.length > 0 ? cur.humainSteps : undefined,
          createdAt: new Date().toISOString(),
        },
      ]);
    }
  }, []);

  /* ------------------------------ slash commands ---------------------------- */

  const runSlash = React.useCallback(
    async (cmd: string): Promise<boolean> => {
      const c = cmd.trim().toLowerCase();
      if (!c.startsWith('/')) return false;
      const key = c.split(/\s+/)[0];

      if (key === '/new') {
        humainSessionRef.current = null;
        setActiveSessionId(null);
        setMessages([]);
        setError(null);
        toast({ title: 'HUMAIN // NEW MISSION', description: 'Console cleared - fresh session armed.' });
        return true;
      }
      if (key === '/fleet') {
        setInput(
          'Run a fleet health sweep across all 50 AI company tenants: rank the lowest health, flag incidents, quantify spend at risk and recommend my first three interventions'
        );
        return true;
      }
      if (key === '/insights') {
        setInput(
          'Autonomously mine the kernel for insights: check system status, scan the fleet for anomalies, look for notable patterns in the company ledgers, and brief me on what deserves attention'
        );
        return true;
      }
      if (key === '/skills') {
        try {
          const skills: HumainSkillDef[] = await getHumainSkills();
          const body = skills.length
            ? `SKILL LIBRARY - ${skills.length} procedures\n\n` +
              skills
                .map(
                  (s) =>
                    `▸ ${s.name} (/${s.slug}) · ${s.origin} · used ${s.usageCount}×\n  ${s.description}\n  ${s.steps.length} steps · tools: ${s.tools.join(', ') || ' - '}`
                )
                .join('\n\n')
            : 'No skills yet - give me a complex mission and I will write my first one.';
          setMessages((m) => [
            ...m,
            {
              id: genId(),
              role: 'assistant',
              content: body,
              plane: 'humain',
              createdAt: new Date().toISOString(),
            },
          ]);
        } catch {
          toast({ title: 'SKILL REGISTRY OFFLINE', variant: 'destructive' });
        }
        return true;
      }
      if (key === '/memory') {
        try {
          const memories: HumainMemoryEntry[] = await getHumainMemories();
          const body = memories.length
            ? `LONG-TERM MEMORY - ${memories.length} entries\n\n` +
              memories
                .map((m) => `▸ [${m.scope}/${m.kind}] ${m.content}\n  importance ${m.importance.toFixed(2)} · ${m.tags.join(', ') || 'no tags'}`)
                .join('\n\n')
            : 'My long-term memory is empty - tell me to remember something.';
          setMessages((m) => [
            ...m,
            {
              id: genId(),
              role: 'assistant',
              content: body,
              plane: 'humain',
              createdAt: new Date().toISOString(),
            },
          ]);
        } catch {
          toast({ title: 'MEMORY STORE OFFLINE', variant: 'destructive' });
        }
        return true;
      }
      if (key === '/help') {
        setMessages((m) => [
          ...m,
          {
            id: genId(),
            role: 'assistant',
            plane: 'humain',
            content:
              'HUMAIN - MASTER AGENT CAPABILITY BRIEFING\n\n' +
              'I am the single front door of this fleet OS. I reason step by step in the open, call any kernel tool, and command two specialist sub-agents:\n' +
              '▸ ATLAS - PowerBI-class visualization & dashboards\n' +
              '▸ NOVA - full data mining & data science operations\n\n' +
              'WHAT I CAN DO\n' +
              '• Query the Mercury data plane with guarded SQL (finance, HR, inventory, service desk, deals…)\n' +
              '• Search and extend the Venus knowledge base (policies, reports, registry records)\n' +
              '• Run Mars actions - fetch URLs, summarize, generate reports\n' +
              '• Live web search + page reading (real results, cited)\n' +
              '• Full fleet oversight of the 50 enterprise AI company tenants\n' +
              '• Build and update things - knowledge docs, memories, skills, dashboards\n' +
              '• Persist durable memory across sessions and write my own skills after complex missions\n\n' +
              'COMMANDS\n' +
              '/new - fresh mission · /skills - skill library · /memory - what I remember\n' +
              '/fleet - fleet sweep · /insights - autonomous mining · /help - this briefing\n\n' +
              'Just ask in natural language - I handle the orchestration.',
            createdAt: new Date().toISOString(),
          },
        ]);
        return true;
      }
      return false;
    },
    [toast]
  );

  /* --------------------------------- sending -------------------------------- */

  const send = React.useCallback(
    async (raw?: string) => {
      const text = (raw ?? input).trim();
      if (!text || sending) return;

      // Slash command lane.
      if (text.startsWith('/')) {
        const handled = await runSlash(text);
        if (handled) {
          setInput('');
          if (taRef.current) taRef.current.style.height = 'auto';
          return;
        }
      }

      const history = messages.slice(-12).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        ...(m.role === 'assistant' && m.artifacts && m.artifacts.length > 0
          ? { artifacts: m.artifacts.slice(0, 3) }
          : {}),
      }));

      setMessages((m) => [...m, { id: genId(), role: 'user', content: text, createdAt: new Date().toISOString() }]);
      setInput('');
      if (taRef.current) taRef.current.style.height = 'auto';
      setError(null);
      setSending(true);

      const initial: StreamState = {
        text: '',
        meta: null,
        tools: [],
        team: null,
        steps: [],
        artifacts: [],
        humainSteps: [],
        memoryChips: [],
        skillChips: [],
      };
      streamRef.current = initial;
      setStream(initial);

      const controller = new AbortController();
      abortRef.current = controller;
      let streamError: string | null = null;

      const upsertStep = (step: FusionStepState) => {
        const cur = streamRef.current;
        if (!cur) return;
        const steps = [...cur.steps];
        steps[step.index] = step;
        const next = { ...cur, steps };
        streamRef.current = next;
        setStream(next);
      };

      try {
        await streamChat(
          text,
          history,
          humainSessionRef.current ?? getSessionId(),
          (ev: ChatStreamEvent) => {
            const cur = streamRef.current;
            if (!cur) return;
            if (ev.type === 'meta') {
              const next = { ...cur, meta: ev };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'humain_session') {
              humainSessionRef.current = ev.sessionId;
              setActiveSessionId(ev.sessionId);
              const next = { ...cur, humainSessionId: ev.sessionId };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'team') {
              const next = { ...cur, team: { agents: ev.agents, lead: ev.lead, mission: ev.mission } };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'plan') {
              const next = {
                ...cur,
                steps: ev.steps.map((s, i) => ({
                  index: i,
                  agent: s.agent,
                  tool: s.tool,
                  label: s.reason || s.tool.replace(/_/g, ' '),
                  status: 'queued' as const,
                })),
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'step-start') {
              upsertStep({
                index: ev.index,
                agent: ev.agent,
                tool: ev.tool,
                label: ev.label,
                status: 'running',
              });
            } else if (ev.type === 'step-end') {
              upsertStep({
                index: ev.index,
                agent: ev.agent,
                tool: ev.tool,
                label: cur.steps[ev.index]?.label ?? ev.tool.replace(/_/g, ' '),
                status: ev.status,
                detail: ev.detail,
                durationMs: ev.durationMs,
              });
            } else if (ev.type === 'artifact') {
              const next = {
                ...cur,
                artifacts: [...cur.artifacts, { artifact: ev.artifact, fromAgent: ev.fromAgent }],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'delta') {
              const next = { ...cur, text: cur.text + ev.text };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'tool') {
              const next = {
                ...cur,
                tools: [...cur.tools, { name: ev.name, detail: ev.detail }],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'humain_thought') {
              const next = {
                ...cur,
                humainSteps: [...cur.humainSteps, { kind: 'thought' as const, step: ev.step, text: ev.text }],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'humain_action') {
              const next = {
                ...cur,
                humainSteps: [
                  ...cur.humainSteps,
                  { kind: 'action' as const, step: ev.step, tool: ev.tool, text: ev.label },
                ],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'humain_result') {
              const next = {
                ...cur,
                humainSteps: [
                  ...cur.humainSteps,
                  {
                    kind: 'observation' as const,
                    step: ev.step,
                    tool: ev.tool,
                    text: ev.detail,
                    ok: ev.ok,
                    durationMs: ev.durationMs,
                  },
                ],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'humain_memory') {
              const next = {
                ...cur,
                memoryChips: [...cur.memoryChips, { action: ev.action, content: ev.content, scope: ev.scope }],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'humain_skill') {
              const next = {
                ...cur,
                skillChips: [...cur.skillChips, { action: ev.action, name: ev.name, description: ev.description }],
              };
              streamRef.current = next;
              setStream(next);
            } else if (ev.type === 'done') {
              finalize(ev.messageId);
            } else if (ev.type === 'error') {
              streamError = ev.message;
            }
          },
          controller.signal
        );
        // Stream ended - finalize if no done event arrived.
        if (streamRef.current) {
          if (streamError) throw new Error(streamError);
          finalize();
        } else if (streamError) {
          throw new Error(streamError);
        }
        void refreshSessions();
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') {
          finalize();
        } else {
          const msg = e instanceof Error ? e.message : 'Kernel link failure';
          setError(msg);
          finalize();
          toast({
            title: 'COMMAND CENTER ERROR',
            description: msg,
            variant: 'destructive',
          });
        }
      } finally {
        abortRef.current = null;
        setSending(false);
      }
    },
    [input, sending, messages, finalize, toast, runSlash, refreshSessions]
  );

  const stop = () => abortRef.current?.abort();

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  /* ------------------------------ session loading ---------------------------- */

  const openSession = React.useCallback(async (id: string) => {
    try {
      const detail = await getHumainSession(id);
      humainSessionRef.current = id;
      setActiveSessionId(id);
      setMessages(
        detail.messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            plane: m.role === 'assistant' ? ('humain' as Plane) : undefined,
            artifacts: m.artifacts.length > 0 ? m.artifacts : undefined,
            humainSteps: m.steps.length > 0 ? m.steps : undefined,
            createdAt: m.createdAt,
          }))
      );
      setSessionsOpen(false);
    } catch {
      toast({ title: 'SESSION LOAD FAILED', variant: 'destructive' });
    }
  }, [toast]);

  const removeSession = React.useCallback(
    async (id: string) => {
      try {
        await deleteHumainSession(id);
        if (activeSessionId === id) {
          humainSessionRef.current = null;
          setActiveSessionId(null);
          setMessages([]);
        }
        await refreshSessions();
      } catch {
        toast({ title: 'SESSION DELETE FAILED', variant: 'destructive' });
      }
    },
    [activeSessionId, refreshSessions, toast]
  );

  const slashMatches =
    input.startsWith('/') && !input.includes(' ')
      ? SLASH_COMMANDS.filter((c) => c.cmd.startsWith(input.toLowerCase()))
      : input.startsWith('/')
        ? SLASH_COMMANDS.filter((c) => c.cmd === input.trim().toLowerCase())
        : [];

  return (
    <div className="flex h-full min-w-0 gap-0">
      {/* ── sessions sidebar (desktop) ── */}
      <AnimatePresence initial={false}>
        {sessionsOpen && (
          <motion.aside
            key="sessions"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 248, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="hidden shrink-0 overflow-hidden border-r border-white/[0.06] bg-black/25 backdrop-blur-sm lg:block"
          >
            <div className="flex h-full w-[248px] flex-col">
              <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/45">
                  MISSION LOG
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    humainSessionRef.current = null;
                    setActiveSessionId(null);
                    setMessages([]);
                    setSessionsOpen(false);
                  }}
                  className="h-7 gap-1 px-2 font-mono text-[10px] uppercase tracking-wider text-amber-300 hover:text-amber-200"
                >
                  <MessageSquarePlus className="size-3" />
                  NEW
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {sessions === null ? (
                  <div className="space-y-2 p-1">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-12 w-full bg-white/[0.04]" />
                    ))}
                  </div>
                ) : sessions.length === 0 ? (
                  <p className="px-2 py-6 text-center font-mono text-[10px] uppercase tracking-[0.18em] text-white/25">
                    No missions yet
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {sessions.map((s) => (
                      <li key={s.id}>
                        <div
                          className={cn(
                            'group flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors',
                            activeSessionId === s.id
                              ? 'border-rose-400/30 bg-rose-400/[0.06]'
                              : 'border-transparent hover:border-white/10 hover:bg-white/[0.03]'
                          )}
                          onClick={() => void openSession(s.id)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void openSession(s.id);
                          }}
                        >
                          <Brain
                            className={cn(
                              'mt-0.5 size-3.5 shrink-0',
                              activeSessionId === s.id ? 'text-rose-300' : 'text-white/25'
                            )}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] leading-tight text-white/75">{s.title}</p>
                            <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-white/30">
                              {s.messageCount} msgs ·{' '}
                              {new Date(s.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Delete session ${s.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void removeSession(s.id);
                            }}
                            className="mt-0.5 shrink-0 rounded p-0.5 text-white/20 opacity-0 transition-opacity hover:text-[#ff6a4d] focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* ── main console ── */}
      <div className="flex h-full min-w-0 flex-1 flex-col">
        {/* console header */}
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.05] pb-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative flex size-8 shrink-0 items-center justify-center rounded-lg border border-rose-400/25 bg-rose-400/[0.06]">
              <Brain className="size-4 text-rose-300" />
              <span
                className="animate-glow-breathe absolute inset-0 rounded-lg"
                style={{ boxShadow: '0 0 22px rgba(244,63,94,0.16)' }}
              />
            </div>
            <div className="min-w-0 leading-tight">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.22em] text-white/85">
                HUMAIN COMMAND CENTER
              </p>
              <p className="truncate font-mono text-[9px] uppercase tracking-[0.18em] text-white/30">
                MASTER AGENT · 18 TOOLS · ATLAS + NOVA SUB-AGENTS · LIVE WEB · MEMORY
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                humainSessionRef.current = null;
                setActiveSessionId(null);
                setMessages([]);
              }}
              className="h-8 gap-1.5 px-2.5 font-mono text-[10px] uppercase tracking-wider text-white/50 hover:text-white/80"
            >
              <MessageSquarePlus className="size-3.5" />
              <span className="hidden sm:inline">NEW MISSION</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSessionsOpen((v) => !v)}
              aria-pressed={sessionsOpen}
              className={cn(
                'hidden h-8 gap-1.5 px-2.5 font-mono text-[10px] uppercase tracking-wider lg:flex',
                sessionsOpen ? 'text-rose-300' : 'text-white/50 hover:text-white/80'
              )}
            >
              <Clock className="size-3.5" />
              LOG
            </Button>
          </div>
        </div>

        {/* messages */}
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-4 sm:px-2">
          {messages.length === 0 && !stream && <ChatEmpty onPick={(p) => void send(p)} />}

          <AnimatePresence initial={false}>
            {messages.map((m) =>
              m.role === 'user' ? (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  className="flex justify-end"
                >
                  <div className="max-w-[85%] rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.05] px-4 py-2.5 text-sm leading-relaxed text-white/85 backdrop-blur">
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  className="flex justify-start"
                >
                  <AssistantBubble message={m} onFollowUp={(p) => void send(p)} />
                </motion.div>
              )
            )}

            {stream && (
              <motion.div
                key="streaming"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex justify-start"
              >
                <div className="w-full max-w-[92%] space-y-2 sm:max-w-[80%]">
                  {stream.meta && (
                    <RoutingChip
                      plane={stream.meta.plane}
                      router={stream.meta.router}
                      confidence={stream.meta.confidence}
                      agent={stream.meta.routedToAgent}
                    />
                  )}
                  {stream.team && <TeamBanner team={stream.team} />}
                  {stream.humainSteps.length > 0 && <HumainTimeline steps={stream.humainSteps} live />}
                  {stream.memoryChips.map((mc, i) => (
                    <MemoryChip key={`mc-${i}`} chip={mc} />
                  ))}
                  {stream.skillChips.map((sc, i) => (
                    <SkillChip key={`sc-${i}`} chip={sc} />
                  ))}
                  {stream.steps.length > 0 && <AgentTimeline steps={stream.steps} />}
                  {(stream.text || (!stream.team && stream.humainSteps.length === 0)) && (
                    <div className="makos-panel rounded-2xl rounded-tl-md px-4 py-2.5">
                      {stream.text ? (
                        <p className="whitespace-pre-wrap text-sm leading-relaxed text-white/85">
                          {stream.text}
                          <span className="animate-boot-blink ml-0.5 inline-block h-3.5 w-[7px] translate-y-[2px] bg-rose-400/90" />
                        </p>
                      ) : (
                        <StreamStatus stream={stream} />
                      )}
                    </div>
                  )}
                  {stream.artifacts.map((a, i) => (
                    <ArtifactCard
                      key={`s-art-${i}`}
                      artifact={a.artifact}
                      fromAgent={a.fromAgent}
                      tileIndex={i}
                      tileCount={stream.artifacts.length}
                    />
                  ))}
                  {!stream.team &&
                    stream.humainSteps.length === 0 &&
                    stream.tools.map((t, i) => <ToolChip key={`s-tool-${i}`} trace={t} />)}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {error && (
            <div className="flex justify-start">
              <p className="rounded-md border border-[#ff4d2e]/30 bg-[#ff4d2e]/10 px-3 py-2 font-mono text-xs text-[#ff6a4d]">
                KERNEL ERROR // {error}
              </p>
            </div>
          )}
        </div>

        {/* input bar */}
        <div className="relative border-t border-white/[0.06] pt-3">
          {/* slash command palette */}
          <AnimatePresence>
            {slashMatches.length > 0 && !sending && (
              <motion.div
                key="slash"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.15 }}
                className="makos-panel absolute bottom-full left-0 right-0 mb-2 overflow-hidden rounded-xl"
                role="listbox"
                aria-label="Slash commands"
              >
                {slashMatches.map((c) => (
                  <button
                    key={c.cmd}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => {
                      setInput(c.cmd);
                      taRef.current?.focus();
                    }}
                    className="flex w-full items-center gap-3 border-b border-white/[0.04] px-3 py-2.5 text-left transition-colors last:border-b-0 hover:bg-white/[0.04]"
                  >
                    <span className="font-mono text-xs text-rose-300">{c.cmd}</span>
                    <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-white/35">
                      {c.hint}
                    </span>
                    <span className="ml-auto hidden max-w-[45%] truncate text-[11px] text-white/40 sm:block">
                      {c.desc}
                    </span>
                    <ChevronRight className="ml-1 size-3 shrink-0 text-white/20" />
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="makos-panel flex items-end gap-2 rounded-xl p-2">
            <Brain className="mb-2.5 ml-1.5 size-4 shrink-0 text-rose-400/70" />
            <Textarea
              ref={taRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                autosize();
              }}
              onKeyDown={onKeyDown}
              placeholder="Ask HUMAIN anything - it commands every plane, builds, updates, visualizes…  ( / for commands )"
              rows={1}
              className="max-h-40 min-h-[36px] flex-1 resize-none border-0 bg-transparent px-1 py-2 text-sm text-white/90 placeholder:text-white/25 focus-visible:ring-0 focus-visible:ring-offset-0"
            />
            {sending ? (
              <Button
                size="sm"
                variant="outline"
                onClick={stop}
                className="h-9 gap-1.5 border-[#ff4d2e]/40 bg-[#ff4d2e]/10 font-mono text-[11px] uppercase tracking-wider text-[#ff6a4d] hover:bg-[#ff4d2e]/20 hover:text-[#ff8a70]"
              >
                <Square className="size-3" />
                HALT
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => void send()}
                disabled={!input.trim()}
                className="h-9 gap-1.5 font-mono text-[11px] uppercase tracking-wider"
              >
                EXECUTE
                <ArrowUp className="size-3" />
              </Button>
            )}
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 px-1 font-mono text-[10px] text-white/25">
            <CornerDownLeft className="size-3" />
            ENTER TO TRANSMIT · SHIFT+ENTER NEWLINE · / COMMANDS ·
            <button
              type="button"
              onClick={() => setView('fleet')}
              className="uppercase tracking-[0.14em] text-emerald-300/60 transition-colors hover:text-emerald-300"
            >
              FLEET CONSOLE ↗
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ sub-components ----------------------------- */

function RoutingChip({
  plane,
  router,
  confidence,
  agent,
}: {
  plane: Plane;
  router: 'fast' | 'llm';
  confidence: number;
  agent?: AgentId;
}) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-white/50">
      <PlaneBadge plane={plane} className="px-1 py-0" />
      <span>{router}-router</span>
      <span className="text-white/30">·</span>
      <span className="tabular-nums text-amber-400/80">{confidence.toFixed(2)}</span>
      {agent && (
        <>
          <span className="text-white/30">·</span>
          <span className={AGENT_META[agent].text}>→ {AGENT_META[agent].label}</span>
        </>
      )}
    </span>
  );
}

function AgentBadge({ agent, lead }: { agent: AgentId; lead?: boolean }) {
  const meta = AGENT_META[agent];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em]',
        meta.chip
      )}
    >
      <Icon className="size-3" />
      {meta.label}
      {lead && <span className="text-white/50">·LEAD</span>}
    </span>
  );
}

function TeamBanner({
  team,
}: {
  team: { agents: AgentId[]; lead: AgentId; mission: string };
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2"
    >
      <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/40">
        Fusion mission
      </span>
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-white/65" title={team.mission}>
        “{team.mission}”
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {team.agents.map((a) => (
          <AgentBadge key={a} agent={a} lead={a === team.lead} />
        ))}
      </span>
    </motion.div>
  );
}

/* --------------------------- HUMAIN reasoning UI ---------------------------- */

function HumainTimeline({ steps, live = false }: { steps: HumainStep[]; live?: boolean }) {
  const lastActionIdx = steps.reduce(
    (acc, s, i) => (s.kind === 'action' ? i : acc),
    -1
  );
  return (
    <div className="makos-panel rounded-xl p-3">
      <p className="mb-2.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-white/35">
        <Brain className="size-3 text-rose-400/70" />
        HUMAIN reasoning
        {live && <Loader2 className="ml-1 size-3 animate-spin text-rose-400/60" />}
      </p>
      <ol className="relative space-y-0.5 pl-1">
        {/* vertical spine */}
        <span className="absolute bottom-2 left-[9px] top-2 w-px bg-gradient-to-b from-rose-400/25 via-white/[0.07] to-transparent" aria-hidden />
        {steps.map((s, i) => {
          if (s.kind === 'thought') {
            return (
              <motion.li
                key={i}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.22 }}
                className="relative flex items-start gap-2.5 rounded-md px-1.5 py-1.5"
              >
                <span className="relative z-10 mt-[3px] flex size-[13px] shrink-0 items-center justify-center rounded-full border border-rose-400/40 bg-[var(--mk-panel)]">
                  <Brain className="size-2 text-rose-300" />
                </span>
                <div className="min-w-0">
                  <p className="text-[12px] leading-relaxed text-white/70">
                    <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-rose-300/60">
                      T{s.step} ·{' '}
                    </span>
                    {s.text}
                  </p>
                </div>
              </motion.li>
            );
          }
          if (s.kind === 'action') {
            const vis = toolVisual(s.tool ?? '');
            const Icon = vis.icon;
            const pending = live && i === lastActionIdx && !steps.slice(i + 1).some((x) => x.kind === 'observation');
            return (
              <motion.li
                key={i}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.22 }}
                className="relative flex items-center gap-2.5 rounded-md px-1.5 py-1.5"
              >
                <span className="relative z-10 flex size-[13px] shrink-0 items-center justify-center rounded-full border border-white/15 bg-[var(--mk-panel)]">
                  <Icon className={cn('size-2', vis.tone)} />
                </span>
                <span className="font-mono text-[11px] text-white/85">{s.tool}</span>
                <span className="hidden min-w-0 max-w-[46%] truncate font-mono text-[10px] text-white/30 sm:inline">
                  {s.text}
                </span>
                {pending && <Loader2 className="ml-auto size-3 shrink-0 animate-spin text-rose-400" />}
              </motion.li>
            );
          }
          // observation
          return (
            <ObservationRow key={i} step={s} />
          );
        })}
      </ol>
    </div>
  );
}

function ObservationRow({ step }: { step: HumainStep }) {
  const [open, setOpen] = React.useState(false);
  const ok = step.ok !== false;
  return (
    <li className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-white/[0.03]"
      >
        <span
          className={cn(
            'relative z-10 flex size-[13px] shrink-0 items-center justify-center rounded-full border bg-[var(--mk-panel)]',
            ok ? 'border-emerald-400/40' : 'border-[#ff4d2e]/40'
          )}
        >
          {ok ? (
            <CheckCircle2 className="size-2 text-emerald-400" />
          ) : (
            <XCircle className="size-2 text-[#ff6a4d]" />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-white/40">{step.text}</span>
        {step.durationMs !== undefined && (
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-white/30">
            {step.durationMs}ms
          </span>
        )}
        <span
          className={cn(
            'shrink-0 font-mono text-[10px] text-white/25 transition-transform',
            open && 'rotate-90'
          )}
        >
          ›
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.pre
            key="obs"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="mx-6 mb-1 max-h-48 overflow-auto rounded-md border border-white/[0.06] bg-black/40 p-2.5 font-mono text-[10px] leading-relaxed text-white/55"
          >
            {step.text}
          </motion.pre>
        )}
      </AnimatePresence>
    </li>
  );
}

function MemoryChip({
  chip,
}: {
  chip: { action: 'saved' | 'recalled'; content: string; scope?: string };
}) {
  const saved = chip.action === 'saved';
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-start gap-2 rounded-lg border border-rose-400/20 bg-rose-400/[0.04] px-3 py-1.5"
    >
      <BookMarked className={cn('mt-0.5 size-3.5 shrink-0', saved ? 'text-rose-300' : 'text-rose-400/60')} />
      <div className="min-w-0">
        <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-rose-300/70">
          {saved ? 'MEMORY SAVED' : 'MEMORY RECALLED'}
          {chip.scope ? ` · ${chip.scope}` : ''}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-white/55" title={chip.content}>
          {chip.content}
        </p>
      </div>
    </motion.div>
  );
}

function SkillChip({
  chip,
}: {
  chip: { action: 'created' | 'used' | 'applied'; name: string; description?: string };
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.05] px-3 py-1.5"
    >
      <Sparkles className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
      <div className="min-w-0">
        <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-amber-300/80">
          SKILL {chip.action === 'created' ? 'CREATED' : chip.action.toUpperCase()} - SELF-IMPROVEMENT
        </p>
        <p className="mt-0.5 text-[11px] font-medium text-white/75">{chip.name}</p>
        {chip.description && (
          <p className="truncate text-[10px] text-white/40" title={chip.description}>
            {chip.description}
          </p>
        )}
      </div>
    </motion.div>
  );
}

/* ------------------------------- shared widgets ----------------------------- */

function AgentTimeline({ steps }: { steps: FusionStepState[] }) {
  return (
    <div className="makos-panel rounded-xl p-3">
      <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-white/35">
        Mission timeline
      </p>
      <ol className="space-y-1">
        {steps.map((s) => {
          const meta = AGENT_META[s.agent];
          return (
            <motion.li
              key={s.index}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.2, delay: Math.min(s.index * 0.04, 0.2) }}
              className="flex items-center gap-2.5 rounded-md px-1.5 py-1"
            >
              <span
                className={cn(
                  'size-2 shrink-0 rounded-full transition-opacity',
                  meta.dot,
                  s.status === 'queued' && 'opacity-25'
                )}
                style={s.status === 'running' ? { boxShadow: '0 0 10px currentColor' } : undefined}
              />
              <span className={cn('w-11 shrink-0 font-mono text-[10px] uppercase tracking-[0.14em]', meta.text)}>
                {meta.label}
              </span>
              <span className="shrink-0 font-mono text-[11px] text-white/75">{s.tool}</span>
              <span className="hidden min-w-0 flex-1 truncate font-mono text-[10px] text-white/30 sm:inline">
                {s.status === 'error' && s.detail ? s.detail : s.label}
              </span>
              {s.status === 'queued' && <Clock className="ml-auto size-3 shrink-0 text-white/20" />}
              {s.status === 'running' && (
                <Loader2 className="ml-auto size-3 shrink-0 animate-spin text-amber-400" />
              )}
              {s.status === 'ok' && (
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  <CheckCircle2 className="size-3 text-emerald-400/80" />
                  <span className="font-mono text-[10px] tabular-nums text-white/35">
                    {s.durationMs}ms
                  </span>
                </span>
              )}
              {s.status === 'error' && <XCircle className="ml-auto size-3 shrink-0 text-[#ff6a4d]" />}
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}

function StreamStatus({ stream }: { stream: StreamState }) {
  const running = stream.steps.find((s) => s.status === 'running');
  let label = 'ROUTING THROUGH KERNEL…';
  if (stream.humainSteps.length > 0) {
    label = 'HUMAIN IS REASONING…';
  } else if (running) {
    const meta = AGENT_META[running.agent];
    label = `${meta.label} EXECUTING ${running.tool.toUpperCase()}…`;
  } else if (stream.team) {
    label = stream.artifacts.length > 0 ? 'SYNTHESIZING THE ANSWER…' : 'COMPOSING THE MISSION…';
  }
  return (
    <p className="flex items-center gap-2 font-mono text-xs text-white/40">
      <span className="animate-boot-blink text-rose-400">&gt;</span>
      {label}
    </p>
  );
}

function ArtifactCard({
  artifact,
  fromAgent,
  tileIndex,
  tileCount,
}: {
  artifact: Artifact;
  fromAgent?: AgentId;
  tileIndex?: number;
  tileCount?: number;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [showData, setShowData] = React.useState(false);

  const isChart = artifact.type === 'chart';
  const expandable = isChart || artifact.type === 'report' || artifact.type === 'table';

  let dataCols: string[] = [];
  let dataRows: Record<string, string | number | null>[] = [];
  if (isChart && artifact.data.length > 0) {
    dataCols = Object.keys(artifact.data[0]);
    dataRows = artifact.data;
  } else if (artifact.type === 'table') {
    dataCols = artifact.columns;
    dataRows = artifact.rows;
  } else if (artifact.type === 'metrics') {
    dataCols = ['metric', 'value'];
    dataRows = artifact.items.map((i) => ({ metric: i.label, value: i.value }));
  }
  const hasDataView = dataCols.length > 0;

  return (
    <motion.div layout className="makos-panel overflow-hidden rounded-xl">
      <div className="flex items-center gap-2 border-b border-white/[0.05] px-3 py-1.5">
        {fromAgent && (
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em]',
              AGENT_META[fromAgent].chip
            )}
          >
            {AGENT_META[fromAgent].label}
          </span>
        )}
        {tileCount !== undefined && tileCount > 1 && tileIndex !== undefined && (
          <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.16em] text-white/35">
            TILE {tileIndex + 1}/{tileCount}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {hasDataView && (
            <button
              type="button"
              onClick={() => setShowData((v) => !v)}
              aria-pressed={showData}
              className={cn(
                'flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] transition-colors',
                showData
                  ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                  : 'border-white/10 text-white/40 hover:border-white/25 hover:text-white/70'
              )}
            >
              <Table2 className="size-2.5" />
              DATA
            </button>
          )}
          {expandable && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-pressed={expanded}
              className={cn(
                'flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] transition-colors',
                expanded
                  ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
                  : 'border-white/10 text-white/40 hover:border-white/25 hover:text-white/70'
              )}
            >
              {expanded ? <Minimize2 className="size-2.5" /> : <Maximize2 className="size-2.5" />}
              {expanded ? 'COLLAPSE' : 'IN DEPTH'}
            </button>
          )}
        </span>
      </div>

      <div className="p-2">
        <div
          className={cn(
            'transition-[height] duration-300',
            expanded ? 'h-[24rem] md:h-[28rem]' : 'h-60 md:h-72'
          )}
        >
          <ArtifactRenderer artifact={artifact} compact="tile" className="h-full" />
        </div>
      </div>

      <AnimatePresence initial={false}>
        {showData && hasDataView && (
          <motion.div
            key="data"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="overflow-hidden border-t border-white/[0.05]"
          >
            <div className="max-h-64 overflow-auto">
              <table className="w-full border-collapse font-mono text-[11px]">
                <thead className="sticky top-0 bg-[var(--mk-panel)]">
                  <tr>
                    {dataCols.map((c) => (
                      <th
                        key={c}
                        className="border-b border-white/[0.08] px-2.5 py-1.5 text-left font-normal uppercase tracking-[0.12em] text-white/40"
                      >
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dataRows.slice(0, 200).map((r, i) => (
                    <tr key={i} className="odd:bg-white/[0.015]">
                      {dataCols.map((c) => (
                        <td key={c} className="border-b border-white/[0.03] px-2.5 py-1 text-white/70">
                          {r[c] === null || r[c] === undefined ? ' - ' : String(r[c])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-3 py-1 font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
              {Math.min(dataRows.length, 200)} of {dataRows.length} rows
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function ToolChip({ trace }: { trace: ToolTrace }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md border border-white/[0.07] bg-black/30 px-2.5 py-1.5 text-left transition-colors hover:border-white/15">
        <Zap className="size-3 shrink-0 text-amber-400/80" />
        <span className="shrink-0 font-mono text-[11px] text-amber-200/80">{trace.name}</span>
        <span className="truncate font-mono text-[11px] text-white/40">{trace.detail}</span>
        {trace.durationMs !== undefined && (
          <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-white/30">
            {trace.durationMs}ms
          </span>
        )}
        <span
          className={cn(
            'shrink-0 font-mono text-[10px] text-white/30 transition-transform',
            open && 'rotate-90'
          )}
        >
          ›
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="mt-1 max-h-40 overflow-auto rounded-md border border-white/[0.06] bg-black/40 p-2.5 font-mono text-[11px] leading-relaxed text-white/60">
          {trace.detail}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

function AssistantBubble({
  message,
  onFollowUp,
}: {
  message: ChatMessage;
  onFollowUp: (prompt: string) => void;
}) {
  const followUps = React.useMemo(() => followUpsFor(message), [message]);
  const isHumain = message.plane === 'humain';
  return (
    <div className="w-full max-w-[92%] space-y-2 sm:max-w-[80%]">
      <div className="flex flex-wrap items-center gap-2">
        {isHumain ? (
          <span className="inline-flex items-center gap-1.5 rounded border border-rose-400/30 bg-rose-400/[0.07] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em] text-rose-300">
            <Brain className="size-3" />
            HUMAIN
          </span>
        ) : (
          <PlaneBadge plane={message.plane} />
        )}
        {message.team && message.team.length > 0 ? (
          <span className="flex flex-wrap items-center gap-1.5">
            {message.team.map((a) => (
              <AgentBadge key={a} agent={a} />
            ))}
            {message.mission && (
              <span className="font-mono text-[10px] text-white/35" title={message.mission}>
                · “{message.mission}”
              </span>
            )}
          </span>
        ) : (
          message.agentId && (
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/35">
              VIA {AGENT_META[message.agentId].label}
            </span>
          )
        )}
      </div>
      {message.humainSteps && message.humainSteps.length > 0 && (
        <HumainTimeline steps={message.humainSteps} />
      )}
      {message.content.trim() && (
        <div className="makos-panel rounded-2xl rounded-tl-md px-4 py-2.5">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-white/85">{message.content}</p>
        </div>
      )}
      {message.artifacts?.map((a, i) => (
        <ArtifactCard
          key={`m-art-${i}`}
          artifact={a}
          tileIndex={i}
          tileCount={message.artifacts?.length}
        />
      ))}
      {followUps.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {followUps.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => onFollowUp(f)}
              className="rounded-full border border-white/10 bg-white/[0.02] px-2.5 py-1 font-mono text-[10px] text-white/45 transition-colors hover:border-rose-400/40 hover:text-rose-200"
            >
              {f} →
            </button>
          ))}
        </div>
      )}
      {message.toolCalls?.map((t, i) => (
        <ToolChip key={`m-tool-${i}`} trace={t} />
      ))}
    </div>
  );
}

function ChatEmpty({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="mx-auto flex h-full max-w-xl flex-col items-center justify-center py-10 text-center"
    >
      <div className="relative mb-5 flex size-16 items-center justify-center rounded-2xl border border-rose-400/25 bg-rose-400/[0.05]">
        <span
          className="animate-glow-breathe absolute inset-0 rounded-2xl"
          style={{ boxShadow: '0 0 40px rgba(244,63,94,0.2)' }}
        />
        <Brain className="size-7 text-rose-300" />
      </div>
      <h2 className="font-mono text-sm uppercase tracking-[0.3em] text-white/80">
        HUMAIN MASTER AGENT ONLINE
      </h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-white/45">
        One conversation. Every capability. I reason step by step in the open, command the Mercury ·
        Venus · Mars planes, dispatch ATLAS and NOVA, search the live web, remember across sessions,
        and write my own skills. Ask anything - or type <span className="font-mono text-rose-300/80">/</span> for commands.
      </p>
      <div className="mt-6 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s, i) => (
          <motion.button
            key={s.label}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 + i * 0.06, duration: 0.25 }}
            whileHover={{ y: -2 }}
            onClick={() => onPick(s.prompt)}
            className="makos-panel group rounded-lg p-3 text-left"
          >
            <span className="flex items-center justify-between">
              <KernelLabel>{s.label}</KernelLabel>
              <PlaneBadge plane={s.plane} className="scale-90" />
            </span>
            <span className="mt-1 block text-xs text-white/60 transition-colors group-hover:text-white/85">
              {s.prompt}
            </span>
          </motion.button>
        ))}
      </div>
      <div className="mt-6 w-full max-w-xs space-y-2">
        <Skeleton className="h-2 w-full bg-white/[0.05]" />
        <div className="flex justify-center gap-2">
          <Skeleton className="size-1.5 rounded-full bg-white/10" />
          <Skeleton className="size-1.5 rounded-full bg-white/10" />
          <Skeleton className="size-1.5 rounded-full bg-white/10" />
        </div>
      </div>
    </motion.div>
  );
}
