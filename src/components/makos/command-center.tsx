'use client';

// ═══════════════════════════════════════════════════════════════════════════
// command-center.tsx — The unified chat of the merged organism.
// SSE streaming · live plan timeline · plane-annotated answers · inline
// artifacts (charts/SQL/files) · citations · mesh notifications · follow-ups.
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Send, Plus, Trash2, Sparkles, Loader2, CheckCircle2, XCircle,
  ChevronRight, FileCode2, Table2, FileText, Globe2, Database, Network,
  Copy, Check, Download, Terminal, CornerDownLeft, Search, Pencil,
  Archive, X, MessageSquare, Bot, UserCog,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from 'sonner';
import {
  makos, streamChat, formatDuration, timeAgo,
  type PlanView, type CitationView, type ChartSpecView, type ThreadSummaryView,
  type AssistantView,
} from '@/lib/makos-client';
import { PlaneBadge, ChartRenderer, Mono, EmptyState } from './legacy-shared';
import { displayProtocolComponents } from './display-protocol';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  planeOrigin?: string;
  plan?: PlanView | null;
  citations?: CitationView[];
  followUps?: Array<{ text: string; plane: string }>;
  artifacts?: Array<{ id: string; type: string; title: string; plane: string; format: string }>;
  mesh?: Array<{ edge: string; summary: string }>;
  latencyMs?: number;
  streaming?: boolean;
  createdAt?: string;
}

type ThreadSummary = ThreadSummaryView;

const SUGGESTIONS = [
  { text: 'What are the top 5 customers by lifetime value? Chart it.', plane: 'mercury', glyph: '◇' },
  { text: 'What does our data retention policy say about audit logs?', plane: 'venus', glyph: '◈' },
  { text: 'Analyze monthly revenue trends in 2025 and save a report', plane: 'mesh', glyph: '✺' },
  { text: 'Generate a landing page for an AI analytics product', plane: 'mars', glyph: '▲' },
];

interface SlashCommandView {
  command: string;
  description: string;
  args: string | null;
  plane: string;
  glyph: string;
}

