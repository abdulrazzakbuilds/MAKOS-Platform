// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/memory.ts — Cross-plane memory manager.
// Surgical merge of the orchestration-plane's memory system (naive / window / summary /
// vector — with their exact trim logic) and MAKOS's cross-plane hippocampus:
// every plane writes salient outputs as MemoryEntry rows with embeddings so
// any later turn recalls SQL results, chunks, charts and files TOGETHER.
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { kernelBus } from './events';
import type { LlmMessage, MemoryKind, MemoryType, Plane } from './types';
import { cosine, embed, embedQuery, serializeVector, deserializeVector } from '../venus/embedder';

// ── the orchestration-plane ChatMemory port (message history lane) ────────────────────────

export interface ChatMemoryMessage {
  role: 'user' | 'assistant';
  content: string;
  tokenCount?: number;
}

/**
 * Port of the orchestration-plane `ChatMemory.update_memory` — naive keeps everything,
 * window trims to max_messages/max_tokens from the front, summary compresses
 * older turns into a running summary.
 */
export function applyWindowMemory(
  messages: ChatMemoryMessage[],
  newMessage: ChatMemoryMessage,
  kind: MemoryKind,
  maxMessages = 10,
  maxTokens = 4096
): ChatMemoryMessage[] {
  let next = [...messages, newMessage];
  if (kind === 'naive') return next;
  if (kind === 'window' || kind === 'summary') {
    const estimate = (m: ChatMemoryMessage) => m.tokenCount ?? Math.ceil(m.content.length / 4);
    let totalTokens = next.reduce((a, m) => a + estimate(m), 0);
    while (next.length > maxMessages || (maxTokens > 0 && totalTokens > maxTokens)) {
      const removed = next.shift();
      if (!removed) break;
      totalTokens -= estimate(removed);
    }
  }
  return next;
}

// ── Cross-plane hippocampus (MemoryEntry lane) ──────────────────────────────

export interface WriteMemoryArgs {
  threadId: string;
  workspaceId: string;
  plane: Exclude<Plane, 'mesh'>;
  entryType: MemoryType;
  content: string;
  importance?: number;
  metadata?: Record<string, unknown>;
}

/** Write a salient memory with its embedding (planes call this after work). */
export async function writeMemory(args: WriteMemoryArgs): Promise<string> {
  const vector = embed(args.content.slice(0, 4000));
  const entry = await db.memoryEntry.create({
    data: {
      threadId: args.threadId,
      workspaceId: args.workspaceId,
      plane: args.plane,
      entryType: args.entryType,
      content: args.content.slice(0, 12000),
      vector: serializeVector(vector),
      importance: args.importance ?? 0.5,
      metadata: JSON.stringify(args.metadata ?? {}),
    },
  });
  kernelBus.emit(
    'memory.write',
    { memoryId: entry.id, plane: args.plane, entryType: args.entryType },
    { plane: args.plane, threadId: args.threadId }
  );
  return entry.id;
}

export interface RecalledMemory {
  id: string;
  plane: string;
  entryType: string;
  content: string;
  score: number;
  importance: number;
  createdAt: string;
  metadata: Record<string, unknown>;
}

/**
 * Recall relevant memories for a query across ALL planes — semantic recall
 * over the embedded memory table, recency + importance weighted.
 */
export async function recallMemories(args: {
  threadId?: string;
  workspaceId?: string;
  query: string;
  topK?: number;
}): Promise<RecalledMemory[]> {
  const where = {
    ...(args.threadId ? { threadId: args.threadId } : {}),
    ...(args.workspaceId ? { workspaceId: args.workspaceId } : {}),
  };
  const entries = await db.memoryEntry.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 300,
  });
  if (entries.length === 0) return [];

  const queryVec = embedQuery(args.query);
  const now = Date.now();
  const scored = entries.map((entry) => {
    const vec = deserializeVector(entry.vector);
    const semantic = cosine(queryVec, vec);
    const ageHours = (now - new Date(entry.createdAt).getTime()) / 3_600_000;
    const recency = Math.exp(-ageHours / 24); // half-life ~17h
    const score = semantic * 0.7 + entry.importance * 0.2 + recency * 0.1;
    return {
      id: entry.id,
      plane: entry.plane,
      entryType: entry.entryType,
      content: entry.content,
      score,
      importance: entry.importance,
      createdAt: entry.createdAt.toISOString(),
      metadata: safeParse(entry.metadata),
    } satisfies RecalledMemory;
  });
  return scored
    .filter((m) => m.score > 0.08)
    .sort((a, b) => b.score - a.score)
    .slice(0, args.topK ?? 6);
}

