/**
 * MAKOS Mercury (data plane) — read-only SQL engine.
 * Every user-authored statement passes a strict guard before execution.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import { db } from '@/lib/db';
import type { QueryResult } from '@/types/makos';
import { normalizeRow } from './schema';
import { getMakosConfig } from '../core/config';
import { llmProxy } from '../core/llm-proxy';
import { runDag, type RunHooks } from './awel';
import type { AwelDependencies } from './awel';
import { runSkill } from './skills';
import { generateSql } from './sql-generator';
import { buildChartSpec, resultToMarkdownTable } from './analytics';
import { guardSql as strictGuardSql } from './sql-guard';
import { registerSource } from './connectors';
import { runSql, type VirtualTable } from './minisql';
import type {
  ArtifactPayload,
  AwelGraph,
  AwelRunState,
  ChartSpec,
  SchemaInfo,
  TableInfo,
} from '../core/types';

export const MAX_ROWS = 500;

/** Thrown when a statement violates the read-only contract. */
export class SqlGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SqlGuardError';
  }
}

const READ_START_RE = /^(SELECT|WITH)\b/i;
const FORBIDDEN_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|PRAGMA|REPLACE|TRUNCATE|VACUUM|REINDEX|GRANT|REVOKE)\b/i;

/**
 * Guard a user SQL string: single SELECT/WITH statement only, no data
 * definition or mutation keywords anywhere.
 */
export function guardSql(sql: string): string {
  if (typeof sql !== 'string' || sql.trim().length === 0) {
    throw new SqlGuardError('Empty SQL statement.');
  }
  const trimmed = sql.trim();
  if (trimmed.length > 20_000) {
    throw new SqlGuardError('SQL statement too long.');
  }
  // Allow one trailing semicolon; any other semicolon means multiple statements.
  const withoutTrailing = trimmed.replace(/;+\s*$/, '');
  if (withoutTrailing.includes(';')) {
    throw new SqlGuardError('Multiple SQL statements are not allowed.');
  }
  if (!READ_START_RE.test(withoutTrailing)) {
    throw new SqlGuardError(
      'Only SELECT / WITH (read-only) statements are allowed on the Mercury engine.'
    );
  }
  if (FORBIDDEN_RE.test(withoutTrailing)) {
    throw new SqlGuardError(
      'Read-only engine: write or DDL keywords (INSERT/UPDATE/DELETE/DROP/CREATE/...) are rejected.'
    );
  }
  return withoutTrailing;
}

export interface RunQueryOpts {
  sourceId?: string;
  sourceName?: string;
  log?: boolean;
}

/**
 * Execute a guarded read-only query. Normalizes values to the shared contract
 * types, caps rows at 500, measures duration, and records QueryHistory.
 */
export async function runQuery(sql: string, opts: RunQueryOpts = {}): Promise<QueryResult> {
  const guarded = guardSql(sql);
  const started = Date.now();
  try {
    const raw = (await db.$queryRawUnsafe(guarded)) as Record<string, unknown>[];
    const durationMs = Date.now() - started;

    const allRows = Array.isArray(raw) ? raw.map((r) => normalizeRow(r)) : [];
    const columns = allRows.length > 0 ? Object.keys(allRows[0]) : [];
    const rows = allRows.slice(0, MAX_ROWS);

    const result: QueryResult = {
      columns,
      rows,
      rowCount: allRows.length,
      durationMs,
      sql: guarded,
    };

    if (opts.log !== false) {
      await logQuery(guarded, opts, result.rowCount, durationMs, true, null).catch(() => {});
    }
    return result;
  } catch (err) {
    const durationMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    if (opts.log !== false) {
      await logQuery(guarded, opts, 0, durationMs, false, message).catch(() => {});
    }
    if (err instanceof SqlGuardError) throw err;
    throw new Error(`Query failed: ${message}`);
  }
}

async function logQuery(
  sql: string,
  opts: RunQueryOpts,
  rowCount: number,
  durationMs: number,
  ok: boolean,
  error: string | null
): Promise<void> {
  await db.queryHistory.create({
    data: {
      sql: sql.slice(0, 4000),
      sourceId: opts.sourceId ?? null,
      sourceName: opts.sourceName ?? null,
      rowCount,
      durationMs,
      ok,
      error: error ? error.slice(0, 1000) : null,
    },
  });
}

