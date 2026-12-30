/**
 * MAKOS frontend types — re-export the shared contract + local UI-only types.
 * Never redefine contract types here; import from '@/types/makos'.
 */
export type {
  Plane,
  AgentId,
  ChatMessage,
  ToolTrace,
  ChatStreamEvent,
  AgentTool,
  AgentDefinition,
  AgentRunStep,
  Artifact,
  AgentRunResult,
  ConnectorType,
  ColumnMeta,
  TableMeta,
  DataSource,
  DatasetMeta,
  QueryResult,
  KnowledgeDoc,
  KnowledgeSearchResult,
  TaskRun,
  PlaneStatus,
  SystemStatus,
  ConnectorTemplate,
  RuntimeSnapshot,
  LocalModelEndpoint,
} from '@/types/makos';

import type { AgentRunResult, KnowledgeSearchResult } from '@/types/makos';

/* ------------------------------- local UI types ---------------------------- */

export type ViewId =
  | 'humain'
  | 'missions'
  | 'data'
  | 'knowledge'
  | 'agents'
  | 'viz'
  | 'action'
  | 'runtime'
  | 'system'
  | 'diagnostics';

export type AccentName = 'amber' | 'emerald' | 'vermilion' | 'rose' | 'neutral';

/** A persisted agent run as returned by GET /api/makos/agents/runs */
export interface AgentRun extends AgentRunResult {
  title?: string;
  status?: 'running' | 'done' | 'error';
  createdAt?: string;
}

/** Cross-view prompt hand-off (Data Studio → Agents, etc.) */
export interface AgentDraft {
  agentId: 'analyst' | 'scientist';
  message: string;
}

/** Response shape of POST /api/makos/knowledge/search */
export interface KnowledgeSearchResponse {
  results: KnowledgeSearchResult[];
}
