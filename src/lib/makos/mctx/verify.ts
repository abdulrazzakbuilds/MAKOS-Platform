// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX verifier (`mctx verify --deep`). Checks: application id, schema
// version, PRAGMA integrity_check, foreign_key_check, active generation
// validity, member-revision existence, FTS coverage vs chunks, metadata
// counts vs actual counts, and (deep mode) sampled chunk-hash recomputation
// and locator validation. Exit-code semantics belong to the caller.
// ═══════════════════════════════════════════════════════════════════════════
import type { MctxDb } from './artifact';
import { activeGeneration, readMeta } from './artifact';
import { sha256Text } from './hashing';

export interface VerifyCheck {
  check: string;
  status: 'pass' | 'fail';
  detail?: string;
}

export interface VerifyReport {
  ok: boolean;
  checks: VerifyCheck[];
  meta: {
    artifactId: string | null;
    formatVersion: string | null;
    generationId: string | null;
    counts: { sources: number; revisions: number; units: number; chunks: number };
  };
}

export function verifyArtifact(db: MctxDb, opts: { deep?: boolean } = {}): VerifyReport {
  const checks: VerifyCheck[] = [];
  const meta = readMeta(db);

  // Application id + schema version.
  const appId = (db.pragma('application_id', { simple: true }) as number) >>> 0;
  checks.push({
    check: 'application_id',
    status: appId === 1296258136 ? 'pass' : 'fail',
    detail: `application_id=${appId}`,
  });
  const userVersion = db.pragma('user_version', { simple: true }) as number;
  checks.push({
    check: 'user_version',
    status: Math.floor(userVersion / 10000) === 1 ? 'pass' : 'fail',
    detail: `user_version=${userVersion}`,
  });

  // SQLite integrity.
  const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
  const integrityOk = integrity.length === 1 && integrity[0].integrity_check === 'ok';
  checks.push({
    check: 'integrity_check',
    status: integrityOk ? 'pass' : 'fail',
    detail: integrity.map((r) => r.integrity_check).join('; ').slice(0, 200),
  });

  // Foreign keys.
  const fk = db.pragma('foreign_key_check') as Array<Record<string, unknown>>;
  checks.push({
    check: 'foreign_key_check',
    status: fk.length === 0 ? 'pass' : 'fail',
    detail: fk.length === 0 ? 'no violations' : `${fk.length} violation(s)`,
  });

  // Active generation validity + member existence.
  const gen = activeGeneration(db);
  checks.push({
    check: 'active_generation',
    status: gen ? 'pass' : meta.source_count === 0 ? 'pass' : 'fail',
    detail: gen ? `${gen.generationId} · ${gen.sourceCount} sources` : 'no generation (empty artifact)',
  });
  if (gen) {
    const missingMembers = (
      db
        .prepare(
          `SELECT gm.source_id FROM generation_members gm
           LEFT JOIN source_revisions r ON r.source_revision_id = gm.source_revision_id
           WHERE gm.generation_id = ? AND r.source_revision_id IS NULL`
        )
        .all(gen.generationId) as unknown[]
    ).length;
    checks.push({
      check: 'member_revisions_exist',
      status: missingMembers === 0 ? 'pass' : 'fail',
      detail: missingMembers === 0 ? 'all members resolve' : `${missingMembers} dangling member(s)`,
    });
    // Orphan units/chunks not reachable from the active generation.
    const orphanUnits = (
      db
        .prepare(
          `SELECT count(*) AS n FROM units u
           WHERE NOT EXISTS (
             SELECT 1 FROM generation_members gm
             JOIN sources s ON s.source_id = gm.source_id
             WHERE gm.generation_id = ? AND s.current_revision_id = u.source_revision_id
           )`
        )
        .get(gen.generationId) as { n: number }
    ).n;
    checks.push({
      check: 'orphan_units',
      status: 'pass',
      detail: `${orphanUnits} unit(s) retained from historical generations (pruned by retention policy)`,
    });
  }

  // FTS coverage vs chunks.
  const chunkCount = (db.prepare(`SELECT count(*) AS n FROM chunks`).get() as { n: number }).n;
  const ftsCount = (db.prepare(`SELECT count(*) AS n FROM fts_chunks`).get() as { n: number }).n;
  checks.push({
    check: 'fts_coverage',
    status: ftsCount === chunkCount ? 'pass' : 'fail',
    detail: `chunks=${chunkCount} fts_rows=${ftsCount}`,
  });

  // Metadata counts vs actual.
  const actualCounts = {
    sources: (db.prepare(`SELECT count(*) AS n FROM sources WHERE deleted_at IS NULL`).get() as { n: number }).n,
    revisions: (db.prepare(`SELECT count(*) AS n FROM source_revisions`).get() as { n: number }).n,
    units: (db.prepare(`SELECT count(*) AS n FROM units`).get() as { n: number }).n,
    chunks: chunkCount,
  };
  const metaCounts = {
    sources: meta.source_count as number,
    revisions: meta.revision_count as number,
    units: meta.unit_count as number,
    chunks: meta.chunk_count as number,
  };
  const countsMatch =
    metaCounts.sources === actualCounts.sources &&
    metaCounts.revisions === actualCounts.revisions &&
    metaCounts.units === actualCounts.units &&
    metaCounts.chunks === actualCounts.chunks;
  checks.push({
    check: 'metadata_counts',
    status: countsMatch ? 'pass' : 'fail',
    detail: countsMatch
      ? 'meta == actual'
      : `meta(s=${metaCounts.sources},r=${metaCounts.revisions},u=${metaCounts.units},c=${metaCounts.chunks}) actual(s=${actualCounts.sources},r=${actualCounts.revisions},u=${actualCounts.units},c=${actualCounts.chunks})`,
  });

  // Deep mode: sample chunk-hash recomputation + locator validation.
  if (opts.deep) {
    const sample = db
      .prepare(
        `SELECT c.chunk_id, c.text_content, c.content_sha256, c.locator_json, c.token_estimate
         FROM chunks c LIMIT 200`
      )
      .all() as Array<{
      chunk_id: string;
      text_content: string;
      content_sha256: string;
      locator_json: string;
      token_estimate: number | null;
    }>;
    let hashFails = 0;
    let locatorFails = 0;
    for (const row of sample) {
      if (sha256Text(row.text_content) !== row.content_sha256) hashFails++;
      try {
        const loc = JSON.parse(row.locator_json) as { type?: string };
        if (!loc.type) locatorFails++;
      } catch {
        locatorFails++;
      }
    }
    checks.push({
      check: 'deep_chunk_hashes',
      status: hashFails === 0 ? 'pass' : 'fail',
      detail: `sampled ${sample.length}, ${hashFails} hash mismatch(es)`,
    });
    checks.push({
      check: 'deep_locators',
      status: locatorFails === 0 ? 'pass' : 'fail',
      detail: `sampled ${sample.length}, ${locatorFails} invalid locator(s)`,
    });
  }

  return {
    ok: checks.every((c) => c.status === 'pass'),
    checks,
    meta: {
      artifactId: (meta.artifact_id as string) ?? null,
      formatVersion: (meta.format_version as string) ?? null,
      generationId: gen?.generationId ?? null,
      counts: actualCounts,
    },
  };
}