/** Preview helper: SELECT * FROM <table> LIMIT n (table name validated). */
export async function previewTable(
  table: string,
  limit = 50,
  opts: RunQueryOpts = {}
): Promise<QueryResult> {
  const { assertDatasetTable } = await import('./schema');
  const name = assertDatasetTable(table);
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit) || 50));
  return runQuery(`SELECT * FROM "${name}" LIMIT ${safeLimit}`, { ...opts, log: false });
}

// ═════════════════════════════════════════════════════════════════════════════
// The MercuryEngine facade — the unified data-plane surface used by the core
// engine, the mesh, the MCP host and the /api/makos/mercury routes. Delegates
// to the REAL working implementations: runQuery (internal engine), generateSql
// (text-to-SQL port), buildChartSpec (chart engine), runDag (AWEL workflows)
// and runSkill (skills system).
// ═════════════════════════════════════════════════════════════════════════════

/** Engine marker for attached SQLite file sources (the demo analytics DB lane). */
const ENGINE_SQLITE_FILE = 'sqlite-file';

/** Facade query result — superset of both QueryResult contracts. */
export interface MercuryQueryResult {
  columns: string[];
  rows: Record<string, string | number | null>[];
  rowCount: number;
  durationMs: number;
  sql: string;
  truncated: boolean;
}

export interface AnalyzeArgs {
  sourceId: string;
  question: string;
  threadId?: string;
  workspaceId?: string;
}

export interface MercuryAnalysisResult {
  question: string;
  sql: string;
  narrative: string;
  chart: ChartSpec | null;
  result: MercuryQueryResult;
  artifacts: Array<{
    title: string;
    type: ArtifactPayload['type'];
    format: ArtifactPayload['format'];
    content: string;
    spec?: Record<string, unknown>;
  }>;
}

export interface ConnectArgs {
  workspaceId: string;
  name: string;
  type: 'sqlite' | 'csv' | 'json';
  config: {
    type: 'sqlite' | 'csv' | 'json';
    path?: string;
    content?: string;
    tableName?: string;
  };
  description?: string;
}

export interface ConnectResult {
  sourceId: string;
  name: string;
  type: string;
  status: string;
  engine: string;
  tables: string[];
  rowCount: number;
  message: string;
}

export interface RunWorkflowArgs {
  workflowId: string;
  runId: string;
  graph: AwelGraph;
  hooks?: RunHooks;
}

/** Attached-file handle cache (survives HMR, readonly connections). */
const globalForPool = globalThis as unknown as {
  __makosFilePool?: Map<string, Database.Database>;
};
const filePool: Map<string, Database.Database> =
  globalForPool.__makosFilePool ?? new Map();
globalForPool.__makosFilePool = filePool;

function openReadonly(path: string): Database.Database {
  const existing = filePool.get(path);
  if (existing && existing.open) return existing;
  const handle = new Database(path, { readonly: true, fileMustExist: true });
  filePool.set(path, handle);
  return handle;
}

/** Parse a DataSource row's config (new `config` column first, legacy configJson). */
function parseSourceConfig(row: { config: string; configJson: string }): Record<string, unknown> {
  for (const candidate of [row.config, row.configJson]) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* try next field */
    }
  }
  return {};
}

