/**
 * MAKOS Model Connections — the real provider registry.
 *
 * Every major runtime the operator can connect, with its true endpoint shape:
 *   · openai-compatible  →  POST {base}/v1/chat/completions  (Bearer key)
 *   · anthropic           →  POST {base}/v1/messages          (x-api-key)
 *   · gemini              →  POST {base}/v1beta/models/{m}:generateContent
 *
 * A connection is live only after a successful probe (real /models or minimal
 * 1-token call). HQ employees hired under a provider with a live connection
 * execute on the operator's own account through that lane; everything falls
 * back to the stitched house gateway when a lane is down.
 */

import { db } from '@/lib/db';

export type DriverKind = 'openai' | 'anthropic' | 'gemini' | 'house';

export interface ProviderDef {
  id: string;
  label: string;
  brand: string;
  driver: DriverKind;
  /** Default base URL (provider root, no /v1 suffix). */
  baseUrl: string;
  /** Suggested first model. */
  defaultModel: string;
  /** Well-known model ids for the picker. */
  models: string[];
  /** True when no API key is needed (local runtimes). */
  keyless?: boolean;
  /** Where the operator gets a key. */
  keyUrl?: string;
  note: string;
}

export const PROVIDERS: ProviderDef[] = [
  {
    id: 'zai',
    label: 'Z.ai GLM',
    brand: 'zai',
    driver: 'house',
    baseUrl: 'https://api.z.ai/api',
    defaultModel: 'glm-4-plus',
    models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
    note: 'The house lane — stitched into MAKOS and always available. Add a key only to pin a dedicated account.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    brand: 'openai',
    driver: 'openai',
    baseUrl: 'https://api.openai.com',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini', 'gpt-4.1'],
    keyUrl: 'https://platform.openai.com/api-keys',
    note: 'GPT models through your own OpenAI account.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    brand: 'anthropic',
    driver: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    keyUrl: 'https://console.anthropic.com/settings/keys',
    note: 'Claude models through your Anthropic account.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    brand: 'gemini',
    driver: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.0-flash',
    models: ['gemini-2.0-flash', 'gemini-2.5-pro', 'gemini-2.5-flash'],
    keyUrl: 'https://aistudio.google.com/apikey',
    note: 'Gemini models through Google AI Studio.',
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    brand: 'mistral',
    driver: 'openai',
    baseUrl: 'https://api.mistral.ai',
    defaultModel: 'mistral-small-latest',
    models: ['mistral-large-latest', 'mistral-small-latest', 'open-mistral-nemo'],
    keyUrl: 'https://console.mistral.ai/api-keys',
    note: 'European frontier models, fast and multilingual.',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    brand: 'deepseek',
    driver: 'openai',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    note: 'DeepSeek V3 and R1 — strong reasoning at low cost.',
  },
  {
    id: 'qwen',
    label: 'Qwen (Alibaba)',
    brand: 'qwen',
    driver: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode',
    defaultModel: 'qwen-plus',
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen2.5-72b-instruct'],
    keyUrl: 'https://dashscope.console.aliyun.com/apiKey',
    note: 'The Qwen fleet through DashScope.',
  },
  {
    id: 'kimi',
    label: 'Kimi (Moonshot)',
    brand: 'kimi',
    driver: 'openai',
    baseUrl: 'https://api.moonshot.cn',
    defaultModel: 'moonshot-v1-8k',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    note: 'Long-context Kimi models.',
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    brand: 'xai',
    driver: 'openai',
    baseUrl: 'https://api.x.ai',
    defaultModel: 'grok-3-mini',
    models: ['grok-3', 'grok-3-mini', 'grok-2-1212'],
    keyUrl: 'https://console.x.ai',
    note: 'Grok models from xAI.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    brand: 'openrouter',
    driver: 'openai',
    baseUrl: 'https://openrouter.ai/api',
    defaultModel: 'openai/gpt-4o-mini',
    models: [
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-sonnet',
      'google/gemini-2.0-flash-001',
      'meta-llama/llama-3.3-70b-instruct',
      'deepseek/deepseek-chat',
    ],
    keyUrl: 'https://openrouter.ai/keys',
    note: 'One key, every major model — the universal adapter.',
  },
  {
    id: 'groq',
    label: 'Groq',
    brand: 'groq',
    driver: 'openai',
    baseUrl: 'https://api.groq.com/openai',
    defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'mixtral-8x7b-32768', 'gemma2-9b-it'],
    keyUrl: 'https://console.groq.com/keys',
    note: 'LPU speed — hundreds of tokens per second.',
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    brand: 'perplexity',
    driver: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    defaultModel: 'sonar',
    models: ['sonar', 'sonar-pro', 'sonar-reasoning'],
    keyUrl: 'https://www.perplexity.ai/settings/api',
    note: 'Online models with built-in web grounding.',
  },
  {
    id: 'together',
    label: 'Together AI',
    brand: 'together',
    driver: 'openai',
    baseUrl: 'https://api.together.xyz',
    defaultModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    models: [
      'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      'Qwen/Qwen2.5-72B-Instruct-Turbo',
      'mistralai/Mixtral-8x22B-Instruct-v0.1',
    ],
    keyUrl: 'https://api.together.xyz/settings/api-keys',
    note: 'Open-weight models at scale.',
  },
  {
    id: 'huggingface',
    label: 'Hugging Face',
    brand: 'huggingface',
    driver: 'openai',
    baseUrl: 'https://router.huggingface.co',
    defaultModel: 'meta-llama/Llama-3.1-8B-Instruct',
    models: ['meta-llama/Llama-3.1-8B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'],
    keyUrl: 'https://huggingface.co/settings/tokens',
    note: 'The open model hub, served through its router.',
  },
  {
    id: 'cohere',
    label: 'Cohere',
    brand: 'cohere',
    driver: 'openai',
    baseUrl: 'https://api.cohere.ai',
    defaultModel: 'command-r-plus',
    models: ['command-r-plus', 'command-r'],
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    note: 'Enterprise R&D command models.',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    brand: 'minimax',
    driver: 'openai',
    baseUrl: 'https://api.minimax.chat/v1',
    defaultModel: 'MiniMax-Text-01',
    models: ['MiniMax-Text-01'],
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    note: 'MiniMax long-context models.',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    brand: 'copilot',
    driver: 'house',
    baseUrl: '',
    defaultModel: 'glm-4-plus',
    models: [],
    note: 'Runs as a stitched persona through the house lane.',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    brand: 'cursor',
    driver: 'house',
    baseUrl: '',
    defaultModel: 'glm-4-plus',
    models: [],
    note: 'Runs as a stitched persona through the house lane.',
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    brand: 'ollama',
    driver: 'openai',
    baseUrl: 'http://localhost:11434',
    defaultModel: 'gemma3:4b',
    models: ['gemma3:4b', 'llama3.2', 'qwen2.5', 'mistral', 'deepseek-r1'],
    keyless: true,
    note: 'Your own machine. Private, offline, zero per-token cost.',
  },
  {
    id: 'vllm',
    label: 'vLLM (Local)',
    brand: 'vllm',
    driver: 'openai',
    baseUrl: 'http://localhost:8000',
    defaultModel: 'meta-llama/Llama-3.1-8B-Instruct',
    models: ['meta-llama/Llama-3.1-8B-Instruct', 'Qwen/Qwen2.5-7B-Instruct'],
    keyless: true,
    note: 'High-throughput local serving engine.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (Local)',
    brand: 'lmstudio',
    driver: 'openai',
    baseUrl: 'http://localhost:1234',
    defaultModel: 'gemma-2-2b-it',
    models: ['gemma-2-2b-it', 'qwen2.5-1.5b-instruct', 'phi-3.1-mini'],
    keyless: true,
    note: 'Desktop local models, zero setup.',
  },
  {
    id: 'custom',
    label: 'Custom Endpoint',
    brand: 'custom',
    driver: 'openai',
    baseUrl: '',
    defaultModel: '',
    models: [],
    keyless: true,
    note: 'Any OpenAI-compatible endpoint — bring the URL.',
  },
];

