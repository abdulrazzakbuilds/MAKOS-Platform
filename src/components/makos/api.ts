/**
 * MAKOS API client - typed fetch helpers for every endpoint in the contract.
 * All URLs relative. No ports, no absolute URLs, no mocks.
 */
import type {
  AgentDefinition,
  AgentRunResult,
  AgentStreamEvent,
  Artifact,
  ChatMessage,
  ChatStreamEvent,
  DashboardDef,
  DashboardTile,
  DataSource,
  DatasetMeta,
  KnowledgeDoc,
  LocalModelEndpoint,
  PipelineRunDef,
  Plane,
  QueryResult,
  RuntimeSnapshot,
  SyncResult,
  SystemStatus,
  TaskRun,
  VizChart,
  VizFilter,
  VizRequest,
} from '@/types/makos';
import type {
  HumainOverview,
  HumainSessionDetail,
  HumainSessionSummary,
} from '@/types/humain';
import type { AgentRun, KnowledgeSearchResponse } from './types';

const BASE = '/api/makos';
const HUMAIN_BASE = '/api/humain';

async function apiFetch<T>(path: string, init?: RequestInit, base: string = BASE): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body?.error) message = body.error;
      else if (body?.message) message = body.message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

/* --------------------------------- system --------------------------------- */

export function getSystemStatus(): Promise<SystemStatus> {
  return apiFetch<SystemStatus>('/system');
}

/* --------------------------------- runtime --------------------------------- */

/** GET /api/makos/runtime → model gateway + agentic + hosting snapshot */
export function getRuntimeSnapshot(): Promise<RuntimeSnapshot> {
  return apiFetch<RuntimeSnapshot>('/runtime');
}

/** POST /api/makos/runtime { action:'add', name, baseUrl, model } */
export function addLocalModelEndpoint(input: {
  name: string;
  baseUrl: string;
  model: string;
}): Promise<{ ok: boolean; endpoint: LocalModelEndpoint; reachable: boolean }> {
  return apiFetch('/runtime', {
    method: 'POST',
    body: JSON.stringify({ action: 'add', ...input }),
  });
}

/** POST /api/makos/runtime { action:'check', id } → re-probe */
export function checkLocalModelEndpoint(id: string): Promise<{
  ok: boolean;
  endpoint: LocalModelEndpoint;
  reachable: boolean;
}> {
  return apiFetch('/runtime', {
    method: 'POST',
    body: JSON.stringify({ action: 'check', id }),
  });
}

/** POST /api/makos/runtime { action:'remove', id } */
export function removeLocalModelEndpoint(id: string): Promise<{ ok: boolean }> {
  return apiFetch('/runtime', {
    method: 'POST',
    body: JSON.stringify({ action: 'remove', id }),
  });
}

/* ---------------------------------- humain ---------------------------------- */

/** GET /api/humain/sessions → { sessions } */
export async function getHumainSessions(): Promise<HumainSessionSummary[]> {
  const res = await apiFetch<{ sessions: HumainSessionSummary[] }>('/sessions', undefined, HUMAIN_BASE);
  return res.sessions ?? [];
}

/** GET /api/humain/sessions/[id] → session detail with replayable messages */
export function getHumainSession(id: string): Promise<HumainSessionDetail> {
  return apiFetch<HumainSessionDetail>(`/sessions/${encodeURIComponent(id)}`, undefined, HUMAIN_BASE);
}

/** DELETE /api/humain/sessions/[id] → { ok: true } */
export function deleteHumainSession(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }, HUMAIN_BASE);
}

/** GET /api/humain/overview → tools / memories / skills / sessions counts */
export function getHumainOverview(): Promise<HumainOverview> {
  return apiFetch<HumainOverview>('/overview', undefined, HUMAIN_BASE);
}

/* ---------------------------------- chat ----------------------------------- */

export interface ChatMetaEvent {
  plane: Plane;
  router: 'fast' | 'llm';
  confidence: number;
  routedToAgent?: 'analyst' | 'scientist';
}

/**
 * POST /api/makos/chat - SSE stream.
 * Parses `data: {...}` frames separated by blank lines into ChatStreamEvent.
 */
export async function streamChat(
  message: string,
  history: ChatMessage[],
  sessionId: string,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, history, sessionId }),
    signal,
  });

  if (!res.ok) {
    let message2 = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body?.error) message2 = body.error;
      else if (body?.message) message2 = body.message;
    } catch {
      /* ignore */
    }
    throw new Error(message2);
  }
  if (!res.body) throw new Error('Kernel stream unavailable');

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
            onEvent(JSON.parse(payload) as ChatStreamEvent);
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

