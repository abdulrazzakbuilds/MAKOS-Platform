'use client';

/**
 * The Agent console — where AI and human work end to end.
 * Every conversation is a real mission: the agent plans, calls tools,
 * reads knowledge and data, streams its answer with evidence.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUp,
  Ban,
  Brain,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  History,
  Loader2,
  MessageSquarePlus,
  ScrollText,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useConsole } from '../store';
import { Panel, SectionLabel, Dot, Empty, StateBadge, Btn } from '../primitives';
import { ArtifactView } from '../Artifacts';
import {
  streamHumainChat,
  humainSessions,
  humainSession,
  humainDeleteSession,
  humainOverview,
} from '../clients';
import type {
  HumainStreamEvent,
  HumainSessionSummary,
  HumainSessionDetail,
  HumainMessageView,
  TodoItem,
} from '@/types/humain';
import type { Artifact } from '@/types/makos';
import { cn } from '@/lib/utils';

/* ─────────────────────────── in-flight turn model ───────────────────────── */

interface ToolTrace {
  callId: string;
  name: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  result?: string;
  durationMs?: number;
}

interface TurnDraft {
  thinking: string;
  final: string;
  tools: ToolTrace[];
  todos: TodoItem[];
  artifacts: Artifact[];
  done: boolean;
  error?: string;
  llmCalls: number;
  toolCalls: number;
  durationMs: number;
}

const emptyTurn = (): TurnDraft => ({
  thinking: '',
  final: '',
  tools: [],
  todos: [],
  artifacts: [],
  done: false,
  llmCalls: 0,
  toolCalls: 0,
  durationMs: 0,
});

/* ─────────────────────────────── markdown-lite ────────────────────────────── */

/** Minimal safe renderer: bold, code, headings, lists, tables → React. */
function RichText({ text, className }: { text: string; className?: string }) {
  const blocks = React.useMemo(() => text.split(/\n{2,}/), [text]);
  return (
    <div className={cn('prose-answer', className)}>
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (/^#{1,3}\s/.test(lines[0])) {
          const level = lines[0].match(/^#+/)![0].length;
          const Tag = (['h1', 'h2', 'h3'] as const)[Math.min(level, 3) - 1];
          return <Tag key={i}>{inline(lines[0].replace(/^#+\s*/, ''))}</Tag>;
        }
        if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l))) {
          return (
            <ol key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>
              ))}
            </ol>
          );
        }
        /* Pipe table */
        if (lines.length >= 2 && /^\s*\|.*\|\s*$/.test(lines[0]) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[1])) {
          const cells = (r: string) => r.split('|').slice(1, -1).map((c) => c.trim());
          const head = cells(lines[0]);
          const body = lines.slice(2).map(cells);
          return (
            <table key={i}>
              <thead>
                <tr>{head.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr>
              </thead>
              <tbody>
                {body.map((r, j) => (
                  <tr key={j}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          );
        }
        return <p key={i}>{inline(block)}</p>;
      })}
    </div>
  );
}

