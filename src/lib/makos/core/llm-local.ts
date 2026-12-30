/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Core — local LLM runtime (v0.9).
 *
 * Bring-your-own-workers: the operator's own small models — Gemma, Llama,
 * Qwen, Mistral, DeepSeek — served by Ollama, LM Studio, vLLM or llama.cpp
 * on the SAME machine. Any OpenAI-compatible endpoint works:
 *
 *   • probeLocalRuntime()  — real detection: GET {base}/v1/models
 *   • localChatComplete()  — POST {base}/v1/chat/completions
 *   • localChatJSON()      — tolerant JSON wrapper for the tool protocol
 *
 * Fallback contract: when the local runtime is offline (this sandbox, a
 * laptop with Ollama asleep), employees on local adapters execute through
 * the stitched Z.ai gateway so work never stalls. The connection card in
 * AI HQ always shows which lane is live.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import type { LlmMessage } from './llm';

/** Where the operator's local runtime lives. Ollama's OpenAI shim by default. */
export const DEFAULT_LOCAL_BASE =
  process.env.MAKOS_LOCAL_LLM_URL ?? 'http://127.0.0.1:11434/v1';

const PROBE_TIMEOUT_MS = 2500;
const CALL_TIMEOUT_MS = 120_000; // small local models can be slow

export interface LocalModel {
  id: string;
  /** Ollama-native tags carry sizes; OpenAI-compatible /v1/models may not. */
  sizeBytes?: number;
}

export interface LocalRuntimeStatus {
  online: boolean;
  baseUrl: string;
  runtime: string; // Ollama | LM Studio | vLLM | OpenAI-compatible | unknown
  models: LocalModel[];
  error?: string;
  probedAt: string;
}

function detectRuntime(baseUrl: string, models: LocalModel[]): string {
  if (/11434|\/api\/tags/.test(baseUrl)) return 'Ollama';
  if (/1234/.test(baseUrl)) return 'LM Studio';
  if (/8000/.test(baseUrl)) return 'vLLM';
  return models.length > 0 ? 'OpenAI-compatible' : 'unknown';
}

/** Probe the local runtime with real HTTP — 2.5s budget, never throws. */
export async function probeLocalRuntime(baseUrl = DEFAULT_LOCAL_BASE): Promise<LocalRuntimeStatus> {
  const base = baseUrl.replace(/\/+$/, '');
  const probedAt = new Date().toISOString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    const res = await fetch(`${base}/models`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { online: false, baseUrl: base, runtime: 'unknown', models: [], error: `HTTP ${res.status}`, probedAt };
    }
    const json = (await res.json()) as { data?: Array<{ id: string }>; models?: Array<{ name?: string; id?: string; size?: number }> };
    const models: LocalModel[] = (json.data ?? json.models ?? [])
      .map((m) => ({ id: m.id ?? m.name ?? '', sizeBytes: m.size }))
      .filter((m) => m.id);
    return {
      online: models.length > 0,
      baseUrl: base,
      runtime: models.length > 0 ? detectRuntime(base, models) : 'unknown',
      models,
      probedAt,
    };
  } catch (err) {
    return {
      online: false,
      baseUrl: base,
      runtime: 'unknown',
      models: [],
      error: err instanceof Error ? err.message : 'unreachable',
      probedAt,
    };
  }
}

/** One non-streaming chat completion against the local runtime. */
export async function localChatComplete(
  messages: LlmMessage[],
  model: string,
  baseUrl = DEFAULT_LOCAL_BASE,
  opts: { temperature?: number } = {}
): Promise<string> {
  const base = baseUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`local runtime HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content;
    if (typeof text === 'string' && text.trim()) return text;
    throw new Error('local runtime returned no content');
  } finally {
    clearTimeout(timer);
  }
}

/* ── tolerant JSON over the local runtime (same protocol as chatJSON) ── */

function stripFences(text: string): string {
  return text.replace(/```(?:json|JSON)?/g, '').replace(/```/g, '').trim();
}

function extractJson(text: string): string | null {
  const cleaned = stripFences(text);
  const firstObj = cleaned.indexOf('{');
  if (firstObj === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = firstObj; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return cleaned.slice(firstObj, i + 1);
    }
  }
  const lastClose = cleaned.lastIndexOf('}');
  if (lastClose > firstObj) return cleaned.slice(firstObj, lastClose + 1);
  return null;
}

/**
 * Structured JSON from a small local model — the same tolerant parsing the
 * gateway path uses, tuned for small-model chattiness: fences stripped,
 * first balanced object extracted, one strict retry.
 */
export async function localChatJSON<T>(
  messages: LlmMessage[],
  model: string,
  baseUrl = DEFAULT_LOCAL_BASE,
  opts: { maxAttempts?: number } = {}
): Promise<T | null> {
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
    let raw = '';
    try {
      raw = await localChatComplete(convo, model, baseUrl, {
        temperature: attempt === 1 ? 0.2 : 0,
      });
    } catch {
      return null;
    }
    if (!raw) continue;
    const candidate = extractJson(raw);
    if (candidate !== null) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        /* fall through */
      }
    }
    if (attempt < maxAttempts) {
      convo.push({ role: 'assistant', content: raw.slice(0, 2000) });
      convo.push({
        role: 'user',
        content: 'That was not valid JSON. Return ONLY valid JSON matching the requested shape.',
      });
    }
  }
  return null;
}

/**
 * The local adapter's decision helper: use the operator's local runtime
 * when it is online; otherwise report which lane should carry the work.
 */
export async function localLaneStatus(adapter: string): Promise<{
  useLocal: boolean;
  status: LocalRuntimeStatus;
  note: string;
}> {
  const isLocalAdapter = adapter === 'ollama' || adapter === 'local-openai';
  const status = await probeLocalRuntime();
  if (isLocalAdapter && status.online) {
    return { useLocal: true, status, note: `executing on ${status.runtime} (${status.models.length} local models)` };
  }
  if (isLocalAdapter) {
    return {
      useLocal: false,
      status,
      note: `local runtime offline (${status.error ?? 'no models'}) — falling back to the stitched Z.ai gateway`,
    };
  }
  return { useLocal: false, status, note: 'gateway execution' };
}
