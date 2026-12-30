/**
 * MAKOS - Shared Type Contract
 * Single source of truth for API ↔ frontend interfaces.
 * Brand rule: only MAKOS / MAKOS naming ever surfaces to users.
 */

export type Plane = 'core' | 'mercury' | 'venus' | 'mars' | 'agents' | 'humain';

export type AgentId = 'analyst' | 'scientist';

export interface ChatMessage {
  id: string;
  role: 'user' | 'system' | 'assistant';
  content: string;
  plane?: Plane;
  agentId?: AgentId;
  createdAt?: string;
  toolCalls?: ToolTrace[];
  /** Artifacts attached to this turn (charts, dashboards, tables, mining reports). */
  artifacts?: Artifact[];
  /** Agent team that produced this turn (fusion mode). */
  team?: AgentId[];
  /** Fusion mission label for this turn. */
  mission?: string;
}

export interface ToolTrace {
  name: string;
  detail: string;
  durationMs?: number;
}

/** One step of a fusion mission, streamed live into unified chat. */
export interface FusionStepState {
  index: number;
  agent: AgentId;
  tool: string;
  label: string;
  status: 'queued' | 'running' | 'ok' | 'error';
  detail?: string;
  durationMs?: number;
}

/* --------------------------------- HUMAIN ----------------------------------- */

// The HUMAIN master agent has its own dedicated type contract in
// src/types/humain.ts (engine + API + console). The legacy Command Center
// chat below only carries the quick-lane planes.

/** SSE event emitted by POST /api/makos/chat */
export type ChatStreamEvent =
  | { type: 'meta'; plane: Plane; router: 'fast' | 'llm'; confidence: number; routedToAgent?: AgentId }
  | { type: 'team'; agents: AgentId[]; lead: AgentId; mission: string }
  | { type: 'plan'; steps: { agent: AgentId; tool: string; reason: string }[] }
  | { type: 'step-start'; index: number; agent: AgentId; tool: string; label: string }
  | { type: 'step-end'; index: number; agent: AgentId; tool: string; status: 'ok' | 'error'; detail: string; durationMs: number }
  | { type: 'artifact'; artifact: Artifact; fromAgent?: AgentId }
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string; detail: string }
  | { type: 'done'; messageId?: string; usage?: { promptTokens?: number; completionTokens?: number } }
  | { type: 'error'; message: string };

/* ---------------------------------- Agents --------------------------------- */

export interface AgentTool {
  id: string;
  name: string;
  description: string;
  category: 'data' | 'viz' | 'mining' | 'knowledge' | 'action';
  plane: Plane;
}

export interface AgentDefinition {
  id: AgentId;
  name: string;
  codename: string;
  tagline: string;
  description: string;
  capabilities: string[];
  tools: AgentTool[];
  accent: 'amber' | 'emerald';
  status: 'online' | 'busy' | 'offline';
  model: string;
}

export interface AgentRunStep {
  id: string;
  index: number;
  tool: string;
  input: string;
  output: string;
  durationMs: number;
  status: 'ok' | 'error';
}

export type Artifact =
  | {
      type: 'chart';
      title: string;
      chartType:
        | 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'radar' | 'composed'
        | 'stacked-bar' | 'grouped-bar' | 'donut' | 'bubble' | 'treemap' | 'funnel'
        | 'gauge' | 'waterfall' | 'heatmap' | 'histogram' | 'boxplot' | 'kpi';
      xKey?: string;
      series: { key: string; label: string }[];
      data: Record<string, string | number>[];
    }
  | { type: 'table'; title: string; columns: string[]; rows: Record<string, string | number | null>[]; rowCount?: number }
  | { type: 'metrics'; title: string; items: { label: string; value: string | number; delta?: string; hint?: string }[] }
  | { type: 'code'; title: string; language: string; code: string }
  | { type: 'report'; title: string; sections: { heading: string; body: string }[] };