export const PROVIDER_BY_ID: Record<string, ProviderDef> = Object.fromEntries(
  PROVIDERS.map((p) => [p.id, p])
);

/* ── shared wire helpers ────────────────────────────────────────────────── */

export interface ConnMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProviderProbe {
  ok: boolean;
  latencyMs: number;
  models: string[];
  error: string;
}

function trimBase(url: string): string {
  return url.replace(/\/+$/, '');
}

async function fetchJson(
  url: string,
  init: RequestInit,
  timeoutMs = 20_000
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let body: Record<string, unknown> | null = null;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body, text: text.slice(0, 500) };
  } finally {
    clearTimeout(timer);
  }
}

/* ── probe: is this connection actually alive? ─────────────────────────── */

export async function probeProvider(conn: {
  providerId: string;
  apiKey: string;
  baseUrl: string;
}): Promise<ProviderProbe> {
  const def = PROVIDER_BY_ID[conn.providerId];
  const t0 = Date.now();
  if (!def) return { ok: false, latencyMs: 0, models: [], error: 'Unknown provider.' };

  if (def.driver === 'house') {
    // The house lane is stitched in and always available.
    return { ok: true, latencyMs: Date.now() - t0, models: def.models, error: '' };
  }

  const base = trimBase(conn.baseUrl || def.baseUrl);
  if (!base) return { ok: false, latencyMs: 0, models: [], error: 'No base URL configured.' };

  try {
    if (def.driver === 'gemini') {
      // Gemini: list models with the key as query param.
      const res = await fetchJson(`${base}/v1beta/models?pageSize=50&key=${encodeURIComponent(conn.apiKey)}`, {
        method: 'GET',
        headers: { 'content-type': 'application/json' },
      });
      const models = Array.isArray(res.body?.models)
        ? (res.body!.models as Array<{ name?: string }>)
            .map((m) => (m.name ?? '').replace('models/', ''))
            .filter(Boolean)
        : [];
      if (res.ok) return { ok: true, latencyMs: Date.now() - t0, models, error: '' };
      return { ok: false, latencyMs: Date.now() - t0, models: [], error: res.text || `HTTP ${res.status}` };
    }

    if (def.driver === 'anthropic') {
      // Anthropic: no /models endpoint — send a minimal 1-token message.
      const res = await fetchJson(`${base}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': conn.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: def.defaultModel,
          max_tokens: 1,
          messages: [{ role: 'user', content: 'OK' }],
        }),
      });
      if (res.ok) return { ok: true, latencyMs: Date.now() - t0, models: def.models, error: '' };
      return { ok: false, latencyMs: Date.now() - t0, models: [], error: res.text || `HTTP ${res.status}` };
    }

    // OpenAI-compatible: GET /v1/models with the bearer key.
    const res = await fetchJson(`${base}/v1/models`, {
      method: 'GET',
      headers: {
        ...(conn.apiKey ? { Authorization: `Bearer ${conn.apiKey}` } : {}),
        'content-type': 'application/json',
      },
    });
    const data = res.body?.data;
    const models = Array.isArray(data)
      ? (data as Array<{ id?: string }>).map((m) => m.id ?? '').filter(Boolean).slice(0, 60)
      : [];
    if (res.ok) return { ok: true, latencyMs: Date.now() - t0, models, error: '' };
    return { ok: false, latencyMs: Date.now() - t0, models: [], error: res.text || `HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/* ── real chat through a connection ────────────────────────────────────── */

export interface ConnChatResult {
  ok: boolean;
  text: string;
  error?: string;
}

/** OpenAI-compatible chat completion. */
async function openaiChat(
  base: string,
  apiKey: string,
  model: string,
  messages: ConnMessage[],
  opts: { temperature?: number; timeoutMs?: number } = {}
): Promise<ConnChatResult> {
  const res = await fetchJson(
    `${trimBase(base)}/v1/chat/completions`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: opts.temperature ?? 0.4,
        max_tokens: 2048,
      }),
    },
    opts.timeoutMs ?? 90_000
  );
  if (!res.ok || !res.body) {
    return { ok: false, text: '', error: res.text || `HTTP ${res.status}` };
  }
  const choices = res.body.choices as Array<{ message?: { content?: string } }> | undefined;
  const text = choices?.[0]?.message?.content ?? '';
  if (!text) return { ok: false, text: '', error: 'Empty completion.' };
  return { ok: true, text };
}

/** Anthropic messages API. */
async function anthropicChat(
  base: string,
  apiKey: string,
  model: string,
  messages: ConnMessage[],
  opts: { temperature?: number; timeoutMs?: number } = {}
): Promise<ConnChatResult> {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const convo = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  const res = await fetchJson(
    `${trimBase(base)}/v1/messages`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        system: system || undefined,
        messages: convo,
        max_tokens: 2048,
        temperature: opts.temperature ?? 0.4,
      }),
    },
    opts.timeoutMs ?? 90_000
  );
  if (!res.ok || !res.body) {
    return { ok: false, text: '', error: res.text || `HTTP ${res.status}` };
  }
  const content = res.body.content as Array<{ type?: string; text?: string }> | undefined;
  const text = (content ?? [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('');
  if (!text) return { ok: false, text: '', error: 'Empty completion.' };
  return { ok: true, text };
}

/** Google Gemini generateContent. */
async function geminiChat(
  base: string,
  apiKey: string,
  model: string,
  messages: ConnMessage[],
  opts: { temperature?: number; timeoutMs?: number } = {}
): Promise<ConnChatResult> {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const convo = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const res = await fetchJson(
    `${trimBase(base)}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: convo,
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        generationConfig: { temperature: opts.temperature ?? 0.4, maxOutputTokens: 2048 },
      }),
    },
    opts.timeoutMs ?? 90_000
  );
  if (!res.ok || !res.body) {
    return { ok: false, text: '', error: res.text || `HTTP ${res.status}` };
  }
  const candidates = res.body.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
  const text = (candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (!text) return { ok: false, text: '', error: 'Empty completion.' };
  return { ok: true, text };
}

/**
 * Chat through a live ModelConnection row. Returns null when the lane is
 * unavailable so callers can fall back to the house gateway.
 */
export async function connectionChat(
  conn: { providerId: string; apiKey: string; baseUrl: string; defaultModel?: string },
  messages: ConnMessage[],
  opts: { temperature?: number; timeoutMs?: number } = {}
): Promise<ConnChatResult | null> {
  const def = PROVIDER_BY_ID[conn.providerId];
  if (!def || def.driver === 'house') return null;
  const base = trimBase(conn.baseUrl || def.baseUrl);
  const model = conn.defaultModel || def.defaultModel;
  if (!base || !model) return null;
  try {
    if (def.driver === 'anthropic') return await anthropicChat(base, conn.apiKey, model, messages, opts);
    if (def.driver === 'gemini') return await geminiChat(base, conn.apiKey, model, messages, opts);
    return await openaiChat(base, conn.apiKey, model, messages, opts);
  } catch (err) {
    return { ok: false, text: '', error: err instanceof Error ? err.message : String(err) };
  }
}

/* ── the lane resolver: adapter → connection → house ───────────────────── */

/** Map HQ adapter ids to provider ids (personas share the provider lane). */
export const ADAPTER_TO_PROVIDER: Record<string, string> = {
  zai: 'zai',
  openai: 'openai',
  codex: 'openai',
  'claude-code': 'anthropic',
  claude: 'anthropic',
  gemini: 'gemini',
  antigravity: 'gemini',
  kimi: 'kimi',
  grok: 'xai',
  cursor: 'cursor',
  copilot: 'copilot',
  openclaw: 'zai',
  ollama: 'ollama',
  'local-openai': 'custom',
  mistral: 'mistral',
  deepseek: 'deepseek',
  qwen: 'qwen',
  openrouter: 'openrouter',
  xai: 'xai',
  minimax: 'minimax',
};

export interface ResolvedLane {
  /** null → run through the stitched house gateway. */
  conn: { providerId: string; apiKey: string; baseUrl: string; defaultModel?: string } | null;
  providerId: string;
}

/** Find the live connection for an adapter, if any. */
export async function resolveAdapterLane(adapterId: string): Promise<ResolvedLane> {
  const providerId = ADAPTER_TO_PROVIDER[adapterId] ?? 'zai';
  if (providerId === 'zai') return { conn: null, providerId: 'zai' };
  const row = await db.modelConnection.findFirst({
    where: { providerId, status: 'live' },
  });
  if (!row) return { conn: null, providerId };
  return {
    conn: {
      providerId: row.providerId,
      apiKey: row.apiKey,
      baseUrl: row.baseUrl,
      defaultModel: row.defaultModel || undefined,
    },
    providerId,
  };
}

/* ── structured JSON through a connection ──────────────────────────────── */

function stripFences(text: string): string {
  return text.replace(/```(?:json|JSON)?/g, '').replace(/```/g, '').trim();
}

function extractFirstJson(text: string): string | null {
  const cleaned = stripFences(text);
  const start = Math.min(
    ...[cleaned.indexOf('{'), cleaned.indexOf('[')].filter((i) => i >= 0)
  );
  if (!Number.isFinite(start) || start === -1) return null;
  const open = cleaned[start];
  const close = open === '{' ? '}' : ']';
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
  const lastClose = cleaned.lastIndexOf(close);
  if (lastClose > start) return cleaned.slice(start, lastClose + 1);
  return null;
}

/**
 * Structured JSON through a live provider connection — same tolerant parsing
 * contract as the house chatJSON. Returns null when the lane is unavailable
 * or fails, so callers fall back to the house gateway.
 */
export async function connectionChatJSON<T>(
  conn: { providerId: string; apiKey: string; baseUrl: string; defaultModel?: string } | null,
  messages: ConnMessage[],
  opts: { temperature?: number } = {}
): Promise<T | null> {
  if (!conn) return null;
  const convo: ConnMessage[] = [
    ...messages,
    {
      role: 'system',
      content:
        'Respond with a SINGLE valid JSON value only. No prose, no markdown fences, no comments.',
    },
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await connectionChat(conn, convo, {
      temperature: attempt === 0 ? (opts.temperature ?? 0.2) : 0,
    });
    if (!res || !res.ok || !res.text) return null;
    const candidate = extractFirstJson(res.text);
    if (candidate) {
      try {
        return JSON.parse(candidate) as T;
      } catch {
        /* retry with stricter temperature */
      }
    }
  }
  return null;
}
