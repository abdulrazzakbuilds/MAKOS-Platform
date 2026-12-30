'use client';

/**
 * HumainChat - the HUMAIN agent console. The primary surface of MAKOS.
 * Mature document-flow UX: right-aligned user rows, instrument-style tool
 * cards, live working panel with tool chips, replayable session timelines,
 * artifacts. Consumes the SSE stream of POST /api/humain/chat directly.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Bot,
  Brain,
  Check,
  ChevronDown,
  Database,
  FlaskConical,
  Globe,
  LayoutGrid,
  LineChart,
  Play,
  Save,
  Search,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Artifact } from '@/types/makos';
import type { HumainEvent, HumainSessionDetail, HumainStreamEvent, TodoItem } from '@/types/humain';
import { getHumainSession } from './api';
import { ArtifactRenderer } from './ArtifactRenderer';
import { OrbitalMark } from './OrbitalMark';
import { FadeIn, KernelLabel, QUIET_EASE, Skeleton, StatusDot } from './shared';
import { useMakosStore } from './store';

/* --------------------------------- model ---------------------------------- */

interface LocalMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  events: HumainEvent[];
  artifacts: Artifact[];
  llmCalls: number;
  toolCalls: number;
  durationMs: number;
  createdAt: string;
  failed?: boolean;
}

interface RunState {
  phase: 'working' | 'final';
  workingText: string;
  finalText: string;
  events: HumainEvent[];
  artifacts: Artifact[];
  iteration: { current: number; max: number } | null;
  memoryRecall: string[] | null;
  toolCalls: number;
  startedAt: number;
}

type ToolItem = {
  kind: 'tool';
  callId: string;
  name: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  result?: string;
  durationMs?: number;
  done: boolean;
};
type TodoRender = { kind: 'todo'; todos: TodoItem[] };
type MemoryRender = { kind: 'memory'; action: string; target: string; content?: string };
type DelegationRender = { kind: 'delegation'; goal: string; status: string; result?: string };
type SkillRender = { kind: 'skill'; action: string; name: string };
type RenderItem = ToolItem | TodoRender | MemoryRender | DelegationRender | SkillRender;

/** Merge raw timeline events into renderable items (tool pairs joined, latest plan kept). */
function deriveTimeline(events: HumainEvent[]): RenderItem[] {
  const items: RenderItem[] = [];
  for (const ev of events) {
    if (ev.kind === 'tool_call') {
      items.push({ kind: 'tool', callId: ev.callId, name: ev.name, args: ev.args, done: false });
    } else if (ev.kind === 'tool_result') {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.kind === 'tool' && it.callId === ev.callId && !it.done) {
          it.ok = ev.ok;
          it.result = ev.result;
          it.durationMs = ev.durationMs;
          it.done = true;
          break;
        }
      }
    } else if (ev.kind === 'todo') {
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].kind === 'todo') items.splice(i, 1);
      }
      items.push({ kind: 'todo', todos: ev.todos });
    } else if (ev.kind === 'memory') {
      items.push({ kind: 'memory', action: ev.action, target: ev.target, content: ev.content });
    } else if (ev.kind === 'delegation') {
      const existing = items.find(
        (it): it is DelegationRender => it.kind === 'delegation' && it.goal === ev.goal
      );
      if (existing) {
        existing.status = ev.status;
        if (ev.result !== undefined) existing.result = ev.result;
      } else {
        items.push({ kind: 'delegation', goal: ev.goal, status: ev.status, result: ev.result });
      }
    } else if (ev.kind === 'skill') {
      items.push({ kind: 'skill', action: ev.action, name: ev.name });
    }
  }
  return items;
}

const TOOL_ICON: Record<string, React.ElementType> = {
  sql_query: Database,
  list_datasets: Database,
  profile_dataset: Search,
  create_visualization: LineChart,
  build_dashboard: LayoutGrid,
  data_mining: FlaskConical,
  knowledge_search: BookOpen,
  knowledge_add: BookOpen,
  web_search: Globe,
  web_read: Globe,
  run_task: Play,
  memory_save: Brain,
  memory_search: Brain,
  skill_create: Sparkles,
  skill_list: Sparkles,
  system_status: Activity,
  dispatch_agent: Bot,
};

