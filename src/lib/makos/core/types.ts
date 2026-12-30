// ═══════════════════════════════════════════════════════════════════════════
// MAKOS — Multi-Agent Knowledge Operating System
// core/types.ts — The unified type constitution of the merged organism.
// ═══════════════════════════════════════════════════════════════════════════
// Every type here is the merge-point of the four origin repositories:
//   the data-plane (Mercury) · the knowledge-plane (Venus) · the orchestration-plane (Core) · the action-plane (Mars)
// ═══════════════════════════════════════════════════════════════════════════

/** The four planes of MAKOS — one organism, four abilities. */
export const PLANES = ['core', 'mercury', 'venus', 'mars'] as const;
export type Plane = (typeof PLANES)[number] | 'mesh' | 'agents' | 'humain' | 'hq';

export const PLANE_META: Record<
  string,
  { name: string; glyph: string; hue: string; origin: string; tagline: string }
> = {
  core: {
    name: 'Core',
    glyph: '◉',
    hue: 'rose',
    origin: 'the orchestration-plane orchestration DNA',
    tagline: 'Orchestration · Memory · Routing',
  },
  mercury: {
    name: 'Mercury',
    glyph: '☿',
    hue: 'amber',
    origin: 'the data-plane data intelligence DNA',
    tagline: 'Data · SQL · Analytics',
  },
  venus: {
    name: 'Venus',
    glyph: '♀',
    hue: 'emerald',
    origin: 'the knowledge-plane knowledge DNA',
    tagline: 'Knowledge · RAG · Documents',
  },
  mars: {
    name: 'Mars',
    glyph: '♂',
    hue: 'orange',
    origin: 'the action-plane action DNA',
    tagline: 'Action · Files · Automation',
  },
  mesh: {
    name: 'Mesh',
    glyph: '✺',
    hue: 'rose',
    origin: 'MAKOS cross-plane weave',
    tagline: 'Cross-plane resonance',
  },
};

// ── Enums (SQLite-safe: string unions, defaults at DB level) ────────────────

export type UserRole = 'admin' | 'manager' | 'default' | 'viewer';
export type MemberRole = UserRole;
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';
export type PlaneOrigin = Plane;
export type DocSource = 'upload' | 'url' | 'text' | 'mercury' | 'mars' | 'web';
export type DocStatus = 'pending' | 'processing' | 'ready' | 'failed';
export type ChunkStrategy = 'character' | 'token' | 'semantic';
export type DataSourceType = 'sqlite' | 'csv' | 'json' | 'virtual';
export type DataSourceStatus = 'connected' | 'error' | 'disabled';
export type WorkflowStatus = 'draft' | 'active' | 'archived';
export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type NodeStatus = 'idle' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type ArtifactType =
  | 'chart'
  | 'table'
  | 'report'
  | 'document'
  | 'website'
  | 'file'
  | 'image'
  | 'sql'
  | 'dataset'
  | 'summary';
export type ArtifactFormat = 'json' | 'md' | 'html' | 'csv' | 'svg' | 'txt' | 'url';
export type MemoryType =
  | 'sql_result'
  | 'document_chunk'
  | 'screenshot'
  | 'chart'
  | 'file'
  | 'summary'
  | 'action'
  | 'plan'
  | 'semantic'
  | 'decision'
  | 'fact'
  | 'checkpoint';
export type MemoryKind = 'naive' | 'window' | 'summary' | 'vector';
export type ToolKind = 'builtin' | 'mcp' | 'custom' | 'openapi';
export type MarsAction =
  | 'file'
  | 'sandbox'
  | 'browser'
  | 'perception'
  | 'docgen'
  | 'organize';
export type ActionStatus = 'ok' | 'error' | 'denied';
export type AuditStatus = 'ok' | 'denied' | 'error';

// ── Execution planning (the Core Engine's brain) ────────────────────────────

/** One atomic step of an ExecutionPlan, targeted at a plane capability. */
export interface PlanStep {
  id: string;
  /** Target plane for this step */
  plane: Exclude<Plane, 'mesh'>;
  /** Capability slug, e.g. `mercury.analyze`, `venus.query`, `mars.save_file` */
  capability: string;
  /** Human-readable description shown in the UI */
  label: string;
  /** Inputs assembled by the router */
  input: Record<string, unknown>;
  /** Whether user confirmation is required before executing (dangerous ops) */
  requiresConfirmation?: boolean;
  /** Step statuses */
  status: NodeStatus;
  output?: unknown;
  error?: string;
  durationMs?: number;
}

/** The routed intent — output of the two-stage intent router. */
export interface ExecutionPlan {
  id: string;
  threadId: string;
  /** Primary plane that owns the answer */
  primaryPlane: Exclude<Plane, 'mesh'> | 'mesh';
  /** Confidence 0..1 from the router */
  confidence: number;
  /** Fast-filter keywords matched (stage 1 telemetry) */
  matchedKeywords: string[];
  /** Whether the LLM classifier ran (stage 2 telemetry) */
  usedLlmClassifier: boolean;
  /** Ordered steps — sequential by default, parallelizable when declared */
  steps: PlanStep[];
  /** Whether steps can run in parallel */
  parallel: boolean;
  rationale: string;
  createdAt: string;
}

/** Result envelope for engine invocations. */
export interface EngineResult<T = unknown> {
  ok: boolean;
  plane: Plane;
  data?: T;
  error?: string;
  durationMs: number;
  artifacts?: ArtifactPayload[];
  citations?: Citation[];
}

/** Lightweight artifact payload — persisted by callers into the Artifact table. */
export interface ArtifactPayload {
  plane: Exclude<Plane, 'mesh'>;
  type: ArtifactType;
  title: string;
  format: ArtifactFormat;
  content: string;
  spec?: Record<string, unknown>;
  tags?: string[];
}

