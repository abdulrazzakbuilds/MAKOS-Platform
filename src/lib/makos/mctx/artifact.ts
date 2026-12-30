// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — the `.mctx` artifact: open/create/verify/meta/generations.
//
// Reader algorithm (port of artifact.py):
// 1. Open read-only unless a write was explicitly requested.
// 2. Verify SQLite header and application_id → MCTX_INVALID_ARTIFACT.
// 3. Read user_version; reject unsupported majors → MCTX_UNSUPPORTED_FORMAT_VERSION.
// 4. Verify required tables and FTS5 usability.
// 5. Never migrate during read-only open.
//
// Write model: all compiler writes occur inside one BEGIN IMMEDIATE
// transaction that ends by flipping active_generation_id. A crash at any
// point rolls back everything; readers never see a half-built index.
// ═══════════════════════════════════════════════════════════════════════════
import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import {
  APPLICATION_ID,
  COMPILER_NAME,
  COMPILER_VERSION,
  FORMAT_NAME,
  FORMAT_VERSION,
  MINIMUM_READER_VERSION,
  MctxError,
  MCTX_DDL,
  REQUIRED_TABLES,
  SCHEMA_VERSION_1_0_0,
  SUPPORTED_SCHEMA_VERSIONS,
} from './constants';
import { randomArtifactId } from './ids';

export type MctxDb = Database.Database;

export interface ArtifactMeta {
  format_name: string;
  format_version: string;
  minimum_reader_version: string;
  application_id: number;
  artifact_id: string;
  artifact_mode: string;
  workspace_id: string;
  workspace_name: string;
  created_at: string;
  updated_at: string;
  compiler_name: string;
  compiler_version: string;
  source_count: number;
  revision_count: number;
  unit_count: number;
  chunk_count: number;
  active_generation_id: string | null;
  feature_flags: Record<string, boolean>;
  privacy_profile: string;
  schema_fingerprint: string;
  handle_secret: string;
  generation_sequence: number;
  [key: string]: unknown;
}

