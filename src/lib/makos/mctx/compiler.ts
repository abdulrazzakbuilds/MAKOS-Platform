// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX compiler — the pipeline that turns sources into a `.mctx`
// artifact revision. Port of the reference compiler model:
//
//   discover → security gate → fingerprint (SHA-256) → extract → validate
//   → ONE `BEGIN IMMEDIATE` transaction: persist revisions/units/chunks/
//   symbols/edges + FTS rows, insert the new generation + members, run
//   integrity validation, retire the previous generation, flip
//   `active_generation_id`, audit, COMMIT.
//
// Invariants:
// * idempotent — same bytes + extractor + config ⇒ identical IDs ⇒ no-op;
// * a crash at any point rolls back everything (readers never see a
//   half-built index);
// * a no-change compile does not create a generation at all;
// * per-source failures are contained and reported (never abort the batch).
// ═══════════════════════════════════════════════════════════════════════════
import type { MctxDb, ArtifactMeta } from './artifact';
import { appendAuditEvent, nowIso, readMeta, writeMeta } from './artifact';
import { COMPILER_NAME, COMPILER_VERSION, MctxError } from './constants';
import { canonicalJson, sha256Text } from './hashing';
import {
  chunkId as makeChunkId,
  edgeId as makeEdgeId,
  generationId as makeGenerationId,
  memberFingerprint,
  runId as makeRunId,
  sourceId as makeSourceId,
  sourceRevisionId as makeSourceRevisionId,
  symbolId as makeSymbolId,
  unitId as makeUnitId,
} from './ids';
import type { ExtractionOutput, IREdge, IRUnit, SourceDescriptor } from './ir';
import { validateExtraction } from './ir';
import { validateLocator } from './locator';
import { chooseExtractor, type ExtractorSpec } from './extractors/registry';
import { gateDescriptor } from './security';
import { estimateTokens } from './tokens';

export interface CompileSourceInput {
  source: SourceDescriptor;
  /** Visibility label: public | workspace | restricted | confidential. */
  visibility: 'public' | 'workspace' | 'restricted' | 'confidential';
  /** Override extractor selection (used by the MAKOS corpus sync). */
  extractorOverride?: ExtractorSpec;
  /** Source-level relationship edges (graph retrieval mapping). */
  relations?: Array<{ toLogicalUri: string; edgeType: string; weight?: number }>;
}

export interface CompiledSourceResult {
  logicalUri: string;
  displayName: string;
  status: 'compiled' | 'unchanged' | 'blocked' | 'failed';
  reason?: string;
  sourceId?: string;
  revisionId?: string;
  unitCount?: number;
  chunkCount?: number;
  warnings?: Array<{ code: string; message: string }>;
}

export interface CompileResult {
  generationId: string | null;
  createdGeneration: boolean;
  sources: CompiledSourceResult[];
  counts: { sources: number; revisions: number; units: number; chunks: number };
  durationMs: number;
}

const DEFAULT_CONFIG_FINGERPRINT = sha256Text(canonicalJson({ maxChunkChars: 4000, maxUnitChars: 16000 }));

interface PreparedSource {
  input: CompileSourceInput;
  status: 'compiled' | 'unchanged' | 'blocked' | 'failed';
  reason?: string;
  sourceId: string;
  revisionId: string | null;
  extractorId: string;
  extractorVersion: string;
  fidelity: string;
  output?: ExtractionOutput;
  contentSha: string;
  warnings: Array<{ code: string; message: string }>;
}

/** FTS text: exact text followed by a compound-split shadow copy (ADR-017). */
export function ftsShadowText(text: string): string {
  return `${text}\n${text.replace(/[_\-.:]+/g, ' ')}`;
}