/** Citation attached to answers (Venus chunks, Mercury tables, Mars files). */
export interface Citation {
  plane: Exclude<Plane, 'mesh'>;
  label: string;
  locator: string;
  snippet?: string;
  score?: number;
}

// ── LLM proxy types (the orchestration-plane model service + the data-plane SMMF merge) ──────────

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  messages: LlmMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Which plane is asking — used for metering & fallback policy */
  plane?: Exclude<Plane, 'mesh'>;
  threadId?: string;
  /** Expected JSON output — enables repair loop + schema enforcement */
  expectJson?: boolean;
  thinking?: boolean;
}

export interface LlmResponse {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  /** True when a fallback model served the request */
  fallbackUsed: boolean;
}

// ── Venus (Knowledge Plane) types ───────────────────────────────────────────

export interface ChunkRecord {
  id: string;
  documentId: string;
  workspaceId: string;
  ordinal: number;
  content: string;
  tokenCount: number;
  vector: number[];
  metadata: Record<string, unknown>;
}

export interface RetrievalHit {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  ordinal: number;
  content: string;
  score: number;
  vectorScore: number;
  keywordScore: number;
  metadata: Record<string, unknown>;
}

export interface RetrievalResult {
  hits: RetrievalHit[];
  strategy: 'vector' | 'keyword' | 'hybrid';
  durationMs: number;
  contextWindow: string;
}

export interface IngestResult {
  documentId: string;
  title: string;
  charCount: number;
  chunkCount: number;
  status: DocStatus;
  error?: string;
}

// ── Mercury (Data Plane) types ──────────────────────────────────────────────

export interface ColumnInfo {
  name: string;
  type: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

export interface TableInfo {
  name: string;
  columns: ColumnInfo[];
  rowCount: number;
  sampleRows?: Record<string, unknown>[];
}

export interface SchemaInfo {
  sourceId: string;
  sourceName: string;
  dialect: string;
  tables: TableInfo[];
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs: number;
  truncated: boolean;
  sql: string;
}

export interface ChartSpec {
  chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'radar';
  title: string;
  xKey: string;
  yKeys: string[];
  data: Record<string, unknown>[];
  xLabel?: string;
  yLabel?: string;
}

export interface AnalysisResult {
  question: string;
  sql: string;
  result: QueryResult;
  narrative: string;
  chart?: ChartSpec;
}

// ── AWEL (DAG workflow) types — ported from the data-plane core/awel ────────────────

export type AwelOperatorKind =
  | 'input'
  | 'llm'
  | 'sql'
  | 'transform'
  | 'branch'
  | 'join'
  | 'rag'
  | 'output'
  | 'webhook'
  | 'agent'
  | 'tool';

export interface AwelNode {
  id: string;
  kind: AwelOperatorKind;
  label: string;
  /** Operator-specific params (prompt, query, sourceId, expression…) */
  params: Record<string, unknown>;
  x: number;
  y: number;
}

export interface AwelEdge {
  from: string;
  to: string;
  /** Branch label when the source is a branch operator */
  label?: string;
}

export interface AwelGraph {
  nodes: AwelNode[];
  edges: AwelEdge[];
}

export interface AwelNodeState {
  nodeId: string;
  status: NodeStatus;
  startedAt?: string;
  finishedAt?: string;
  output?: unknown;
  error?: string;
  attempts: number;
}

export interface AwelRunState {
  runId: string;
  workflowId: string;
  status: RunStatus;
  nodes: Record<string, AwelNodeState>;
  context: Record<string, unknown>;
  stepsLog: Array<{
    nodeId: string;
    label: string;
    status: NodeStatus;
    message: string;
    at: string;
  }>;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

// ── Mars (Action Plane) types ───────────────────────────────────────────────

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
  category?: string;
  preview?: string;
}

export interface SandboxResult {
  language: 'javascript';
  code: string;
  logs: Array<{ level: 'log' | 'warn' | 'error'; message: string; at: string }>;
  result?: unknown;
  error?: string;
  durationMs: number;
  timedOut: boolean;
}

export interface BrowserState {
  url: string;
  title: string;
  excerpt: string;
  contentChars: number;
  links: Array<{ text: string; href: string }>;
  headings: string[];
  fetchedAt: string;
}

export interface PerceptionResult {
  description: string;
  elements: Array<{ kind: string; label: string; confidence: number; action?: string }>;
  suggestedActions: string[];
  text?: string;
}

// ── Events (kernel observability) ───────────────────────────────────────────

export type MakosEventName =
  | 'chat.delta'
  | 'chat.done'
  | 'plan.created'
  | 'plan.step'
  | 'plane.health'
  | 'workflow.step'
  | 'workflow.done'
  | 'ingest.progress'
  | 'memory.write'
  | 'audit'
  | 'llm.call'
  | 'llm.done';

export interface MakosEvent {
  id: string;
  name: MakosEventName;
  plane?: Plane;
  threadId?: string;
  payload: Record<string, unknown>;
  at: string;
}

// ── Health & metrics ────────────────────────────────────────────────────────

export interface PlaneHealthState {
  plane: Exclude<Plane, 'mesh'>;
  healthy: boolean;
  consecutiveFailures: number;
  lastError?: string;
  lastCheckAt: string;
  /** Circuit breaker: open = requests are short-circuited */
  circuitOpen: boolean;
  openedAt?: string;
  latencyEmaMs: number;
  totalCalls: number;
  totalErrors: number;
}

export interface KernelMetrics {
  uptimeMs: number;
  planes: PlaneHealthState[];
  eventsProcessed: number;
  llmCalls: number;
  tokensUsed: number;
  activeThreads: number;
  version: string;
}