function normalizeSqliteValue(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

async function logQueryHistory(
  sql: string,
  sourceId: string | null,
  sourceName: string | null,
  rowCount: number,
  durationMs: number,
  ok: boolean,
  error: string | null
): Promise<void> {
  try {
    await db.queryHistory.create({
      data: {
        sql: sql.slice(0, 4000),
        sourceId,
        sourceName,
        rowCount,
        durationMs,
        ok,
        error: error ? error.slice(0, 1000) : null,
      },
    });
  } catch {
    /* history is best-effort */
  }
}

/** Introspect an attached SQLite file into SchemaInfo tables. */
function fileTables(handle: Database.Database): TableInfo[] {
  const tables = handle
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .all() as Array<{ name: string }>;
  const out: TableInfo[] = [];
  for (const t of tables) {
    const pragma = handle.prepare(`PRAGMA table_info("${t.name.replace(/"/g, '')}")`).all() as Array<{
      name: string;
      type: string | null;
      pk: number;
    }>;
    let rowCount = 0;
    try {
      const counted = handle
        .prepare(`SELECT COUNT(*) AS c FROM "${t.name.replace(/"/g, '')}"`)
        .get() as { c: number | bigint };
      rowCount = Number(counted?.c ?? 0);
    } catch {
      rowCount = 0;
    }
    out.push({
      name: t.name,
      rowCount,
      columns: pragma.map((c) => ({
        name: String(c.name),
        type: c.type || 'TEXT',
        isPrimaryKey: Number(c.pk) > 0,
      })),
    });
  }
  return out;
}

/** Build a minisql virtual table from CSV/JSON content (the virtual-table lane). */
function buildVirtualTable(name: string, content: string, type: 'csv' | 'json'): VirtualTable {
  if (type === 'csv') {
    const lines = content
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => parseCsvLine(l));
    if (lines.length === 0) throw new Error('CSV content is empty.');
    const header = lines[0];
    const rows = lines.slice(1).map((cells) => {
      const row: Array<string | number | null> = [];
      header.forEach((_, i) => {
        const raw = cells[i] ?? '';
        const numeric = raw !== '' && !Number.isNaN(Number(raw));
        row.push(numeric ? Number(raw) : raw === '' ? null : raw);
      });
      return row;
    });
    return { name, columns: header.map((c) => ({ name: c, type: 'text' as const })), rows };
  }
  const parsed = JSON.parse(content) as unknown;
  const records = Array.isArray(parsed) ? parsed : [parsed];
  if (records.length === 0) throw new Error('JSON content is empty.');
  const columns = new Set<string>();
  for (const record of records) {
    if (record && typeof record === 'object') {
      for (const key of Object.keys(record as Record<string, unknown>)) columns.add(key);
    }
  }
  const cols = [...columns];
  return {
    name,
    columns: cols.map((c) => ({ name: c, type: 'number' as const })),
    rows: records.map((record) =>
      cols.map((c) => {
        const value = (record as Record<string, unknown>)?.[c];
        if (value === null || value === undefined) return null;
        if (typeof value === 'number') return value;
        if (typeof value === 'boolean') return value ? 1 : 0;
        if (typeof value === 'object') return JSON.stringify(value);
        const numeric = String(value) !== '' && !Number.isNaN(Number(value));
        return numeric ? Number(value) : String(value);
      })
    ),
  };
}

/** Minimal quoted-CSV single-line parser for the virtual lane. */
function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        current += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      cells.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  cells.push(current);
  return cells;
}

export class MercuryEngine {
  /**
   * Execute a guarded read-only query against a data source. Dispatch:
   *   • sqlite-file engine → attached readonly SQLite file (better-sqlite3)
   *   • csv/json with inline content → the minisql virtual-table engine
   *   • everything else → the internal ds_ engine (runQuery)
   */
  async query(sourceId: string, sql: string): Promise<MercuryQueryResult> {
    const source = await db.dataSource.findUnique({ where: { id: sourceId } });
    if (!source) throw new Error(`Data source "${sourceId}" not found.`);
    const cfg = parseSourceConfig(source);
    const filePath =
      typeof cfg.path === 'string' && cfg.path.trim().length > 0 ? cfg.path.trim() : null;

    if ((source.engine === ENGINE_SQLITE_FILE || source.type === 'sqlite') && filePath) {
      return this.runFileQuery(filePath, sql, source.id, source.name);
    }

    if (
      (source.type === 'csv' || source.type === 'json') &&
      typeof cfg.content === 'string' &&
      cfg.content.trim().length > 0 &&
      source.engine !== 'internal'
    ) {
      const table = buildVirtualTable(source.name, cfg.content, source.type);
      const guard = strictGuardSql(sql);
      if (!guard.allowed) throw new SqlGuardError(guard.reason ?? 'SQL rejected by guard.');
      const started = Date.now();
      const mini = runSql(guard.normalized, table, MAX_ROWS);
      const result: MercuryQueryResult = {
        columns: mini.columns,
        rows: mini.rows as Record<string, string | number | null>[],
        rowCount: mini.rowCount,
        durationMs: Date.now() - started,
        sql: guard.normalized,
        truncated: mini.rowCount >= MAX_ROWS,
      };
      void logQueryHistory(result.sql, source.id, source.name, result.rowCount, result.durationMs, true, null);
      return result;
    }

    // Internal ds_ engine lane.
    const internal = await runQuery(sql, { sourceId: source.id, sourceName: source.name });
    return { ...internal, truncated: internal.rowCount >= MAX_ROWS };
  }