/* --------------------------------- agents ---------------------------------- */

export function getAgents(): Promise<AgentDefinition[]> {
  return apiFetch<AgentDefinition[]>('/agents');
}

export function runAgent(
  agentId: 'analyst' | 'scientist',
  message: string,
  sessionId?: string
): Promise<AgentRunResult> {
  return apiFetch<AgentRunResult>('/agents/run', {
    method: 'POST',
    body: JSON.stringify({ agentId, message, sessionId }),
  });
}

export function getAgentRuns(agentId?: 'analyst' | 'scientist'): Promise<AgentRun[]> {
  const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : '';
  return apiFetch<AgentRun[]>(`/agents/runs${qs}`);
}

/**
 * POST /api/makos/agents/run/stream - SSE stream of AgentStreamEvent.
 * Same `data: {json}` frame protocol as streamChat. Falls back to sync mode
 * at the call-site when the endpoint is unavailable.
 */
export async function streamAgentRun(
  agentId: 'analyst' | 'scientist',
  message: string,
  onEvent: (event: AgentStreamEvent) => void,
  options?: { sessionId?: string; signal?: AbortSignal }
): Promise<void> {
  const res = await fetch(`${BASE}/agents/run/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId, message, ...(options?.sessionId ? { sessionId: options.sessionId } : {}) }),
    signal: options?.signal,
  });

  if (!res.ok) {
    let message2 = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body?.error) message2 = body.error;
      else if (body?.message) message2 = body.message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message2);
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
            onEvent(JSON.parse(payload) as AgentStreamEvent);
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

/* ------------------------------ agent pipeline ----------------------------- */

export function runPipeline(dataset: string, goal?: string): Promise<PipelineRunDef> {
  return apiFetch<PipelineRunDef>('/agents/pipeline', {
    method: 'POST',
    body: JSON.stringify({ dataset, ...(goal ? { goal } : {}) }),
  });
}

export function getPipelineRuns(): Promise<PipelineRunDef[]> {
  return apiFetch<PipelineRunDef[]>('/agents/pipeline');
}

/* --------------------------------- mercury --------------------------------- */

export function getDataSources(): Promise<DataSource[]> {
  return apiFetch<DataSource[]>('/data/sources');
}

export function createDataSource(
  name: string,
  type: string,
  config: Record<string, string>
): Promise<DataSource> {
  return apiFetch<DataSource>('/data/sources', {
    method: 'POST',
    body: JSON.stringify({ name, type, config }),
  });
}

/** POST /data/sources/sync - bridge-sync an external source into Mercury. */
export function syncDataSource(id: string): Promise<SyncResult> {
  return apiFetch<SyncResult>('/data/sources/sync', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });
}

/** POST /data/sources/excel - upload a base64-encoded .xlsx workbook. */
export function uploadExcelSource(name: string, fileBase64: string): Promise<DataSource> {
  return apiFetch<DataSource>('/data/sources/excel', {
    method: 'POST',
    body: JSON.stringify({ name, fileBase64 }),
  });
}

export function deleteDataSource(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/data/sources?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getDatasets(): Promise<DatasetMeta[]> {
  return apiFetch<DatasetMeta[]>('/data/datasets');
}

export function runQuery(sql: string, sourceId?: string): Promise<QueryResult> {
  return apiFetch<QueryResult>('/data/query', {
    method: 'POST',
    body: JSON.stringify({ sql, ...(sourceId ? { sourceId } : {}) }),
  });
}

export function previewTable(table: string, limit = 20): Promise<QueryResult> {
  return apiFetch<QueryResult>('/data/preview', {
    method: 'POST',
    body: JSON.stringify({ table, limit }),
  });
}

/* ---------------------------------- venus ---------------------------------- */

export function getKnowledgeDocs(): Promise<KnowledgeDoc[]> {
  return apiFetch<KnowledgeDoc[]>('/knowledge/docs');
}

export function addKnowledgeDoc(
  title: string,
  content: string,
  source?: string
): Promise<KnowledgeDoc> {
  return apiFetch<KnowledgeDoc>('/knowledge/docs', {
    method: 'POST',
    body: JSON.stringify({ title, content, ...(source ? { source } : {}) }),
  });
}

export function deleteKnowledgeDoc(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/knowledge/docs?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function searchKnowledge(
  query: string,
  topK?: number
): Promise<KnowledgeSearchResponse> {
  return apiFetch<KnowledgeSearchResponse>('/knowledge/search', {
    method: 'POST',
    body: JSON.stringify({ query, ...(topK ? { topK } : {}) }),
  });
}

/* ---------------------------------- mars ----------------------------------- */

export function getTasks(): Promise<TaskRun[]> {
  return apiFetch<TaskRun[]>('/mars/tasks');
}

export function createTask(
  type: TaskRun['type'],
  payload: Record<string, string>
): Promise<TaskRun> {
  return apiFetch<TaskRun>('/mars/tasks', {
    method: 'POST',
    body: JSON.stringify({ type, payload }),
  });
}

/* ------------------------------- viz studio -------------------------------- */

/** POST /viz/query response - the live-preview payload. */
export interface VizQueryResult {
  artifact: Artifact;
  rows: Record<string, unknown>[];
  columns: string[];
  rowCount: number;
  durationMs: number;
}

export function vizQuery(request: VizRequest): Promise<VizQueryResult> {
  return apiFetch<VizQueryResult>('/viz/query', {
    method: 'POST',
    body: JSON.stringify(request),
  });
}

export function getVizCharts(): Promise<VizChart[]> {
  return apiFetch<VizChart[]>('/viz/charts');
}

export function saveVizChart(request: VizRequest & { name: string }): Promise<VizChart> {
  return apiFetch<VizChart>('/viz/charts', {
    method: 'POST',
    body: JSON.stringify(request),
  });
}

export function deleteVizChart(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/viz/charts?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getVizDashboards(): Promise<DashboardDef[]> {
  return apiFetch<DashboardDef[]>('/viz/dashboards');
}

export function saveVizDashboard(body: {
  name: string;
  description?: string;
  tiles: DashboardTile[];
  filters?: VizFilter[];
}): Promise<DashboardDef> {
  return apiFetch<DashboardDef>('/viz/dashboards', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function deleteVizDashboard(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/viz/dashboards?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function getVizDashboard(id: string): Promise<DashboardDef> {
  return apiFetch<DashboardDef>(`/viz/dashboards/${encodeURIComponent(id)}`);
}

export function getVizMeta(): Promise<{ datasets: DatasetMeta[] }> {
  return apiFetch<{ datasets: DatasetMeta[] }>('/viz/meta');
}

/* --------------------------------- helpers --------------------------------- */

export function getSessionId(): string {
  if (typeof window === 'undefined') return '';
  const KEY = 'makos.session.id';
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `mk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

export function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(r).padStart(2, '0')}s`;
  return `${m}m ${String(r).padStart(2, '0')}s`;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return ' - ';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/* ------------------------------ diagnostics -------------------------------- */

/** One row of GET /api/makos/diagnostics - the check manifest. */
export interface DiagManifestCheck {
  id: string;
  name: string;
  plane: string;
}

/** A completed check as streamed by POST /api/makos/diagnostics/run. */
export interface DiagCheckResult {
  id: string;
  name: string;
  plane: string;
  status: 'pass' | 'fail' | 'warn';
  durationMs: number;
  detail: string;
}

/** The terminal `done` frame of a diagnostics run. */
export interface DiagSummary {
  overall: 'pass' | 'warn' | 'fail';
  passed: number;
  failed: number;
  warned: number;
  total: number;
  durationMs: number;
}

export type DiagStreamEvent =
  | { type: 'start'; total: number; startedAt: string }
  | { type: 'check'; check: DiagCheckResult }
  | ({ type: 'done' } & DiagSummary);

/** GET /api/makos/diagnostics → the 13-check manifest (id / name / plane). */
export function getDiagnosticsManifest(): Promise<{ checks: DiagManifestCheck[] }> {
  return apiFetch<{ checks: DiagManifestCheck[] }>('/diagnostics');
}

/**
 * POST /api/makos/diagnostics/run - SSE stream of the end-to-end diagnostics
 * workflow. `data: {json}` frames separated by blank lines; no [DONE]
 * sentinel - the stream simply closes after the done frame. Invokes onEvent
 * per frame; resolves when the stream closes.
 */
export async function runDiagnostics(
  onEvent: (evt: DiagStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`${BASE}/diagnostics/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
  });

  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      if (body?.error) message = body.error;
      else if (body?.message) message = body.message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message);
  }
  if (!res.body) throw new Error('Diagnostics stream unavailable');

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
            onEvent(JSON.parse(payload) as DiagStreamEvent);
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