/** Build the compact recall block for LLM context injection. */
export function formatMemoryContext(memories: RecalledMemory[]): string {
  if (memories.length === 0) return '';
  return memories
    .map(
      (m) =>
        `[${m.plane}/${m.entryType} · ${new Date(m.createdAt).toLocaleString()}]\n${m.content.slice(0, 600)}`
    )
    .join('\n\n');
}

// ── Thread history assembly ─────────────────────────────────────────────────

export interface ThreadHistory {
  userMessages: Array<{ id: string; content: string; createdAt: string }>;
  assistantMessages: Array<{
    id: string;
    content: string;
    planeOrigin: string;
    citations: Array<{ plane: string; label: string; locator: string; snippet?: string }>;
    createdAt: string;
  }>;
  llmMessages: LlmMessage[];
  rawPairs: ChatMemoryMessage[];
}

/**
 * Load a thread's history as LLM messages honoring the assistant's memory
 * policy (the orchestration-plane ConversationManager port).
 */
export async function loadThreadHistory(args: {
  threadId: string;
  memoryKind?: MemoryKind;
  windowSize?: number;
  limit?: number;
}): Promise<ThreadHistory> {
  const messages = await db.message.findMany({
    where: { threadId: args.threadId, role: { in: ['user', 'assistant'] } },
    orderBy: { createdAt: 'desc' },
    take: args.limit ?? 40,
  });
  const ordered = [...messages].reverse();
  const window = args.memoryKind === 'naive' ? ordered : ordered.slice(-(args.windowSize ?? 10));

  const llmMessages: LlmMessage[] = window.map((m) => ({
    role: m.role === 'user' ? 'user' : 'assistant',
    content: m.content.slice(0, 4000),
  }));
  const rawPairs: ChatMemoryMessage[] = llmMessages.map((m) => ({
    role: m.role as 'user' | 'assistant',
    content: m.content,
    tokenCount: Math.ceil(m.content.length / 4),
  }));

  return {
    userMessages: ordered
      .filter((m) => m.role === 'user')
      .map((m) => ({ id: m.id, content: m.content, createdAt: m.createdAt.toISOString() })),
    assistantMessages: ordered
      .filter((m) => m.role === 'assistant')
      .map((m) => ({
        id: m.id,
        content: m.content,
        planeOrigin: m.planeOrigin ?? 'core',
        citations: (safeParse(m.citations ?? '[]') as unknown) as Array<{ plane: string; label: string; locator: string; snippet?: string }>,
        createdAt: m.createdAt.toISOString(),
      })),
    llmMessages,
    rawPairs,
  };
}

/**
 * Summary memory (the orchestration-plane summary type): compress older turns using the
 * LLM and store the running summary on the thread.
 */
export async function summarizeThreadHistory(args: {
  threadId: string;
  llm: (messages: LlmMessage[]) => Promise<string>;
}): Promise<string> {
  const thread = await db.thread.findUnique({
    where: { id: args.threadId },
    include: { messages: { orderBy: { createdAt: 'asc' }, take: 60 } },
  });
  if (!thread) throw new Error('Thread not found.');
  const transcript = thread.messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 800)}`)
    .join('\n');
  if (!transcript) return thread.summary;

  const summary = await args.llm([
    {
      role: 'system',
      content:
        'Compress this conversation into a dense running summary (≤180 words): entities, decisions, data findings, artifacts produced, open threads. Output only the summary.',
    },
    {
      role: 'user',
      content: thread.summary
        ? `Previous summary:\n${thread.summary}\n\nNew transcript:\n${transcript}`
        : transcript,
    },
  ]);
  await db.thread.update({ where: { id: args.threadId }, data: { summary } });
  return summary;
}

function safeParse(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}
