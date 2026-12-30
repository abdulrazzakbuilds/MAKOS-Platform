// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/llm-proxy.ts — Unified LLM routing.
// Surgical merge of the orchestration-plane's ModelService (100+ provider abstraction,
// fallbacks, usage tracking, rate limiting) with the data-plane's SMMF
// (Service-oriented Multi-Model Framework) — backed by z-ai-web-dev-sdk.
// ═══════════════════════════════════════════════════════════════════════════

import ZAI from 'z-ai-web-dev-sdk';
import { db } from '@/lib/db';
import { getMakosConfig } from './config';
import { kernelBus } from './events';
import type { LlmRequest, LlmResponse, Plane } from './types';

type PlaneId = Exclude<Plane, 'mesh'>;

// ── ZAI singleton (server-only) ─────────────────────────────────────────────

const globalForZai = globalThis as unknown as { __makosZai?: ZAI };
async function getZai(): Promise<ZAI> {
  if (!globalForZai.__makosZai) {
    globalForZai.__makosZai = await ZAI.create();
  }
  return globalForZai.__makosZai;
}

// ── Token-bucket rate limiter (the orchestration-plane per-model limiting) ────────────────

interface Bucket {
  tokens: number;
  lastRefill: number;
  capacity: number;
  refillPerSec: number;
}

class RateLimiter {
  private buckets = new Map<string, Bucket>();

  private bucket(key: string, capacity = 30, refillPerSec = 2): Bucket {
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: capacity, lastRefill: Date.now(), capacity, refillPerSec };
      this.buckets.set(key, b);
    }
    return b;
  }

  tryConsume(key: string): boolean {
    const b = this.bucket(key);
    const now = Date.now();
    b.tokens = Math.min(
      b.capacity,
      b.tokens + ((now - b.lastRefill) / 1000) * b.refillPerSec
    );
    b.lastRefill = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return true;
    }
    return false;
  }
}

const globalForLimiter = globalThis as unknown as { __makosLimiter?: RateLimiter };
const limiter = globalForLimiter.__makosLimiter ?? new RateLimiter();
globalForLimiter.__makosLimiter = limiter;

// ── Usage metering (the orchestration-plane token ledger) ─────────────────────────────────

const ESTIMATED_CHARS_PER_TOKEN = 3.6; // heuristic when API usage is absent

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / ESTIMATED_CHARS_PER_TOKEN));
}

async function meterUsage(
  plane: PlaneId | 'mesh',
  model: string,
  promptTokens: number,
  completionTokens: number,
  threadId?: string
): Promise<void> {
  try {
    const total = promptTokens + completionTokens;
    await db.tokenUsage.create({
      data: {
        plane,
        model,
        threadId,
        promptTokens,
        completionTokens,
        totalTokens: total,
        costMicroUsd: Math.round(total * 0.5), // $0.5 / 1M tokens → micro-USD
      },
    });
    kernelBus.emit(
      'llm.done',
      { model, plane, promptTokens, completionTokens, total },
      { plane, threadId }
    );
  } catch {
    /* metering must never break the request path */
  }
}

// ── JSON extraction / repair (the orchestration-plane structured output port) ─────────────

export function extractJson<T = unknown>(raw: string): T | null {
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fenced?.[1], raw];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const text = candidate.trim();
    const attempts = [text];
    // Brace trimming — take the outermost JSON object/array
    const firstBrace = text.search(/[[{]/);
    const lastBrace = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      attempts.push(text.slice(firstBrace, lastBrace + 1));
    }
    for (const attempt of attempts) {
      try {
        return JSON.parse(attempt) as T;
      } catch {
        /* try next */
      }
    }
  }
  return null;
}

// ── The proxy ───────────────────────────────────────────────────────────────

export interface LlmProxy {
  complete(req: LlmRequest): Promise<LlmResponse>;
  completeJson<T>(req: LlmRequest): Promise<{ data: T; raw: LlmResponse }>;
  stream(req: LlmRequest): AsyncGenerator<string>;
}

