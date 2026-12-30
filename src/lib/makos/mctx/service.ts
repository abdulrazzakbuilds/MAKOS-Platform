// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX service — the runtime entrypoint for the Context Intelligence
// core. Owns the artifact connection, feature flags and the high-level
// operations the API routes, MCP tools and ingest hooks call.
//
// Feature flags (architecture §25 — rollback is a flag change, never a data
// migration):
//   MCTX_ENABLED            (default on)  — shadow metrics + query surface
//   MCTX_COMPILE_ON_INGEST (default on)  — compile-on-ingest hook
//   MCTX_PORTABLE_EXPORT  (default on)  — .mctx download endpoint
// ═══════════════════════════════════════════════════════════════════════════
import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import { db as prisma } from '@/lib/db';
import { ensureArtifact, openArtifact, readMeta, type ArtifactMeta, type MctxDb } from './artifact';
import { syncMakosCorpus, compileSingleKnowledgeDoc, type CorpusSyncResult } from './makos-sync';
import { verifyArtifact, type VerifyReport } from './verify';
import {
  retrieveContext,
  expandContext,
  type ContextBundle,
  type RetrieveOptions,
  type VisibilityLabel,
} from './retrieval';
import { PROFILES, getProfile } from './profiles';
import { buildBundleFromEvidence } from './rag-bridge';
import type { EvidencePack } from '../venus/superrag';

const ARTIFACT_DIR = path.join(process.cwd(), 'storage', 'mctx');
const ARTIFACT_PATH = path.join(ARTIFACT_DIR, 'makos.mctx');
const WORKSPACE_NAME = 'MAKOS';

/* ── Feature flags ── */

export function mctxEnabled(): boolean {
  return (process.env.MCTX_ENABLED ?? 'true') !== 'false';
}
export function compileOnIngestEnabled(): boolean {
  return mctxEnabled() && (process.env.MCTX_COMPILE_ON_INGEST ?? 'true') !== 'false';
}
export function portableExportEnabled(): boolean {
  return (process.env.MCTX_PORTABLE_EXPORT ?? 'true') !== 'false';
}

/* ── Connection management ── */

let cached: { db: MctxDb; meta: ArtifactMeta; path: string } | null = null;

/** Open (or create) the MAKOS workspace artifact. Cached per process. */
export function getArtifact(force = false): { db: MctxDb; meta: ArtifactMeta; path: string } {
  if (cached && !force && cached.path === ARTIFACT_PATH) return cached;
  const { db, meta } = ensureArtifact(ARTIFACT_PATH, WORKSPACE_NAME);
  cached = { db, meta, path: ARTIFACT_PATH };
  return cached;
}

/** Read-only handle (reader verification algorithm; never migrates). */
export function openReadonly(): { db: MctxDb; meta: ArtifactMeta; path: string } {
  if (!fs.existsSync(ARTIFACT_PATH)) {
    const err = new Error('MCTX artifact not compiled yet');
    (err as Error & { code?: string }).code = 'MCTX_NOT_COMPILED';
    throw err;
  }
  const db = openArtifact(ARTIFACT_PATH, 'read');
  return { db, meta: readMeta(db), path: ARTIFACT_PATH };
}

export function closeArtifact(): void {
  if (cached) {
    try {
      cached.db.close();
    } catch {
      /* already closed */
    }
    cached = null;
  }
}

/* ── High-level operations ── */

export interface MctxStatus {
  enabled: boolean;
  compiled: boolean;
  artifactPath: string;
  format: {
    name: string;
    version: string;
    applicationId: number;
    mode: string;
    minimumReaderVersion: string;
  };
  artifactId: string | null;
  workspace: { id: string; name: string } | null;
  generation: { id: string; sources: number; units: number; chunks: number; committedAt: string } | null;
  counts: { sources: number; revisions: number; units: number; chunks: number; symbols: number; edges: number };
  compiler: { name: string; version: string };
  updatedAt: string | null;
  featureFlags: Record<string, boolean>;
}

