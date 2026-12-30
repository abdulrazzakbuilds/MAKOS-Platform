// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/mesh.ts — The Cross-Plane Mesh.
// THE MAKOS SIGNATURE. Not pairwise adapters — a fully connected weave where
// every plane can invoke every other plane's capabilities. Six bidirectional
// edges, each implemented as a concrete, observable mesh operation:
//
//   Mercury→Venus : auto-ingest query results/charts as knowledge documents
//   Venus→Mercury : RAG context enrichment with live data
//   Mercury→Mars  : auto-save reports/datasets into the file workspace
//   Mars→Mercury  : detected CSV/JSON files become queryable data sources
//   Venus→Mars    : SOP documents compile into executable action sequences
//   Mars→Venus    : generated artifacts ingested as visual knowledge
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { kernelBus } from './events';
import { writeMemory } from './memory';
import { venusEngine } from '../venus/engine';
import { mercuryEngine } from '../mercury/engine';
import { marsEngine } from '../mars/engine';
import type { QueryResult } from '../core/types';

export interface MeshOpResult {
  edge: string;
  ok: boolean;
  summary: string;
  details?: Record<string, unknown>;
}

async function logEdge(edge: string, summary: string, details?: Record<string, unknown>): Promise<MeshOpResult> {
  kernelBus.emit('audit', { action: `mesh.${edge}`, summary }, { plane: 'mesh' });
  return { edge, ok: true, summary, details };
}

/** EDGE 1 — Mercury→Venus: query results & charts become knowledge. */
export async function meshMercuryToVenus(args: {
  workspaceId: string;
  question: string;
  sql: string;
  result: QueryResult;
}): Promise<MeshOpResult> {
  const md = [
    `# Data analysis: ${args.question}`,
    '',
    '```sql',
    args.sql,
    '```',
    '',
    `**Rows: ${args.result.rowCount}**`,
    '',
    args.result.rows
      .slice(0, 40)
      .map((r) => `| ${args.result.columns.join(' | ')} |\n| ${args.result.columns.map(() => '---').join(' | ')} |\n| ${args.result.columns.map((c) => String(r[c] ?? '—')).join(' | ')} |`)
      .join('\n\n'),
  ].join('\n');

  const ingested = await venusEngine.ingest({
    workspaceId: args.workspaceId,
    filename: `analysis-${Date.now().toString(36)}.md`,
    content: md,
    sourceType: 'mercury',
    titleOverride: `Data analysis · ${args.question.slice(0, 60)}`,
    originTags: ['mesh', 'mercury→venus'],
  });
  return logEdge('mercury→venus', `Auto-ingested analysis (${ingested.chunkCount} chunks) into knowledge`, {
    documentId: ingested.documentId,
  });
}

/** EDGE 2 — Venus→Mercury: enrich RAG context with live data. */
export async function meshVenusToMercury(args: {
  workspaceId: string;
  question: string;
  retrievalExcerpt: string;
}): Promise<MeshOpResult> {
  const source = await db.dataSource.findFirst({
    where: { workspaceId: args.workspaceId, status: 'connected' },
    orderBy: { createdAt: 'asc' },
  });
  if (!source) {
    return { edge: 'venus→mercury', ok: false, summary: 'No live data source connected — enrichment skipped.' };
  }
  const analysis = await mercuryEngine.analyze({
    sourceId: source.id,
    question: args.question,
    workspaceId: args.workspaceId,
  });
  return logEdge('venus→mercury', 'Enriched RAG context with live SQL analysis', {
    sql: analysis.sql,
    rows: analysis.result.rowCount,
  });
}

/** EDGE 3 — Mercury→Mars: persist reports/datasets into the file workspace. */
export async function meshMercuryToMars(args: {
  question: string;
  sql: string;
  result: QueryResult;
}): Promise<MeshOpResult> {
  const csv = [
    args.result.columns.join(','),
    ...args.result.rows.slice(0, 2000).map((r) =>
      args.result.columns.map((c) => {
        const v = r[c];
        const s = v === null || v === undefined ? '' : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      }).join(',')
    ),
  ].join('\n');
  const filename = `datasets/${args.question.slice(0, 40).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${Date.now().toString(36)}.csv`;
  const write = await marsEngine.file({ op: 'write', path: filename, content: csv });
  if (!write.ok) {
    return { edge: 'mercury→mars', ok: false, summary: `Failed to save dataset: ${write.error}` };
  }
  return logEdge('mercury→mars', `Saved dataset (${args.result.rowCount} rows) to Mars workspace`, {
    path: filename,
  });
}