class ZaiLlmProxy implements LlmProxy {
  /** Non-streaming completion with fallback chain + metering. */
  async complete(req: LlmRequest): Promise<LlmResponse> {
    const cfg = getMakosConfig();
    const plane = req.plane ?? 'core';
    const models = [req.model ?? cfg.llm.primaryModel, ...cfg.llm.fallbackModels];
    const promptChars = req.messages.reduce((a, m) => a + m.content.length, 0);
    let lastError: unknown = null;

    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      if (!limiter.tryConsume(`model:${model}`)) {
        lastError = new Error(`Rate limit reached for model ${model}`);
        continue;
      }
      const t0 = Date.now();
      try {
        kernelBus.emit(
          'llm.call',
          { model, plane, fallbackAttempt: i, messageCount: req.messages.length },
          { plane, threadId: req.threadId }
        );
        const zai = await getZai();
        const completion = await zai.chat.completions.create({
          model,
          messages: req.messages,
          stream: false,
          temperature: req.temperature ?? cfg.llm.temperature,
          max_tokens: req.maxTokens ?? cfg.llm.maxTokens,
          thinking: { type: req.thinking ? 'enabled' : 'disabled' },
        });
        const content: string = completion?.choices?.[0]?.message?.content ?? '';
        const usage = completion?.usage;
        const promptTokens = usage?.prompt_tokens ?? estimateTokens(
          req.messages.map((m) => m.content).join('\n')
        );
        const completionTokens =
          usage?.completion_tokens ?? estimateTokens(content || ' ');
        const latencyMs = Date.now() - t0;
        void meterUsage(plane, model, promptTokens, completionTokens, req.threadId);
        return {
          content,
          model,
          promptTokens,
          completionTokens,
          latencyMs,
          fallbackUsed: i > 0,
        };
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(
      `LLM routing exhausted all models. Last error: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    );
  }

  /** Structured completion — one repair round-trip on invalid JSON. */
  async completeJson<T>(req: LlmRequest): Promise<{ data: T; raw: LlmResponse }> {
    const first = await this.complete({
      ...req,
      messages: [
        ...req.messages,
        {
          role: 'system',
          content:
            'Respond with a SINGLE valid JSON value only. No prose, no markdown fences.',
        },
      ],
    });
    const parsed = extractJson<T>(first.content);
    if (parsed !== null) return { data: parsed, raw: first };

    // Repair loop — feed the invalid output back for correction
    const repair = await this.complete({
      ...req,
      messages: [
        ...req.messages,
        {
          role: 'system',
          content:
            'Your previous reply was not valid JSON. Reply again with a SINGLE valid JSON value only.',
        },
        { role: 'assistant', content: first.content.slice(0, 2000) },
      ],
    });
    const reparsed = extractJson<T>(repair.content);
    if (reparsed !== null) return { data: reparsed, raw: repair };
    throw new Error(
      `LLM failed to produce valid JSON after repair loop. Last output: ${repair.content.slice(0, 300)}`
    );
  }

  /** Streaming completion (SSE) — yields text deltas. */
  async *stream(req: LlmRequest): AsyncGenerator<string> {
    const cfg = getMakosConfig();
    const plane = req.plane ?? 'core';
    const model = req.model ?? cfg.llm.primaryModel;
    const zai = await getZai();
    kernelBus.emit('llm.call', { model, plane, stream: true }, { plane, threadId: req.threadId });
    const body: ReadableStream<Uint8Array> | any = await zai.chat.completions.create({
      model,
      messages: req.messages,
      stream: true,
      temperature: req.temperature ?? cfg.llm.temperature,
      max_tokens: req.maxTokens ?? cfg.llm.maxTokens,
      thinking: { type: 'disabled' },
    });
    if (!body || typeof (body as ReadableStream).getReader !== 'function') {
      // Non-SSE fallback — some deployments return JSON directly
      const json = body as { choices?: Array<{ message?: { content?: string } }> };
      const content = json?.choices?.[0]?.message?.content ?? '';
      if (content) yield content;
      void meterUsage(plane, model, estimateTokens(req.messages.map((m) => m.content).join('\n')), estimateTokens(content), req.threadId);
      return;
    }
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    let eventCount = 0;
    while (true) {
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
          const chunk = JSON.parse(payload);
          const delta: string = chunk?.choices?.[0]?.delta?.content ?? '';
          if (delta) {
            full += delta;
            eventCount++;
            yield delta;
          }
        } catch {
          /* skip malformed SSE frames */
        }
      }
    }
    void meterUsage(
      plane,
      model,
      estimateTokens(req.messages.map((m) => m.content).join('\n')),
      estimateTokens(full || ' '),
      req.threadId
    );
  }
}

const globalForProxy = globalThis as unknown as { __makosLlm?: ZaiLlmProxy };
export const llmProxy: LlmProxy = globalForProxy.__makosLlm ?? new ZaiLlmProxy();
globalForProxy.__makosLlm = globalForProxy.__makosLlm ?? llmProxy as ZaiLlmProxy;