  /** Readonly query against an attached SQLite file (the demo analytics lane). */
  private async runFileQuery(
    filePath: string,
    sql: string,
    sourceId: string,
    sourceName: string
  ): Promise<MercuryQueryResult> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`SQLite database file not found: ${filePath}`);
    }
    const guard = strictGuardSql(sql, getMakosConfig().mercury.readOnly);
    if (!guard.allowed) throw new SqlGuardError(guard.reason ?? 'SQL rejected by guard.');
    const started = Date.now();
    const handle = openReadonly(filePath);
    try {
      const raw = handle.prepare(guard.normalized).all() as Record<string, unknown>[];
      const allRows = raw.map((row) => {
        const out: Record<string, string | number | null> = {};
        for (const [k, v] of Object.entries(row)) out[k] = normalizeSqliteValue(v);
        return out;
      });
      const columns = allRows.length > 0 ? Object.keys(allRows[0]) : [];
      const rows = allRows.slice(0, MAX_ROWS);
      const durationMs = Date.now() - started;
      void logQueryHistory(guard.normalized, sourceId, sourceName, allRows.length, durationMs, true, null);
      return {
        columns,
        rows,
        rowCount: allRows.length,
        durationMs,
        sql: guard.normalized,
        truncated: allRows.length > MAX_ROWS,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      const message = err instanceof Error ? err.message : String(err);
      void logQueryHistory(guard.normalized, sourceId, sourceName, 0, durationMs, false, message);
      if (err instanceof SqlGuardError) throw err;
      throw new Error(`Query failed: ${message}`);
    }
  }

  /**
   * Introspect a source's schema: tables, columns (with primary-key flags),
   * row counts and dialect.
   */
  async schemaInspect(sourceId: string): Promise<SchemaInfo> {
    const source = await db.dataSource.findUnique({ where: { id: sourceId } });
    if (!source) throw new Error(`Data source "${sourceId}" not found.`);
    const cfg = parseSourceConfig(source);
    const filePath =
      typeof cfg.path === 'string' && cfg.path.trim().length > 0 ? cfg.path.trim() : null;

    if ((source.engine === ENGINE_SQLITE_FILE || source.type === 'sqlite') && filePath) {
      if (!fs.existsSync(filePath)) {
        throw new Error(`SQLite database file not found: ${filePath}`);
      }
      const handle = openReadonly(filePath);
      return {
        sourceId: source.id,
        sourceName: source.name,
        dialect: 'sqlite',
        tables: fileTables(handle),
      };
    }

    // Internal ds_ tables (plus any stored table metadata from registration).
    const { listTablesMeta } = await import('./schema');
    const meta = await listTablesMeta();
    const tables: TableInfo[] = meta.map((t) => ({
      name: t.name,
      rowCount: t.rowCount,
      columns: t.columns.map((c) => ({ name: c.name, type: c.type })),
    }));
    return {
      sourceId: source.id,
      sourceName: source.name,
      dialect: source.type === 'sqlite' ? 'sqlite' : source.type,
      tables,
    };
  }

  /** Connection-pool telemetry for the sources API. */
  poolStatus(): { engine: string; active: number; max: number; mode: string } {
    const cfg = getMakosConfig();
    return {
      engine: 'makos-sqlite-embedded',
      active: filePool.size,
      max: cfg.mercury.poolMax,
      mode: cfg.mercury.readOnly ? 'readonly' : 'read-write',
    };
  }

  /**
   * Connect a new data source into the workspace:
   *   • sqlite → attach an external SQLite file (readonly, introspected)
   *   • csv/json → materialize into the internal engine via the connector
   *     registry, then bind it to the workspace
   */
  async connect(args: ConnectArgs): Promise<ConnectResult> {
    if (args.type === 'sqlite') {
      const path = args.config.path?.trim();
      if (!path) throw new Error('sqlite sources require a file path.');
      if (!fs.existsSync(path)) throw new Error(`SQLite database file not found: ${path}`);
      const probe = new Database(path, { readonly: true, fileMustExist: true });
      const tables: TableInfo[] = fileTables(probe);
      probe.close();
      const rowCount = tables.reduce((acc, t) => acc + t.rowCount, 0);
      const row = await db.dataSource.create({
        data: {
          workspaceId: args.workspaceId,
          name: args.name,
          type: 'sqlite',
          status: 'connected',
          engine: ENGINE_SQLITE_FILE,
          configJson: JSON.stringify({ type: 'sqlite', path }),
          config: JSON.stringify({ type: 'sqlite', path }),
          tablesJson: JSON.stringify(tables),
          rowCount,
          sizeKb: Math.max(0.1, Math.round(fs.statSync(path).size / 1024)),
          description: args.description ?? `Attached SQLite database (${tables.length} tables).`,
          lastSyncAt: new Date(),
          lastConnectedAt: new Date(),
        },
      });
      return {
        sourceId: row.id,
        name: row.name,
        type: row.type,
        status: row.status,
        engine: row.engine,
        tables: tables.map((t) => t.name),
        rowCount,
        message: `Attached SQLite database with ${tables.length} table(s), ${rowCount} total rows.`,
      };
    }

    // csv / json → materialize through the working connector pipeline.
    const content = args.config.content ?? '';
    if (!content.trim()) throw new Error(`csv/json sources require inline content.`);
    const registered = await registerSource(
      args.name,
      args.type,
      args.type === 'csv' ? { csvData: content } : { jsonData: content }
    );
    await db.dataSource.update({
      where: { id: registered.id },
      data: {
        workspaceId: args.workspaceId,
        description: args.description ?? registered.message ?? '',
        config: JSON.stringify(args.config),
        lastConnectedAt: new Date(),
      },
    });
    const tables = registered.tables ?? [];
    return {
      sourceId: registered.id,
      name: registered.name,
      type: registered.type,
      status: registered.status,
      engine: registered.engine,
      tables: tables.map((t) => t.name),
      rowCount: registered.rowCount ?? 0,
      message: registered.message ?? `Materialized ${tables.length} table(s).`,
    };
  }

  /**
   * Natural-language analytics: schema introspection → text-to-SQL → guarded
   * execution → chart recommendation → narrative synthesis → artifacts.
   */
  async analyze(args: AnalyzeArgs): Promise<MercuryAnalysisResult> {
    const schema = await this.schemaInspect(args.sourceId);
    const generated = await generateSql({
      question: args.question,
      schema,
      topK: MAX_ROWS,
      threadId: args.threadId,
    });

    let result: MercuryQueryResult = {
      columns: [],
      rows: [],
      rowCount: 0,
      durationMs: 0,
      sql: '',
      truncated: false,
    };
    if (generated.sql) {
      result = await this.query(args.sourceId, generated.sql);
    }

    const chart = generated.sql
      ? buildChartSpec(result, generated.displayType, `Analysis · ${args.question.slice(0, 60)}`)
      : null;

    const dataBlock = generated.sql
      ? `SQL executed (${result.rowCount} rows):\n${result.sql}\n\nData (first rows):\n${JSON.stringify(
          result.rows.slice(0, 25)
        )}`
      : 'No SQL was required for this question.';

    const narrativeResponse = await llmProxy.complete({
      plane: 'mercury',
      threadId: args.threadId,
      temperature: 0.4,
      messages: [
        {
          role: 'system',
          content:
            'You are the Mercury data plane of MAKOS. Interpret the query results and answer the business question concisely and quantitatively. Reference concrete numbers from the data. Reply in clean markdown, under 200 words.',
        },
        {
          role: 'user',
          content: `Question: ${args.question}\n\n${dataBlock}\n\n${
            generated.directResponse ? `Model note: ${generated.directResponse}\n\n` : ''
          }Answer:`,
        },
      ],
    });

    const artifacts: MercuryAnalysisResult['artifacts'] = [];
    if (generated.sql && result.columns.length > 0) {
      artifacts.push({
        title: `Query result · ${result.rowCount} rows`,
        type: 'table',
        format: 'md',
        content: resultToMarkdownTable(result, args.question.slice(0, 60)),
      });
    }
    if (chart) {
      artifacts.push({
        title: chart.title,
        type: 'chart',
        format: 'json',
        content: JSON.stringify(chart),
        spec: chart as unknown as Record<string, unknown>,
      });
    }

    return {
      question: args.question,
      sql: result.sql || generated.sql || '',
      narrative: narrativeResponse.content || generated.directResponse,
      chart,
      result,
      artifacts,
    };
  }

  /** Execute an AWEL workflow DAG with live node-state hooks. */
  async runWorkflow(args: RunWorkflowArgs): Promise<AwelRunState> {
    const deps: AwelDependencies = {
      llm: async (prompt, system) => {
        const response = await llmProxy.complete({
          plane: 'mercury',
          messages: [
            { role: 'system', content: system ?? 'You are a Mercury workflow operator.' },
            { role: 'user', content: prompt },
          ],
        });
        return response.content;
      },
      sql: async (sourceId, sql) => {
        const r = await this.query(sourceId, sql);
        return { columns: r.columns, rows: r.rows, rowCount: r.rowCount };
      },
      rag: async (query, topK) => {
        const { retrieve } = await import('../venus/retrieval');
        const workspace = await db.workspace.findUnique({
          where: { slug: getMakosConfig().defaultWorkspace },
        });
        if (!workspace) return { context: '', hits: [] };
        const retrieval = await retrieve({
          workspaceSlug: workspace.slug,
          workspaceId: workspace.id,
          query,
          topN: topK,
        });
        return {
          context: retrieval.contextWindow,
          hits: retrieval.hits.map((h) => ({
            documentTitle: h.documentTitle,
            snippet: h.content.slice(0, 400),
          })),
        };
      },
      webhook: async (url, payload) => {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
        });
        return { status: response.status };
      },
      agent: async (goal, employee, totalSteps) => {
        // A real AI HQ employee runs the node — the workforce lane.
        const { dispatchTool } = await import('@/lib/humain/registry');
        await import('@/lib/humain/tools');
        const outcome = await dispatchTool({
          name: 'run_employee',
          args: { goal, ...(employee ? { employee } : {}), ...(totalSteps ? { totalSteps } : {}) },
          callId: `awel-agent-${Date.now()}`,
        });
        return { summary: outcome.summary, status: outcome.ok ? 'succeeded' : 'failed' };
      },
      tool: async (toolId, toolArgs) => {
        // Any governed HUMAIN tool runs the node.
        const { dispatchTool } = await import('@/lib/humain/registry');
        await import('@/lib/humain/tools');
        const outcome = await dispatchTool({
          name: toolId,
          args: toolArgs,
          callId: `awel-tool-${Date.now()}`,
        });
        return { summary: outcome.summary, ok: outcome.ok };
      },
    };
    return runDag(args.graph, args.runId, args.workflowId, deps, args.hooks ?? {});
  }

  /** Execute a registered skill by slug (the skills port). */
  async skill(args: {
    slug: string;
    inputs: Record<string, string | number>;
    context?: Record<string, unknown>;
    threadId?: string;
    workspaceId?: string;
  }) {
    return runSkill(args);
  }
}

const globalForMercury = globalThis as unknown as { __makosMercury?: MercuryEngine };
export const mercuryEngine: MercuryEngine = globalForMercury.__makosMercury ?? new MercuryEngine();
globalForMercury.__makosMercury = mercuryEngine;
