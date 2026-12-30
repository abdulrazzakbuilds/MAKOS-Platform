// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — deterministic identity for sources, revisions, units, chunks.
//
// Exact port of the reference identity recipes (ids.py):
//   source_id          = v5("source", workspace + "\0" + logical_uri)
//   source_revision_id = v5("revision", sha256parts(source_id, content_sha,
//                              extractor_id, extractor_version, config_fp))
//   unit_id            = v5("unit", sha256parts(rev, unit_kind, canonical(locator)))
//   chunk_id           = v5("chunk", sha256parts(rev, extractor_id,
//                              extractor_version, canonical(locator), content_sha))
//   generation_id      = v5("generation", artifact_id + "\0" + member_fp + "\0" + seq)
//
// Determinism gives idempotent ingestion for free: compiling the same bytes
// with the same extractor and configuration twice yields identical IDs, so
// the second run is a no-op. UUIDv5 uses SHA-1 for *identity*, not security.
// Content integrity always uses SHA-256.
// ═══════════════════════════════════════════════════════════════════════════
import { createHash, randomUUID } from 'crypto';
import { MCTX_V1_NAMESPACE } from './constants';
import { canonicalJson, sha256HexDigestOfParts } from './hashing';

const NAMESPACE_BYTES = Buffer.from(MCTX_V1_NAMESPACE.replace(/-/g, ''), 'hex');

/** RFC 4122 name-based (SHA-1) UUID, lowercase hex WITHOUT dashes (uuid5().hex). */
function uuidV5Hex(name: string): string {
  const h = createHash('sha1').update(NAMESPACE_BYTES).update(Buffer.from(name, 'utf8')).digest();
  h[6] = (h[6] & 0x0f) | 0x50; // version 5
  h[8] = (h[8] & 0x3f) | 0x80; // RFC 4122 variant
  return h.subarray(0, 16).toString('hex');
}

const PREFIXES: Record<string, string> = {
  source: 'src',
  revision: 'rev',
  unit: 'unit',
  chunk: 'chk',
  generation: 'gen',
  derivation: 'der',
  symbol: 'sym',
  edge: 'edge',
  fact: 'fact',
  run: 'run',
  workspace: 'ws',
  artifact: 'mctx',
  context: 'ctx',
  blob: 'blob',
};

function v5(kind: string, key: string): string {
  const raw = uuidV5Hex(`${kind}:${key}`);
  return `${PREFIXES[kind]}_${raw}`;
}

/** Deterministic workspace identity from its logical name. */
export function workspaceId(name: string): string {
  return v5('workspace', name);
}

/** Stable identity of a logical source path/object within a workspace. */
export function sourceId(workspaceId: string, logicalUri: string): string {
  return v5('source', `${workspaceId}\x00${logicalUri}`);
}

/** Immutable identity of one observed version of a source. */
export function sourceRevisionId(
  sourceId: string,
  contentSha256: string,
  extractorId: string,
  extractorVersion: string,
  configFingerprint: string
): string {
  return v5(
    'revision',
    sha256HexDigestOfParts(sourceId, contentSha256, extractorId, extractorVersion, configFingerprint)
  );
}

/** Identity of a semantic unit within one source revision. */
export function unitId(sourceRevisionId: string, unitKind: string, locator: unknown): string {
  return v5('unit', sha256HexDigestOfParts(sourceRevisionId, unitKind, canonicalJson(locator)));
}

/** Identity of a retrievable evidence chunk within one revision. */
export function chunkId(
  sourceRevisionId: string,
  extractorId: string,
  extractorVersion: string,
  locator: unknown,
  contentSha256: string
): string {
  return v5(
    'chunk',
    sha256HexDigestOfParts(
      sourceRevisionId,
      extractorId,
      extractorVersion,
      canonicalJson(locator),
      contentSha256
    )
  );
}

/** Identity of an index generation (member fingerprint + sequence). */
export function generationId(artifactId: string, memberFingerprint: string, sequence: number): string {
  return v5('generation', `${artifactId}\x00${memberFingerprint}\x00${sequence}`);
}

export function symbolId(unitId: string, qualifiedName: string): string {
  return v5('symbol', sha256HexDigestOfParts(unitId, qualifiedName));
}

export function edgeId(fromNode: string, toNode: string, edgeType: string): string {
  return v5('edge', sha256HexDigestOfParts(fromNode, toNode, edgeType));
}

export function factId(subject: string, predicate: string, evidenceChunkId: string): string {
  return v5('fact', sha256HexDigestOfParts(subject, predicate, evidenceChunkId));
}

export function derivationId(algorithmId: string, inputHashSetFingerprint: string): string {
  return v5('derivation', sha256HexDigestOfParts(algorithmId, inputHashSetFingerprint));
}

export function runId(sourceRevisionId: string, extractorId: string, startedAt: string): string {
  return v5('run', sha256HexDigestOfParts(sourceRevisionId, extractorId, startedAt));
}

/** Random (non-deterministic) artifact identity — artifacts are unique objects. */
export function randomArtifactId(): string {
  return `mctx_${randomUUID().replace(/-/g, '')}`;
}

export function randomContextId(): string {
  return `ctx_${randomUUID().replace(/-/g, '')}`;
}

/** Fingerprint over the sorted (source_id, revision_id) membership set. */
export function memberFingerprint(members: Array<[string, string]>): string {
  const sorted = [...members].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  const h = createHash('sha256');
  for (const [src, rev] of sorted) {
    h.update(Buffer.from(src, 'utf8'));
    h.update(Buffer.from('\x00', 'utf8'));
    h.update(Buffer.from(rev, 'utf8'));
    h.update(Buffer.from('\x00', 'utf8'));
  }
  return h.digest('hex');
}
