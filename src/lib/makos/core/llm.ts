/**
 * MAKOS Core - LLM access layer.
 * Single server-side gateway to the GLM model. A module-level singleton keeps
 * the SDK client warm across requests. Never surfaced to clients directly.
 */
import ZAI from 'z-ai-web-dev-sdk';
import { db } from '@/lib/db';

/** Kernel usage meter - every GLM call writes a TokenUsage row so the
    telemetry chrome (calls / tokens counters) stays live. */
async function meterUsage(
  promptChars: number,
  completionChars: number,
  plane = 'core',
  model = 'glm-4-plus'
): Promise<void> {
  try {
    const promptTokens = Math.ceil(promptChars / 4);
    const completionTokens = Math.ceil(completionChars / 4);
    await db.tokenUsage.create({
      data: {
        plane,
        model,
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
    });
  } catch {
    /* metering must never break a model call */
  }
}

type ZaiInstance = Awaited<ReturnType<typeof ZAI.create>>;

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Hard logical cap on any single model call (ms). */
const CALL_TIMEOUT_MS = 90_000;

/** True when the error looks like upstream rate limiting - retried with backoff. */
function isRateLimit(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|too many requests/i.test(msg);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run an LLM task with rate-limit-aware retries (exponential backoff). */
async function withRateLimitRetries<T>(
  task: () => Promise<T>,
  attempts = 3
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await task();
    } catch (err) {
      lastErr = err;
      if (!isRateLimit(err) || i === attempts - 1) throw err;
      const backoff = 4_000 * Math.pow(2, i) + Math.floor(Math.random() * 1_500);
      console.warn(`[makos:llm] rate-limited - retrying in ${backoff}ms (attempt ${i + 2}/${attempts})`);
      await sleep(backoff);
    }
  }
  throw lastErr;
}

let zaiPromise: Promise<ZaiInstance> | null = null;

/** Get (and cache) the singleton SDK instance. */
export function getZAI(): Promise<ZaiInstance> {
  if (!zaiPromise) {
    zaiPromise = ZAI.create().catch((err) => {
      // Reset so a later request can retry after a transient boot failure.
      zaiPromise = null;
      throw err;
    });
  }
  return zaiPromise;
}

function withTimeout<T>(p: Promise<T>, ms = CALL_TIMEOUT_MS, label = 'LLM call'): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    ),
  ]);
}

/** The last gateway failure message (for diagnostics - rate-limit detection). */
let lastLlmErrorValue: string | null = null;
export function getLastLlmError(): string | null {
  return lastLlmErrorValue;
}

/**
 * Non-streaming completion. Returns the content string; on any failure returns
 * a friendly fallback string instead of throwing.
 */
export async function chatComplete(
  messages: LlmMessage[],
  opts: { fallback?: string; temperature?: number } = {}
): Promise<string> {
  const fallback =
    opts.fallback ??
    'The signal to the model was interrupted for a moment - the planes remain online. Please try again.';
  try {
    const zai = await getZAI();
    const completion = await withRateLimitRetries(() =>
      withTimeout(
        zai.chat.completions.create({
          messages,
          thinking: { type: 'disabled' },
          ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        }),
        CALL_TIMEOUT_MS,
        'chatComplete'
      )
    );
    const text: unknown = completion?.choices?.[0]?.message?.content;
    if (typeof text === 'string' && text.trim().length > 0) {
      lastLlmErrorValue = null;
      const promptChars = messages.reduce((n, m) => n + m.content.length, 0);
      void meterUsage(promptChars, text.length);
      return text;
    }
    return fallback;
  } catch (err) {
    lastLlmErrorValue = err instanceof Error ? err.message : String(err);
    console.error('[makos:llm] chatComplete failed:', lastLlmErrorValue);
    return fallback;
  }
}

/**
 * Streaming completion. Parses the SSE stream, invokes onDelta per token chunk,
 * returns the full assembled text.
 */
export async function chatStream(
  messages: LlmMessage[],
  onDelta: (text: string) => void
): Promise<string> {
  try {
    const zai = await getZAI();
    const completion = await withRateLimitRetries(() =>
      withTimeout(
        zai.chat.completions.create({
          messages,
          stream: true,
          thinking: { type: 'disabled' },
        }),
        CALL_TIMEOUT_MS,
        'chatStream'
      )
    );

    // Defensive: if the SDK returned a plain completion (no stream), read it once.
    if (completion && typeof (completion as { getReader?: unknown }).getReader !== 'function') {
      const text: unknown = completion?.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text) {
        onDelta(text);
        void meterUsage(messages.reduce((n, m) => n + m.content.length, 0), text.length);
        return text;
      }
      return '';
    }

    const stream = completion as ReadableStream<Uint8Array>;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload) as {
            choices?: { delta?: { content?: string } }[];
          };
          const delta = json?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            full += delta;
            onDelta(delta);
          }
        } catch {
          // Incomplete or keep-alive SSE line - ignore.
        }
      }
    }
    if (full) {
      void meterUsage(messages.reduce((n, m) => n + m.content.length, 0), full.length);
    }
    return full;
  } catch (err) {
    console.error('[makos:llm] chatStream failed:', err instanceof Error ? err.message : err);
    return '';
  }
}