export function mctxStatus(): MctxStatus {
  if (!mctxEnabled() || !fs.existsSync(ARTIFACT_PATH)) {
    return {
      enabled: mctxEnabled(),
      compiled: false,
      artifactPath: ARTIFACT_PATH,
      format: { name: 'MCTX', version: '1.0.0', applicationId: 1296258136, mode: 'workspace-index', minimumReaderVersion: '1.0.0' },
      artifactId: null,
      workspace: null,
      generation: null,
      counts: { sources: 0, revisions: 0, units: 0, chunks: 0, symbols: 0, edges: 0 },
      compiler: { name: '-', version: '-' },
      updatedAt: null,
      featureFlags: {
        MCTX_ENABLED: mctxEnabled(),
        MCTX_COMPILE_ON_INGEST: compileOnIngestEnabled(),
        MCTX_PORTABLE_EXPORT: portableExportEnabled(),
      },
    };
  }
  const { db } = getArtifact();
  const meta = readMeta(db);
  const counts = {
    sources: (db.prepare(`SELECT count(*) AS n FROM sources WHERE deleted_at IS NULL`).get() as { n: number }).n,
    revisions: (db.prepare(`SELECT count(*) AS n FROM source_revisions`).get() as { n: number }).n,
    units: (db.prepare(`SELECT count(*) AS n FROM units`).get() as { n: number }).n,
    chunks: (db.prepare(`SELECT count(*) AS n FROM chunks`).get() as { n: number }).n,
    symbols: (db.prepare(`SELECT count(*) AS n FROM symbols`).get() as { n: number }).n,
    edges: (db.prepare(`SELECT count(*) AS n FROM edges`).get() as { n: number }).n,
  };
  let generation: MctxStatus['generation'] = null;
  const gid = meta.active_generation_id as string | null;
  if (gid) {
    const row = db
      .prepare(`SELECT source_count, unit_count, chunk_count, committed_at FROM index_generations WHERE generation_id = ?`)
      .get(gid) as { source_count: number; unit_count: number; chunk_count: number; committed_at: string } | undefined;
    if (row) {
      generation = {
        id: gid,
        sources: row.source_count,
        units: row.unit_count,
        chunks: row.chunk_count,
        committedAt: row.committed_at,
      };
    }
  }
  return {
    enabled: true,
    compiled: true,
    artifactPath: ARTIFACT_PATH,
    format: {
      name: meta.format_name as string,
      version: meta.format_version as string,
      applicationId: meta.application_id as number,
      mode: meta.artifact_mode as string,
      minimumReaderVersion: meta.minimum_reader_version as string,
    },
    artifactId: meta.artifact_id as string,
    workspace: { id: meta.workspace_id as string, name: meta.workspace_name as string },
    generation,
    counts,
    compiler: { name: meta.compiler_name as string, version: meta.compiler_version as string },
    updatedAt: meta.updated_at as string,
    featureFlags: {
      MCTX_ENABLED: true,
      MCTX_COMPILE_ON_INGEST: compileOnIngestEnabled(),
      MCTX_PORTABLE_EXPORT: portableExportEnabled(),
    },
  };
}

/** Full corpus sync: existing Super RAG corpus → .mctx artifact. */
export async function compileWorkspace(
  opts: { limitKnowledgeDocs?: number; limitDocuments?: number } = {}
): Promise<CorpusSyncResult & { registryId: string }> {
  const { db, meta } = getArtifact(true);
  const result = await syncMakosCorpus(db, meta, opts);
  // Control-plane registry row (Prisma).
  const fresh = readMeta(db);
  const row = await upsertRegistry(fresh);
  return { ...result, registryId: row.id };
}

async function upsertRegistry(meta: ArtifactMeta): Promise<{ id: string }> {
  const existing = await prisma.mctxArtifact.findUnique({ where: { artifactId: meta.artifact_id as string } });
  const data = {
    path: ARTIFACT_PATH,
    workspaceName: meta.workspace_name as string,
    generationId: (meta.active_generation_id as string) ?? null,
    sourceCount: meta.source_count as number,
    unitCount: meta.unit_count as number,
    chunkCount: meta.chunk_count as number,
    formatVersion: meta.format_version as string,
    lastSyncedAt: new Date(),
  };
  if (existing) {
    const updated = await prisma.mctxArtifact.update({ where: { id: existing.id }, data });
    return { id: updated.id };
  }
  const created = await prisma.mctxArtifact.create({
    data: { artifactId: meta.artifact_id as string, ...data },
  });
  return { id: created.id };
}

/** Compile-on-ingest hook (fire-and-forget safe; never breaks ingestion). */
export async function onKnowledgeDocIngested(docId: string): Promise<void> {
  if (!compileOnIngestEnabled()) return;
  try {
    const { db, meta } = getArtifact(true);
    await compileSingleKnowledgeDoc(db, meta, docId);
  } catch {
    // Error containment: the ingestion pipeline must NEVER fail because of MCTX.
  }
}

export interface MctxQueryArgs {
  query: string;
  profileId?: string;
  taskType?: RetrieveOptions['taskType'];
  detailLevel?: RetrieveOptions['detailLevel'];
  tokenBudget?: number;
  audience?: 'operator' | 'agent';
  maxDependencyHops?: number;
}