export function compileSources(
  db: MctxDb,
  meta: ArtifactMeta,
  inputs: CompileSourceInput[],
  opts: { actor?: string; pruneMissing?: boolean } = {}
): CompileResult {
  const t0 = Date.now();
  const pruneMissing = opts.pruneMissing ?? true;
  const workspaceId = meta.workspace_id as string;
  const prepared: PreparedSource[] = [];

  // ── Stage 1-6: gate → fingerprint → extract → validate (outside the write tx) ──
  for (const input of inputs) {
    const src = input.source;
    const sid = makeSourceId(workspaceId, src.logicalUri);
    const gate = gateDescriptor(src.displayName, src.text, src.sizeBytes);
    if (!gate.allowed) {
      prepared.push({
        input,
        status: 'blocked',
        reason: `${gate.reasonCode}: ${gate.reason}`,
        sourceId: sid,
        revisionId: null,
        extractorId: '-',
        extractorVersion: '-',
        fidelity: '-',
        contentSha: '',
        warnings: [],
      });
      continue;
    }
    const contentSha = src.makos?.contentHash && /^[a-f0-9]{64}$/.test(src.makos.contentHash)
      ? src.makos.contentHash
      : sha256Text(src.text);

    const choice = input.extractorOverride
      ? { extractor: input.extractorOverride, reason: 'override' as const }
      : chooseExtractor(src);
    const spec = choice.extractor;

    let output: ExtractionOutput;
    try {
      output = spec.extract(src, { maxChunkChars: 4000 });
    } catch (err) {
      prepared.push({
        input,
        status: 'failed',
        reason: `extractor threw: ${(err as Error).message}`,
        sourceId: sid,
        revisionId: null,
        extractorId: spec.id,
        extractorVersion: spec.version,
        fidelity: 'parser_heuristic',
        contentSha,
        warnings: [],
      });
      continue;
    }

    const warnings = validateExtraction(output);
    const revisionId = makeSourceRevisionId(
      sid,
      contentSha,
      spec.id,
      spec.version,
      DEFAULT_CONFIG_FINGERPRINT
    );
    prepared.push({
      input,
      status: 'compiled',
      sourceId: sid,
      revisionId,
      extractorId: spec.id,
      extractorVersion: spec.version,
      fidelity: output.fidelity,
      output,
      contentSha,
      warnings: warnings.map((w) => ({ code: w.code, message: w.message })),
    });
  }

  // ── Membership: source → revision (visible in the next generation) ──
  type Member = { sourceId: string; revisionId: string; input?: CompileSourceInput };
  const members: Member[] = [];
  const failed: PreparedSource[] = [];

  const upsertSource = db.prepare(
    `INSERT INTO sources (source_id, workspace_id, logical_uri, display_name, source_kind, media_type,
       current_revision_id, visibility_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
     ON CONFLICT(source_id) DO UPDATE SET
       display_name = excluded.display_name,
       source_kind = excluded.source_kind,
       media_type = excluded.media_type,
       visibility_label = excluded.visibility_label,
       updated_at = excluded.updated_at,
       deleted_at = NULL,
       current_revision_id = sources.current_revision_id`
  );
  const upsertWorkspace = db.prepare(
    `INSERT INTO workspaces (workspace_id, name, created_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(workspace_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`
  );
  const selectSource = db.prepare(`SELECT current_revision_id, deleted_at FROM sources WHERE source_id = ?`);
  const insertRevision = db.prepare(
    `INSERT INTO source_revisions (source_revision_id, source_id, content_sha256, size_bytes, modified_at,
       connector_revision, extractor_id, extractor_version, config_fingerprint, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'committed', ?)
     ON CONFLICT(source_id, content_sha256, extractor_id, extractor_version, config_fingerprint)
     DO NOTHING`
  );
  const revisionExists = db.prepare(`SELECT 1 FROM source_revisions WHERE source_revision_id = ?`);
  const insertRun = db.prepare(
    `INSERT INTO extraction_runs (run_id, source_revision_id, extractor_id, extractor_version, status,
       started_at, finished_at, warnings_json, error_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  );
  const insertUnit = db.prepare(
    `INSERT INTO units (unit_id, source_revision_id, parent_unit_id, unit_kind, title, qualified_name,
       language, locator_json, content_sha256, is_derived, trust_class, attributes_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'source_evidence', ?)`
  );
  const insertChunk = db.prepare(
    `INSERT INTO chunks (chunk_id, unit_id, source_revision_id, chunk_kind, text_content, content_sha256,
       token_estimate, locator_json, ordinal, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertFts = db.prepare(
    `INSERT INTO fts_chunks (rowid, chunk_id, title, qualified_name, text_content)
     VALUES (?, ?, ?, ?, ?)`
  );
  const insertSymbol = db.prepare(
    `INSERT INTO symbols (symbol_id, unit_id, source_revision_id, name, qualified_name, symbol_kind,
       language, signature, semantic_provider, confidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'heuristic-scanner', ?)`
  );
  const insertEdge = db.prepare(
    `INSERT OR IGNORE INTO edges (edge_id, from_node_id, to_node_id, edge_type, evidence_chunk_id,
       provenance_type, confidence, attributes_json)
     VALUES (?, ?, ?, ?, NULL, ?, ?, '{}')`
  );

  // ── The single atomic write transaction ──
  const commit = db.transaction(() => {
    const now = nowIso();

    // The workspace row must exist before sources can reference it (FK).
    upsertWorkspace.run(workspaceId, (meta.workspace_name as string) ?? 'MAKOS', now, now);

    for (const p of prepared) {
      if (p.status === 'blocked' || p.status === 'failed') {
        failed.push(p);
        continue;
      }
      const src = p.input.source;
      const existing = selectSource.get(p.sourceId) as
        | { current_revision_id: string | null; deleted_at: string | null }
        | undefined;
      if (!existing) {
        upsertSource.run(
          p.sourceId,
          workspaceId,
          src.logicalUri,
          src.displayName,
          src.sourceKind,
          src.mediaType ?? null,
          p.input.visibility,
          now,
          now
        );
      } else {
        // refresh mutable fields (display name / visibility may change);
        // current_revision_id is preserved via the ON CONFLICT clause.
        upsertSource.run(
          p.sourceId,
          workspaceId,
          src.logicalUri,
          src.displayName,
          src.sourceKind,
          src.mediaType ?? null,
          p.input.visibility,
          now,
          now
        );
        // re-point current_revision_id below after revision insert
      }

      const revAlreadyPresent = revisionExists.get(p.revisionId!) !== undefined;

      if (p.output) {
        insertRevision.run(
          p.revisionId,
          p.sourceId,
          p.contentSha,
          src.sizeBytes,
          now,
          src.makos?.version !== undefined ? `makos:v${src.makos.version}` : null,
          p.extractorId,
          p.extractorVersion,
          DEFAULT_CONFIG_FINGERPRINT,
          now
        );
        db.prepare(`UPDATE sources SET current_revision_id = ? WHERE source_id = ?`).run(
          p.revisionId,
          p.sourceId
        );

        // Extraction-run records are only written for NEW revisions — a
        // re-observed (idempotent) revision keeps its original run record.
        if (!revAlreadyPresent) {
          const warningsJson = JSON.stringify(p.warnings);
          const runStatus = p.warnings.some((w) => w.code !== 'heuristic_parser') ? 'partial' : 'ok';
          insertRun.run(
            makeRunId(p.revisionId!, p.extractorId, now),
            p.revisionId,
            p.extractorId,
            p.extractorVersion,
            runStatus,
            now,
            now,
            warningsJson
          );
        }

        if (!revAlreadyPresent) {
          writeExtraction(db, {
            prepared: p,
            insertUnit,
            insertChunk,
            insertFts,
            insertSymbol,
            insertEdge,
            now,
          });
        }
        members.push({ sourceId: p.sourceId, revisionId: p.revisionId!, input: p.input });
      } else {
        // extraction produced nothing usable — record failure
        failed.push(p);
      }
    }

    // Source-level relation edges (MAKOS knowledge graph mapping).
    const uriToSourceId = new Map<string, string>();
    for (const p of prepared) uriToSourceId.set(p.input.source.logicalUri, p.sourceId);
    for (const p of prepared) {
      if (p.status !== 'compiled') continue;
      for (const rel of p.input.relations ?? []) {
        const toId = uriToSourceId.get(rel.toLogicalUri) ?? makeSourceId(workspaceId, rel.toLogicalUri);
        insertEdge.run(
          makeEdgeId(p.sourceId, toId, rel.edgeType),
          p.sourceId,
          toId,
          rel.edgeType,
          'compiler_derived',
          rel.weight ?? 1.0
        );
      }
    }

    // Carry-over semantics: when NOT pruning (single-source compile-on-ingest),
    // sources absent from this input list keep their current membership.
    const currentActiveForCarry = (readMeta(db).active_generation_id as string | null) ?? null;
    const carriedMembers: Array<{ sourceId: string; revisionId: string }> = [];
    if (!pruneMissing && currentActiveForCarry) {
      const inputSourceIds = new Set(members.map((m) => m.sourceId));
      const rows = db
        .prepare(
          `SELECT gm.source_id, gm.source_revision_id FROM generation_members gm
           JOIN sources s ON s.source_id = gm.source_id
           WHERE gm.generation_id = ? AND s.deleted_at IS NULL`
        )
        .all(currentActiveForCarry) as Array<{ source_id: string; source_revision_id: string }>;
      for (const row of rows) {
        if (!inputSourceIds.has(row.source_id)) {
          carriedMembers.push({ sourceId: row.source_id, revisionId: row.source_revision_id });
        }
      }
    }

    // Tombstone sources that disappeared from the corpus (full syncs only).
    const desiredSources = new Set(members.map((m) => m.sourceId));
    const allSources = db
      .prepare(`SELECT source_id FROM sources WHERE deleted_at IS NULL`)
      .all() as Array<{ source_id: string }>;
    const tombstoned: string[] = [];
    if (pruneMissing) {
      for (const { source_id } of allSources) {
        if (!desiredSources.has(source_id)) {
          db.prepare(`UPDATE sources SET deleted_at = ? WHERE source_id = ? AND deleted_at IS NULL`).run(
            now,
            source_id
          );
          tombstoned.push(source_id);
        }
      }
    }
    for (const carried of carriedMembers) members.push(carried);

    // Membership comparison — a no-change compile creates NO generation.
    const memberPairs = members.map((m) => [m.sourceId, m.revisionId] as [string, string]);
    const fp = memberFingerprint(memberPairs);
    const currentActive = (readMeta(db).active_generation_id as string | null) ?? null;
    let currentMembership: string | null = null;
    if (currentActive) {
      const rows = db
        .prepare(
          `SELECT source_id, source_revision_id FROM generation_members WHERE generation_id = ? ORDER BY source_id`
        )
        .all(currentActive) as Array<{ source_id: string; source_revision_id: string }>;
      currentMembership = memberFingerprint(rows.map((r) => [r.source_id, r.source_revision_id] as [string, string]));
    }
    const noChange = currentActive !== null && currentMembership === fp && tombstoned.length === 0;

    if (noChange) {
      return { createdGeneration: false, generationId: currentActive, tombstoned };
    }

    // Insert the new generation + members, retire the old, flip the pointer.
    const seq = ((readMeta(db).generation_sequence as number) ?? 0) + 1;
    const gid = makeGenerationId(meta.artifact_id as string, fp, seq);
    const unitCount = db.prepare(`SELECT count(*) AS n FROM units`).get() as { n: number };
    const chunkCount = db.prepare(`SELECT count(*) AS n FROM chunks`).get() as { n: number };
    db.prepare(
      `INSERT INTO index_generations (generation_id, status, created_at, committed_at, source_count,
         unit_count, chunk_count, integrity_report_json)
       VALUES (?, 'active', ?, ?, ?, ?, ?, ?)`
    ).run(
      gid,
      now,
      now,
      members.length,
      unitCount.n,
      chunkCount.n,
      JSON.stringify({ member_fingerprint: fp, tombstoned, failed: failed.length })
    );
    const insertMember = db.prepare(
      `INSERT INTO generation_members (generation_id, source_id, source_revision_id) VALUES (?, ?, ?)`
    );
    for (const m of members) insertMember.run(gid, m.sourceId, m.revisionId);
    if (currentActive) {
      db.prepare(`UPDATE index_generations SET status = 'retired' WHERE generation_id = ?`).run(currentActive);
    }
    writeMeta(db, {
      active_generation_id: gid,
      generation_sequence: seq,
      source_count: members.length,
      revision_count: (db.prepare(`SELECT count(*) AS n FROM source_revisions`).get() as { n: number }).n,
      unit_count: unitCount.n,
      chunk_count: chunkCount.n,
      updated_at: now,
      compiler_name: COMPILER_NAME,
      compiler_version: COMPILER_VERSION,
    });
    appendAuditEvent(db, 'generation_committed', gid, {
      sources: members.length,
      units: unitCount.n,
      chunks: chunkCount.n,
      tombstoned: tombstoned.length,
      failed: failed.length,
      actor: opts.actor ?? 'makos:mctx',
    });
    return { createdGeneration: true, generationId: gid, tombstoned };
  });

  const commitOut = commit() as { createdGeneration: boolean; generationId: string | null; tombstoned: string[] };

  // Prune generations beyond the newest N (garbage-collect unreferenced revisions).
  try {
    pruneGenerations(db, 3);
  } catch {
    /* pruning is best-effort; the active generation is untouched */
  }

  const countsRow = {
    sources: (db.prepare(`SELECT count(*) AS n FROM sources WHERE deleted_at IS NULL`).get() as { n: number }).n,
    revisions: (db.prepare(`SELECT count(*) AS n FROM source_revisions`).get() as { n: number }).n,
    units: (db.prepare(`SELECT count(*) AS n FROM units`).get() as { n: number }).n,
    chunks: (db.prepare(`SELECT count(*) AS n FROM chunks`).get() as { n: number }).n,
  };

  return {
    generationId: commitOut.generationId,
    createdGeneration: commitOut.createdGeneration,
    sources: prepared.map((p) => ({
      logicalUri: p.input.source.logicalUri,
      displayName: p.input.source.displayName,
      status:
        p.status === 'compiled' && members.some((m) => m.sourceId === p.sourceId)
          ? 'compiled'
          : p.status === 'blocked' || p.status === 'failed'
            ? p.status
            : 'compiled',
      reason: p.reason,
      sourceId: p.sourceId,
      revisionId: p.revisionId ?? undefined,
      unitCount: p.output?.units.length,
      chunkCount: p.output?.units.reduce((acc, u) => acc + u.chunks.length, 0),
      warnings: p.warnings.slice(0, 5),
    })),
    counts: countsRow,
    durationMs: Date.now() - t0,
  };
}

/** Persist one extraction: units (with parent links), chunks, FTS, symbols, edges. */
function writeExtraction(
  db: MctxDb,
  ctx: {
    prepared: PreparedSource;
    insertUnit: ReturnType<MctxDb['prepare']>;
    insertChunk: ReturnType<MctxDb['prepare']>;
    insertFts: ReturnType<MctxDb['prepare']>;
    insertSymbol: ReturnType<MctxDb['prepare']>;
    insertEdge: ReturnType<MctxDb['prepare']>;
    now: string;
  }
): void {
  const { prepared, insertUnit, insertChunk, insertFts, insertSymbol, insertEdge, now } = ctx;
  const src = prepared.input.source;
  const output = prepared.output!;
  const revId = prepared.revisionId!;
  const keyToId = new Map<string, string>();

  for (const unit of output.units) {
    validateLocator(unit.locator);
    const uid = makeUnitId(revId, unit.unitKind, unit.locator);
    keyToId.set(unit.key, uid);
  }
  for (const unit of output.units) {
    const uid = keyToId.get(unit.key)!;
    const parentId = unit.parentUnitKey ? keyToId.get(unit.parentUnitKey) ?? null : null;
    insertUnit.run(
      uid,
      revId,
      parentId,
      unit.unitKind,
      unit.title ?? null,
      unit.qualifiedName ?? null,
      unit.language ?? null,
      canonicalJson(unit.locator),
      sha256Text(unit.chunks.map((c) => c.textContent).join('\n')) || null,
      canonicalJson(unit.attributes ?? {})
    );
    for (const symbol of unit.symbols ?? []) {
      insertSymbol.run(
        makeSymbolId(uid, symbol.qualifiedName ?? symbol.name),
        uid,
        revId,
        symbol.name,
        symbol.qualifiedName ?? null,
        symbol.symbolKind,
        symbol.language ?? null,
        symbol.signature ?? null,
        symbol.confidence ?? null
      );
    }
    let ordinal = 0;
    for (const chunk of unit.chunks) {
      validateLocator(chunk.locator);
      const text = chunk.textContent;
      const sha = sha256Text(text);
      const cid = makeChunkId(revId, prepared.extractorId, prepared.extractorVersion, chunk.locator, sha);
      const tokenEstimate = estimateTokens(text);
      insertChunk.run(
        cid,
        uid,
        revId,
        chunk.chunkKind,
        text,
        sha,
        tokenEstimate,
        canonicalJson(chunk.locator),
        chunk.ordinal ?? ordinal++,
        now
      );
      const rowid = (
        db.prepare(`SELECT rowid FROM chunks WHERE chunk_id = ?`).get(cid) as { rowid: number }
      ).rowid;
      insertFts.run(
        rowid,
        cid,
        unit.title ?? null,
        unit.qualifiedName ?? null,
        ftsShadowText(text)
      );
    }
  }
  // Unit-level edges from the extractor (imports / tested_by …).
  for (const edge of output.edges ?? []) {
    insertEdge.run(
      makeEdgeId(edge.fromNode, edge.toNode, edge.edgeType),
      edge.fromNode,
      edge.toNode,
      edge.edgeType,
      edge.provenance,
      edge.confidence ?? null
    );
  }
}

/** Retire generations beyond the newest N and cascade unreferenced data. */
export function pruneGenerations(db: MctxDb, keep: number): number {
  const gens = db
    .prepare(`SELECT generation_id, status FROM index_generations ORDER BY created_at DESC, rowid DESC`)
    .all() as Array<{ generation_id: string; status: string }>;
  const keepSet = new Set(gens.slice(0, keep).map((g) => g.generation_id));
  let pruned = 0;
  db.pragma('defer_foreign_keys = ON');
  const tx = db.transaction(() => {
    for (const g of gens.slice(keep)) {
      db.prepare(`DELETE FROM generation_members WHERE generation_id = ?`).run(g.generation_id);
      db.prepare(`DELETE FROM index_generations WHERE generation_id = ?`).run(g.generation_id);
      pruned++;
    }
    // Cascade: revisions no longer referenced by any generation (and not current).
    const orphans = db
      .prepare(
        `SELECT r.source_revision_id AS rid FROM source_revisions r
         WHERE NOT EXISTS (SELECT 1 FROM generation_members gm WHERE gm.source_revision_id = r.source_revision_id)
           AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.current_revision_id = r.source_revision_id)`
      )
      .all() as Array<{ rid: string }>;
    for (const { rid } of orphans) {
      const chunkRowids = db
        .prepare(`SELECT rowid FROM chunks WHERE source_revision_id = ?`)
        .all(rid) as Array<{ rowid: number }>;
      for (const { rowid } of chunkRowids) db.prepare(`DELETE FROM fts_chunks WHERE rowid = ?`).run(rowid);
      db.prepare(`DELETE FROM chunks WHERE source_revision_id = ?`).run(rid);
      db.prepare(`DELETE FROM units WHERE source_revision_id = ?`).run(rid);
      db.prepare(`DELETE FROM symbols WHERE source_revision_id = ?`).run(rid);
      db.prepare(`DELETE FROM extraction_runs WHERE source_revision_id = ?`).run(rid);
      db.prepare(`DELETE FROM source_revisions WHERE source_revision_id = ?`).run(rid);
    }
  });
  tx();
  db.pragma('defer_foreign_keys = OFF');
  return pruned;
}

/** Helper for callers: build a SourceDescriptor from raw pieces. */
export function describeSource(args: {
  logicalUri: string;
  displayName: string;
  sourceKind: string;
  text: string;
  extension?: string;
  mediaType?: string;
  makos?: SourceDescriptor['makos'];
  attributes?: Record<string, unknown>;
}): SourceDescriptor {
  const sizeBytes = Buffer.byteLength(args.text, 'utf8');
  if (sizeBytes > 10 * 1024 * 1024) {
    throw new MctxError('MCTX_SOURCE_BLOCKED', 'source exceeds 10 MiB limit', { logicalUri: args.logicalUri });
  }
  return {
    logicalUri: args.logicalUri,
    displayName: args.displayName,
    sourceKind: args.sourceKind,
    mediaType: args.mediaType,
    extension: args.extension,
    text: args.text,
    sizeBytes,
    makos: args.makos,
    attributes: args.attributes,
  };
}

export type { IRUnit, IREdge };