export function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Open an existing artifact with the reader verification algorithm. */
export function openArtifact(filePath: string, mode: 'read' | 'write' = 'read'): MctxDb {
  if (!fs.existsSync(filePath)) {
    throw new MctxError('MCTX_INVALID_ARTIFACT', `artifact not found: ${filePath}`);
  }
  const db = new Database(filePath, { readonly: mode === 'read', fileMustExist: true });
  db.pragma('journal_mode = WAL');
  try {
    const appId = (db.pragma('application_id', { simple: true }) as number) >>> 0;
    if (appId !== APPLICATION_ID) {
      throw new MctxError('MCTX_INVALID_ARTIFACT', `not an MCTX artifact (application_id=${appId})`, {
        expected: APPLICATION_ID,
      });
    }
    const userVersion = db.pragma('user_version', { simple: true }) as number;
    const major = Math.floor(userVersion / 10000);
    const supportedMajors = SUPPORTED_SCHEMA_VERSIONS.map((v) => Math.floor(v / 10000));
    if (!supportedMajors.includes(major)) {
      throw new MctxError('MCTX_UNSUPPORTED_FORMAT_VERSION', `unsupported schema version ${userVersion}`, {
        supported: SUPPORTED_SCHEMA_VERSIONS,
      });
    }
    const tables = new Set(
      (db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>).map(
        (r) => r.name
      )
    );
    for (const t of REQUIRED_TABLES) {
      if (!tables.has(t)) {
        throw new MctxError('MCTX_INVALID_ARTIFACT', `missing required table: ${t}`);
      }
    }
    // FTS5 usability check.
    db.prepare(`SELECT count(*) AS n FROM fts_chunks`).get();
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

/** Create a new artifact with the full v1 schema (or initialize in place). */
export function createArtifact(filePath: string, workspaceName: string): { db: MctxDb; meta: ArtifactMeta } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existed = fs.existsSync(filePath);
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma(`application_id = ${APPLICATION_ID}`);
  db.pragma(`user_version = ${SCHEMA_VERSION_1_0_0}`);
  db.exec(MCTX_DDL);

  const now = nowIso();
  const artifactId = randomArtifactId();
  const handleSecret = createHash('sha256').update(randomUUID() + randomUUID()).digest('hex');

  const meta: ArtifactMeta = {
    format_name: FORMAT_NAME,
    format_version: FORMAT_VERSION,
    minimum_reader_version: MINIMUM_READER_VERSION,
    application_id: APPLICATION_ID,
    artifact_id: artifactId,
    artifact_mode: 'workspace-index',
    workspace_id: `ws_${createHash('sha1').update(`makos:${workspaceName}`).digest('hex').slice(0, 24)}`,
    workspace_name: workspaceName,
    created_at: now,
    updated_at: now,
    compiler_name: COMPILER_NAME,
    compiler_version: COMPILER_VERSION,
    source_count: 0,
    revision_count: 0,
    unit_count: 0,
    chunk_count: 0,
    active_generation_id: null,
    feature_flags: { fts5: true, embeddings: false, graph_expansion: true, progressive_disclosure: true },
    privacy_profile: 'makos-local',
    schema_fingerprint: tableFingerprint(db),
    handle_secret: handleSecret,
    generation_sequence: 0,
  };

  const insertMeta = db.prepare(
    `INSERT INTO mctx_meta (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
  );
  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(meta)) {
      insertMeta.run(key, JSON.stringify(value));
    }
    insertMeta.run(
      'git',
      JSON.stringify({ note: 'MAKOS corpus sync — sources carry their own provenance' })
    );
    db.prepare(
      `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
    ).run(SCHEMA_VERSION_1_0_0, 'baseline-v1.0.0', now);
    db.prepare(
      `INSERT INTO audit_events (event_id, occurred_at, actor, action, subject, details_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`evt_${randomUUID().replace(/-/g, '')}`, now, 'makos:mctx', 'artifact_created', artifactId, '{}');
  });
  tx();
  void existed;
  return { db, meta };
}

/** Open-or-create + verify in one call (the common runtime path). */
export function ensureArtifact(filePath: string, workspaceName: string): { db: MctxDb; meta: ArtifactMeta } {
  if (fs.existsSync(filePath)) {
    const db = openArtifact(filePath, 'write');
    return { db, meta: readMeta(db) };
  }
  return createArtifact(filePath, workspaceName);
}

/** Stable fingerprint of the logical schema (table names + normalized DDL). */
export function tableFingerprint(db: MctxDb): string {
  const rows = db
    .prepare(
      `SELECT name, sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .all() as Array<{ name: string; sql: string | null }>;
  const h = createHash('sha256');
  for (const { name, sql } of rows) {
    h.update(Buffer.from(name, 'utf8'));
    h.update(Buffer.from('\x00', 'utf8'));
    h.update(Buffer.from(sql ?? '', 'utf8'));
    h.update(Buffer.from('\x00', 'utf8'));
  }
  return h.digest('hex');
}

export function readMeta(db: MctxDb): ArtifactMeta {
  const rows = db.prepare(`SELECT key, value_json FROM mctx_meta`).all() as Array<{
    key: string;
    value_json: string;
  }>;
  const meta: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      meta[row.key] = JSON.parse(row.value_json);
    } catch {
      meta[row.key] = row.value_json;
    }
  }
  return meta as unknown as ArtifactMeta;
}

export function writeMeta(db: MctxDb, patch: Record<string, unknown>): void {
  const upsert = db.prepare(
    `INSERT INTO mctx_meta (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
  );
  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(patch)) upsert.run(key, JSON.stringify(value));
  });
  tx();
}

export function appendAuditEvent(
  db: MctxDb,
  action: string,
  subject: string | null,
  details: Record<string, unknown> = {}
): void {
  db.prepare(
    `INSERT INTO audit_events (event_id, occurred_at, actor, action, subject, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`evt_${randomUUID().replace(/-/g, '')}`, nowIso(), 'makos:mctx', action, subject, JSON.stringify(details));
}

/** The active committed generation (readers pin this). */
export function activeGeneration(db: MctxDb): { generationId: string; sourceCount: number; unitCount: number; chunkCount: number; committedAt: string } | null {
  const meta = readMeta(db);
  const gid = meta.active_generation_id as string | null;
  if (!gid) return null;
  const row = db
    .prepare(
      `SELECT generation_id, source_count, unit_count, chunk_count, committed_at
       FROM index_generations WHERE generation_id = ? AND status = 'active'`
    )
    .get(gid) as
    | { generation_id: string; source_count: number; unit_count: number; chunk_count: number; committed_at: string }
    | undefined;
  if (!row) return null;
  return {
    generationId: row.generation_id,
    sourceCount: row.source_count,
    unitCount: row.unit_count,
    chunkCount: row.chunk_count,
    committedAt: row.committed_at,
  };
}