export function CommandCenter({
  onNavigate,
  pendingAsk,
  onPendingAskConsumed,
  pendingPersonaId,
  onPendingPersonaConsumed,
  pendingInsert,
  onPendingInsertConsumed,
}: {
  onNavigate: (view: string) => void;
  /** Pre-filled message from the ⌘K palette — auto-sent once */
  pendingAsk?: string | null;
  onPendingAskConsumed?: () => void;
  /** Persona hand-off from the Assistant Atelier — pre-selected, not auto-sent */
  pendingPersonaId?: string | null;
  onPendingPersonaConsumed?: () => void;
  /** Composer pre-fill from cross-plane hand-offs (memory recall) — NOT auto-sent */
  pendingInsert?: string | null;
  onPendingInsertConsumed?: () => void;
}) {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [livePlan, setLivePlan] = useState<PlanView | null>(null);
  const [liveSteps, setLiveSteps] = useState<Record<string, string>>({});
  const [meshEvents, setMeshEvents] = useState<Array<{ edge: string; summary: string }>>([]);
  const [slashCommands, setSlashCommands] = useState<SlashCommandView[]>([]);
  const [slashMenuIndex, setSlashMenuIndex] = useState(0);
  const [lastUserMessage, setLastUserMessage] = useState<string | null>(null);
  // Thread rail management
  const [threadSearch, setThreadSearch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  // Message editing (edit-turn pattern)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editingBusy, setEditingBusy] = useState(false);
  // Persona binding (assistant pattern) — which persona the NEXT turn channels
  const [assistants, setAssistants] = useState<Array<{ id: string; name: string; icon: string; description: string; enabled: boolean }>>([]);
  const [pendingAssistantId, setPendingAssistantId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Slash command suggestions for the current input
  const slashSuggestions = (() => {
    const trimmed = input.trimStart();
    if (!trimmed.startsWith('/') || trimmed.includes('\n')) return [];
    const token = trimmed.split(/\s+/)[0].toLowerCase();
    if (trimmed.includes(' ') && slashCommands.some((c) => c.command === token)) return [];
    return slashCommands.filter((c) => c.command.startsWith(token)).slice(0, 6);
  })();
  const slashMenuOpen = slashSuggestions.length > 0 && !busy;

  const refreshThreads = useCallback(async () => {
    try {
      const list = await makos.threads();
      setThreads(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void (async () => {
        const list = await refreshThreads();
        if (list.length > 0) {
          setActiveThreadId(list[0].id);
        }
      })();
      void makos.slashCommands().then(setSlashCommands).catch(() => setSlashCommands([]));
      void makos
        .assistants()
        .then((res) =>
          setAssistants(
            res.assistants
              .filter((a) => a.enabled)
              .map((a: AssistantView) => ({ id: a.id, name: a.name, icon: a.icon, description: a.description, enabled: a.enabled }))
          )
        )
        .catch(() => setAssistants([]));
    }, 0);
    return () => clearTimeout(t);
  }, [refreshThreads]);

  useEffect(() => {
    if (!activeThreadId) return;
    // A live turn renders itself — never clobber the streaming transcript
    // with a stale fetch. The turn's own onMeta thread-birth and background
    // thread-list refreshes both change activeThreadId mid-stream; only an
    // explicit user pick may interrupt a running turn.
    if (busyRef.current && !userPickedThreadRef.current) return;
    userPickedThreadRef.current = false;
    void (async () => {
      try {
        const detail = await makos.thread(activeThreadId);
        setMessages(
          detail.messages.map((m) => ({
            id: m.id,
            role: m.role as 'user' | 'assistant',
            content: m.content,
            planeOrigin: m.planeOrigin,
            plan: m.plan ?? null,
            citations: m.citations ?? [],
            followUps: m.followUps ?? [],
            artifacts: m.artifacts ?? [],
            latencyMs: m.latencyMs,
            createdAt: m.createdAt,
          }))
        );
        setLivePlan(null);
        setLiveSteps({});
        setMeshEvents([]);
      } catch {
        setMessages([]);
      }
    })();
  }, [activeThreadId]);

  // Persona sync — switching threads adopts that thread's bound persona.
  // Guarded by a ref so background thread-list refreshes never clobber an
  // in-progress selection; newThread() opts out to carry the persona forward.
  const personaSyncedThreadRef = useRef<string | null>(null);
  const skipPersonaSyncRef = useRef(false);
  useEffect(() => {
    if (!activeThreadId) return;
    if (personaSyncedThreadRef.current === activeThreadId) return;
    personaSyncedThreadRef.current = activeThreadId;
    if (skipPersonaSyncRef.current) {
      skipPersonaSyncRef.current = false;
      return;
    }
    const bound = threads.find((t) => t.id === activeThreadId)?.assistant ?? null;
    setPendingAssistantId(bound?.id ?? null);
  }, [activeThreadId, threads]);

  const activePersona =
    assistants.find((a) => a.id === pendingAssistantId) ??
    (threads.find((t) => t.id === activeThreadId)?.assistant ?? null);
  const threadBoundPersona = threads.find((t) => t.id === activeThreadId)?.assistant ?? null;
  const personaDirty =
    (pendingAssistantId ?? null) !== (threadBoundPersona?.id ?? null);

  // Persona cycling (Alt+↑/Alt+↓ in the composer) — walks the persona ring:
  // [Unified Core, ...enabled assistants]. Direction: ↑ = previous, ↓ = next.
  const enabledAssistants = assistants.filter((a) => a.enabled);
  const cyclePersona = useCallback(
    (dir: 1 | -1) => {
      const ring: Array<string | null> = [null, ...enabledAssistants.map((a) => a.id)];
      if (ring.length <= 1) return;
      const current = pendingAssistantId ?? null;
      const idx = ring.indexOf(current);
      const next = ring[(idx + dir + ring.length) % ring.length];
      setPendingAssistantId(next);
      const label = next === null
        ? 'Unified Core ◉'
        : `${enabledAssistants.find((a) => a.id === next)?.icon ?? '✦'} ${enabledAssistants.find((a) => a.id === next)?.name ?? ''}`;
      toast('Persona cycled', {
        description: `${label} — applies on your next message.`,
      });
    },
    [enabledAssistants, pendingAssistantId]
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, livePlan]);

  // Live-turn guards — the thread-load effect must never clobber a
  // streaming transcript (auto thread-birth / background refreshes).
  const busyRef = useRef(false);
  const userPickedThreadRef = useRef(false);

  // Auto-send a pre-filled question arriving from the ⌘K palette
  const pendingAskRef = useRef<string | null>(null);
  useEffect(() => {
    if (pendingAsk && pendingAskRef.current !== pendingAsk) {
      pendingAskRef.current = pendingAsk;
      void send(pendingAsk);
      onPendingAskConsumed?.();
    }
  }, [pendingAsk]);

  // Persona hand-off from the Assistant Atelier — select + focus composer
  useEffect(() => {
    if (pendingPersonaId) {
      setPendingAssistantId(pendingPersonaId);
      textareaRef.current?.focus();
      onPendingPersonaConsumed?.();
    }
  }, [pendingPersonaId, onPendingPersonaConsumed]);

  // Cross-plane recall hand-off (e.g. hippocampus memory) — pre-fill the
  // composer WITHOUT auto-sending, so the commander can edit before launch.
  const pendingInsertRef = useRef<string | null>(null);
  useEffect(() => {
    if (pendingInsert && pendingInsertRef.current !== pendingInsert) {
      pendingInsertRef.current = pendingInsert;
      setInput((prev) => (prev.trim() ? `${prev}\n\n${pendingInsert}` : pendingInsert));
      // Defer focus so the composer has painted with the new value.
      requestAnimationFrame(() => textareaRef.current?.focus());
      toast.info('Memory recalled into composer', {
        description: 'Edit as needed — it has not been sent yet.',
      });
      onPendingInsertConsumed?.();
    }
  }, [pendingInsert, onPendingInsertConsumed]);

  const send = useCallback(
    async (text?: string) => {
      const message = (text ?? input).trim();
      if (!message || busy) return;
      busyRef.current = true;

      // Slash command pre-flight feedback
      if (message.startsWith('/')) {
        const token = message.split(/\s+/)[0].toLowerCase();
        const cmd = slashCommands.find((c) => c.command === token);
        if (!cmd) {
          toast.error(`Unknown command ${token}`, {
            description: slashCommands.map((c) => c.command).join(' · '),
          });
          return;
        }
        toast(`Forced ${cmd.plane} plane`, {
          description: cmd.description,
        });
      }

      setInput('');
      setBusy(true);
      setLivePlan(null);
      setLiveSteps({});
      setMeshEvents([]);
      setLastUserMessage(message);

      const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: message, createdAt: new Date().toISOString() };
      const assistantId = `a_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        userMsg,
        { id: assistantId, role: 'assistant', content: '', streaming: true },
      ]);

      let threadIdForTurn = activeThreadId;
      // Persona binding (assistant pattern):
      // - new thread → bind at birth
      // - existing thread + dirty selector → rebind on this turn
      const needsBind = !activeThreadId || personaDirty;
      const assistantPayload = needsBind ? pendingAssistantId : undefined;
      try {
        await streamChat(
          { threadId: activeThreadId ?? undefined, message, assistantId: assistantPayload },
          {
            onMeta: (meta) => {
              if (!threadIdForTurn) {
                threadIdForTurn = meta.threadId;
                setActiveThreadId(meta.threadId);
              }
            },
            onPlan: (plan) => setLivePlan(plan),
            onStepStart: (step) =>
              setLiveSteps((s) => ({ ...s, [step.stepId]: 'running' })),
            onStepDone: (step) =>
              setLiveSteps((s) => ({ ...s, [step.stepId]: 'succeeded' })),
            onStepError: (step) =>
              setLiveSteps((s) => ({ ...s, [step.stepId]: 'failed' })),
            onDelta: (delta) =>
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m))
              ),
            onArtifact: ({ artifact }) =>
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, artifacts: [...(m.artifacts ?? []), artifact] }
                    : m
                )
              ),
            onComplete: (payload) => {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id === assistantId) {
                    return {
                      ...m,
                      id: payload.messageId,
                      streaming: false,
                      planeOrigin: payload.plan.primaryPlane,
                      plan: payload.plan as PlanView,
                      citations: payload.citations,
                      followUps: payload.followUps,
                      mesh: payload.mesh,
                      latencyMs: payload.latencyMs,
                    };
                  }
                  // Adopt the persisted DB id for the user turn so edit-truncate works.
                  if (payload.userMessageId && m.id === userMsg.id) {
                    return { ...m, id: payload.userMessageId };
                  }
                  return m;
                })
              );
              setLivePlan(null);
              setMeshEvents(payload.mesh ?? []);
              void refreshThreads();
            },
            onError: (error) =>
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, streaming: false, content: `${m.content}\n\n> ⚠ ${error}` } : m
                )
              ),
          }
        );
      } catch (err) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, streaming: false, content: `${m.content}\n\n> ⚠ ${err instanceof Error ? err.message : String(err)}` }
              : m
          )
        );
      } finally {
        busyRef.current = false;
        setBusy(false);
        void refreshThreads();
      }
    },
    [activeThreadId, busy, input, pendingAssistantId, personaDirty, refreshThreads, slashCommands]
  );

  const newThread = useCallback(async () => {
    // Carry the selected persona into fresh threads (skip one-time sync)
    const thread = await makos.createThread();
    skipPersonaSyncRef.current = true;
    userPickedThreadRef.current = true;
    setActiveThreadId(thread.id);
    setMessages([]);
    setLivePlan(null);
    setMeshEvents([]);
    await refreshThreads();
  }, [refreshThreads]);

  const deleteThread = useCallback(
    async (id: string) => {
      await makos.deleteThread(id);
      const list = await refreshThreads();
      if (activeThreadId === id) {
        setActiveThreadId(list[0]?.id ?? null);
        setMessages([]);
      }
    },
    [activeThreadId, refreshThreads]
  );

  const archiveThread = useCallback(
    async (id: string) => {
      try {
        await makos.archiveThread(id, true);
        toast.success('Thread archived', { description: 'It no longer appears in the active rail.' });
        const list = await refreshThreads();
        if (activeThreadId === id) {
          setActiveThreadId(list[0]?.id ?? null);
          setMessages([]);
        }
      } catch {
        toast.error('Could not archive thread');
      }
    },
    [activeThreadId, refreshThreads]
  );

  const commitRename = useCallback(
    async (id: string) => {
      const title = renameValue.trim();
      setRenamingId(null);
      if (!title) return;
      try {
        await makos.renameThread(id, title);
        await refreshThreads();
        toast.success('Thread renamed');
      } catch {
        toast.error('Rename failed');
      }
    },
    [refreshThreads, renameValue]
  );

  // ── Message editing (agent-runtime pattern) ────────────────────────────────────
  // Editing a user turn truncates the thread at that message (server-side)
  // and re-sends the corrected text as a fresh turn.
  const startEditMessage = useCallback((message: ChatMessage) => {
    setEditingMessageId(message.id);
    setEditValue(message.content);
  }, []);

  const cancelEditMessage = useCallback(() => {
    setEditingMessageId(null);
    setEditValue('');
  }, []);

  /** Single-message delete (no fork) — removes one message + its artifacts. */
  const deleteMessage = useCallback(async (messageId: string) => {
    if (!activeThreadId || busy) return;
    if (!confirm('Delete this message? Its bound artifacts will be removed too.')) return;
    try {
      await makos.deleteMessage(activeThreadId, messageId);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      toast.success('Message deleted');
      // Refresh thread rail so message counts stay in sync.
      void refreshThreads();
    } catch (err) {
      toast.error('Could not delete message', {
        description: err instanceof Error ? err.message : '',
      });
    }
  }, [activeThreadId, busy, refreshThreads]);

  const commitEditMessage = useCallback(
    async (messageId: string) => {
      const next = editValue.trim();
      setEditingMessageId(null);
      setEditValue('');
      if (!next || !activeThreadId || busy) return;
      setEditingBusy(true);
      try {
        const result = await makos.truncateThread(activeThreadId, messageId, true);
        // Drop the truncated tail from local state, then re-send the edit.
        const idx = messages.findIndex((m) => m.id === messageId);
        if (idx !== -1) setMessages((prev) => prev.slice(0, idx));
        toast(`Turn forked — ${result.truncated} message${result.truncated === 1 ? '' : 's'} removed`, {
          description: 'Re-sending your edited question…',
        });
        setEditingBusy(false);
        void send(next);
      } catch {
        setEditingBusy(false);
        toast.error('Could not edit message', { description: 'The thread was left untouched.' });
      }
    },
    [activeThreadId, busy, editValue, messages, send]
  );

  // Thread rail search filter (case-insensitive over titles)
  const visibleThreads = threadSearch.trim()
    ? threads.filter((t) => t.title.toLowerCase().includes(threadSearch.trim().toLowerCase()))
    : threads;

  return (
    <div className="flex gap-4">
      {/* Thread rail */}
      <div className="hidden w-56 shrink-0 flex-col gap-2 xl:flex">
        <Button
          onClick={() => void newThread()}
          variant="outline"
          className="justify-start gap-2 border-dashed"
        >
          <Plus className="h-4 w-4" /> New conversation
        </Button>
        {/* Thread search */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={threadSearch}
            onChange={(e) => setThreadSearch(e.target.value)}
            placeholder="Search threads…"
            className="h-8 border-border/60 bg-[var(--mk-input)] pl-8 text-xs"
          />
          {threadSearch && (
            <button
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              onClick={() => setThreadSearch('')}
              aria-label="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="makos-scroll flex max-h-[60vh] flex-col gap-1 overflow-y-auto pr-1">
          <AnimatePresence initial={false}>
            {visibleThreads.map((thread) => (
              <motion.div
                key={thread.id}
                layout
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                className={cn(
                  'group flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors',
                  activeThreadId === thread.id
                    ? 'border-teal-300/30 bg-teal-300/[0.08]'
                    : 'border-transparent hover:border-border/60 hover:bg-accent/30'
                )}
                onClick={() => {
                  userPickedThreadRef.current = true;
                  setActiveThreadId(thread.id);
                }}
              >
                <div className="min-w-0 flex-1">
                  {renamingId === thread.id ? (
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <Input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename(thread.id);
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="h-6 border-border/70 bg-[var(--mk-input)] px-1.5 text-xs"
                      />
                      <button
                        className="rounded p-0.5 text-plane-venus hover:bg-plane-venus/10"
                        onClick={() => void commitRename(thread.id)}
                        aria-label="Save title"
                      >
                        <Check className="h-3 w-3" />
                      </button>
                      <button
                        className="rounded p-0.5 text-muted-foreground hover:bg-accent/50"
                        onClick={() => setRenamingId(null)}
                        aria-label="Cancel rename"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5">
                        {thread.assistant && (
                          <span
                            className="text-[11px] leading-none text-plane-venus/90"
                            title={`Persona: ${thread.assistant.name}`}
                            aria-label={`Persona: ${thread.assistant.name}`}
                          >
                            {thread.assistant.icon}
                          </span>
                        )}
                        <span className="truncate text-xs font-medium text-foreground" title={thread.title}>
                          {thread.title}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-400">
                        <span>{thread.messageCount} msgs · {timeAgo(thread.updatedAt)}</span>
                      </div>
                      {/* Plane mix — proportional stacked bar of message origins */}
                      {thread.planeMix && thread.planeMix.length > 0 ? (
                        <div
                          className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-border/40"
                          role="img"
                          aria-label={thread.planeMix.map((p) => `${p.plane}: ${p.count}`).join(', ')}
                          title={thread.planeMix.map((p) => `${p.plane} × ${p.count}`).join(' · ')}
                        >
                          {thread.planeMix.map((p) => (
                            <span
                              key={p.plane}
                              className={cn(
                                'h-full transition-all duration-500',
                                p.plane === 'mercury' && 'bg-plane-mercury/80',
                                p.plane === 'venus' && 'bg-plane-venus/80',
                                p.plane === 'mars' && 'bg-plane-mars/80',
                                (p.plane === 'core' || p.plane === 'mesh') && 'bg-plane-core/80'
                              )}
                              style={{ width: `${(p.count / Math.max(1, thread.messageCount)) * 100}%` }}
                            />
                          ))}
                        </div>
                      ) : thread.planes && thread.planes.length > 0 ? (
                        <div className="mt-1 flex items-center gap-1" aria-label={`Planes: ${thread.planes.join(', ')}`}>
                          {thread.planes.slice(0, 4).map((plane) => (
                            <span
                              key={plane}
                              title={plane}
                              className={cn(
                                'h-1.5 w-1.5 rounded-full',
                                plane === 'mercury' && 'bg-plane-mercury',
                                plane === 'venus' && 'bg-plane-venus',
                                plane === 'mars' && 'bg-plane-mars',
                                plane === 'core' && 'bg-plane-core'
                              )}
                            />
                          ))}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    className="rounded p-1 text-muted-foreground transition-colors hover:text-plane-mercury"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingId(thread.id);
                      setRenameValue(thread.title);
                    }}
                    aria-label="Rename thread"
                    title="Rename"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    className="rounded p-1 text-muted-foreground transition-colors hover:text-plane-venus"
                    onClick={(e) => {
                      e.stopPropagation();
                      void archiveThread(thread.id);
                    }}
                    aria-label="Archive thread"
                    title="Archive"
                  >
                    <Archive className="h-3 w-3" />
                  </button>
                  <button
                    className="rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteThread(thread.id);
                    }}
                    aria-label="Delete thread"
                    title="Delete"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
          {visibleThreads.length === 0 && threadSearch.trim() && (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-border/50 px-3 py-3 text-[11px] text-muted-foreground">
              <MessageSquare className="h-3 w-3" /> No threads match “{threadSearch.trim()}”
            </div>
          )}
        </div>
      </div>

      {/* Chat column */}
      <div className="makos-panel flex min-h-[70vh] flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-plane-core" />
            <h2 className="shrink-0 text-sm font-semibold">Command Center</h2>
            <span className="hidden text-[11px] text-muted-foreground lg:inline">
              — one thread, every plane
            </span>
            {threadBoundPersona && (
              <span
                className="hidden items-center gap-1 rounded-full border border-plane-venus/30 bg-plane-venus/10 px-2 py-0.5 text-[10px] font-medium text-plane-venus md:flex"
                title={`This thread channels the ${threadBoundPersona.name} persona`}
              >
                <Bot className="h-3 w-3" />
                <span className="max-w-[120px] truncate">{threadBoundPersona.name}</span>
              </span>
            )}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="gap-1.5 text-[11px] text-muted-foreground xl:hidden"
            onClick={() => void newThread()}
          >
            <Plus className="h-3.5 w-3.5" /> New
          </Button>
        </div>

        <div ref={scrollRef} className="makos-scroll flex-1 space-y-5 overflow-y-auto p-4 md:p-6" style={{ maxHeight: '64vh' }}>
          {messages.length === 0 && !busy && (
            <div className="space-y-6">
              <EmptyState
                glyph="◉"
                title="The organism is listening"
                hint="Ask anything — questions route automatically to Mercury (data), Venus (knowledge), Mars (action), or flow across the mesh."
              />
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s, i) => (
                  <motion.button
                    key={s.text}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.1 + i * 0.07 }}
                    onClick={() => void send(s.text)}
                    className={cn(
                      'group flex items-center gap-3 rounded-xl border border-border/60 bg-[var(--mk-raised)] px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-current',
                      s.plane === 'mercury' && 'hover:border-plane-mercury/50 hover:plane-glow-mercury',
                      s.plane === 'venus' && 'hover:border-plane-venus/50 hover:plane-glow-venus',
                      s.plane === 'mars' && 'hover:border-plane-mars/50 hover:plane-glow-mars',
                      s.plane === 'mesh' && 'hover:border-plane-core/50 hover:plane-glow-core'
                    )}
                  >
                    <span
                      className={cn(
                        'text-lg',
                        s.plane === 'mercury' && 'text-plane-mercury',
                        s.plane === 'venus' && 'text-plane-venus',
                        s.plane === 'mars' && 'text-plane-mars',
                        s.plane === 'mesh' && 'text-plane-core'
                      )}
                    >
                      {s.glyph}
                    </span>
                    <span className="text-xs text-muted-foreground group-hover:text-foreground">{s.text}</span>
                  </motion.button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message) => (
            <ChatBubble
              key={message.id}
              message={message}
              onNavigate={onNavigate}
              onSend={(text) => void send(text)}
              livePlan={message.streaming ? livePlan : null}
              liveSteps={message.streaming ? liveSteps : {}}
              editing={editingMessageId === message.id}
              editValue={editValue}
              editBusy={editingBusy}
              onEditStart={startEditMessage}
              onEditChange={setEditValue}
              onEditCommit={() => void commitEditMessage(message.id)}
              onEditCancel={cancelEditMessage}
              onDelete={() => void deleteMessage(message.id)}
              canEdit={!busy && !message.streaming && !message.id.startsWith('u_')}
              canDelete={!busy && !message.streaming && !message.id.startsWith('u_')}
            />
          ))}
        </div>

        {/* Composer */}
        <div className="relative border-t border-border/60 p-3 md:p-4">
          {/* Slash command autocomplete */}
          <AnimatePresence>
            {slashMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                transition={{ duration: 0.18 }}
                className="absolute bottom-full left-3 right-3 z-20 mb-2 overflow-hidden rounded-xl border border-border/70 bg-[var(--mk-raised)] shadow-2xl backdrop-blur-xl"
              >
                <div className="flex items-center gap-1.5 border-b border-border/50 px-3 py-1.5 text-[9px] uppercase tracking-[0.16em] text-muted-foreground">
                  <Terminal className="h-3 w-3" /> slash commands · &#8593;&#8595; navigate · Tab complete
                </div>
                {slashSuggestions.map((cmd, i) => (
                  <button
                    key={cmd.command}
                    className={cn(
                      'flex w-full items-center gap-3 px-3 py-2 text-left transition-colors',
                      i === slashMenuIndex ? 'bg-accent/60' : 'hover:bg-accent/30'
                    )}
                    onClick={() => {
                      setInput(`${cmd.command} `);
                      textareaRef.current?.focus();
                    }}
                    onMouseEnter={() => setSlashMenuIndex(i)}
                  >
                    <span
                      className={cn(
                        'flex h-6 w-8 shrink-0 items-center justify-center rounded-md border text-xs',
                        cmd.plane === 'mercury' && 'border-plane-mercury/30 text-plane-mercury',
                        cmd.plane === 'venus' && 'border-plane-venus/30 text-plane-venus',
                        cmd.plane === 'mars' && 'border-plane-mars/30 text-plane-mars',
                        cmd.plane === 'core' && 'border-plane-core/30 text-plane-core'
                      )}
                    >
                      {cmd.glyph}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-foreground">{cmd.command}</span>
                    {cmd.args && <span className="shrink-0 font-mono text-[10px] text-muted-foreground">&lt;{cmd.args}&gt;</span>}
                    <span className="truncate text-[11px] text-muted-foreground">{cmd.description}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Persona bar — the agent runtime assistant binding for this thread */}
          <div className="mb-2 flex items-center gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <button
                  className={cn(
                    'group flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-all',
                    activePersona
                      ? 'border-plane-venus/40 bg-plane-venus/10 text-plane-venus hover:border-plane-venus/70'
                      : 'border-border/60 bg-[var(--mk-input)] text-muted-foreground hover:border-border hover:text-foreground'
                  )}
                  disabled={busy}
                  title="Choose the persona that channels this thread"
                >
                  {activePersona ? (
                    <span className="text-sm leading-none">{activePersona.icon}</span>
                  ) : (
                    <UserCog className="h-3.5 w-3.5" />
                  )}
                  <span className="max-w-[140px] truncate">
                    {activePersona ? activePersona.name : 'Unified Core'}
                  </span>
                  <ChevronRight className="h-3 w-3 rotate-90 opacity-50 transition-transform group-hover:rotate-[-90deg]" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72 border-border/70 bg-[var(--mk-raised)] p-1.5 shadow-2xl backdrop-blur-xl">
                <div className="flex items-center gap-1.5 px-2 py-1.5 text-[9px] uppercase tracking-[0.16em] text-muted-foreground">
                  <Bot className="h-3 w-3" /> channel persona · binds to this thread
                </div>
                <button
                  className={cn(
                    'flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors',
                    !pendingAssistantId ? 'bg-plane-core/15' : 'hover:bg-accent/40'
                  )}
                  onClick={() => setPendingAssistantId(null)}
                >
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-plane-core/30 text-sm text-plane-core">◉</span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-foreground">Unified Core</span>
                    <span className="block text-[10px] leading-snug text-muted-foreground">
                      The full organism — automatic routing across all four planes
                    </span>
                  </span>
                  {!pendingAssistantId && <Check className="ml-auto mt-1 h-3.5 w-3.5 shrink-0 text-plane-core" />}
                </button>
                {assistants.map((a) => (
                  <button
                    key={a.id}
                    className={cn(
                      'flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors',
                      pendingAssistantId === a.id ? 'bg-plane-venus/15' : 'hover:bg-accent/40'
                    )}
                    onClick={() => {
                      setPendingAssistantId(a.id);
                      toast(`Persona set — ${a.name}`, {
                        description: 'Applies on your next message in this thread.',
                      });
                    }}
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-plane-venus/30 text-sm text-plane-venus">
                      {a.icon}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-medium text-foreground">{a.name}</span>
                      <span className="block truncate text-[10px] leading-snug text-muted-foreground" title={a.description}>
                        {a.description || 'Custom persona'}
                      </span>
                    </span>
                    {pendingAssistantId === a.id && <Check className="ml-auto mt-1 h-3.5 w-3.5 shrink-0 text-plane-venus" />}
                  </button>
                ))}
                <div className="mt-1 border-t border-border/50 px-2 pb-1 pt-1.5 text-[9px] leading-snug text-muted-foreground">
                  Personas layer their prompt, tools &amp; memory strategy on top of the organism — managed in the Assistant Atelier (key 7).
                </div>
              </PopoverContent>
            </Popover>
            {personaDirty && (
              <span className="flex items-center gap-1 rounded-md border border-plane-venus/30 bg-plane-venus/10 px-1.5 py-0.5 text-[9px] font-medium text-plane-venus">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-plane-venus opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-plane-venus" />
                </span>
                pending — applies next message
              </span>
            )}
            {threadBoundPersona && !personaDirty && (
              <span className="hidden items-center gap-1 text-[9px] text-muted-foreground sm:flex">
                bound · {threadBoundPersona.name}
              </span>
            )}
          </div>

          <div className="flex items-end gap-2">
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setSlashMenuIndex(0);
              }}
              onKeyDown={(e) => {
                // Persona cycling — Alt+↑ / Alt+↓ walks the persona ring
                if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                  e.preventDefault();
                  cyclePersona(e.key === 'ArrowDown' ? 1 : -1);
                  return;
                }
                if (slashMenuOpen) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashMenuIndex((i) => (i + 1) % slashSuggestions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashMenuIndex((i) => (i - 1 + slashSuggestions.length) % slashSuggestions.length);
                    return;
                  }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !input.trim().includes(' '))) {
                    e.preventDefault();
                    setInput(`${slashSuggestions[slashMenuIndex]?.command ?? ''} `);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="Ask across every plane &#8212; or type / for forced plane commands&#8230;"
              className="max-h-40 min-h-[52px] resize-none rounded-xl border-border/70 bg-[var(--mk-input)] text-sm transition-colors focus-visible:border-[color-mix(in_oklab,var(--mk-accent)_45%,transparent)]"
              rows={2}
            />
            <Button
              onClick={() => void send()}
              disabled={busy || !input.trim()}
              className="mk-accent-btn h-[52px] gap-2 rounded-xl px-5"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span className="hidden sm:inline">{busy ? 'Working' : 'Send'}</span>
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <CornerDownLeft className="h-3 w-3" /> Enter send &#183; <span className="hidden sm:inline">Shift+Enter newline &#183; </span><span className="hidden items-center gap-1 sm:flex"><Mono>Alt</Mono>+<Mono>↑↓</Mono> persona</span><span className="hidden sm:inline"> &#183; type <Mono>/</Mono> for commands</span>
            </span>
            <span className="flex items-center gap-3">
              {activeThreadId && messages.length > 0 && !busy && (
                <button
                  className="flex items-center gap-1 transition-colors hover:text-plane-venus"
                  onClick={() => {
                    makos.exportThread(activeThreadId);
                    toast.success('Thread exported as markdown');
                  }}
                >
                  <Download className="h-3 w-3" /> export
                </button>
              )}
              {lastUserMessage && !busy && (
                <button
                  className="flex items-center gap-1 transition-colors hover:text-plane-mercury"
                  onClick={() => void send(lastUserMessage)}
                >
                  &#8634; regenerate
                </button>
              )}
              {activeThreadId && <span className="font-mono">thread {activeThreadId.slice(-8)}</span>}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Message bubble ──────────────────────────────────────────────────────────

function ChatBubble({
  message,
  onNavigate,
  onSend,
  livePlan,
  liveSteps,
  editing,
  editValue,
  editBusy,
  onEditStart,
  onEditChange,
  onEditCommit,
  onEditCancel,
  onDelete,
  canEdit,
  canDelete,
}: {
  message: ChatMessage;
  onNavigate: (view: string) => void;
  onSend: (text: string) => void;
  livePlan: PlanView | null;
  liveSteps: Record<string, string>;
  editing: boolean;
  editValue: string;
  editBusy: boolean;
  onEditStart: (message: ChatMessage) => void;
  onEditChange: (value: string) => void;
  onEditCommit: () => void;
  onEditCancel: () => void;
  onDelete: () => void;
  canEdit: boolean;
  canDelete: boolean;
}) {
  if (message.role === 'user') {
    if (editing) {
      return (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-col items-end gap-1.5"
        >
          <div className="w-[min(85%,42rem)] rounded-2xl rounded-br-md border border-plane-core/40 bg-plane-core/10 p-2.5 plane-glow-core">
            <Textarea
              autoFocus
              value={editValue}
              onChange={(e) => onEditChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  onEditCommit();
                }
                if (e.key === 'Escape') onEditCancel();
              }}
              rows={Math.min(6, Math.max(2, editValue.split('\n').length))}
              className="resize-none border-0 bg-transparent p-1 text-sm focus-visible:ring-0 focus-visible:ring-offset-0"
              aria-label="Edit message"
            />
            <div className="flex items-center justify-end gap-2 px-1 pt-1">
              <span className="mr-auto text-[10px] text-muted-foreground">
                ✎ Editing — replies from here on will be re-generated
              </span>
              <button
                onClick={onEditCancel}
                className="flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="h-3 w-3" /> Cancel
              </button>
              <button
                onClick={onEditCommit}
                disabled={editBusy || !editValue.trim()}
                className="flex items-center gap-1 rounded-md border border-plane-core/50 bg-plane-core/15 px-2.5 py-1 text-[10px] font-medium text-plane-core transition-all hover:bg-plane-core/25 disabled:opacity-50"
              >
                {editBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <CornerDownLeft className="h-3 w-3" />}
                Save &amp; resend
              </button>
            </div>
          </div>
        </motion.div>
      );
    }
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="group flex flex-col items-end gap-1"
      >
        <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {canEdit && (
            <button
              onClick={() => onEditStart(message)}
              className="rounded-md border border-border/60 p-1 text-muted-foreground transition-colors hover:border-plane-core/50 hover:text-plane-core"
              aria-label="Edit and resend"
              title="Edit & resend — forks the conversation here"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          <MessageActions content={message.content} />
          {canDelete && (
            <button
              onClick={onDelete}
              className="rounded-md border border-border/60 p-1 text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive"
              aria-label="Delete message"
              title="Delete — removes this message and its artifacts"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-plane-core/25 bg-plane-core/10 px-4 py-2.5 text-sm text-foreground transition-shadow duration-300 hover:shadow-[0_0_18px_-4px_oklch(0.7_0.17_350/0.25)]">
          {message.content}
        </div>
        {message.createdAt && (
          <span className="pr-1 font-mono text-[9px] text-muted-foreground/50 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </motion.div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex gap-3">
      <div className="mt-1 hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-plane-mercury/30 bg-plane-mars/10 text-sm sm:flex plane-glow-mars">
        ✺
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        {(message.planeOrigin || livePlan) && (
          <div className="flex flex-wrap items-center gap-2">
            <PlaneBadge plane={message.planeOrigin ?? livePlan?.primaryPlane ?? 'core'} size="sm" />
            {typeof message.plan?.confidence === 'number' && (
              <span className="text-[10px] text-muted-foreground">
                route confidence {(message.plan.confidence * 100).toFixed(0)}%
              </span>
            )}
            {message.latencyMs ? (
              <span className="text-[10px] text-muted-foreground">· {formatDuration(message.latencyMs)}</span>
            ) : null}
          </div>
        )}

        {/* Live / persisted plan timeline */}
        <PlanTimeline plan={message.plan ?? livePlan} liveSteps={liveSteps} />

        {/* Mesh notifications */}
        {message.mesh && message.mesh.length > 0 && (
          <div className="space-y-1.5">
            {message.mesh.map((edge, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.12 }}
                className="flex items-center gap-2 rounded-lg border border-plane-core/25 bg-plane-core/5 px-3 py-2 text-[11px]"
              >
                <Network className="h-3.5 w-3.5 shrink-0 text-plane-core" />
                <span className="font-mono text-plane-core">{edge.edge}</span>
                <span className="text-muted-foreground">{edge.summary}</span>
              </motion.div>
            ))}
          </div>
        )}

        {/* Answer body */}
        <div className="group relative">
          <div className={cn('makos-md rounded-2xl rounded-tl-md border border-border/60 bg-[var(--mk-raised)] px-4 py-3', message.streaming && 'makos-caret')}>
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={displayProtocolComponents}>
              {message.content || (message.streaming ? '' : '…')}
            </ReactMarkdown>
          </div>
          {!message.streaming && message.content && (
            <div className="absolute -right-1 -top-2 flex items-center gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
              <MessageActions content={message.content} />
              {canDelete && (
                <button
                  onClick={onDelete}
                  className="flex h-6 w-6 items-center justify-center rounded-lg border border-border/70 bg-[var(--mk-raised)] text-muted-foreground shadow-sm backdrop-blur transition-colors hover:text-destructive"
                  aria-label="Delete message"
                  title="Delete — removes this message and its artifacts"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Inline artifacts */}
        {message.artifacts && message.artifacts.length > 0 && (
          <InlineArtifacts artifacts={message.artifacts} onNavigate={onNavigate} />
        )}

        {/* Citations */}
        {message.citations && message.citations.length > 0 && (
          <details className="rounded-xl border border-border/60 bg-[var(--mk-sunken)] px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-medium text-muted-foreground">
              ◈ {message.citations.length} citation{message.citations.length > 1 ? 's' : ''} across planes
            </summary>
            <div className="mt-2 space-y-2">
              {message.citations.map((cite, i) => (
                <div key={i} className="rounded-lg border border-border/50 p-2.5">
                  <div className="flex items-center gap-2">
                    <PlaneBadge plane={cite.plane} size="sm" />
                    <span className="truncate text-[11px] font-medium text-foreground">{cite.label}</span>
                    {typeof cite.score === 'number' && (
                      <span className="ml-auto font-mono text-[10px] text-muted-foreground">score {cite.score.toFixed(3)}</span>
                    )}
                  </div>
                  {cite.snippet && (
                    <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">{cite.snippet}</p>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}

        {/* Follow-ups — next-question suggestions from the routed plane */}
        {message.followUps && message.followUps.length > 0 && !message.streaming && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground/70">next</span>
            {message.followUps.map((f, i) => (
              <motion.button
                key={i}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.15 + i * 0.08 }}
                onClick={() => onSend(f.text)}
                className={cn(
                  'group/fu inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] transition-all hover:-translate-y-0.5',
                  f.plane === 'mercury' && 'border-plane-mercury/30 text-plane-mercury/90 hover:border-plane-mercury/60 hover:bg-plane-mercury/10',
                  f.plane === 'venus' && 'border-plane-venus/30 text-plane-venus/90 hover:border-plane-venus/60 hover:bg-plane-venus/10',
                  f.plane === 'mars' && 'border-plane-mars/30 text-plane-mars/90 hover:border-plane-mars/60 hover:bg-plane-mars/10',
                  (f.plane === 'core' || !['mercury', 'venus', 'mars'].includes(f.plane)) && 'border-plane-core/30 text-plane-core/90 hover:border-plane-core/60 hover:bg-plane-core/10'
                )}
                title={`Ask ${f.plane} → ${f.text}`}
              >
                <span aria-hidden className="opacity-70">{f.plane === 'mercury' ? '◇' : f.plane === 'venus' ? '◈' : f.plane === 'mars' ? '▲' : '◉'}</span>
                <span>{f.text}</span>
              </motion.button>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}

// ── Plan execution timeline ─────────────────────────────────────────────────

function PlanTimeline({
  plan,
  liveSteps,
}: {
  plan: PlanView | null;
  liveSteps: Record<string, string>;
}) {
  if (!plan || !plan.steps || plan.steps.length === 0) return null;
  return (
    <div className="rounded-xl border border-border/60 bg-[var(--mk-sunken)] px-3 py-2.5">
      <div className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
        <ChevronRight className="h-3 w-3" />
        Execution plan · {plan.parallel ? 'parallel' : 'sequential'} · {plan.rationale?.slice(0, 80) ?? 'routed'}
      </div>
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-1">
        {plan.steps.map((step, i) => {
          const status = liveSteps[step.id] ?? step.status;
          return (
            <div key={`${step.id ?? 'step'}-${i}`} className="flex items-center gap-2">
              {i > 0 && <ChevronRight className="hidden h-3 w-3 text-muted-foreground/50 sm:block" />}
              <motion.div
                animate={
                  status === 'running'
                    ? { scale: [1, 1.03, 1] }
                    : status === 'succeeded'
                      ? { scale: [1, 1.05, 1] }
                      : {}
                }
                transition={{ duration: 0.5 }}
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]',
                  status === 'succeeded' && 'border-plane-venus/30 bg-plane-venus/10',
                  status === 'running' && 'border-plane-mercury/40 bg-plane-mercury/10',
                  status === 'failed' && 'border-destructive/40 bg-destructive/10',
                  (status === 'idle' || status === 'skipped') && 'border-border/60'
                )}
              >
                {status === 'running' && <Loader2 className="h-3 w-3 animate-spin text-plane-mercury" />}
                {status === 'succeeded' && <CheckCircle2 className="h-3 w-3 text-plane-venus" />}
                {status === 'failed' && <XCircle className="h-3 w-3 text-destructive" />}
                {(status === 'idle' || status === 'skipped') && <div className="h-3 w-3 rounded-full border border-muted-foreground/40" />}
                <PlaneBadge plane={step.plane} size="sm" />
                <span className="text-muted-foreground">{step.label}</span>
                {step.durationMs ? (
                  <span className="font-mono text-[10px] text-muted-foreground/70">{formatDuration(step.durationMs)}</span>
                ) : null}
                {step.error ? (
                  <span className="text-[10px] text-destructive" title={step.error}>— {step.error.slice(0, 60)}</span>
                ) : null}
              </motion.div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Inline artifact cards ───────────────────────────────────────────────────

function InlineArtifacts({
  artifacts,
  onNavigate,
}: {
  artifacts: ChatMessage['artifacts'];
  onNavigate: (view: string) => void;
}) {
  const [charts, setCharts] = useState<Record<string, ChartSpecView | null>>({});

  useEffect(() => {
    void (async () => {
      try {
        const all = await makos.artifacts();
        const map: Record<string, ChartSpecView | null> = {};
        for (const artifact of artifacts ?? []) {
          const full = all.find((a) => a.id === artifact.id);
          map[artifact.id] =
            artifact.type === 'chart' && full
              ? (full.spec as unknown as ChartSpecView)
              : full?.type === 'chart'
                ? (full.spec as unknown as ChartSpecView)
                : null;
        }
        setCharts(map);
      } catch {
        /* gallery unavailable */
      }
    })();
  }, [artifacts]);

  if (!artifacts || artifacts.length === 0) return null;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {artifacts.map((artifact) => (
        <motion.div
          key={artifact.id}
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className={cn(
            'flex items-center gap-3 rounded-xl border px-3 py-2.5',
            artifact.plane === 'mercury' && 'border-plane-mercury/25 bg-plane-mercury/5',
            artifact.plane === 'venus' && 'border-plane-venus/25 bg-plane-venus/5',
            artifact.plane === 'mars' && 'border-plane-mars/25 bg-plane-mars/5',
            artifact.plane === 'core' && 'border-plane-core/25 bg-plane-core/5'
          )}
        >
          <div
            className={cn(
              'flex h-8 w-8 items-center justify-center rounded-lg border',
              artifact.plane === 'mercury' && 'border-plane-mercury/30 text-plane-mercury',
              artifact.plane === 'venus' && 'border-plane-venus/30 text-plane-venus',
              artifact.plane === 'mars' && 'border-plane-mars/30 text-plane-mars',
              artifact.plane === 'core' && 'border-plane-core/30 text-plane-core'
            )}
          >
            {artifact.type === 'chart' ? <Table2 className="h-4 w-4" /> :
             artifact.type === 'website' ? <Globe2 className="h-4 w-4" /> :
             artifact.type === 'sql' ? <FileCode2 className="h-4 w-4" /> :
             artifact.type === 'dataset' ? <Database className="h-4 w-4" /> :
             <FileText className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-foreground">{artifact.title}</div>
            <div className="text-[10px] text-muted-foreground">
              {artifact.type} · {artifact.format} · <PlaneBadge plane={artifact.plane} size="sm" className="ml-0.5" />
            </div>
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-7 text-[10px] text-muted-foreground"
            onClick={() => onNavigate(artifact.plane === 'mercury' ? 'data' : artifact.plane === 'venus' ? 'knowledge' : artifact.plane === 'mars' ? 'action' : 'system')}
          >
            open →
          </Button>
        </motion.div>
      ))}
      {/* Render any chart artifacts inline */}
      {Object.entries(charts)
        .filter(([, spec]) => spec !== null)
        .map(([id, spec]) => (
          <div key={`chart-${id}`} className="makos-panel-inset p-3 sm:col-span-2">
            <ChartRenderer spec={spec!} height={260} />
          </div>
        ))}
    </div>
  );
}

// ── Message hover actions (copy) ────────────────────────────────────────────

function MessageActions({ content, className }: { content: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      toast.success('Copied to clipboard');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error('Clipboard unavailable');
    }
  }, [content]);
  return (
    <button
      onClick={() => void copy()}
      className={cn(
        'flex h-6 w-6 items-center justify-center rounded-lg border border-border/70 bg-[var(--mk-raised)] text-muted-foreground shadow-sm backdrop-blur transition-colors hover:text-foreground',
        className
      )}
      aria-label="Copy message"
      title="Copy"
    >
      {copied ? <Check className="h-3 w-3 text-plane-venus" /> : <Copy className="h-3 w-3" />}
    </button>
  );
}