export interface AgentRunResult {
  runId: string;
  agentId: AgentId;
  answer: string;
  steps: AgentRunStep[];
  artifacts: Artifact[];
  durationMs: number;
}

/* ---------------------------------- Mercury -------------------------------- */

export type ConnectorType =
  | 'sqlite'
  | 'csv'
  | 'json'
  | 'postgres'
  | 'mysql'
  | 'clickhouse'
  | 'mongodb'
  | 'duckdb'
  | 'doris'
  | 'starrocks'
  | 'databend'
  | 'hive'
  | 'spark'
  | 'oracle'
  | 'sqlserver';

export interface ColumnMeta {
  name: string;
  type: string;
}

export interface TableMeta {
  name: string;
  rowCount: number;
  columns: ColumnMeta[];
}

export interface DataSource {
  id: string;
  name: string;
  type: ConnectorType;
  status: 'connected' | 'registered' | 'error' | 'syncing';
  engine: 'internal' | 'external';
  tables?: TableMeta[];
  rowCount?: number;
  sizeKb?: number;
  lastSyncAt?: string;
  createdAt: string;
  message?: string;
}

export interface DatasetMeta {
  id: string;
  name: string;
  table: string;
  description: string;
  rowCount: number;
  columns: ColumnMeta[];
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, string | number | null>[];
  rowCount: number;
  durationMs: number;
  sql: string;
}

/* ---------------------------------- Venus ---------------------------------- */

export interface KnowledgeDoc {
  id: string;
  title: string;
  source: string;
  chunkCount: number;
  status: 'indexed' | 'processing' | 'error';
  createdAt: string;
}

export interface KnowledgeSearchResult {
  chunkId: string;
  docTitle: string;
  text: string;
  score: number;
  method: 'bm25' | 'tfidf' | 'fused';
}

/* ---------------------------------- Mars ----------------------------------- */

export interface TaskRun {
  id: string;
  type: 'report' | 'summarize' | 'fetch' | 'insight';
  title: string;
  status: 'queued' | 'running' | 'done' | 'error';
  input: string;
  output?: string;
  artifacts?: Artifact[];
  durationMs?: number;
  createdAt: string;
}

/* ---------------------------------- System --------------------------------- */

export interface PlaneStatus {
  plane: Plane;
  name: string;
  role: string;
  status: 'nominal' | 'degraded' | 'offline';
  load: number;
  metrics: { label: string; value: string }[];
  accent: 'amber' | 'emerald' | 'vermilion' | 'rose' | 'neutral';
}

export interface SystemStatus {
  version: string;
  kernel: string;
  uptimeSec: number;
  planes: PlaneStatus[];
  mesh: { edges: { from: Plane; to: Plane; strength: number }[] };
  totals: { queries: number; documents: number; agentRuns: number; tasks: number };
}

export interface ConnectorTemplate {
  type: ConnectorType;
  label: string;
  category: 'internal' | 'relational' | 'olap' | 'document' | 'warehouse' | 'bigdata';
  fields: { key: string; label: string; placeholder: string; secret?: boolean }[];
  description: string;
}

/* ------------------------------ Viz Studio (ATLAS) -------------------------- */

export type VizChartType =
  | 'bar' | 'stacked-bar' | 'grouped-bar' | 'line' | 'area' | 'pie' | 'donut'
  | 'scatter' | 'bubble' | 'radar' | 'composed' | 'treemap' | 'funnel' | 'gauge'
  | 'waterfall' | 'heatmap' | 'histogram' | 'boxplot' | 'kpi';

export type AggFn = 'sum' | 'avg' | 'count' | 'count_distinct' | 'min' | 'max' | 'median';

export interface VizMeasure {
  col: string;
  agg: AggFn;
  label?: string;
}

export interface VizFilter {
  col: string;
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'in';
  value: string | number;
}

export interface VizCalculated {
  name: string;
  expr: string; // e.g. "(revenue - cost) / revenue * 100"
}