/* ================================ MISSIONS ================================ */
/* Governed mission lifecycle - Task Contract → Plan DAG → approval →
 * governed execution through capabilities → verification → acceptance. */

export interface MissionListItem {
  id: string;
  intent: string;
  state: string;
  riskTier: string;
  summary: string;
  verdict: string;
  durationMs: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MissionContract {
  contractId: string;
  version: string;
  objective: string;
  scope: string[];
  exclusions: string[];
  assumptions: string[];
  constraints: string[];
  deliverables: string[];
  acceptanceCriteria: string[];
  riskTier: string;
  budget: { maxNodes: number; maxWallClockSec: number };
}

export interface MissionDemandNode {
  id: string;
  order: 1 | 2 | 3;
  label: string;
  detail: string;
  status: 'available' | 'internal' | 'missing' | 'uncertain';
  confidence: number;
  dependsOn: string[];
}

export interface MissionPlanNode {
  key: string;
  capabilityId: string;
  title: string;
  description: string;
  dependsOn: string[];
  riskTier: string;
  verification: string;
}

export interface MissionNodeRow {
  id: string;
  key: string;
  idx: number;
  capabilityId: string;
  title: string;
  description: string;
  dependsOnJson: string;
  riskTier: string;
  status: string;
  resultJson: string;
  durationMs: number | null;
}

export interface MissionEvidenceRow {
  id: string;
  nodeKey: string;
  kind: string;
  content: string;
  createdAt: string;
}

export interface MissionDetail extends MissionListItem {
  contractJson: string;
  contractHash: string;
  demandJson: string;
  planJson: string;
  stateVersion: number;
  approvedBy: string | null;
  acceptedBy: string | null;
  acceptNote: string | null;
  nodes: MissionNodeRow[];
  evidence: MissionEvidenceRow[];
}

export async function listMissions(): Promise<MissionListItem[]> {
  const res = await fetch(`${BASE}/missions`, { cache: 'no-store' });
  if (!res.ok) throw new Error('mission list unavailable');
  const body = (await res.json()) as { missions: MissionListItem[] };
  return body.missions ?? [];
}

export async function getMission(id: string): Promise<MissionDetail> {
  const res = await fetch(`${BASE}/missions/${id}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('mission unavailable');
  const body = (await res.json()) as { mission: MissionDetail };
  return body.mission;
}

export async function createMission(intent: string): Promise<MissionDetail> {
  const res = await fetch(`${BASE}/missions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ intent }),
  });
  const body = (await res.json()) as { mission?: MissionDetail; error?: string };
  if (!res.ok || !body.mission) throw new Error(body.error ?? 'mission creation failed');
  return body.mission;
}

