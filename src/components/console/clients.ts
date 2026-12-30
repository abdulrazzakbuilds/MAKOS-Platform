/**
 * Console client extensions — endpoints the base api.ts doesn't cover.
 * Same contract discipline: relative paths only, typed, no mocks.
 */
import type {
  HumainStreamEvent,
  HumainSessionSummary,
  HumainSessionDetail,
  HumainOverview,
} from '@/types/humain';
import type { Artifact } from '@/types/makos';

/* ─────────────────────────── HUMAIN console chat ─────────────────────────── */

export async function streamHumainChat(
  message: string,
  sessionId: string | null,
  onEvent: (event: HumainStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/humain/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, sessionId }),
    signal,
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body?.error) msg = body.error;
      else if (body?.message) msg = body.message;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  if (!res.body) throw new Error('Agent stream unavailable');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        for (const rawLine of frame.split('\n')) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            onEvent(JSON.parse(payload) as HumainStreamEvent);
          } catch {
            /* skip malformed frame */
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function humainSessions(): Promise<HumainSessionSummary[]> {
  const res = await fetch('/api/humain/sessions', { cache: 'no-store' });
  if (!res.ok) return [];
  const body = (await res.json()) as { sessions?: HumainSessionSummary[] };
  return body.sessions ?? [];
}

export async function humainSession(id: string): Promise<HumainSessionDetail | null> {
  const res = await fetch(`/api/humain/sessions/${id}`, { cache: 'no-store' });
  if (!res.ok) return null;
  const body = (await res.json()) as { session?: HumainSessionDetail };
  return body.session ?? null;
}

export async function humainDeleteSession(id: string): Promise<void> {
  await fetch(`/api/humain/sessions/${id}`, { method: 'DELETE' });
}

export async function humainOverview(): Promise<HumainOverview | null> {
  const res = await fetch('/api/humain/overview', { cache: 'no-store' });
  if (!res.ok) return null;
  return (await res.json()) as HumainOverview;
}

/* ─────────────────────────── Venus — grounded answer ───────────────────── */

export interface VenusCitation {
  documentTitle: string;
  ordinal: number;
  score: number;
  content: string;
}

export interface VenusAnswer {
  answer: string;
  citations: VenusCitation[];
  usedContext: number;
  elapsedMs?: number;
}

export async function venusQuery(question: string): Promise<VenusAnswer> {
  const res = await fetch('/api/makos/venus/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: question }),
  });
  const body = (await res.json()) as {
    ok: boolean;
    error?: string;
    data?: {
      answer: string;
      citations?: { documentTitle: string; ordinal: number; score: number; content: string }[];
      usedContext?: number;
      elapsedMs?: number;
    };
  };
  if (!res.ok || !body.ok || !body.data) {
    throw new Error(body.error ?? 'knowledge query failed');
  }
  return {
    answer: body.data.answer,
    citations: body.data.citations ?? [],
    usedContext: body.data.usedContext ?? 0,
    elapsedMs: body.data.elapsedMs,
  };
}

/* ───────────────────────── Mercury — natural language SQL ───────────────── */

export interface MercuryAnalysis {
  question: string;
  sql: string;
  narrative: string;
  chart: { type: string; title: string; [k: string]: unknown } | null;
  columns: string[];
  rows: unknown[][];
  rowCount: number;
  durationMs: number;
}

export async function mercuryAnalyze(sourceId: string, question: string): Promise<MercuryAnalysis> {
  const res = await fetch('/api/makos/mercury/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceId, question }),
  });
  const body = (await res.json()) as { ok: boolean; error?: string; data?: MercuryAnalysis };
  if (!res.ok || !body.ok || !body.data) throw new Error(body.error ?? 'analysis failed');
  return body.data;
}

/* ─────────────────────────── Mars — action plane ────────────────────────── */

export interface MarsEntry {
  name: string;
  path: string;
  type: 'directory' | 'file';
  size: number;
  modifiedAt: string;
}

export async function marsFiles(dir = ''): Promise<MarsEntry[]> {
  const res = await fetch(
    `/api/makos/mars/files${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`,
    { cache: 'no-store' }
  );
  if (!res.ok) return [];
  const body = (await res.json()) as { ok: boolean; data?: { entries: MarsEntry[] } };
  return body.data?.entries ?? [];
}

export interface MarsSandboxResult {
  language: string;
  logs: string[];
  result: unknown;
  durationMs: number;
  timedOut: boolean;
  error?: string;
}

export async function marsSandbox(code: string): Promise<MarsSandboxResult> {
  const res = await fetch('/api/makos/mars/sandbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const body = (await res.json()) as { ok: boolean; data?: MarsSandboxResult; error?: string };
  if (!res.ok || !body.ok || !body.data) throw new Error(body.error ?? 'sandbox run failed');
  return body.data;
}

/* ─────────────────────────────── system events ──────────────────────────── */

export interface KernelEvent {
  id: string;
  name: string;
  plane: string;
  payload: Record<string, unknown>;
  at: string;
}

export async function kernelEvents(limit = 30): Promise<KernelEvent[]> {
  const res = await fetch(`/api/makos/system/events?limit=${limit}`, { cache: 'no-store' });
  if (!res.ok) return [];
  const body = (await res.json()) as { ok: boolean; data?: { events?: KernelEvent[] } };
  return body.data?.events ?? [];
}

export type { Artifact };