export interface VizRequest {
  name?: string;
  chartType: VizChartType;
  dataset: string;
  measures: VizMeasure[];
  groupBy?: string[];
  filters?: VizFilter[];
  sort?: { col: string; dir: 'asc' | 'desc' } | null;
  limit?: number;
  calculated?: VizCalculated[];
  trendline?: boolean;
  forecastPeriods?: number;
  xKey?: string;
  yKey?: string;
  seriesKey?: string; // legend grouping
  sizeKey?: string; // bubble
}

export interface VizChart {
  id: string;
  name: string;
  chartType: VizChartType;
  dataset: string;
  measures: VizMeasure[];
  groupBy: string[];
  filters: VizFilter[];
  sort: { col: string; dir: 'asc' | 'desc' } | null;
  limit: number;
  calculated: VizCalculated[] | null;
  trendline: boolean;
  forecastPeriods: number;
  request: VizRequest;
  artifact: Artifact;
  createdAt: string;
  updatedAt?: string;
}

export interface DashboardTile {
  chartId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DashboardDef {
  id: string;
  name: string;
  description: string;
  layout: DashboardTile[];
  filters: VizFilter[];
  agentId: string;
  charts?: VizChart[];
  createdAt: string;
  updatedAt?: string;
}

export interface SyncResult {
  ok: boolean;
  status: 'connected' | 'registered' | 'error' | 'synced';
  message: string;
  tables?: TableMeta[];
  rowCount?: number;
  durationMs: number;
}

/* --------------------------- Data Science (NOVA) ---------------------------- */

export interface PipelineStage {
  name: string;
  status: 'done' | 'error' | 'skipped';
  output: string;
  durationMs: number;
}

export interface PipelineRunDef {
  id: string;
  goal: string;
  dataset: string;
  status: 'queued' | 'running' | 'done' | 'error';
  stages: PipelineStage[];
  artifacts: Artifact[];
  report?: string;
  durationMs?: number;
  createdAt: string;
}

export interface MiningModelDef {
  id: string;
  name: string;
  algorithm: string;
  dataset: string;
  params: Record<string, unknown>;
  metrics: Record<string, number | string>;
  artifacts: Artifact[];
  createdAt: string;
}

/** SSE events for streaming agent runs */
export type AgentStreamEvent =
  | { type: 'meta'; agentId: AgentId; runId: string }
  | { type: 'stage'; name: string; status: 'started' | 'done' | 'error'; detail?: string }
  | { type: 'tool'; step: AgentRunStep }
  | { type: 'delta'; text: string }
  | { type: 'artifact'; artifact: Artifact }
  | { type: 'done'; durationMs: number }
  | { type: 'error'; message: string };

/* ------------------------------ Runtime (v0.4) ------------------------------ */
/* Model gateway + agentic runtime + hosting contract (Z.ai collaboration).     */

export interface LocalModelEndpoint {
  id: string;
  name: string;
  provider: string;
  baseUrl: string;
  model: string;
  status: 'online' | 'offline' | 'unknown';
  lastCheckAt: string | null;
  lastLatencyMs: number | null;
}

export interface RuntimeSnapshot {
  primary: {
    provider: 'zai';
    label: string;
    model: string;
    role: string;
    status: 'connected';
    via: string;
  };
  local: LocalModelEndpoint[];
  agentic: {
    master: {
      name: string;
      status: string;
      tools: number;
      memories: number;
      skills: number;
      sessions: number;
      capabilities: string[];
    };
    agents: { name: string; role: string; status: string }[];
    planes: { plane: string; name: string; role: string; status: string; load: number }[];
  };
  hosting: {
    server: { name: string; status: string; uptimeSec: number; port: number };
    database: { engine: string; status: string; endpoints: number };
    kernel: { version: string; build: string };
    totals: { queries: number; documents: number; agentRuns: number; tasks: number };
  };
}