export async function planMission(id: string): Promise<MissionDetail> {
  const res = await fetch(`${BASE}/missions/${id}/plan`, { method: 'POST' });
  const body = (await res.json()) as { mission?: MissionDetail; error?: string };
  if (!res.ok || !body.mission) throw new Error(body.error ?? 'plan compile failed');
  return body.mission;
}

export async function approveMission(
  id: string,
  decision: 'approve' | 'reject'
): Promise<MissionDetail> {
  const res = await fetch(`${BASE}/missions/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, reviewer: 'reviewer' }),
  });
  const body = (await res.json()) as { mission?: MissionDetail; error?: string };
  if (!res.ok || !body.mission) throw new Error(body.error ?? 'approval failed');
  return body.mission;
}

export async function acceptMission(
  id: string,
  decision: 'accept' | 'reject',
  note = ''
): Promise<MissionDetail> {
  const res = await fetch(`${BASE}/missions/${id}/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, reviewer: 'reviewer', note }),
  });
  const body = (await res.json()) as { mission?: MissionDetail; error?: string };
  if (!res.ok || !body.mission) throw new Error(body.error ?? 'acceptance failed');
  return body.mission;
}

export interface MissionStreamEvent {
  type: 'mission_state' | 'node_start' | 'node_done' | 'node_fail' | 'summary';
  state?: string;
  nodeKey?: string;
  nodeTitle?: string;
  capabilityId?: string;
  ok?: boolean;
  summary?: string;
  artifacts?: { type: string; title: string }[];
  durationMs?: number;
  message?: string;
}

export async function runMission(
  id: string,
  onEvent: (evt: MissionStreamEvent) => void
): Promise<void> {
  const res = await fetch(`${BASE}/missions/${id}/execute`, { method: 'POST' });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      /* non-JSON */
    }
    throw new Error(message);
  }
  if (!res.body) throw new Error('mission stream unavailable');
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
            onEvent(JSON.parse(payload) as MissionStreamEvent);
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

export async function deleteMission(id: string): Promise<void> {
  const res = await fetch(`${BASE}/missions/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? 'delete failed');
  }
}