function inline(s: string): React.ReactNode {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

/* ─────────────────────────────── view ────────────────────────────────────── */

export function AgentView() {
  const handoff = useConsole((s) => s.agentHandoff);
  const setHandoff = useConsole((s) => s.setAgentHandoff);
  const setKernelBusy = useConsole((s) => s.setKernelBusy);

  const [sessions, setSessions] = React.useState<HumainSessionSummary[]>([]);
  const [sessionId, setSessionId] = React.useState<string | null>(null);
  const [loadedSession, setLoadedSession] = React.useState<HumainMessageView[] | null>(null);
  const [turn, setTurn] = React.useState<TurnDraft | null>(null);
  const [draft, setDraft] = React.useState('');
  const [streaming, setStreaming] = React.useState(false);
  const [overview, setOverview] = React.useState<{ tools: number; memories: number; skills: number } | null>(null);
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const busyRef = React.useRef(false);

  const refreshSessions = React.useCallback(async () => {
    try {
      setSessions(await humainSessions());
    } catch {
      /* ignore */
    }
  }, []);

  React.useEffect(() => {
    refreshSessions();
    humainOverview()
      .then((o) => o && setOverview({ tools: o.tools.length, memories: o.memories, skills: o.skills }))
      .catch(() => {});
  }, [refreshSessions]);

  /* Load an existing session's transcript */
  React.useEffect(() => {
    if (!sessionId) {
      setLoadedSession(null);
      return;
    }
    humainSession(sessionId).then((d: HumainSessionDetail | null) => {
      setLoadedSession(d?.messages ?? []);
    });
  }, [sessionId]);

  const autoScroll = React.useCallback(() => {
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, []);

  /* ── the send path: one streamed turn ── */
  const send = React.useCallback(
    async (message: string, sid: string | null) => {
      if (busyRef.current || !message.trim()) return;
      busyRef.current = true;
      setStreaming(true);
      setKernelBusy(true);
      setTurn(emptyTurn());
      const ac = new AbortController();
      abortRef.current = ac;

      const onEvent = (ev: HumainStreamEvent) => {
        if (ev.type === 'session') {
          if (!sid) setSessionId(ev.sessionId);
          return;
        }
        setTurn((prev) => {
          const t = prev ?? emptyTurn();
          switch (ev.type) {
            case 'delta':
              return { ...t, thinking: t.thinking + ev.text };
            case 'final_start':
              return { ...t, final: '', thinking: t.thinking };
            case 'final_delta':
              return { ...t, final: t.final + ev.text };
            case 'tool_call':
              return {
                ...t,
                tools: [
                  ...t.tools.filter((x) => x.callId !== ev.callId),
                  { callId: ev.callId, name: ev.name, args: ev.args },
                ],
                toolCalls: t.toolCalls + 1,
              };
            case 'tool_result':
              return {
                ...t,
                tools: t.tools.map((x) =>
                  x.callId === ev.callId
                    ? { ...x, ok: ev.ok, result: ev.result, durationMs: ev.durationMs }
                    : x
                ),
              };
            case 'artifact':
              return { ...t, artifacts: [...t.artifacts, ev.artifact] };
            case 'todo':
              return { ...t, todos: ev.todos };
            case 'delegation':
              return {
                ...t,
                tools: [
                  ...t.tools,
                  { callId: `del_${t.tools.length}`, name: `delegate: ${ev.goal.slice(0, 60)}`, ok: ev.status === 'done', result: ev.result?.slice(0, 400) },
                ],
              };
            case 'done':
              return { ...t, done: true, llmCalls: ev.llmCalls, durationMs: ev.durationMs };
            case 'error':
              return { ...t, done: true, error: ev.message };
            default:
              return t;
          }
        });
        autoScroll();
      };

      try {
        await streamHumainChat(message, sid, onEvent, ac.signal);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setTurn((prev) =>
            prev ? { ...prev, done: true, error: (err as Error).message } : prev
          );
        }
      } finally {
        busyRef.current = false;
        setStreaming(false);
        setKernelBusy(false);
        abortRef.current = null;
        refreshSessions();
        autoScroll();
      }
    },
    [autoScroll, refreshSessions, setKernelBusy]
  );

  /* Consume hand-offs from Home / palette */
  React.useEffect(() => {
    if (handoff) {
      const { message, sessionId: sid } = handoff;
      setHandoff(null);
      if (sid) setSessionId(sid);
      send(message, sid ?? null);
    }
  }, [handoff, setHandoff, send]);

  const stop = () => abortRef.current?.abort();

  const newSession = () => {
    stop();
    setSessionId(null);
    setLoadedSession(null);
    setTurn(null);
    setDraft('');
  };

  const renderSession = sessionId || turn;

  return (
    <div className="flex h-full min-h-0">
      {/* ── Session sidebar ── */}
      <AnimatePresence>
        {(sidebarOpen || true) && (
          <aside
            className={cn(
              'hidden w-[248px] shrink-0 flex-col border-r border-border bg-sidebar lg:flex',
            )}
            aria-label="Agent sessions"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
              <SectionLabel>Sessions</SectionLabel>
              <Btn variant="ghost" size="xs" onClick={newSession} aria-label="New session">
                <MessageSquarePlus className="h-3.5 w-3.5" />
                New
              </Btn>
            </div>
            <div className="console-scroll min-h-0 flex-1 overflow-y-auto py-1">
              {sessions.length === 0 ? (
                <p className="px-3 py-6 text-center text-[12px] text-muted-foreground">
                  No sessions yet. Ask anything to begin.
                </p>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    className={cn(
                      'group relative flex items-center',
                      sessionId === s.id ? 'bg-accent' : 'hover:bg-accent/50'
                    )}
                  >
                    <button
                      onClick={() => {
                        newSession();
                        setSessionId(s.id);
                      }}
                      className="console-focus min-w-0 flex-1 px-3 py-2 text-left"
                    >
                      <div
                        className={cn(
                          'truncate text-[12.5px] font-medium',
                          sessionId === s.id ? 'text-accent-foreground' : 'text-foreground'
                        )}
                      >
                        {s.title}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-muted-foreground">
                        {s.messageCount} msgs
                      </div>
                    </button>
                    <button
                      onClick={async () => {
                        await humainDeleteSession(s.id).catch(() => {});
                        if (sessionId === s.id) newSession();
                        refreshSessions();
                      }}
                      className="console-focus mr-1.5 hidden rounded p-1 text-muted-foreground hover:text-red-600 group-hover:block"
                      aria-label={`Delete ${s.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
            {/* Tool belt summary */}
            {overview && (
              <div className="border-t border-border px-3.5 py-2.5">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[15px] font-semibold tabular-nums text-foreground">
                      {overview.tools}
                    </div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">tools</div>
                  </div>
                  <div>
                    <div className="text-[15px] font-semibold tabular-nums text-foreground">
                      {overview.memories}
                    </div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">memories</div>
                  </div>
                  <div>
                    <div className="text-[15px] font-semibold tabular-nums text-foreground">
                      {overview.skills}
                    </div>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">skills</div>
                  </div>
                </div>
              </div>
            )}
          </aside>
        )}
      </AnimatePresence>

      {/* ── Conversation ── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Session header (mobile: includes history) */}
        <div className="flex items-center gap-2 border-b border-border bg-card px-4 py-2 lg:hidden">
          <button
            onClick={() => setSidebarOpen(true)}
            className="console-focus flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12.5px] text-muted-foreground hover:bg-accent"
          >
            <History className="h-4 w-4" /> History
          </button>
          <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
            {renderSession ? 'Active session' : 'New session'}
          </span>
          <Btn variant="ghost" size="xs" onClick={newSession}>
            <MessageSquarePlus className="h-3.5 w-3.5" />
          </Btn>
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="console-scroll min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[780px] px-4 py-6">
            {!renderSession ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-primary/25 bg-accent text-primary">
                  <Brain className="h-5 w-5" />
                </div>
                <h2 className="mt-4 text-[19px] font-semibold tracking-tight text-foreground">
                  HUMAIN — the master agent
                </h2>
                <p className="mt-2 max-w-[44ch] text-[13.5px] leading-relaxed text-muted-foreground">
                  Ask anything about your company. The agent plans the mission, queries
                  the ledgers, reads the knowledge base and returns the answer with evidence.
                </p>
                <div className="mt-6 grid w-full max-w-[520px] gap-2 sm:grid-cols-2">
                  {[
                    'What led FY2024 revenue and by how much?',
                    'Summarise the expense policy in five bullets',
                    'Which projects are at risk and why?',
                    'Compare division margins and draft the review',
                  ].map((q) => (
                    <button
                      key={q}
                      onClick={() => send(q, sessionId)}
                      className="console-focus panel px-3.5 py-2.5 text-left text-[13px] text-foreground transition-colors hover:border-primary/40"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {/* Loaded transcript */}
                {loadedSession?.map((m) => (
                  <Message key={m.id} m={m} />
                ))}
                {/* Live turn */}
                {turn && <LiveTurn turn={turn} streaming={streaming} />}
              </>
            )}
          </div>
        </div>

        {/* Composer */}
        <div className="shrink-0 border-t border-border bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto flex w-full max-w-[780px] items-end gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  const msg = draft.trim();
                  if (!msg || streaming) return;
                  setDraft('');
                  send(msg, sessionId);
                }
              }}
              rows={1}
              placeholder="Ask anything — answers cite real data…"
              aria-label="Message the agent"
              className="console-focus console-scroll max-h-36 min-h-[42px] w-full resize-none rounded-md border border-border bg-background px-3 py-2.5 text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
            {streaming ? (
              <Btn variant="outline" size="md" onClick={stop} aria-label="Stop">
                <Ban className="h-4 w-4 text-red-600" />
              </Btn>
            ) : (
              <Btn
                variant="primary"
                size="md"
                disabled={!draft.trim()}
                onClick={() => {
                  const msg = draft.trim();
                  if (!msg) return;
                  setDraft('');
                  send(msg, sessionId);
                }}
                aria-label="Send"
              >
                <ArrowUp className="h-4 w-4" />
              </Btn>
            )}
          </div>
          <p className="mx-auto mt-1.5 max-w-[780px] text-[11px] text-muted-foreground">
            Enter to send · Shift+Enter for a new line · the agent cites its sources
          </p>
        </div>
      </div>

      {/* Mobile session sheet */}
      <AnimatePresence>
        {sidebarOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-stone-950/35 lg:hidden"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSidebarOpen(false);
            }}
          >
            <motion.aside
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="flex h-full w-[280px] flex-col bg-sidebar"
            >
              <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
                <SectionLabel>Sessions</SectionLabel>
                <button onClick={() => setSidebarOpen(false)} className="console-focus p-1 text-muted-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="console-scroll flex-1 overflow-y-auto py-1">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => {
                      newSession();
                      setSessionId(s.id);
                      setSidebarOpen(false);
                    }}
                    className="console-focus block w-full px-3 py-2 text-left hover:bg-accent/50"
                  >
                    <div className="truncate text-[12.5px] font-medium text-foreground">{s.title}</div>
                    <div className="mt-0.5 text-[10.5px] text-muted-foreground">{s.messageCount} msgs</div>
                  </button>
                ))}
              </div>
              <div className="border-t border-border p-2">
                <Btn variant="outline" size="sm" className="w-full" onClick={() => { newSession(); setSidebarOpen(false); }}>
                  <MessageSquarePlus className="h-3.5 w-3.5" /> New session
                </Btn>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─────────────────────────── transcript message ─────────────────────────── */

function Message({ m }: { m: HumainMessageView }) {
  const [openTools, setOpenTools] = React.useState(false);
  if (m.role === 'user') {
    return (
      <div className="mb-5 flex justify-end">
        <div className="max-w-[85%] rounded-md rounded-br-sm border border-primary/25 bg-accent px-3.5 py-2.5 text-[13.5px] leading-relaxed text-accent-foreground">
          {m.content}
        </div>
      </div>
    );
  }
  return (
    <div className="mb-7">
      {m.events?.some((e) => e.kind === 'tool_call' || e.kind === 'delegation') ? (
        <details className="mb-3" open={openTools} onToggle={(e) => setOpenTools((e.target as HTMLDetailsElement).open)}>
          <summary className="cursor-pointer select-none text-[11.5px] font-medium text-muted-foreground hover:text-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Wrench className="h-3 w-3" />
              {m.toolCalls} tool call{m.toolCalls === 1 ? '' : 's'}
              <ChevronRight className="h-3 w-3" />
            </span>
          </summary>
          <div className="mt-2 space-y-1.5">
            {m.events
              .filter((e) => e.kind === 'tool_result' || e.kind === 'delegation')
              .map((e, i) => {
                const name = e.kind === 'tool_result' ? e.name : 'delegation';
                const ok = e.kind === 'tool_result' ? e.ok : e.status === 'done';
                return (
                  <div key={i} className="panel px-3 py-2">
                    <div className="flex items-center gap-2 text-[12px]">
                      <Dot tone={ok ? 'ok' : 'fail'} />
                      <span className="font-mono text-[11.5px] text-foreground">{name}</span>
                      {e.kind === 'tool_result' && (
                        <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground">
                          {e.durationMs}ms
                        </span>
                      )}
                    </div>
                    {e.kind === 'tool_result' && e.result && (
                      <pre className="console-scroll mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                        {e.result.slice(0, 600)}
                      </pre>
                    )}
                  </div>
                );
              })}
          </div>
        </details>
      ) : null}
      {m.artifacts?.length > 0 && (
        <div className="mb-3 space-y-4">
          {m.artifacts.map((a, i) => (
            <ArtifactView key={i} artifact={a} />
          ))}
        </div>
      )}
      <RichText text={m.content} />
      <div className="mt-2 flex items-center gap-3 text-[10.5px] tabular-nums text-muted-foreground">
        {m.llmCalls > 0 && <span>{m.llmCalls} LLM</span>}
        {m.toolCalls > 0 && <span>{m.toolCalls} tools</span>}
        {m.durationMs > 0 && <span>{Math.round(m.durationMs / 100) / 10}s</span>}
      </div>
    </div>
  );
}

/* ───────────────────────────── live turn ────────────────────────────────── */

function LiveTurn({ turn, streaming }: { turn: TurnDraft; streaming: boolean }) {
  return (
    <div className="mb-7">
      {/* Tool belt */}
      {turn.tools.length > 0 && (
        <div className="mb-3 space-y-1.5">
          {turn.tools.map((t) => (
            <div key={t.callId} className="panel px-3 py-2">
              <div className="flex items-center gap-2 text-[12px]">
                {t.ok == null ? (
                  <Loader2 className="h-3 w-3 animate-spin text-primary" />
                ) : (
                  <Dot tone={t.ok ? 'ok' : 'fail'} />
                )}
                <span className="font-mono text-[11.5px] text-foreground">{t.name}</span>
                <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground">
                  {t.durationMs != null ? `${t.durationMs}ms` : 'running…'}
                </span>
              </div>
              {t.result && (
                <pre className="console-scroll mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                  {t.result.slice(0, 600)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Todo plan */}
      {turn.todos.length > 0 && (
        <div className="mb-3 panel px-3 py-2">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            <ScrollText className="h-3 w-3" /> Plan
          </div>
          <ul className="space-y-1">
            {turn.todos.map((t) => (
              <li key={t.id} className="flex items-center gap-2 text-[12.5px]">
                {t.status === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : t.status === 'in_progress' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
                ) : (
                  <CircleDashed className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span
                  className={cn(
                    t.status === 'completed' && 'text-muted-foreground line-through',
                    t.status === 'in_progress' && 'font-medium text-foreground'
                  )}
                >
                  {t.content}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Artifacts streaming in */}
      {turn.artifacts.length > 0 && (
        <div className="mb-3 space-y-4">
          {turn.artifacts.map((a, i) => (
            <ArtifactView key={i} artifact={a} />
          ))}
        </div>
      )}

      {/* Final answer */}
      {turn.final ? (
        <RichText text={turn.final} className={!turn.done ? 'caret' : ''} />
      ) : turn.thinking ? (
        <div className="text-[13.5px] leading-relaxed text-muted-foreground">
          <RichText text={turn.thinking} />
        </div>
      ) : streaming ? (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          Planning…
        </div>
      ) : null}

      {/* Error */}
      {turn.error && (
        <div className="mt-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-[12.5px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {turn.error}
        </div>
      )}

      {/* Metrics */}
      {turn.done && (
        <div className="mt-2 flex items-center gap-3 text-[10.5px] tabular-nums text-muted-foreground">
          {turn.llmCalls > 0 && <span>{turn.llmCalls} LLM</span>}
          {turn.toolCalls > 0 && <span>{turn.toolCalls} tools</span>}
          {turn.durationMs > 0 && <span>{Math.round(turn.durationMs / 100) / 10}s</span>}
        </div>
      )}
    </div>
  );
}