function fmtTime(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

function fmtSecs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ' - ';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 1000)}s`;
}

/* ------------------------------- markdown ---------------------------------- */

const MD_STYLES = cn(
  'text-[15px] leading-[1.75] text-zinc-100 break-words',
  '[&_a]:text-amber-300 [&_a]:underline [&_a]:decoration-amber-300/30 [&_a:hover]:decoration-amber-300 [&_a]:break-words',
  '[&_strong]:font-semibold [&_strong]:text-white',
  '[&_h1]:mb-1 [&_h1]:mt-5 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:text-white',
  '[&_h2]:mb-1 [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-white',
  '[&_h3]:mb-1 [&_h3]:mt-4 [&_h3]:text-[15px] [&_h3]:font-semibold [&_h3]:text-white',
  '[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0',
  '[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5',
  '[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_li]:my-0.5 [&_li>p]:my-0',
  '[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-white/15 [&_blockquote]:pl-3 [&_blockquote]:text-zinc-400',
  '[&_code]:rounded [&_code]:bg-white/[0.07] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13px] [&_code]:text-amber-200/90',
  '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-white/[0.07] [&_pre]:bg-black/50 [&_pre]:p-3.5',
  '[&_pre_code]:rounded-none [&_pre_code]:bg-transparent [&_pre_code]:px-0 [&_pre_code]:py-0 [&_pre_code]:text-[12.5px] [&_pre_code]:leading-relaxed [&_pre_code]:text-zinc-300',
  '[&_table]:my-3 [&_table]:w-full [&_table]:text-[13px]',
  '[&_th]:border-b [&_th]:border-white/[0.06] [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:text-zinc-500',
  '[&_td]:border-b [&_td]:border-white/[0.05] [&_td]:px-2 [&_td]:py-1.5',
  '[&_hr]:my-4 [&_hr]:border-white/10'
);

function Markdown({ content }: { content: string }) {
  return (
    <div className={MD_STYLES}>
      <ReactMarkdown>{content}</ReactMarkdown>
    </div>
  );
}

/* ------------------------------ timeline parts ----------------------------- */

function ToolStatus({ item }: { item: ToolItem }) {
  if (!item.done) {
    return (
      <span className="flex shrink-0 items-center" role="status" aria-label="running">
        <StatusDot name="amber" />
      </span>
    );
  }
  return item.ok ? (
    <Check className="size-3.5 shrink-0 text-emerald-400" aria-label="ok" />
  ) : (
    <X className="size-3.5 shrink-0 text-[#ff8a70]" aria-label="failed" />
  );
}

function ToolCard({ item }: { item: ToolItem }) {
  const [open, setOpen] = React.useState(item.done && item.ok === false);
  const Icon = TOOL_ICON[item.name] ?? Wrench;
  return (
    <div className="quiet-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-9 w-full items-center gap-2.5 px-2.5 py-1.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-amber-400/40"
      >
        <Icon className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-300">{item.name}</span>
        <ToolStatus item={item} />
        {item.durationMs != null && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-500">{fmtSecs(item.durationMs)}</span>
        )}
        <ChevronDown
          className={cn('size-3.5 shrink-0 text-zinc-500 transition-transform duration-200', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: QUIET_EASE }}
            className="overflow-hidden"
          >
            <div className="border-t border-white/[0.05] px-2.5 py-2">
              {item.result ? (
                <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-400">
                  {item.result}
                </pre>
              ) : (
                <p className="font-mono text-[11px] text-zinc-500">{item.done ? 'no output' : 'running…'}</p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TodoStatusIcon({ status }: { status: TodoItem['status'] }) {
  if (status === 'completed') {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-emerald-400/40 bg-emerald-400/15">
        <Check className="size-3 text-emerald-400" />
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-amber-400/40 bg-amber-400/10">
        <span className="size-1.5 animate-pulse-dot rounded-full bg-amber-400" />
      </span>
    );
  }
  if (status === 'cancelled') {
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-white/15">
        <X className="size-3 text-zinc-600" />
      </span>
    );
  }
  return <span className="size-4 shrink-0 rounded-[4px] border border-white/20" aria-hidden />;
}

function TodoCard({ todos }: { todos: TodoItem[] }) {
  const done = todos.filter((t) => t.status === 'completed').length;
  return (
    <div className="quiet-card p-2.5">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[12px] font-medium text-zinc-500">Execution plan</p>
        <span className="font-mono text-[11px] tabular-nums text-zinc-600">
          {done}/{todos.length}
        </span>
      </div>
      <ul className="space-y-1.5">
        {todos.map((t) => (
          <li key={t.id} className="flex items-start gap-2.5">
            <span className="mt-0.5">
              <TodoStatusIcon status={t.status} />
            </span>
            <span
              className={cn(
                'text-[13px] leading-snug text-zinc-300',
                t.status === 'cancelled' && 'text-zinc-600 line-through',
                t.status === 'completed' && 'text-zinc-400'
              )}
            >
              {t.content}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MemoryChip({ action, content }: { action: string; target: string; content?: string }) {
  const label = content ? content : `${action} memory`;
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-emerald-400/20 px-2 py-0.5 text-[12px] text-emerald-300/90">
      <Save className="size-2.5 shrink-0" aria-hidden />
      <span className="truncate">remembered: {label}</span>
    </span>
  );
}

function SkillChip({ action, name }: { action: string; name: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-amber-400/25 px-2 py-0.5 text-[12px] text-amber-300/90">
      <Sparkles className="size-2.5 shrink-0" aria-hidden />
      <span className="truncate">skill {action}: {name}</span>
    </span>
  );
}

function DelegationCard({ goal, status, result }: { goal: string; status: string; result?: string }) {
  const [open, setOpen] = React.useState(false);
  const running = /running|pending|spawn/i.test(status);
  const failed = /error|fail/i.test(status);
  return (
    <div className="quiet-card p-2.5">
      <div className="flex items-start gap-2.5">
        <Bot className="mt-0.5 size-4 shrink-0 text-zinc-500" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-snug text-zinc-300">
            <span className="text-zinc-500">Spawned subagent:</span> {goal}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[12px]',
                running
                  ? 'border-amber-400/25 text-amber-300/90'
                  : failed
                    ? 'border-[#ff4d2e]/25 text-[#ff8a70]'
                    : 'border-emerald-400/25 text-emerald-300/90'
              )}
            >
              {running ? (
                <StatusDot name="amber" />
              ) : failed ? (
                <StatusDot name="vermilion" pulse={false} />
              ) : (
                <StatusDot name="emerald" pulse={false} />
              )}
              {status}
            </span>
            {result && (
              <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                className="inline-flex items-center gap-1 text-[12px] text-zinc-500 transition-colors hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/40"
              >
                result
                <ChevronDown className={cn('size-3 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
              </button>
            )}
          </div>
          <AnimatePresence initial={false}>
            {open && result && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.24, ease: QUIET_EASE }}
                className="overflow-hidden"
              >
                <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/[0.05] bg-black/30 p-2.5 font-mono text-xs leading-relaxed text-zinc-400">
                  {result}
                </pre>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function MessageTimeline({ events }: { events: HumainEvent[] }) {
  const items = React.useMemo(() => deriveTimeline(events), [events]);
  if (items.length === 0) return null;
  return (
    <div className="mt-3 space-y-2">
      {items.map((item, i) => {
        if (item.kind === 'tool') return <ToolCard key={item.callId || i} item={item} />;
        if (item.kind === 'todo') return <TodoCard key={`todo-${i}`} todos={item.todos} />;
        if (item.kind === 'memory') return <MemoryChip key={`mem-${i}`} {...item} />;
        if (item.kind === 'delegation') return <DelegationCard key={`del-${i}`} {...item} />;
        return <SkillChip key={`skill-${i}`} {...item} />;
      })}
    </div>
  );
}

/* ------------------------------ message views ------------------------------ */

function UserBubble({ content }: { content: string }) {
  return (
    <FadeIn className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-white/[0.05] px-4 py-2.5 text-[14px] leading-relaxed text-zinc-100">
        {content}
      </div>
    </FadeIn>
  );
}

function AssistantMessage({
  content,
  events,
  artifacts,
  createdAt,
  meta,
  failed,
  streaming,
}: {
  content: string;
  events: HumainEvent[];
  artifacts: Artifact[];
  createdAt?: string;
  meta?: { llmCalls: number; toolCalls: number; durationMs: number };
  failed?: boolean;
  streaming?: boolean;
}) {
  return (
    <FadeIn className="flex gap-3">
      <OrbitalMark size={26} active={streaming} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[13px] font-medium text-zinc-300">HUMAIN</span>
          {createdAt && <span className="font-mono text-[11px] tabular-nums text-zinc-600">{fmtTime(createdAt)}</span>}
          {failed && (
            <span className="rounded border border-[#ff4d2e]/30 bg-[#ff4d2e]/10 px-1.5 py-0.5 text-[11px] text-[#ff8a70]">
              interrupted
            </span>
          )}
          {meta && (
            <span className="ml-auto text-[11px] tabular-nums text-zinc-600">
              {meta.llmCalls} llm · {meta.toolCalls} tools · {fmtSecs(meta.durationMs)}
            </span>
          )}
        </div>
        {(content || streaming) && (
          <Markdown content={content} />
        )}
        {streaming && content.length === 0 && (
          <span className="flex items-center gap-1.5 py-2" role="status" aria-label="working">
            <span className="size-1.5 animate-pulse-dot rounded-full bg-zinc-500" />
            <span className="size-1.5 animate-pulse-dot rounded-full bg-zinc-500 [animation-delay:0.45s]" />
            <span className="size-1.5 animate-pulse-dot rounded-full bg-zinc-500 [animation-delay:0.9s]" />
          </span>
        )}
        {artifacts.length > 0 && (
          <div className="mt-3 space-y-3">
            {artifacts.map((a, i) => (
              <FadeIn key={`${a.type}-${i}`} index={i + 1}>
                <ArtifactRenderer artifact={a} />
              </FadeIn>
            ))}
          </div>
        )}
        <MessageTimeline events={events} />
      </div>
    </FadeIn>
  );
}

/* ------------------------------ working panel ------------------------------ */

function WorkingPanel({ run }: { run: RunState }) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const toolItems = React.useMemo(
    () => deriveTimeline(run.events).filter((it): it is ToolItem => it.kind === 'tool'),
    [run.events]
  );
  const elapsed = Math.max(0, Math.floor((now - run.startedAt) / 1000));
  const showWorkingText = run.phase === 'working' && run.workingText.length > 0;

  return (
    <div className="sticky bottom-0 z-10 -mx-4 bg-gradient-to-t from-[#05060a] via-[#05060a]/95 to-transparent px-4 pb-2 pt-6">
      <div className="quiet-card p-3">
        <div className="flex items-center gap-3">
          <OrbitalMark size={26} active />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-zinc-300">Executing</p>
            <p className="truncate text-[12px] tabular-nums text-zinc-500">
              {run.iteration ? `iter ${run.iteration.current}/${run.iteration.max}` : 'thinking'}
              {run.memoryRecall ? ` · ${run.memoryRecall.length} memories recalled` : ''}
              {run.toolCalls > 0 ? ` · ${run.toolCalls} tool${run.toolCalls === 1 ? '' : 's'}` : ''}
              {run.phase === 'final' ? ' · writing answer' : ''}
            </p>
          </div>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-600">{elapsed}s</span>
        </div>

        {toolItems.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {toolItems.slice(-8).map((t) => (
              <span
                key={t.callId}
                className={cn(
                  'inline-flex max-w-[230px] items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px]',
                  !t.done
                    ? 'border-white/[0.07] bg-white/[0.02] text-zinc-300'
                    : t.ok
                      ? 'border-white/[0.06] bg-white/[0.02] text-zinc-400'
                      : 'border-[#ff4d2e]/25 bg-[#ff4d2e]/[0.05] text-[#ff8a70]'
                )}
              >
                {!t.done ? (
                  <StatusDot name="amber" />
                ) : t.ok ? (
                  <StatusDot name="emerald" pulse={false} />
                ) : (
                  <StatusDot name="vermilion" pulse={false} />
                )}
                <span className="truncate font-mono">{t.name}</span>
                {t.durationMs != null && (
                  <span className="shrink-0 font-mono tabular-nums text-zinc-500">{(t.durationMs / 1000).toFixed(1)}s</span>
                )}
              </span>
            ))}
          </div>
        )}

        <AnimatePresence initial={false}>
          {showWorkingText && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: QUIET_EASE }}
              className="overflow-hidden"
            >
              <div className="mt-2.5 max-h-24 overflow-y-auto">
                <p className="whitespace-pre-wrap text-[12px] italic leading-relaxed text-zinc-500">
                  {run.workingText}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ------------------------------- empty state ------------------------------- */

const SUGGESTIONS = [
  'Run a quarterly business review of Meridian Group with a formal report',
  'Analyze revenue and margin by division, chart it',
  'Which divisions carry the highest attrition risk?',
  'Search the web for industrial IoT market growth and cite sources',
];

function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-4 pb-10 pt-6 text-center">
      <FadeIn>
        <OrbitalMark size={56} />
      </FadeIn>
      <FadeIn index={1} className="mt-4">
        <KernelLabel>HUMAIN</KernelLabel>
      </FadeIn>
      <FadeIn index={2}>
        <h1 className="mt-2 text-[22px] font-semibold tracking-tight text-zinc-100">How can I help?</h1>
      </FadeIn>
      <FadeIn index={3}>
        <p className="mt-1.5 max-w-[34ch] text-[13px] leading-relaxed text-zinc-500">
          Autonomous operations agent - data, research, reporting, execution.
        </p>
      </FadeIn>
      <div className="mt-6 w-full max-w-md space-y-1.5 text-left">
        {SUGGESTIONS.map((s, i) => (
          <FadeIn key={s} index={i + 4}>
            <button
              type="button"
              onClick={() => onPick(s)}
              className="group flex w-full items-center gap-2.5 rounded-xl border border-white/[0.05] bg-white/[0.026] px-3.5 py-2.5 text-left text-[13px] leading-snug text-zinc-400 transition-colors duration-150 hover:border-white/[0.1] hover:bg-white/[0.04] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/50"
            >
              <span
                aria-hidden
                className="shrink-0 text-[12px] text-amber-400/80 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
              >
                →
              </span>
              <span className="min-w-0 flex-1">{s}</span>
            </button>
          </FadeIn>
        ))}
      </div>
    </div>
  );
}

/* --------------------------------- main ------------------------------------ */

export interface HumainChatProps {
  sessionId: string | null;
  onSessionCreated: (id: string, title: string) => void;
  onSessionActivity: () => void;
}

export function HumainChat({ sessionId, onSessionCreated, onSessionActivity }: HumainChatProps) {
  const [messages, setMessages] = React.useState<LocalMessage[]>([]);
  const [run, setRun] = React.useState<RunState | null>(null);
  const [input, setInput] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [loadingSession, setLoadingSession] = React.useState(false);

  const runRef = React.useRef<RunState | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const loadedSessionRef = React.useRef<string | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const atBottomRef = React.useRef(true);
  const taRef = React.useRef<HTMLTextAreaElement>(null);

  /* cross-view prompt hand-off (Agents view → HUMAIN) */
  const chatDraft = useMakosStore((s) => s.chatDraft);
  const setChatDraft = useMakosStore((s) => s.setChatDraft);
  React.useEffect(() => {
    if (chatDraft) {
      setInput(chatDraft);
      setChatDraft(null);
      taRef.current?.focus();
    }
  }, [chatDraft, setChatDraft]);

  /* apply run updates through ref+state together */
  const applyRun = React.useCallback((fn: (r: RunState) => RunState) => {
    if (!runRef.current) return;
    runRef.current = fn(runRef.current);
    setRun(runRef.current);
  }, []);

  /* stream one SSE event into run state */
  const handleStreamEvent = React.useCallback(
    (evt: HumainStreamEvent) => {
      switch (evt.type) {
        case 'session':
          loadedSessionRef.current = evt.sessionId;
          onSessionCreated(evt.sessionId, evt.title);
          break;
        case 'memory_recall':
          applyRun((r) => ({ ...r, memoryRecall: evt.memories }));
          break;
        case 'iteration_start':
          applyRun((r) => ({ ...r, iteration: { current: evt.iteration, max: evt.max } }));
          break;
        case 'delta':
          applyRun((r) => ({ ...r, workingText: r.workingText + evt.text }));
          break;
        case 'tool_call':
          applyRun((r) => ({
            ...r,
            toolCalls: r.toolCalls + 1,
            events: [...r.events, { kind: 'tool_call', callId: evt.callId, name: evt.name, args: evt.args }],
          }));
          break;
        case 'tool_result':
          applyRun((r) => ({
            ...r,
            events: [
              ...r.events,
              { kind: 'tool_result', callId: evt.callId, name: evt.name, ok: evt.ok, result: evt.result, durationMs: evt.durationMs },
            ],
          }));
          break;
        case 'artifact':
          applyRun((r) => ({ ...r, artifacts: [...r.artifacts, evt.artifact] }));
          break;
        case 'todo':
          applyRun((r) => ({ ...r, events: [...r.events, { kind: 'todo', todos: evt.todos }] }));
          break;
        case 'memory_op':
          applyRun((r) => ({
            ...r,
            events: [...r.events, { kind: 'memory', action: evt.action, target: evt.target, content: evt.content }],
          }));
          break;
        case 'delegation':
          applyRun((r) => ({
            ...r,
            events: [...r.events, { kind: 'delegation', goal: evt.goal, status: evt.status, result: evt.result }],
          }));
          break;
        case 'skill':
          applyRun((r) => ({ ...r, events: [...r.events, { kind: 'skill', action: evt.action, name: evt.name }] }));
          break;
        case 'final_start':
          applyRun((r) => ({ ...r, phase: 'final' }));
          break;
        case 'final_delta':
          applyRun((r) => ({ ...r, finalText: r.finalText + evt.text }));
          break;
        case 'done': {
          const r = runRef.current;
          if (r) {
            setMessages((m) => [
              ...m,
              {
                id: evt.messageId,
                role: 'assistant',
                content: r.finalText,
                events: r.events,
                artifacts: r.artifacts,
                llmCalls: evt.llmCalls,
                toolCalls: evt.toolCalls,
                durationMs: evt.durationMs,
                createdAt: new Date().toISOString(),
              },
            ]);
          }
          runRef.current = null;
          setRun(null);
          onSessionActivity();
          break;
        }
        case 'error': {
          const r = runRef.current;
          if (r && (r.finalText || r.events.length > 0)) {
            setMessages((m) => [
              ...m,
              {
                id: `err-${Date.now()}`,
                role: 'assistant',
                content: r.finalText,
                events: r.events,
                artifacts: r.artifacts,
                llmCalls: 0,
                toolCalls: r.toolCalls,
                durationMs: Date.now() - r.startedAt,
                createdAt: new Date().toISOString(),
                failed: true,
              },
            ]);
          }
          runRef.current = null;
          setRun(null);
          setError(evt.message);
          break;
        }
      }
    },
    [applyRun, onSessionActivity, onSessionCreated]
  );

  /* sending */
  const send = React.useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || runRef.current) return;
      setError(null);
      setInput('');
      const userMsg: LocalMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: trimmed,
        events: [],
        artifacts: [],
        llmCalls: 0,
        toolCalls: 0,
        durationMs: 0,
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, userMsg]);
      atBottomRef.current = true;

      const startedAt = Date.now();
      runRef.current = {
        phase: 'working',
        workingText: '',
        finalText: '',
        events: [],
        artifacts: [],
        iteration: null,
        memoryRecall: null,
        toolCalls: 0,
        startedAt,
      };
      setRun(runRef.current);

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const res = await fetch('/api/humain/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: trimmed, ...(sessionId ? { sessionId } : {}) }),
          signal: controller.signal,
        });
        if (!res.ok) {
          let msg = `${res.status} ${res.statusText}`;
          try {
            const body = (await res.json()) as { error?: string; message?: string };
            if (body?.error) msg = body.error;
            else if (body?.message) msg = body.message;
          } catch {
            /* non-JSON body */
          }
          throw new Error(msg);
        }
        if (!res.body) throw new Error('Agent stream unavailable');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const consumeLine = (raw: string) => {
          const line = raw.trim();
          if (!line.startsWith('data:')) return;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') return;
          try {
            handleStreamEvent(JSON.parse(payload) as HumainStreamEvent);
          } catch {
            /* skip malformed frame */
          }
        };
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) consumeLine(line);
          }
          if (buffer) consumeLine(buffer);
        } finally {
          reader.releaseLock();
        }

        /* stream ended without a done event - keep whatever we have */
        const r = runRef.current;
        if (r) {
          setMessages((m) => [
            ...m,
            {
              id: `end-${Date.now()}`,
              role: 'assistant',
              content: r.finalText,
              events: r.events,
              artifacts: r.artifacts,
              llmCalls: 0,
              toolCalls: r.toolCalls,
              durationMs: Date.now() - r.startedAt,
              createdAt: new Date().toISOString(),
              failed: true,
            },
          ]);
          runRef.current = null;
          setRun(null);
          setError('The stream ended before the agent finished. Try sending your message again.');
        }
      } catch (e) {
        if (controller.signal.aborted) return;
        const r = runRef.current;
        if (r && (r.finalText || r.events.length > 0)) {
          setMessages((m) => [
            ...m,
            {
              id: `err-${Date.now()}`,
              role: 'assistant',
              content: r.finalText,
              events: r.events,
              artifacts: r.artifacts,
              llmCalls: 0,
              toolCalls: r.toolCalls,
              durationMs: Date.now() - r.startedAt,
              createdAt: new Date().toISOString(),
              failed: true,
            },
          ]);
        }
        runRef.current = null;
        setRun(null);
        setError(e instanceof Error ? e.message : 'Agent link failure');
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [handleStreamEvent, sessionId]
  );

  /* abort on unmount */
  React.useEffect(() => {
    const abort = () => abortRef.current?.abort();
    window.addEventListener('beforeunload', abort);
    return () => {
      window.removeEventListener('beforeunload', abort);
      abortRef.current?.abort();
    };
  }, []);

  /* load a session from the server (replay messages) */
  React.useEffect(() => {
    if (!sessionId) {
      abortRef.current?.abort();
      runRef.current = null;
      setRun(null);
      setError(null);
      setMessages([]);
      loadedSessionRef.current = null;
      return;
    }
    if (loadedSessionRef.current === sessionId) return; // already live-synced
    loadedSessionRef.current = sessionId;

    abortRef.current?.abort();
    runRef.current = null;
    setRun(null);
    setError(null);
    setMessages([]);
    setLoadingSession(true);
    let cancelled = false;
    getHumainSession(sessionId)
      .then((detail: HumainSessionDetail) => {
        if (cancelled) return;
        setMessages(
          detail.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            events: m.events ?? [],
            artifacts: m.artifacts ?? [],
            llmCalls: m.llmCalls ?? 0,
            toolCalls: m.toolCalls ?? 0,
            durationMs: m.durationMs ?? 0,
            createdAt: m.createdAt,
          }))
        );
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? `Could not load session: ${e.message}` : 'Could not load session');
      })
      .finally(() => {
        if (!cancelled) setLoadingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  /* auto-scroll while pinned to bottom */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el || !atBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, run]);

  const onScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  }, []);

  /* composer auto-grow */
  const resizeTextarea = React.useCallback(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, []);

  const onKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        if (!run) void send(input);
      }
    },
    [input, run, send]
  );

  const showEmpty = !loadingSession && messages.length === 0 && !run;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* messages */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        aria-live="polite"
      >
        {showEmpty ? (
          <EmptyState onPick={(p) => void send(p)} />
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-5 px-4 pb-4 pt-5">
            {loadingSession && (
              <div className="space-y-6" aria-label="loading session">
                {[0, 1].map((i) => (
                  <div key={i} className="flex gap-3">
                    <Skeleton className="size-7 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-3 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {messages.map((m) =>
              m.role === 'user' ? (
                <UserBubble key={m.id} content={m.content} />
              ) : (
                <AssistantMessage
                  key={m.id}
                  content={m.content}
                  events={m.events}
                  artifacts={m.artifacts}
                  createdAt={m.createdAt}
                  meta={
                    m.durationMs > 0
                      ? { llmCalls: m.llmCalls, toolCalls: m.toolCalls, durationMs: m.durationMs }
                      : undefined
                  }
                  failed={m.failed}
                />
              )
            )}
            {run && (
              <AssistantMessage
                content={run.finalText}
                events={run.events}
                artifacts={run.artifacts}
                streaming
              />
            )}
            {run && <WorkingPanel run={run} />}
          </div>
        )}
      </div>

      {/* composer */}
      <div className="shrink-0 border-t border-white/[0.05] bg-[var(--mk-void)]">
        <div className="mx-auto w-full max-w-3xl px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3">
          {error && (
            <div
              role="alert"
              className="mb-2.5 flex items-start gap-2.5 rounded-lg border border-[#ff4d2e]/30 bg-[#ff4d2e]/[0.08] px-3.5 py-2.5"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#ff8a70]" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-[#ff8a70]">HUMAIN hit an error</p>
                <p className="break-words text-[12px] leading-snug text-[#ff8a70]/80">{error}</p>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="rounded-md p-1 text-[#ff8a70]/70 transition-colors hover:bg-white/[0.05] hover:text-[#ff8a70] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#ff4d2e]/50"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </div>
          )}
          <div className="flex items-end gap-2 rounded-xl border border-white/[0.06] bg-white/[0.026] py-1.5 pl-2 pr-1.5 transition-colors duration-150 focus-within:border-amber-400/30 focus-within:ring-1 focus-within:ring-amber-400/25">
            {run && <OrbitalMark size={22} active className="mb-2 ml-1" />}
            <textarea
              ref={taRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                resizeTextarea();
              }}
              onKeyDown={onKeyDown}
              rows={1}
              disabled={!!run}
              placeholder={run ? 'Tools are live…' : 'Message HUMAIN…'}
              aria-label="Message HUMAIN"
              className="max-h-36 min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 text-[14px] leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-600 disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => void send(input)}
              disabled={!!run || !input.trim()}
              aria-label={run ? 'Agent running' : 'Send message'}
              className="mb-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.07] bg-white/[0.05] text-zinc-400 transition-colors duration-150 hover:border-amber-400/40 hover:bg-amber-400/10 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[#05060a] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-white/[0.07] disabled:hover:bg-white/[0.05] disabled:hover:text-zinc-400"
            >
              {run ? <Square className="size-4" aria-hidden /> : <ArrowUp className="size-4" aria-hidden />}
            </button>
          </div>
          <p className="mt-2 hidden text-center text-[12px] text-zinc-600 sm:block">
            HUMAIN reasons autonomously and may call tools, query data, and search the web.
          </p>
        </div>
      </div>
    </div>
  );
}
