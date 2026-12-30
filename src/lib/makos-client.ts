// ═══════════════════════════════════════════════════════════════════════════
// makos-client.ts — Frontend API client for the MAKOS unified surface.
// ═══════════════════════════════════════════════════════════════════════════

import { toast } from 'sonner';

export interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

/** Error carrying the HTTP status so views can branch (429, 404…). */
export class MakosApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'MakosApiError';
    this.status = status;
  }
}

/** The globally acting persona id (Role Experience v0.16). Set by the
 *  persona switcher in Role Experience / Organization; sent with every
 *  org-scoped request as the x-makos-employee subject header. */
export function getActingEmployeeHeader(): string {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem('makos.orgActing') ?? '' : '';
  } catch {
    return '';
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const acting = getActingEmployeeHeader();
  const res = await fetch(`/api/makos${path}`, {
    ...init,
    headers: init?.body instanceof FormData ? undefined : {
      'content-type': 'application/json',
      ...(acting ? { 'x-makos-employee': acting } : {}),
      ...(init?.headers ?? {}),
    },
  });
  let json: ApiEnvelope<T>;
  try {
    json = (await res.json()) as ApiEnvelope<T>;
  } catch {
    throw new MakosApiError(`Kernel unreachable (${res.status})`, res.status);
  }
  if (!res.ok || !json.ok) {
    const message = json.error ?? `Request failed (${res.status})`;
    // Rate-limit UX: the kernel token-bucket tripped — surface it loudly once.
    if (res.status === 429) {
      toast.error('Rate limit reached', {
        description: `${message} The kernel token-bucket will refill in a moment — retry shortly.`,
        duration: 5000,
      });
    }
    throw new MakosApiError(message, res.status);
  }
  return json.data as T;
}


/** MDRC (Decision & Reasoning Core) routes live under /api/v1/mdrc. */
async function callV1<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1/mdrc${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  let json: ApiEnvelope<T>;
  try {
    json = (await res.json()) as ApiEnvelope<T>;
  } catch {
    throw new MakosApiError(`MDRC unreachable (${res.status})`, res.status);
  }
  if (!res.ok || !json.ok) {
    throw new MakosApiError(json.error ?? `Request failed (${res.status})`, res.status);
  }
  return json.data as T;
}