/**
 * Streaming completion as an async generator of deltas - lets callers await
 * tokens incrementally (e.g. inside async generator SSE routes).
 */
export async function* chatStreamAsync(
  messages: LlmMessage[],
  opts: { timeoutMs?: number; attempts?: number } = {}
): AsyncGenerator<string> {
  const timeoutMs = opts.timeoutMs ?? CALL_TIMEOUT_MS;
  const attempts = opts.attempts ?? 4;
  const zai = await getZAI();
  let completion: Awaited<ReturnType<typeof zai.chat.completions.create>> | null = null;
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      completion = await withTimeout(
        zai.chat.completions.create({
          messages,
          stream: true,
          thinking: { type: 'disabled' },
        }),
        timeoutMs,
        'chatStreamAsync'
      );
      break;
    } catch (err) {
      lastErr = err;
      if (!isRateLimit(err) || i === attempts - 1) throw err;
      // Long backoff: agent turns must survive sustained rate-limit storms.
      const backoff = 6_000 * Math.pow(2, i) + Math.floor(Math.random() * 2_000);
      console.warn(`[makos:llm] stream rate-limited - retrying in ${backoff}ms (attempt ${i + 2}/${attempts})`);
      await sleep(backoff);
    }
  }
  if (!completion) throw lastErr ?? new Error('chatStreamAsync: no completion');

  // Defensive: plain completion instead of a stream.
  if (completion && typeof (completion as { getReader?: unknown }).getReader !== 'function') {
    const text: unknown = completion?.choices?.[0]?.message?.content;
    if (typeof text === 'string' && text) yield text;
    return;
  }

  const stream = completion as ReadableStream<Uint8Array>;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload) as {
          choices?: { delta?: { content?: string } }[];
        };
        const delta = json?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) yield delta;
      } catch {
        // Incomplete or keep-alive SSE line - ignore.
      }
    }
  }
}

/* ------------------------------ tolerant JSON ------------------------------ */

function stripFences(text: string): string {
  return text
    .replace(/```(?:json|JSON)?/g, '')
    .replace(/```/g, '')
    .trim();
}

/** Extract the first balanced JSON object/array from arbitrary model output. */
function extractJson(text: string): string | null {
  const cleaned = stripFences(text);
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let start = -1;
  if (firstObj === -1) start = firstArr;
  else if (firstArr === -1) start = firstObj;
  else start = Math.min(firstObj, firstArr);
  if (start === -1) return null;

  const open = cleaned[start];
  const close = open === '{' ? '}' : ']';
  // Scan forward tracking nesting and string state to find the matching close.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return cleaned.slice(start, i + 1);
    }
  }
  // Fallback: unbalanced - try the greedy first-to-last slice.
  const lastClose = cleaned.lastIndexOf(close);
  if (lastClose > start) return cleaned.slice(start, lastClose + 1);
  return null;
}

function tryParse<T>(text: string): T | null {
  const candidate = extractJson(text);
  if (candidate !== null) {
    try {
      return JSON.parse(candidate) as T;
    } catch {
      /* fall through */
    }
  }
  try {
    return JSON.parse(stripFences(text)) as T;
  } catch {
    return null;
  }
}

/**
 * Structured JSON completion with the raw text alongside - lets callers
 * salvage a prose answer when the model refuses the JSON shape.
 */
export async function chatJSONWithRaw<T>(
  messages: LlmMessage[],
  opts: { maxAttempts?: number } = {}
): Promise<{ parsed: T | null; raw: string }> {
  const maxAttempts = opts.maxAttempts ?? 2;
  const convo: LlmMessage[] = [
    ...messages,
    {
      role: 'system',
      content:
        'Respond with a SINGLE valid JSON value only. No prose, no markdown fences, no comments. Keys and string values must use double quotes.',
    },
  ];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const raw = await chatComplete(convo, {
      fallback: '',
      temperature: attempt === 1 ? 0.2 : 0,
    });
    if (!raw) continue;
    const parsed = tryParse<T>(raw);
    if (parsed !== null) return { parsed, raw };
    if (attempt < maxAttempts) {
      convo.push({ role: 'assistant', content: raw.slice(0, 2000) });
      convo.push({
        role: 'user',
        content: 'That was not valid JSON. Return ONLY valid JSON matching the requested shape.',
      });
    }
    if (attempt === maxAttempts) return { parsed: null, raw };
  }
  return { parsed: null, raw: '' };
}

/**
 * Structured JSON completion. Instructs the model to emit strict JSON, parses
 * tolerantly, retries once with a strict nudge, returns null on total failure.
 */
export async function chatJSON<T>(
  messages: LlmMessage[],
  opts: { maxAttempts?: number } = {}
): Promise<T | null> {
  const { parsed } = await chatJSONWithRaw<T>(messages, opts);
  return parsed;
}