export function queryContext(args: MctxQueryArgs): ContextBundle {
  const profile = args.profileId ? getProfile(args.profileId) : undefined;
  const visibility: VisibilityLabel[] | undefined =
    args.audience === 'agent'
      ? ['public', 'workspace']
      : args.audience === 'operator'
        ? ['public', 'workspace', 'restricted', 'confidential']
        : profile?.visibility;
  const { db } = getArtifact();
  return retrieveContext(db, {
    query: args.query,
    taskType: args.taskType ?? profile?.taskType,
    detailLevel: args.detailLevel ?? profile?.detailLevel,
    tokenBudget: args.tokenBudget ?? profile?.defaultBudget ?? 4000,
    visibility,
    maxDependencyHops: args.maxDependencyHops ?? profile?.maxDependencyHops,
  });
}

export function expandHandle(handle: string, opts: { additionalBudget?: number; audience?: 'operator' | 'agent' } = {}): ContextBundle {
  const { db } = getArtifact();
  return expandContext(db, handle, {
    additionalBudget: opts.additionalBudget,
    visibility:
      opts.audience === 'agent'
        ? ['public', 'workspace']
        : opts.audience === 'operator'
          ? ['public', 'workspace', 'restricted', 'confidential']
          : undefined,
  });
}

export function verifyWorkspaceArtifact(deep = false): VerifyReport {
  const { db } = getArtifact();
  return verifyArtifact(db, { deep });
}

/** Shadow-mode bundle from a REAL Super RAG evidence pack (§3.4: compute
 *  metrics without changing what Octopus X receives). */
export function shadowBundleFromEvidence(
  pack: EvidencePack,
  opts: { tokenBudget?: number; audience?: 'operator' | 'agent' } = {}
) {
  if (!mctxEnabled()) return null;
  try {
    const { db } = getArtifact();
    return buildBundleFromEvidence(db, pack, {
      tokenBudget: opts.tokenBudget ?? 4000,
      audience: opts.audience ?? 'operator',
    });
  } catch {
    return null; // error containment — shadow mode must never break the RAG answer
  }
}

export interface MctxSourceRow {
  sourceId: string;
  logicalUri: string;
  displayName: string;
  sourceKind: string;
  visibility: string;
  currentRevisionId: string | null;
  unitCount: number;
  chunkCount: number;
  updatedAt: string;
  makosDocId: string | null;
}

export function listSources(limit = 200): MctxSourceRow[] {
  if (!fs.existsSync(ARTIFACT_PATH)) return [];
  const { db } = getArtifact();
  const rows = db
    .prepare(
      `SELECT s.source_id, s.logical_uri, s.display_name, s.source_kind, s.visibility_label,
              s.current_revision_id, s.updated_at,
              (SELECT count(*) FROM units u WHERE u.source_revision_id = s.current_revision_id) AS unit_count,
              (SELECT count(*) FROM chunks c WHERE c.source_revision_id = s.current_revision_id) AS chunk_count,
              (SELECT json_extract(u2.attributes_json, '$.makos.docId') FROM units u2
               WHERE u2.source_revision_id = s.current_revision_id LIMIT 1) AS makos_doc_id
       FROM sources s
       WHERE s.deleted_at IS NULL
       ORDER BY s.updated_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
    source_id: string;
    logical_uri: string;
    display_name: string;
    source_kind: string;
    visibility_label: string;
    current_revision_id: string | null;
    unit_count: number;
    chunk_count: number;
    makos_doc_id: string | null;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    sourceId: r.source_id,
    logicalUri: r.logical_uri,
    displayName: r.display_name,
    sourceKind: r.source_kind,
    visibility: r.visibility_label,
    currentRevisionId: r.current_revision_id,
    unitCount: r.unit_count,
    chunkCount: r.chunk_count,
    makosDocId: r.makos_doc_id,
    updatedAt: r.updated_at,
  }));
}

export function artifactFilePath(): string {
  return ARTIFACT_PATH;
}

export function listProfiles() {
  return PROFILES.map((p) => ({
    profileId: p.profileId,
    version: p.version,
    description: p.description,
    taskType: p.taskType,
    detailLevel: p.detailLevel,
    defaultBudget: p.defaultBudget,
    maxDependencyHops: p.maxDependencyHops,
    requireExactSourceForEdit: p.requireExactSourceForEdit ?? false,
  }));
}

export { type ContextBundle, type VerifyReport };
export type { Database };