export const makos = {
  health: () =>
    call<{
      uptimeMs: number;
      planes: Array<{
        plane: string; healthy: boolean; circuitOpen: boolean; latencyEmaMs: number;
        totalCalls: number; totalErrors: number; lastError?: string;
      }>;
      eventsProcessed: number; llmCalls: number; tokensUsed: number; activeThreads: number;
      version: string;
      meshEdges: Array<{ edge: string; description: string }>;
      mcpTools: Array<McpToolView>;
      vectorProviders: Array<{ id: string; label: string; embedded: boolean; default: boolean }>;
    }>('/system/health'),

  events: () =>
    call<{
      events: Array<{ id: string; name: string; plane?: string; payload: Record<string, unknown>; at: string }>;
      processed: number;
    }>('/system/events'),

  threads: () =>
    call<Array<ThreadSummaryView>>('/chat/threads'),

  slashCommands: () =>
    call<Array<{ command: string; description: string; args: string | null; plane: string; capability: string; glyph: string }>>('/chat/commands'),

  exportThread: (id: string) => window.open(`/api/makos/chat/threads/${id}/export`, '_blank'),

  createThread: (title?: string) =>
    call<{ id: string; title: string }>('/chat/threads', { method: 'POST', body: JSON.stringify({ title }) }),

  thread: (id: string) =>
    call<{
      id: string; title: string;
      messages: Array<{
        id: string; role: string; content: string; planeOrigin: string;
        plan?: PlanView | null; citations?: CitationView[] | null;
        followUps?: Array<{ text: string; plane: string }> | null;
        artifacts: Array<{ id: string; type: string; title: string; plane: string; format: string }>;
        latencyMs: number; createdAt: string;
      }>;
    }>(`/chat/threads/${id}`),

  deleteThread: (id: string) => call<{ deleted: string }>(`/chat/threads/${id}`, { method: 'DELETE' }),

  renameThread: (id: string, title: string) =>
    call<{ id: string; title: string }>(`/chat/threads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),

  archiveThread: (id: string, archived: boolean) =>
    call<{ id: string; title: string }>(`/chat/threads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived }),
    }),

  /** edit-turn semantics: drop messages from the edited one on. */
  truncateThread: (id: string, messageId: string, inclusive = true) =>
    call<{ truncated: number; remaining: number }>(`/chat/threads/${id}/truncate`, {
      method: 'POST',
      body: JSON.stringify({ messageId, inclusive }),
    }),

  /** workflow-template pattern: duplicate a DAG as a new draft. */
  cloneWorkflow: (id: string) =>
    call<{ id: string; name: string; version: number; clonedFrom: string }>(`/workflows/${id}/clone`, {
      method: 'POST',
    }),

  documents: () =>
    call<Array<DocumentView>>('/venus/documents'),

  uploadDocument: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<IngestView>('/venus/documents', { method: 'POST', body: form });
  },

  ingestText: (title: string, text: string) =>
    call<IngestView>('/venus/documents', {
      method: 'POST',
      body: JSON.stringify({ mode: 'text', title, text }),
    }),

  ingestUrl: (url: string) =>
    call<IngestView>('/venus/documents', {
      method: 'POST',
      body: JSON.stringify({ mode: 'url', url }),
    }),

  document: (id: string) =>
    call<{
      id: string; title: string; status: string; chunkCount: number; charCount: number;
      metadata: Record<string, unknown>;
      chunks: Array<{ id: string; ordinal: number; content: string; tokenCount: number; vectorPreview: number[]; vectorDim: number }>;
    }>(`/venus/documents/${id}`),

  deleteDocument: (id: string) => call<{ deleted: string }>(`/venus/documents/${id}`, { method: 'DELETE' }),

  /** document-reader design — paginated chunk reader with semantic highlight. */
  readDocumentChunks: (id: string, opts?: {
    query?: string; limit?: number; offset?: number;
  }) =>
    call<{
      document: {
        id: string; title: string; status: string; sourceType: string;
        sourceUrl: string | null; extension: string; charCount: number;
        chunkCount: number; mimeType: string;
        metadata: Record<string, unknown>; createdAt: string;
      };
      chunks: Array<{
        id: string; ordinal: number; content: string;
        tokenCount: number; matches: number; queryTokens?: string[];
      }>;
      offset: number; limit: number; total: number;
      totalMatches: number; query: string | null;
    }>(`/venus/documents/${id}/chunks`, {
      method: 'POST',
      body: JSON.stringify(opts ?? {}),
    }),

  rechunkDocument: (id: string) =>
    call<{
      documentId: string; title: string; oldChunkCount: number; newChunkCount: number;
      charCount: number; strategy: string; chunkSize: number; chunkOverlap: number;
    }>(`/venus/documents/${id}/rechunk`, { method: 'POST' }),

  venusSettings: () =>
    call<{
      chunkStrategy: string; chunkSize: number; chunkOverlap: number; topK: number;
      reranking: boolean; embeddingModel: string; vectorStoreProvider: string; readyDocuments: number;
    }>('/venus/settings'),

  updateVenusSettings: (patch: {
    chunkStrategy?: string; chunkSize?: number; chunkOverlap?: number;
    topK?: number; reranking?: boolean; rechunk?: boolean;
  }) =>
    call<{
      chunkStrategy: string; chunkSize: number; chunkOverlap: number; topK: number;
      reranking: boolean; embeddingModel: string; vectorStoreProvider: string; readyDocuments: number;
      rechunked: Array<{ title: string; oldChunkCount: number; newChunkCount: number }>;
      rechunkFailed: number;
    }>('/venus/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  ragQuery: (query: string, topK = 5) =>
    call<{
      hits: Array<{ documentTitle: string; ordinal: number; score: number; vectorScore: number; keywordScore: number; content: string }>;
      strategy: string; durationMs: number; contextWindow: string;
      corpus: { documents: number };
    }>('/venus/query', { method: 'POST', body: JSON.stringify({ query, topK }) }),

  sources: () =>
    call<Array<SourceView>>('/mercury/sources'),

  uploadSource: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<{ sourceId: string; tables: string[] }>('/mercury/sources', { method: 'POST', body: form });
  },

  deleteSource: (id: string) => call<{ deleted: string }>(`/mercury/sources/${id}`, { method: 'DELETE' }),

  sqlQuery: (sourceId: string, sql: string, chartType?: string) =>
    call<{
      columns: string[]; rows: Record<string, unknown>[]; rowCount: number;
      durationMs: number; truncated: boolean; sql: string; chart: ChartSpecView | null;
    }>('/mercury/query', { method: 'POST', body: JSON.stringify({ sourceId, sql, chartType }) }),

  // ── Saved queries (saved-queries pattern) ─────────────────────────────

  savedQueries: () =>
    call<{ queries: SavedQueryView[] }>('/mercury/saved-queries'),

  createSavedQuery: (data: {
    name: string; sqlText: string; description?: string;
    tags?: string[]; pinned?: boolean; dataSourceId?: string | null;
    paramSchema?: unknown[];
  }) =>
    call<SavedQueryView>('/mercury/saved-queries', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSavedQuery: (id: string, patch: {
    name?: string; description?: string; sqlText?: string;
    tags?: string[]; pinned?: boolean;
  }) =>
    call<{ id: string; updated: string[] }>(`/mercury/saved-queries/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteSavedQuery: (id: string) =>
    call<{ deleted: string }>(`/mercury/saved-queries/${id}`, { method: 'DELETE' }),

  runSavedQuery: (id: string, chartType?: string, params?: Record<string, string | number>) =>
    call<{
      columns: string[]; rows: Record<string, unknown>[]; rowCount: number;
      durationMs: number; truncated: boolean; sql: string;
      chart: ChartSpecView | null;
      savedQueryId: string; savedQueryName: string;
    }>(`/mercury/saved-queries/${id}/run`, {
      method: 'POST',
      body: JSON.stringify({ chartType, params }),
    }),

  analyze: (sourceId: string, question: string) =>
    call<{
      question: string; sql: string; narrative: string; chart: ChartSpecView | null;
      columns: string[]; rows: Record<string, unknown>[]; rowCount: number; durationMs: number;
      artifacts: Array<{ title: string; type: string; format: string; content: string }>;
    }>('/mercury/analyze', { method: 'POST', body: JSON.stringify({ sourceId, question }) }),

  files: () => call<{ entries: FileEntryView[] }>('/mars/files'),

  fileOp: (op: string, path: string, content?: string, destination?: string) =>
    call<FileOpView>('/mars/files', { method: 'POST', body: JSON.stringify({ op, path, content, destination }) }),

  organize: () =>
    call<{ moved: Array<{ from: string; to: string }>; createdFolders: string[]; strategy: string }>('/mars/organize', { method: 'POST' }),

  sandbox: (code: string) =>
    call<SandboxView>('/mars/sandbox', { method: 'POST', body: JSON.stringify({ code }) }),

  browser: (url: string) => call<BrowserView>('/mars/browser', { method: 'POST', body: JSON.stringify({ url }) }),

  generate: (brief: string, kind: 'report' | 'document' | 'website', title?: string) =>
    call<GeneratedView>('/mars/generate', { method: 'POST', body: JSON.stringify({ brief, kind, title }) }),

  perceive: (base64: string, mimeType?: string, question?: string) =>
    call<PerceptionView>('/mars/perceive', { method: 'POST', body: JSON.stringify({ base64, mimeType, question }) }),

  skills: () =>
    call<Array<SkillView>>('/skills'),

  runSkill: (slug: string, inputs: Record<string, string | number>) =>
    call<{ slug: string; name: string; output: string; durationMs: number }>('/skills', {
      method: 'POST',
      body: JSON.stringify({ slug, inputs }),
    }),

  workflows: () => call<Array<WorkflowView>>('/workflows'),

  workflow: (id: string) => call<WorkflowDetailView>(`/workflows/${id}`),

  createWorkflow: (name: string, description: string, dag: unknown) =>
    call<{ id: string; name: string }>('/workflows', { method: 'POST', body: JSON.stringify({ name, description, dag }) }),

  updateWorkflow: (id: string, patch: { name?: string; description?: string; dag?: unknown; status?: string }) =>
    call<{ id: string; version: number }>(`/workflows/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),

  deleteWorkflow: (id: string) => call<{ deleted: string }>(`/workflows/${id}`, { method: 'DELETE' }),
  workflowSchedule: (id: string, body: { enabled: boolean; intervalMinutes: number } | { action: 'tick' }) =>
    call<{
      id?: string;
      schedule?: { enabled: boolean; intervalMinutes: number } | null;
      nextRunAt?: string | null;
      ticked?: boolean;
      fired?: string[];
      heartbeat?: { online: boolean; tickSeconds: number };
    }>(`/workflows/${id}/schedule`, { method: 'POST', body: JSON.stringify(body) }),

  /** Invoke an MCP tool over the JSON-RPC host (tools/call). */
  invokeMcpTool: async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const res = await fetch('/api/makos/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const json = (await res.json()) as {
      result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean };
      error?: { message: string };
    };
    if (json.error) throw new MakosApiError(json.error.message, 500);
    const text = json.result?.content?.[0]?.text ?? '';
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  },

  artifacts: () =>
    call<Array<ArtifactView>>('/artifacts'),

  audit: () =>
    call<Array<{ id: string; plane: string; action: string; status: string; details: Record<string, unknown>; createdAt: string }>>('/admin/audit'),

  usage: () =>
    call<{
      byPlane: Array<{ plane: string; tokens: number; calls: number; costUsd: number }>;
      byModel: Array<{ model: string; tokens: number; calls: number; costUsd: number }>;
      recent: Array<{ plane: string; model: string; promptTokens: number; completionTokens: number; createdAt: string }>;
    }>('/admin/usage'),

  // ── API key management (unified api-keys pattern) ────────────
  apiKeys: () =>
    call<{ keys: ApiKeyView[] }>('/admin/keys'),

  createApiKey: (name: string, scopes: string[]) =>
    call<{
      id: string; name: string; prefix: string; scopes: string[];
      plaintext: string; createdAt: string; secretShownOnce: boolean;
    }>('/admin/keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    }),

  revokeApiKey: (id: string) =>
    call<{ id: string; revoked: boolean }>(`/admin/keys/${id}`, { method: 'DELETE' }),

  // ── Cross-plane hippocampus — MemoryEntry introspection (MAKOS mesh DNA) ─

  memories: (opts?: {
    plane?: string; entryType?: string; threadId?: string;
    minImportance?: number; limit?: number; offset?: number; query?: string;
  }) => {
    const sp = new URLSearchParams();
    if (opts?.plane) sp.set('plane', opts.plane);
    if (opts?.entryType) sp.set('entryType', opts.entryType);
    if (opts?.threadId) sp.set('threadId', opts.threadId);
    if (typeof opts?.minImportance === 'number') sp.set('minImportance', String(opts.minImportance));
    if (opts?.limit) sp.set('limit', String(opts.limit));
    if (opts?.offset) sp.set('offset', String(opts.offset));
    if (opts?.query) sp.set('query', opts.query);
    const qs = sp.toString();
    return call<{
      memories: MemoryEntryView[];
      total: number; offset: number; limit: number;
      byPlane: Array<{ plane: string; count: number }>;
      byType: Array<{ entryType: string; count: number }>;
    }>(`/admin/memories${qs ? `?${qs}` : ''}`);
  },

  boostMemory: (id: string, importance: number) =>
    call<{ id: string; importance: number }>(`/admin/memories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ importance }),
    }),

  deleteMemory: (id: string) =>
    call<{ deleted: string }>(`/admin/memories/${id}`, { method: 'DELETE' }),

  // ── assistant pattern ──────────────────────────────────────────────

  assistants: () =>
    call<{ assistants: AssistantView[] }>('/assistants'),

  assistant: (id: string) =>
    call<AssistantView>(`/assistants/${id}`),

  createAssistant: (data: {
    name: string;
    description?: string;
    icon?: string;
    model?: string;
    systemPrompt?: string;
    memoryType?: string;
    memoryWindow?: number;
    temperature?: number;
    tools?: string[];
    retrievals?: Array<{ topK: number }>;
  }) =>
    call<{ id: string; name: string; icon: string }>('/assistants', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateAssistant: (id: string, patch: {
    name?: string;
    description?: string;
    icon?: string;
    model?: string;
    systemPrompt?: string;
    memoryType?: string;
    memoryWindow?: number;
    temperature?: number;
    tools?: string[];
    retrievals?: Array<{ topK: number }>;
    enabled?: boolean;
  }) =>
    call<{ id: string; name: string; updatedAt: string }>(`/assistants/${id}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  deleteAssistant: (id: string) =>
    call<{ deleted: string }>(`/assistants/${id}`, { method: 'DELETE' }),

  testAssistant: (id: string, message: string) =>
    call<{
      reply: string;
      durationMs: number;
      promptTokens: number;
      completionTokens: number;
      model: string;
      fallbackUsed: boolean;
    }>(`/assistants/${id}/test`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  compareAssistants: (
    message: string,
    configA: { systemPrompt?: string; model?: string; temperature?: number },
    configB: { systemPrompt?: string; model?: string; temperature?: number }
  ) =>
    call<{
      a: {
        reply: string; durationMs: number; promptTokens: number; completionTokens: number;
        model: string; fallbackUsed: boolean; systemPromptChars: number;
      };
      b: {
        reply: string; durationMs: number; promptTokens: number; completionTokens: number;
        model: string; fallbackUsed: boolean; systemPromptChars: number;
      };
      totalDurationMs: number;
    }>('/assistants/compare', {
      method: 'POST',
      body: JSON.stringify({ message, configA, configB }),
    }),

  /** Single-message delete (no resend) — removes one message + its artifacts. */
  deleteMessage: (threadId: string, messageId: string) =>
    call<{ deleted: string }>(`/chat/threads/${threadId}/messages/${messageId}`, {
      method: 'DELETE',
    }),

  /* ── AI HQ — the AI company (Paperclip merger) ─────────────── */

  hqOverview: () =>
    call<import('@/lib/makos/hq/types').HqOverview>('/hq'),

  hqBootstrap: () =>
    call<{ seeded: boolean }>('/hq/bootstrap', { method: 'POST' }),

  hqHire: (employee: {
    name: string;
    adapter: string;
    title?: string;
    persona?: string;
    budgetCents?: number;
    model?: string;
  }) =>
    call<import('@/lib/makos/hq/types').HqEmployeeView>('/hq/employees', {
      method: 'POST',
      body: JSON.stringify(employee),
    }),

  hqUpdateEmployee: (
    id: string,
    patch: {
      status?: string;
      title?: string;
      persona?: string;
      budgetCents?: number;
      permissions?: Record<string, boolean>;
    }
  ) =>
    call<{ id: string; status: string }>(`/hq/employees/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  hqOffboard: (id: string) =>
    call<{ id: string }>(`/hq/employees/${id}`, { method: 'DELETE' }),

  hqCreateTask: (task: {
    title: string;
    description?: string;
    priority?: string;
    assigneeId?: string | null;
    goalId?: string | null;
    tags?: string[];
    totalSteps?: number;
  }) =>
    call<{ id: string }>('/hq/tasks', {
      method: 'POST',
      body: JSON.stringify(task),
    }),

  hqUpdateTask: (
    id: string,
    patch: { assigneeId?: string | null; status?: string; priority?: string }
  ) =>
    call<{ id: string }>(`/hq/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  hqDeleteTask: (id: string) =>
    call<{ id: string }>(`/hq/tasks/${id}`, { method: 'DELETE' }),

  hqExecuteTask: (taskId: string, employeeId?: string) =>
    call<import('@/lib/makos/hq/types').HqRunView>(`/hq/tasks/${taskId}/execute`, {
      method: 'POST',
      body: JSON.stringify(employeeId ? { employeeId } : {}),
    }),

  hqCreateGoal: (goal: { title: string; description?: string; metric?: string; target?: number }) =>
    call<{ id: string }>('/hq/goals', {
      method: 'POST',
      body: JSON.stringify(goal),
    }),

  hqConnect: (connection: { kind: string; label: string; detail?: string; scopes?: string[] }) =>
    call<{ id: string }>('/hq/connections', {
      method: 'POST',
      body: JSON.stringify(connection),
    }),

  /* ── v0.9 — Memory Core: resume interrupted long tasks ────── */

  hqResumeTask: (taskId: string, employeeId?: string) =>
    call<import('@/lib/makos/hq/types').HqRunView>(`/hq/tasks/${taskId}/resume`, {
      method: 'POST',
      body: JSON.stringify(employeeId ? { employeeId } : {}),
    }),

  hqForceCheckpoint: (taskId: string) =>
    call<{ stepCursor: number }>(`/hq/tasks/${taskId}/resume`, {
      method: 'POST',
      body: JSON.stringify({ action: 'checkpoint' }),
    }),

  /* ── v0.9 — local runtime (Ollama / LM Studio / vLLM) ──────── */

  hqLocalModels: (base?: string) =>
    call<{
      online: boolean;
      baseUrl: string;
      runtime: string;
      models: Array<{ id: string; sizeBytes?: number }>;
      error?: string;
      probedAt: string;
      fallback: string | null;
    }>(`/hq/local-models${base ? `?base=${encodeURIComponent(base)}` : ''}`),

  /* ── v0.10 — model connections (real provider lanes) ─────────── */

  runtimeConnections: () =>
    call<{
      providers: Array<{
        id: string;
        label: string;
        brand: string;
        driver: string;
        defaultBaseUrl: string;
        defaultModel: string;
        models: string[];
        keyless: boolean;
        keyUrl: string | null;
        note: string;
      }>;
      connections: Array<{
        id: string;
        providerId: string;
        label: string;
        baseUrl: string;
        hasKey: boolean;
        status: string;
        latencyMs: number;
        models: string[];
        defaultModel: string;
        lastProbeAt: string | null;
        lastError: string;
      }>;
    }>('/runtime/connections'),

  runtimeConnectionSave: (body: {
    action: 'save' | 'remove' | 'test';
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
  }) =>
    call<{
      id?: string;
      providerId: string;
      status?: string;
      latencyMs?: number;
      models?: string[];
      ok?: boolean;
      error?: string;
      removed?: string;
    }>('/runtime/connections', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  runtimeConnectionTest: (id: string) =>
    call<{
      id: string;
      providerId: string;
      status: string;
      latencyMs: number;
      models: string[];
      error: string;
    }>(`/runtime/connections/${id}/test`, { method: 'POST' }),

  /* ── v0.9 — Super RAG pipeline + registries ──────────────────── */

  superRagQuery: (question: string, opts: { topK?: number } = {}) =>
    call<{
      question: string;
      plan: {
        intent: string;
        entities: string[];
        needsExternal: boolean;
        missingInfo: string[];
        routes: string[];
        reason: string;
      };
      routes: { routes: string[]; reason: string };
      laneCounts: Record<string, number>;
      evidence: Array<{
        source: string;
        kind: string;
        text: string;
        method?: string;
        score?: number;
        version?: number;
        contentHash?: string;
        fetchedAt?: string;
        sourceUrl?: string;
      }>;
      answer: string;
      verification: {
        citationsValid: boolean;
        citedEvidence: number[];
        unsupportedClaims: string[];
        verdict: string;
        note: string;
      };
      memoryProposals: Array<{ id: string; kind: string; content: string; status: string }>;
      durationMs: number;
      freshAsOf: string;
    }>('/venus/superrag', {
      method: 'POST',
      body: JSON.stringify({ question, ...opts }),
    }),

  /* ── MCTX · Context Intelligence Core (.mctx) ─────────────────────── */

  mctxStatus: () =>
    call<{
      enabled: boolean;
      compiled: boolean;
      artifactPath: string;
      format: { name: string; version: string; applicationId: number; mode: string; minimumReaderVersion: string };
      artifactId: string | null;
      workspace: { id: string; name: string } | null;
      generation: { id: string; sources: number; units: number; chunks: number; committedAt: string } | null;
      counts: { sources: number; revisions: number; units: number; chunks: number; symbols: number; edges: number };
      compiler: { name: string; version: string };
      updatedAt: string | null;
      featureFlags: Record<string, boolean>;
    }>('/mctx/status'),

  mctxCompile: () =>
    call<{
      knowledgeDocs: number;
      documents: number;
      blocked: Array<{ uri: string; reason: string }>;
      createdGeneration: boolean;
      generationId: string | null;
      durationMs: number;
      registryId: string;
      status: unknown;
    }>('/mctx/compile', { method: 'POST', body: JSON.stringify({}) }),

  mctxQuery: (query: string, opts: { profileId?: string; tokenBudget?: number; audience?: 'operator' | 'agent'; detailLevel?: string } = {}) =>
    call<{
      contextId: string;
      status: 'sufficient' | 'partial' | 'insufficient';
      query: string;
      taskType: string;
      profile: { detailLevel: string };
      generationId: string | null;
      items: Array<{
        contextUnitId: string;
        chunkId: string;
        level: string;
        kind: string;
        title: string;
        content: string;
        tokenCount: number;
        source: {
          sourceId: string; sourceRevisionId: string; uri: string; displayName: string;
          locatorText: string; chunkKind: string;
        };
        retrieval: { reasons: string[]; matchedTerms: string[]; viaGraph: boolean; hop?: number; score: number };
        makos?: { docId?: string; chunkId?: string; contentHash?: string };
      }>;
      omissions: Array<{ reference: string; reason: string }>;
      tokenAccounting: { used: number; budget: number; margin: number; method: string; tokenizerId: string };
      candidateCount: number;
      includedCount: number;
      expandHandle: string | null;
      rendered: string;
    }>('/mctx/query', { method: 'POST', body: JSON.stringify({ query, ...opts }) }),

  mctxExpand: (handle: string, additionalBudget?: number) =>
    call<{
      contextId: string;
      status: string;
      tokenAccounting: { used: number; budget: number; margin: number };
      items: Array<{ title: string; content: string; source: { locatorText: string; uri: string }; tokenCount: number }>;
      rendered: string;
    }>('/mctx/expand', { method: 'POST', body: JSON.stringify({ handle, additionalBudget }) }),

  mctxVerify: (deep = false) =>
    call<{
      ok: boolean;
      checks: Array<{ check: string; status: 'pass' | 'fail'; detail?: string }>;
      meta: { artifactId: string | null; formatVersion: string | null; generationId: string | null; counts: { sources: number; revisions: number; units: number; chunks: number } };
    }>('/mctx/verify', { method: 'POST', body: JSON.stringify({ deep }) }),

  mctxSources: (limit = 200) =>
    call<{
      sources: Array<{
        sourceId: string; logicalUri: string; displayName: string; sourceKind: string;
        visibility: string; currentRevisionId: string | null; unitCount: number;
        chunkCount: number; makosDocId: string | null; updatedAt: string;
      }>;
    }>(`/mctx/sources?limit=${limit}`),

  mctxProfiles: () =>
    call<{
      profiles: Array<{
        profileId: string; version: string; description: string; taskType: string;
        detailLevel: string; defaultBudget: number; maxDependencyHops: number; requireExactSourceForEdit: boolean;
      }>;
    }>('/mctx/profiles'),

  superRagProposals: () =>
    call<{
      proposals: Array<{ id: string; kind: string; scope: string; content: string; sourceRefs: string[]; status: string }>;
      stats: { pending: number; approved: number; rejected: number };
    }>('/venus/superrag'),

  superRagDecide: (id: string, decision: 'approve' | 'reject') =>
    call<{ id: string; status: string }>('/venus/superrag', {
      method: 'PATCH',
      body: JSON.stringify({ id, decision }),
    }),

  spiderSources: () =>
    call<{
      sources: Array<{
        id: string; label: string; url: string; kind: string; status: string;
        lastCrawledAt: string | null; lastHash: string | null; lastVersion: number; notes: string;
      }>;
    }>('/venus/spider'),

  spiderAddSource: (source: { url: string; label: string; kind?: string; notes?: string }) =>
    call<{ id: string }>('/venus/spider', {
      method: 'POST',
      body: JSON.stringify(source),
    }),

  spiderCrawl: (sourceId: string) =>
    call<{
      report: {
        page: { url: string; title: string; chars: number };
        hash: string;
        verdict: string;
        version: number;
        docId: string;
        chunkCount: number;
        skipped?: boolean;
        linksFound: number;
      };
    }>('/venus/spider', {
      method: 'POST',
      body: JSON.stringify({ sourceId, action: 'crawl' }),
    }),

  keymapResolve: (q: string) =>
    call<{
      resolutions: Array<{
        canonicalKey: string; displayName: string; kind: string;
        aliases: string[]; resolution: Record<string, unknown>;
      }>;
    }>(`/venus/keymap?q=${encodeURIComponent(q)}`),

  graphStats: () =>
    call<{ stats: { nodes: number; edges: number; relations: string[] } }>('/venus/graph'),

  /* ── v0.9.1 — the Tool/Skill Library (wshobson/agents merger) ──── */

  libraryStats: () =>
    call<{
      stats: { total: number; agents: number; skills: number; commands: number; categories: number; source: string };
      categories: Array<{ name: string; count: number }>;
    }>('/hq/agent-library?stats=1'),

  libraryList: (args: { search?: string; type?: 'agent' | 'skill' | 'command'; category?: string; limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams();
    if (args.search) params.set('search', args.search);
    if (args.type) params.set('type', args.type);
    if (args.category) params.set('category', args.category);
    params.set('limit', String(args.limit ?? 24));
    params.set('offset', String(args.offset ?? 0));
    return call<{
      entries: Array<{
        type: string;
        id: string;
        name: string;
        category: string;
        description: string;
        model: string;
      }>;
      total: number;
    }>(`/hq/agent-library?${params.toString()}`);
  },

  libraryEntry: (id: string) =>
    call<{
      entry: {
        type: string;
        id: string;
        name: string;
        category: string;
        plugin: string;
        description: string;
        model: string;
        content: string;
      };
    }>(`/hq/agent-library?id=${encodeURIComponent(id)}`),

  libraryHire: (id: string, opts: { name?: string; budgetCents?: number } = {}) =>
    call<{ employeeId: string; name: string; personaChars: number }>('/hq/agent-library', {
      method: 'POST',
      body: JSON.stringify({ id, action: 'hire', ...opts }),
    }),

  libraryAttach: (id: string, employeeId: string) =>
    call<{ employeeId: string; personaChars: number }>('/hq/agent-library', {
      method: 'POST',
      body: JSON.stringify({ id, action: 'attach', employeeId }),
    }),

  graphLane: (query: string) =>
    call<{
      lane: {
        seedDocIds: string[];
        neighbors: Array<{ docId: string; docTitle: string; relation: string; direction: string; weight: number }>;
      };
    }>(`/venus/graph?query=${encodeURIComponent(query)}`),
  /* ── MDRC — Decision & Reasoning Core (/api/v1/mdrc) ────────── */

  mdrcHealth: () =>
    callV1<MdrcHealthView>('/health'),

  mdrcBootstrap: (force = false) =>
    callV1<{ domain: { key: string; version: number; knowledgeVersion: string }; entities: number; facts: number; rules: number; methods: number; capabilities: number; bench: { passed: boolean; fixtures: number }; fresh: boolean }>('/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),

  mdrcCreateTask: (input: { title: string; domainKey?: string; goalPredicate?: string; goalArgs?: Record<string, string>; run?: boolean }) =>
    callV1<MdrcRunResultView>('/tasks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  mdrcListTasks: () =>
    callV1<MdrcTaskListItemView[]>('/tasks'),

  mdrcTaskDetail: (id: string) =>
    callV1<MdrcTaskDetailView>(`/tasks/${id}`),

  mdrcPlanTask: (id: string) =>
    callV1<unknown>(`/tasks/${id}/plan`, { method: 'POST' }),

  mdrcApproveTask: (id: string) =>
    callV1<unknown>(`/tasks/${id}/approve`, { method: 'POST' }),

  mdrcResumeTask: (id: string) =>
    callV1<MdrcRunResultView>(`/tasks/${id}/resume`, { method: 'POST' }),

  mdrcCancelTask: (id: string) =>
    callV1<unknown>(`/tasks/${id}/cancel`, { method: 'POST' }),

  mdrcQueryFacts: (input: { domainKey?: string; subject?: string; predicate?: string }) =>
    callV1<{ facts: MdrcFactView[] }>('/knowledge/query', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  mdrcContradictions: (domainKey = 'procurement') =>
    callV1<Array<{ predicate: string; subject: string; claims: MdrcFactView[] }>>('/knowledge/contradictions/resolve?domain=' + domainKey),

  mdrcResolveContradiction: (keepFactId: string, domainKey = 'procurement') =>
    callV1<{ superseded: string[] }>('/knowledge/contradictions/resolve', {
      method: 'POST',
      body: JSON.stringify({ keepFactId, domainKey }),
    }),

  mdrcEvaluateRules: (domainKey = 'procurement') =>
    callV1<{ mode: string; runId: string; knowledgeVersion: string; firedRules: number; derivedFactIds: string[]; gaps: Array<{ ruleId: string; subject: string; missing: string[] }>; passes: number; durationMs: number }>('/rules/evaluate', {
      method: 'POST',
      body: JSON.stringify({ domainKey }),
    }),

  mdrcListRules: () =>
    callV1<MdrcRuleView[]>('/rules/test'),

  mdrcRunBench: () =>
    callV1<{ passed: boolean; results: Array<{ fixture: string; passed: boolean; firedRules: number; failures: Array<{ kind: string; detail: string }> }>; durationMs: number }>('/rules/test', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  mdrcDecide: (input: { question: string; candidates: Array<{ id: string; label: string; attributes?: Record<string, string> }> }) =>
    callV1<{ status: string; selected: string | null; providerId: string; probabilities: Record<string, number>; detail: Record<string, unknown> }>('/decisions/choice', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  mdrcCapabilities: () =>
    callV1<MdrcCapabilityView[]>('/capabilities/resolve'),

  /* ── Organization Core (v0.13) ─────────────────────────────────── */

  orgCompany: () =>
    call<OrgCompanyState>('/org/company'),

  orgRegisterCompany: (input: { name: string; legalName?: string; industry?: string; licenseKey?: string; licenseSeats?: number }) =>
    call<OrgCompanyState>('/org/company', { method: 'POST', body: JSON.stringify(input) }),

  orgResetCompany: (input: { name: string; legalName?: string; industry?: string; licenseKey?: string; licenseTier?: string; licenseSeats?: number }) =>
    call<OrgCompanyState>('/org/company/reset', { method: 'POST', body: JSON.stringify(input) }),

  orgAdvanceOnboarding: (step: string) =>
    call<OrgCompanyState>('/org/company/onboarding', { method: 'POST', body: JSON.stringify({ step }) }),

  orgTree: () =>
    call<OrgTreeData>('/org/departments'),

  orgCreateDepartment: (input: { name: string; moduleKind?: string; description?: string; color?: string }) =>
    call<{ id: string; name: string }>('/org/departments', { method: 'POST', body: JSON.stringify(input) }),

  orgSetManager: (departmentId: string, employeeId: string) =>
    call<{ id: string; managerEmployeeId: string | null }>(`/org/departments/${departmentId}/manager`, { method: 'POST', body: JSON.stringify({ employeeId }) }),

  orgArchiveDepartment: (id: string) =>
    call<{ id: string; status: string }>(`/org/departments/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'archived' }) }),

  orgCreateTeam: (departmentId: string, name: string) =>
    call<{ id: string; name: string }>('/org/teams', { method: 'POST', body: JSON.stringify({ departmentId, name }) }),

  orgEmployees: () =>
    call<OrgEmployeeRow[]>('/org/employees'),

  orgCreateEmployee: (input: {
    fullName: string; email: string; title?: string; roleKey?: string;
    departmentId?: string | null; classificationCeiling?: string;
  }) =>
    call<OrgEmployeeRow>('/org/employees', { method: 'POST', body: JSON.stringify(input) }),

  orgUpdateEmployee: (id: string, patch: Partial<{ fullName: string; title: string; roleKey: string; departmentId: string | null; status: string; classificationCeiling: string }>) =>
    call<OrgEmployeeRow>(`/org/employees/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  orgPolicies: () =>
    call<OrgPolicyRow[]>('/org/policies'),

  orgCreatePolicy: (input: {
    name: string; description?: string; subjectRole?: string; action: string; resourceType?: string;
    resourceKey?: string; classification?: string; effect: string; priority?: number;
  }) =>
    call<OrgPolicyRow>('/org/policies', { method: 'POST', body: JSON.stringify(input) }),

  orgTogglePolicy: (id: string, status: 'active' | 'disabled') =>
    call<OrgPolicyRow>(`/org/policies/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),

  orgDeletePolicy: (id: string) =>
    call<{ ok: true }>(`/org/policies/${id}`, { method: 'DELETE' }),

  orgTestPolicy: (input: {
    employeeId?: string; agentName?: string; delegatedCredentialId?: string;
    action: string; resourceType: string; resourceKey?: string; classification?: string; resourceDepartmentId?: string;
  }) =>
    call<OrgDecision>('/org/policies/test', { method: 'POST', body: JSON.stringify(input) }),

  orgGrants: () =>
    call<OrgGrantRow[]>('/org/grants'),

  orgCreateGrant: (input: {
    employeeId?: string; departmentId?: string; resourceType: string; resourceKey: string;
    actions?: string; effect?: string; purpose?: string; expiresAt?: string;
  }) =>
    call<OrgGrantRow>('/org/grants', { method: 'POST', body: JSON.stringify(input) }),

  orgRevokeGrant: (id: string) =>
    call<{ ok: true }>(`/org/grants/${id}`, { method: 'DELETE' }),

  orgDelegations: (mine = false) =>
    call<OrgDelegationRow[]>(`/org/delegations${mine ? '?mine=1' : ''}`),

  orgIssueDelegation: (input: {
    agentName: string; taskRef?: string; allowedTools?: string[]; allowedActions: string[];
    resourceScopes?: Array<{ type: string; key: string }>; classificationCeiling?: string; ttlMinutes?: number;
  }) =>
    call<OrgDelegationIssued>('/org/delegations', { method: 'POST', body: JSON.stringify(input) }),

  orgRevokeDelegation: (id: string) =>
    call<{ ok: true }>(`/org/delegations/${id}`, { method: 'DELETE' }),

  orgNotifications: (limit = 50) =>
    call<OrgNotificationRow[]>(`/org/notifications?limit=${limit}`),

  orgMarkNotificationsRead: () =>
    call<{ ok: true }>('/org/notifications', { method: 'POST', body: JSON.stringify({ markAllRead: true }) }),

  orgRunSecurityValidation: () =>
    call<OrgValidationReport>('/org/security-validation', { method: 'POST', body: JSON.stringify({}) }),

  orgDecisions: (limit = 100, employeeId?: string) =>
    call<OrgDecisionLogRow[]>(`/org/decisions?limit=${limit}${employeeId ? `&employeeId=${employeeId}` : ''}`),

  orgExchangeRequests: (filter?: { departmentId?: string; status?: string }) =>
    call<OrgExchangeRow[]>(`/org/exchange${filter?.departmentId ? `?departmentId=${filter.departmentId}` : ''}${filter?.status ? `${filter?.departmentId ? '&' : '?'}status=${filter.status}` : ''}`),

  orgCreateExchangeRequest: (input: {
    fromDepartmentId: string; toDepartmentId: string; requestType: string; title: string;
    purpose?: string; payload?: Record<string, unknown>; requestedFields?: string[];
    classificationCeiling?: string; priority?: string;
  }) =>
    call<OrgExchangeRow>('/org/exchange/requests', { method: 'POST', body: JSON.stringify(input) }),

  orgReviewExchange: (id: string, status: string, note?: string) =>
    call<OrgExchangeRow>(`/org/exchange/requests/${id}/review`, { method: 'POST', body: JSON.stringify({ status, note }) }),

  orgApproveExchange: (id: string, input: {
    mode: string; scope: { resourceType: string; resourceKey: string; fields?: string[]; masking?: string[] };
    packageContent: Record<string, unknown>; expiresAt: string; note?: string;
  }) =>
    call<{ id: string; mode: string; expiresAt: string; digest: string }>(`/org/exchange/requests/${id}/approve`, { method: 'POST', body: JSON.stringify(input) }),

  orgAccessPackage: (grantId: string) =>
    call<OrgPackageAccess>(`/org/exchange/grants/${grantId}/access`, { method: 'POST', body: JSON.stringify({}) }),

  orgRevokePackage: (grantId: string) =>
    call<{ ok: true }>(`/org/exchange/grants/${grantId}/revoke`, { method: 'POST', body: JSON.stringify({}) }),

  orgCompleteExchange: (id: string) =>
    call<{ ok: true }>(`/org/exchange/requests/${id}/complete`, { method: 'POST', body: JSON.stringify({}) }),

  orgProviderCatalog: () =>
    call<OrgProviderCatalogEntry[]>('/org/providers/catalog'),

  orgConnectorCatalog: () =>
    call<OrgConnectorCatalogEntry[]>('/org/providers/catalog/connectors'),

  orgProviderConnections: () =>
    call<OrgProviderConnectionRow[]>('/org/providers/connections'),

  orgCreateProviderConnection: (input: {
    kind: string; name: string; departmentId?: string | null; host?: string; port?: number;
    database?: string; username?: string; password?: string; file?: string; uri?: string;
    ssl?: boolean; description?: string; classification?: string;
  }) =>
    call<OrgProviderConnectionRow>('/org/providers/connections', { method: 'POST', body: JSON.stringify(input) }),

  orgTestProviderConnection: (id: string) =>
    call<OrgProviderTestResult>(`/org/providers/connections/${id}/test`, { method: 'POST', body: JSON.stringify({}) }),

  orgDiscoverProviderSchema: (id: string) =>
    call<{ assets: Array<{ name: string; kind: string; columns?: Array<{ name: string; type: string }>; rowCount?: number }> }>(`/org/providers/connections/${id}/discover`, { method: 'POST', body: JSON.stringify({}) }),

  orgPreviewProviderAsset: (id: string, asset: string, limit = 25) =>
    call<OrgProviderRows>(`/org/providers/connections/${id}/preview`, { method: 'POST', body: JSON.stringify({ asset, limit }) }),

  orgQueryProvider: (id: string, statement: string, limit = 100) =>
    call<OrgProviderRows>(`/org/providers/connections/${id}/query`, { method: 'POST', body: JSON.stringify({ statement, limit }) }),

  orgDeleteProviderConnection: (id: string) =>
    call<{ ok: true }>(`/org/providers/connections/${id}`, { method: 'DELETE' }),

  /* ── Role Experience (v0.16) ────────────────────────────────────── */

  roleExperience: () =>
    call<RoleExperienceOverview>('/org/role-experience'),

  roleProbe: (probeId: string) =>
    call<RoleProbeResult>('/org/role-experience', { method: 'POST', body: JSON.stringify({ probeId }) }),

  roleLens: (employeeId?: string) =>
    call<RoleLens>(`/org/role-lens${employeeId ? `?employeeId=${employeeId}` : ''}`),

  orgPublishDataProduct: (input: {
    name: string; description?: string; deptSlug?: string; classification?: string;
    fieldsJson?: string; sourceRef?: string;
  }) =>
    call<{ id: string; slug: string; name: string }>('/org/data-products', { method: 'POST', body: JSON.stringify(input) }),
};

// ── View models ─────────────────────────────────────────────────────────────

export interface ThreadSummaryView {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
  /** Distinct planeOrigins across the thread's messages (for plane dots) */
  planes?: string[];
  /** Per-plane message counts — powers the proportional plane-mix bar */
  planeMix?: Array<{ plane: string; count: number }>;
  /** Bound persona (assistant pattern) — null for unbound threads */
  assistant?: { id: string; name: string; icon: string } | null;
}

export interface PlanView {
  id: string;
  primaryPlane: string;
  confidence: number;
  usedLlmClassifier?: boolean;
  matchedKeywords?: string[];
  parallel?: boolean;
  rationale?: string;
  steps: Array<{
    id: string; plane: string; capability?: string; label: string;
    status: string; error?: string; durationMs?: number;
  }>;
}

export interface CitationView {
  plane: string;
  label: string;
  locator: string;
  snippet?: string;
  score?: number;
}

export interface DocumentView {
  id: string; title: string; sourceType: string; sourceUrl: string | null;
  extension: string; status: string; error: string | null;
  charCount: number; chunkCount: number; sizeBytes: number;
  metadata: Record<string, unknown>; createdAt: string;
}

export interface IngestView {
  documentId: string; title: string; charCount: number; chunkCount: number; status: string; error?: string;
}

export interface SourceView {
  id: string; name: string; type: string; status: string; description: string;
  dialect: string; lastConnectedAt: string | null;
  tables: Array<{
    name: string; rowCount: number;
    columns: Array<{ name: string; type: string; isPrimaryKey: boolean }>;
  }>;
  error?: string;
}

export interface ChartSpecView {
  chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'radar';
  title: string;
  xKey: string;
  yKeys: string[];
  data: Record<string, unknown>[];
  xLabel?: string;
  yLabel?: string;
}

export interface FileEntryView {
  name: string; path: string; type: 'file' | 'directory';
  size: number; modifiedAt: string; category?: string;
}

export interface FileOpView {
  op: string; path: string; ok: boolean;
  content?: string; entries?: FileEntryView[]; sizeBytes?: number; error?: string;
}

export interface SandboxView {
  language: string; code: string;
  logs: Array<{ level: string; message: string; at: string }>;
  result?: unknown; error?: string; durationMs: number; timedOut: boolean;
}

export interface BrowserView {
  url: string; title: string; excerpt: string; contentChars: number;
  links: Array<{ text: string; href: string }>;
  headings: string[]; fetchedAt: string;
}

export interface GeneratedView {
  kind: string; title: string; filename: string; format: string;
  content: string; path: string; sizeBytes: number;
}

export interface PerceptionView {
  description: string;
  elements: Array<{ kind: string; label: string; confidence: number; action?: string }>;
  suggestedActions: string[];
  text?: string;
}

export interface SkillView {
  id: string; slug: string; name: string; description: string;
  category: string; plane: string; icon: string; version: string;
  isBuiltin: boolean; usageCount: number;
  definition: { prompt: string; params: Array<{ name: string; type: string; description: string; required: boolean }> };
}

export interface WorkflowView {
  id: string; name: string; description: string; status: string; version: number;
  dag: { nodes: DagNodeView[]; edges: DagEdgeView[] };
  schedule?: { enabled: boolean; intervalMinutes: number } | null;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  lastRunStatus?: string;
  updatedAt: string;
  recentRuns: Array<{ id: string; status: string; startedAt: string; durationMs: number; error?: string }>;
}

export interface WorkflowDetailView extends WorkflowView {
  runs: Array<{
    id: string; status: string; durationMs: number; error?: string;
    startedAt: string; finishedAt: string | null;
    stepsLog: Array<{ nodeId: string; label: string; status: string; message: string; at: string }>;
  }>;
}

export interface DagNodeView {
  id: string; kind: string; label: string; params: Record<string, unknown>; x: number; y: number;
}

export interface DagEdgeView {
  from: string; to: string; label?: string;
}

/** MCP tool as exposed by the health endpoint — schema included for the invocation UI. */
export interface McpToolView {
  name: string;
  plane: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required?: string[];
  };
}

export interface ArtifactView {
  id: string; plane: string; type: string; title: string; format: string;
  content: string; spec: Record<string, unknown>; sizeBytes: number;
  tags: string[]; threadTitle: string | null; createdAt: string;
}

/** API key view (unified api-keys pattern). The plaintext is
 *  only returned once on creation — every list view shows the prefix + masked. */
export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  revoked: boolean;
  createdAt: string;
}

/** Saved query view (saved-queries pattern). */
export interface SavedQueryView {
  id: string;
  name: string;
  description: string;
  sqlText: string;
  tags: string[];
  pinned: boolean;
  runCount: number;
  lastRunAt: string | null;
  dataSourceId: string | null;
  paramSchema: unknown[];
  createdAt: string;
  updatedAt: string;
}

/** MemoryEntry view — the cross-plane hippocampus (MAKOS mesh DNA). */
export interface MemoryEntryView {
  id: string;
  threadId: string;
  plane: string;
  entryType: string;
  content: string;
  contentLength: number;
  importance: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

/** assistant pattern — agent definition view. */
export interface AssistantView {
  id: string;
  name: string;
  description: string;
  icon: string;
  model: string;
  systemPrompt: string;
  memoryType: 'naive' | 'window' | 'summary' | 'vector';
  memoryWindow: number;
  temperature: number;
  tools: string[];
  retrievals: Array<{ topK: number }>;
  enabled: boolean;
  threadCount: number;
  createdAt: string;
  updatedAt: string;
}

// ── SSE chat streaming ──────────────────────────────────────────────────────

export interface ChatStreamHandlers {
  onMeta?: (meta: { threadId: string }) => void;
  onPlan?: (plan: PlanView) => void;
  onStepStart?: (step: { stepId: string; label: string; plane: string }) => void;
  onStepDone?: (step: { stepId: string; label: string; plane: string }) => void;
  onStepError?: (step: { stepId: string; label: string; error: string }) => void;
  onDelta?: (delta: string) => void;
  onFollowUps?: (followUps: Array<{ text: string; plane: string }>) => void;
  onArtifact?: (payload: { artifact: { id: string; type: string; title: string; plane: string; format: string }; spec?: unknown }) => void;
  onComplete?: (payload: {
    messageId: string;
    userMessageId?: string;
    plan: { primaryPlane: string; confidence: number; steps: PlanView['steps'] };
    citations: CitationView[];
    followUps: Array<{ text: string; plane: string }>;
    mesh: Array<{ edge: string; summary: string }>;
    latencyMs: number;
  }) => void;
  onError?: (error: string) => void;
}

export async function streamChat(
  body: { threadId?: string; message: string; assistantId?: string | null },
  handlers: ChatStreamHandlers
): Promise<void> {
  const res = await fetch('/api/makos/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.body) {
    handlers.onError?.('No response stream');
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const lines = frame.split('\n');
      let event = 'message';
      let data = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) event = line.slice(7).trim();
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (!data) continue;
      try {
        const payload = JSON.parse(data);
        switch (event) {
          case 'meta': handlers.onMeta?.(payload); break;
          case 'plan': handlers.onPlan?.(payload.plan); break;
          case 'step_start': handlers.onStepStart?.(payload); break;
          case 'step_done': handlers.onStepDone?.(payload); break;
          case 'step_error': handlers.onStepError?.(payload); break;
          case 'delta': handlers.onDelta?.(payload.delta); break;
          case 'artifact': handlers.onArtifact?.(payload); break;
          case 'follow_ups': handlers.onFollowUps?.(payload.followUps); break;
          case 'complete': handlers.onComplete?.(payload); break;
          case 'error': handlers.onError?.(payload.message); break;
        }
      } catch {
        /* skip malformed frame */
      }
    }
  }
}

// ── Workflow SSE streaming ──────────────────────────────────────────────────

export interface WorkflowStreamHandlers {
  onMeta?: (meta: { runId: string; name: string }) => void;
  onNode?: (node: { nodeId: string; status: string; output?: unknown; error?: string; attempts?: number }) => void;
  onLog?: (entry: { nodeId: string; label: string; status: string; message: string }) => void;
  onDone?: (payload: { runId: string; status: string; durationMs: number; error?: string; stepsLog: unknown[] }) => void;
  onError?: (error: string) => void;
}

export async function streamWorkflowRun(
  workflowId: string,
  handlers: WorkflowStreamHandlers
): Promise<void> {
  const res = await fetch(`/api/makos/workflows/${workflowId}/run`, { method: 'POST' });
  if (!res.body) {
    handlers.onError?.('No response stream');
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const lines = frame.split('\n');
      let event = 'message';
      let data = '';
      for (const line of lines) {
        if (line.startsWith('event: ')) event = line.slice(7).trim();
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (!data) continue;
      try {
        const payload = JSON.parse(data);
        if (event === 'meta') handlers.onMeta?.(payload);
        else if (event === 'node') handlers.onNode?.(payload);
        else if (event === 'log') handlers.onLog?.(payload);
        else if (event === 'done') handlers.onDone?.(payload);
        else if (event === 'error') handlers.onError?.(payload.message);
      } catch {
        /* skip */
      }
    }
  }
}

export function planeColor(plane: string): string {
  switch (plane) {
    case 'mercury': return 'var(--plane-mercury)';
    case 'venus': return 'var(--plane-venus)';
    case 'mars': return 'var(--plane-mars)';
    case 'mesh': return 'var(--plane-core)';
    default: return 'var(--plane-core)';
  }
}

export function planeGlyph(plane: string): string {
  switch (plane) {
    case 'mercury': return '☿';
    case 'venus': return '♀';
    case 'mars': return '♂';
    case 'mesh': return '✺';
    default: return '◉';
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

/* ── MDRC view types ─────────────────────────────────────────────── */

export interface MdrcFactView {
  id: string;
  subject: string;
  predicate: string;
  object: { datatype: string; value: string; unit?: string };
  truthStatus: string;
  sourceType: string;
  sourceRef: string;
  evidenceRefs: string[];
  validTime: { from: string | null; to: string | null };
  transactionTime: string;
  knowledgeVersion: string;
  derivedByRule: string;
}

export interface MdrcHealthView {
  subsystem: string;
  version: string;
  status: string;
  domains: Array<{ key: string; label: string; status: string; knowledgeVersion: string }>;
  counts: Record<string, number>;
  recentTasks: Array<{ id: string; title: string; status: string; goal: string }>;
  decisionProvider: { id: string; available: boolean; fallback: string };
  deterministicCore: string;
}

export interface MdrcTaskListItemView {
  id: string;
  title: string;
  status: string;
  taskClass: string;
  goalPredicate: string;
  goalArgs: Record<string, string>;
  planId: string;
  createdAt: string;
  updatedAt: string;
}

export interface MdrcTaskViewType {
  id: string;
  title: string;
  domainKey: string;
  goalPredicate: string;
  goalArgs: Record<string, string>;
  status: string;
  taskClass: string;
  planId: string;
  constraints: Record<string, unknown>;
  result: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MdrcRunResultView {
  task: MdrcTaskViewType;
  plan: unknown;
  execution: {
    executionId: string;
    status: string;
    stepsDone: number;
    stepsTotal: number;
    currentNodeKey: string;
    outputs: Record<string, Record<string, unknown>>;
    lastError: string;
  } | null;
  verification: { status: string; results: Array<{ requirement: string; met: boolean }> } | null;
  memoryProposals: Array<{ proposalId: string; status: string }>;
}

export interface MdrcTaskDetailView {
  task: MdrcTaskViewType;
  plan: {
    id: string;
    valid: boolean;
    methodId: string;
    nodes: Array<{ key: string; kind: string; capabilityKey: string; inputs: Record<string, string>; riskClass: string; sideEffects: boolean }>;
    edges: Array<{ from: string; to: string }>;
    validation: Array<{ code: string; detail: string }>;
  } | null;
  execution: { id: string; status: string; stepsDone: number; stepsTotal: number; resumeCount: number; lastError: string } | null;
  steps: Array<{ id: string; nodeKey: string; capability: string; status: string; attempt: number; verified: string; error: string }>;
  checkpoints: number;
  verifications: Array<{ id: string; nodeKey: string; status: string; detail: Array<{ check: string; passed: boolean; detail: string }> }>;
  decisions: Array<{ id: string; provider: string; type: string; status: string; question: string }>;
  trace: Array<{ id: string; layer: string; eventType: string; payload: Record<string, unknown>; at: string }>;
  traceIntegrity: { intact: boolean; events: number; brokenAt: string | null };
}

export interface MdrcRuleView {
  id: string;
  version: string;
  name: string;
  domainId: string;
  priority: number;
  explanation: string;
  when: { roles?: Record<string, string>; group?: { all?: unknown[]; any?: unknown[] } } & Record<string, unknown>;
}

export interface MdrcCapabilityView {
  key: string;
  label: string;
  kind: string;
  description: string;
  riskClass: string;
  autonomyLevel: string;
  deterministic: boolean;
  sideEffects: boolean;
  inputSchema: Record<string, string>;
  outputSchema: Record<string, string>;
  postconditions: Record<string, unknown>;
}


/* ── Organization Core view types ──────────────────────────────── */

export interface OrgCompanyState {
  company: {
    id: string; name: string; legalName: string; slug: string; industry: string;
    deploymentId: string; licenseTier: string; licenseSeats: number;
    licenseValidUntil: string | null; onboardingStep: string; onboardingDone: boolean; createdAt: string;
  };
  counts: { departments: number; employees: number; policies: number; grants: number; providers: number; exchanges: number };
  onboarding: {
    steps: Array<{ key: string; title: string; detail: string }>;
    currentIndex: number;
    done: boolean;
  };
  recentEvents: Array<{ id: string; step: string; createdAt: string }>;
}

export interface OrgEmployeeRow {
  id: string; companyId: string; departmentId: string | null; teamId: string | null;
  email: string; fullName: string; title: string; roleKey: string; status: string;
  classificationCeiling: string; avatarSeed: string;
  department?: { id: string; name: string } | null;
}

export interface OrgTreeData {
  departments: Array<{
    id: string; slug: string; name: string; moduleKind: string; description: string;
    color: string; managerEmployeeId: string | null; status: string;
    manager: OrgEmployeeRow | null;
    teams: Array<{ id: string; name: string; departmentId: string }>;
    employees: OrgEmployeeRow[];
  }>;
  unassigned: OrgEmployeeRow[];
  totals: { departments: number; employees: number; managers: number; teams: number };
}

export interface OrgPolicyRow {
  id: string; name: string; description: string; subjectRole: string; subjectDeptId: string;
  action: string; resourceType: string; resourceKey: string; classification: string;
  effect: string; priority: number; status: string; conditionsJson: string;
  expiresAt: string | null; createdAt: string;
}

export interface OrgGrantRow {
  id: string; employeeId: string; departmentId: string; resourceType: string; resourceKey: string;
  actions: string; effect: string; purpose: string; exchangeId: string;
  expiresAt: string | null; revokedAt: string | null; createdAt: string;
}

export interface OrgDelegationRow {
  id: string; agentName: string; taskRef: string; employee: string;
  allowedTools: string[]; allowedActions: string[]; resourceScopes: Array<{ type: string; key: string }>;
  classificationCeiling: string; status: string; expiresAt: string; usageCount: number;
}

export interface OrgDelegationIssued {
  id: string; token: string; agentName: string; employeeId: string;
  allowedTools: string[]; allowedActions: string[]; resourceScopes: Array<{ type: string; key: string }>;
  classificationCeiling: string; expiresAt: string; maxRuntimeSec: number;
}

export interface OrgDecision {
  decision: string; reason: string; policyIds: string[]; obligations: string[];
  expiresAt?: string | null;
  subject: { employeeId: string | null; roleKey: string | null; departmentId: string | null; agentName: string | null; delegated: boolean };
}

export interface OrgDecisionLogRow {
  id: string; employeeId: string | null; agentName: string; action: string;
  resourceType: string; resourceKey: string; decision: string; reason: string;
  createdAt: string;
}

export interface OrgNotificationRow {
  id: string; kind: string; title: string; body: string; deepLink: string;
  readAt: string | null; createdAt: string;
}

export interface OrgValidationReport {
  ranAt: string; verdict: string;
  checks: Array<{ id: string; name: string; expectation: string; passed: boolean; detail: string }>;
  summary: { total: number; passed: number; failed: number };
}

export interface OrgExchangeRow {
  id: string; requestType: string; title: string; purpose: string;
  fromDepartmentId: string; toDepartmentId: string; requesterEmployeeId: string;
  fromDepartment: string; toDepartment: string; requester: string;
  status: string; priority: string; classificationCeiling: string;
  payload: Record<string, unknown>; requestedResources: unknown[]; requestedFields: string[];
  requiredBy: string | null; createdAt: string;
  grants: Array<{ id: string; mode: string; status: string; expiresAt: string; accessCount: number; digest: string }>;
}

export interface OrgPackageAccess {
  grant: { id: string; mode: string; expiresAt: string; accessCount: number };
  package: Record<string, unknown>;
  request: { id: string; title: string; status: string };
}

/* ── Role Experience (v0.16) ────────────────────────────────────── */

export interface RolePersona {
  id: string; fullName: string; title: string; email: string;
  roleKey: string; roleLabel: string; departmentName: string | null;
  ceiling: string; status: string;
}

export interface RoleProbeMeta {
  id: string; group: 'everyday' | 'boundary' | 'breakin';
  label: string; point: string; expected: string;
  action: string; forcesSubject: boolean;
}

export interface RoleExperienceOverview {
  personas: RolePersona[];
  groups: Array<{ id: 'everyday' | 'boundary' | 'breakin'; label: string; blurb: string }>;
  probes: RoleProbeMeta[];
  demoDelegations: Array<{ id: string; agentName: string; allowedActionsJson: string; expiresAt: string }>;
}

export interface RoleProbeLayer {
  id: string; title: string;
  status: 'pass' | 'fail' | 'skipped' | 'evaluated';
  detail: string; matched: string[];
}

export interface RoleProbeResult {
  decision: string; reason: string; reasonCode: string;
  policyIds: string[]; obligations: string[]; expiresAt?: string | null;
  layers?: RoleProbeLayer[]; probeId?: string;
  subject: { employeeId: string | null; roleKey: string | null; departmentId: string | null; agentName: string | null; delegated: boolean };
}

export interface LensSurface {
  surface: string; licensed: boolean; orgEnabled: boolean;
  deptEnabled: boolean; granted: boolean; reason: string;
}

export interface LensFieldView {
  key: string; label: string; kind: string; classification: string;
  value: string | null; masked: boolean; maskedReason?: string;
}

export interface LensProductView {
  slug: string; name: string; description: string; classification: string;
  department: string; accessible: boolean; decision: string; reason: string;
  sourceVisible: boolean; sourceRef: string | null;
  fields: LensFieldView[]; hiddenFieldCount: number;
}

export interface RoleLens {
  employee: {
    id: string; fullName: string; roleKey: string; title: string;
    departmentId: string | null; departmentName: string | null; ceiling: string; status: string;
  };
  surfaces: LensSurface[];
  products: LensProductView[];
  grants: Array<{ resourceType: string; resourceKey: string; actions: string; expiresAt: string | null; purpose: string }>;
  delegations: Array<{ agentName: string; allowedActions: string[]; expiresAt: string; status: string; usageCount: number }>;
  notifications: Array<{ kind: string; title: string; createdAt: string }>;
  capability: { canGovern: boolean; canApprove: boolean; canDelegate: boolean; canReadCrossDept: boolean; ceiling: string };
}

export interface OrgProviderCatalogEntry {
  kind: string; label: string; brandColor: string; defaultPort: number;
  fields: Array<{ key: string; label: string; placeholder: string; secret?: boolean; optional?: boolean }>;
  family: string;
  status?: 'live' | 'pack' | 'roadmap';
}

/** v0.17 — the 24+ provider showcase catalog (7 live drivers + pack + roadmap). */
export interface OrgConnectorCatalogEntry {
  kind: string; label: string; family: string;
  brandColor: string; status: 'live' | 'pack' | 'roadmap'; note: string;
}

export interface OrgProviderConnectionRow {
  id: string; kind: string; name: string; description: string; departmentId: string | null;
  departmentName?: string | null; host: string; port: number; database: string; username: string;
  hasSecret: boolean; file: string; uri: string; ssl: boolean; status: string;
  lastMessage: string; lastTestedAt: string | null; lastSyncedAt: string | null;
  assets: number; rowCount: number; classification: string; readOnly: boolean; createdAt: string;
}

export interface OrgProviderTestResult {
  ok: boolean; message: string; serverVersion?: string; latencyMs: number;
}

export interface OrgProviderRows {
  columns: string[]; rows: Array<Array<string | number | boolean | null>>;
  rowCount: number; truncated: boolean; command: string; ms: number;
  connectionName?: string; kind?: string;
}