/** EDGE 4 — Mars→Mercury: a workspace CSV/JSON file becomes a data source. */
export async function meshMarsToMercury(args: {
  workspaceId: string;
  filePath: string;
  fileName: string;
}): Promise<MeshOpResult> {
  const read = await marsEngine.file({ op: 'read', path: args.filePath });
  if (!read.ok || !read.content) {
    return { edge: 'mars→mercury', ok: false, summary: `Cannot read ${args.filePath}: ${read.error}` };
  }
  const ext = args.fileName.split('.').pop()?.toLowerCase();
  if (ext !== 'csv' && ext !== 'json') {
    return { edge: 'mars→mercury', ok: false, summary: `Only CSV/JSON files can become data sources (got .${ext}).` };
  }
  const connected = await mercuryEngine.connect({
    workspaceId: args.workspaceId,
    name: `File · ${args.fileName}`,
    type: ext as 'csv' | 'json',
    config: { type: ext as 'csv' | 'json', content: read.content, tableName: args.fileName.replace(/\.[^.]+$/, '') },
    description: `Auto-registered from Mars workspace file ${args.filePath}`,
  });
  return logEdge('mars→mercury', `File is now queryable (${connected.tables.join(', ')})`, {
    sourceId: connected.sourceId,
  });
}

/** EDGE 5 — Venus→Mars: SOP document compiles into an executable action plan. */
export async function meshVenusToMars(args: {
  workspaceId: string;
  sopText: string;
  threadId?: string;
}): Promise<MeshOpResult> {
  const { llmProxy } = await import('./llm-proxy');
  const response = await llmProxy.completeJson<{
    actions: Array<{ step: number; action: string; tool: string; params: Record<string, unknown> }>;
  }>({
    plane: 'mars',
    threadId: args.threadId,
    temperature: 0.2,
    messages: [
      {
        role: 'system',
        content:
          'You compile SOP documents into executable action sequences for the Mars action plane. Respond ONLY as JSON {"actions":[{"step":1,"action":"description","tool":"mars.file|mars.generate|mars.sandbox|mars.browser|manual","params":{}}]}. Be conservative: include only actions that are clearly automatable from the SOP text.',
      },
      { role: 'user', content: `SOP document:\n\n${args.sopText.slice(0, 6000)}` },
    ],
  });
  return logEdge('venus→mars', `Compiled SOP into ${response.data.actions?.length ?? 0} executable action(s)`, {
    actions: response.data.actions,
  });
}

/** EDGE 6 — Mars→Venus: generated artifacts become visual knowledge. */
export async function meshMarsToVenus(args: {
  workspaceId: string;
  title: string;
  content: string;
}): Promise<MeshOpResult> {
  const ingested = await venusEngine.ingest({
    workspaceId: args.workspaceId,
    filename: `${args.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 50)}.md`,
    content: args.content,
    sourceType: 'mars',
    titleOverride: args.title,
    originTags: ['mesh', 'mars→venus'],
  });
  return logEdge('mars→venus', `Artifact ingested as knowledge (${ingested.chunkCount} chunks)`, {
    documentId: ingested.documentId,
  });
}

/** Persist the mesh traversal into cross-plane memory (so threads recall it). */
export async function recordMeshInMemory(args: {
  threadId: string;
  workspaceId: string;
  results: MeshOpResult[];
}): Promise<void> {
  if (args.results.length === 0) return;
  const summary = args.results.map((r) => `[${r.edge}] ${r.summary}`).join('\n');
  await writeMemory({
    threadId: args.threadId,
    workspaceId: args.workspaceId,
    plane: 'core',
    entryType: 'action',
    content: `Cross-plane mesh executed:\n${summary}`,
    importance: 0.8,
    metadata: { edges: args.results.map((r) => r.edge) },
  });
}

export const MESH_EDGES = [
  { edge: 'mercury→venus', description: 'Auto-ingest analyses & charts as knowledge documents' },
  { edge: 'venus→mercury', description: 'Enrich RAG answers with live database queries' },
  { edge: 'mercury→mars', description: 'Persist reports & datasets into the file workspace' },
  { edge: 'mars→mercury', description: 'Promote CSV/JSON files into queryable data sources' },
  { edge: 'venus→mars', description: 'Compile SOP documents into executable actions' },
  { edge: 'mars→venus', description: 'Ingest generated artifacts as visual knowledge' },
] as const;
