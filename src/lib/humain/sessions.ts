/**
 * HUMAIN — session persistence and cross-session recall.
 *
 * Sessions and messages live in SQLite via Prisma. Every assistant message
 * stores its full event timeline (tool calls/results, todos, memory ops,
 * delegations, skills) so any run can be replayed exactly. Cross-session
 * search is lexical over message content, hermes-style recall.
 */
import { db } from '@/lib/db';
import type { HumainEvent, HumainMessageView, HumainSessionDetail, HumainSessionSummary, TodoItem, Artifact } from '@/types/humain';

/* --------------------------------- sessions --------------------------------- */

export async function ensureSession(sessionId: string | undefined, firstMessage: string): Promise<{ id: string; title: string; created: boolean }> {
  if (sessionId) {
    const existing = await db.humainSession.findUnique({ where: { id: sessionId } });
    if (existing) return { id: existing.id, title: existing.title, created: false };
  }
  const title = makeTitle(firstMessage);
  const created = await db.humainSession.create({ data: { title } });
  return { id: created.id, title, created: true };
}

function makeTitle(firstMessage: string): string {
  const clean = firstMessage.replace(/\s+/g, ' ').trim();
  if (clean.length <= 52) return clean || 'New session';
  return `${clean.slice(0, 52)}…`;
}

export async function touchSession(sessionId: string): Promise<void> {
  await db.humainSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } }).catch(() => undefined);
}

export async function listSessionSummaries(): Promise<HumainSessionSummary[]> {
  const sessions = await db.humainSession.findMany({
    orderBy: { updatedAt: 'desc' },
    take: 50,
  });
  const counts = await Promise.all(
    sessions.map((s) => db.humainMessage.count({ where: { sessionId: s.id } }).catch(() => 0))
  );
  return sessions.map((s, i) => ({
    id: s.id,
    title: s.title,
    messageCount: counts[i],
    updatedAt: s.updatedAt.toISOString(),
  }));
}

export async function getSessionDetail(id: string): Promise<HumainSessionDetail | null> {
  const session = await db.humainSession.findUnique({ where: { id } });
  if (!session) return null;
  const rows = await db.humainMessage.findMany({
    where: { sessionId: id },
    orderBy: { createdAt: 'asc' },
    take: 300,
  });
  const messages: HumainMessageView[] = rows.map((m) => {
    let events: HumainEvent[] = [];
    let artifacts: Artifact[] = [];
    try {
      const e = JSON.parse(m.eventsJson) as unknown;
      if (Array.isArray(e)) events = e as HumainEvent[];
    } catch { /* empty */ }
    try {
      const a = JSON.parse(m.artifactsJson) as unknown;
      if (Array.isArray(a)) artifacts = a as Artifact[];
    } catch { /* empty */ }
    return {
      id: m.id,
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content,
      events,
      artifacts,
      llmCalls: m.llmCalls,
      toolCalls: m.toolCalls,
      durationMs: m.durationMs,
      createdAt: m.createdAt.toISOString(),
    };
  });
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt.toISOString(),
    messages,
  };
}

export async function deleteSession(id: string): Promise<boolean> {
  const existing = await db.humainSession.findUnique({ where: { id } });
  if (!existing) return false;
  await db.humainSession.delete({ where: { id } });
  return true;
}

/* -------------------------------- persistence ------------------------------- */

export interface PersistAssistantInput {
  sessionId: string;
  content: string;
  events: HumainEvent[];
  artifacts: Artifact[];
  llmCalls: number;
  toolCalls: number;
  durationMs: number;
}

export async function persistUserMessage(sessionId: string, content: string): Promise<void> {
  await db.humainMessage.create({
    data: { sessionId, role: 'user', content: content.slice(0, 16_000) },
  });
}

export async function persistAssistantMessage(input: PersistAssistantInput): Promise<string> {
  const row = await db.humainMessage.create({
    data: {
      sessionId: input.sessionId,
      role: 'assistant',
      content: input.content.slice(0, 24_000),
      eventsJson: JSON.stringify(input.events).slice(0, 120_000),
      artifactsJson: JSON.stringify(input.artifacts).slice(0, 120_000),
      llmCalls: input.llmCalls,
      toolCalls: input.toolCalls,
      durationMs: input.durationMs,
    },
  });
  await touchSession(input.sessionId);
  return row.id;
}

/* ------------------------- conversation history buffer ----------------------- */

/** Recent turns for the LLM context window (compact: roles + content). */
export async function recentTurns(sessionId: string, limit = 12): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
  const rows = await db.humainMessage.findMany({
    where: { sessionId, role: { in: ['user', 'assistant'] } },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: { role: true, content: true },
  });
  return rows
    .reverse()
    .map((r) => ({
      role: r.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: r.content.slice(0, 2000),
    }));
}

/* ------------------------------ session search ------------------------------ */

export interface SessionSearchHit {
  sessionId: string;
  sessionTitle: string;
  snippet: string;
  role: 'user' | 'assistant';
  createdAt: string;
}

/** Lexical cross-session search over message content (FTS-style recall). */
export async function searchSessions(query: string, limit = 8): Promise<SessionSearchHit[]> {
  const terms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);
  if (terms.length === 0) return [];
  const rows = await db.humainMessage.findMany({
    where: {
      role: { in: ['user', 'assistant'] },
      OR: terms.slice(0, 4).map((t) => ({ content: { contains: t } })),
    },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: { id: true, sessionId: true, role: true, content: true, createdAt: true },
  });
  const sessionIds = Array.from(new Set(rows.map((r) => r.sessionId))).slice(0, limit);
  const sessions = await db.humainSession.findMany({
    where: { id: { in: sessionIds } },
    select: { id: true, title: true },
  });
  const titles = new Map(sessions.map((s) => [s.id, s.title]));
  return rows
    .filter((r) => titles.has(r.sessionId))
    .slice(0, limit)
    .map((r) => ({
      sessionId: r.sessionId,
      sessionTitle: titles.get(r.sessionId) ?? 'Session',
      snippet: r.content.slice(0, 260),
      role: r.role === 'assistant' ? 'assistant' : 'user',
      createdAt: r.createdAt.toISOString(),
    }));
}
