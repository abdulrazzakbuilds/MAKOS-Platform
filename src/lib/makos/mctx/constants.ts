// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — format constants and the normative `.mctx` v1 DDL.
//
// Byte-compatible TypeScript port of the community reference compiler
// (github.com/abdulrazzakbuilds/MAKOS · src/mctx/schema.py, v0.1.1).
// A `.mctx` file is a standard SQLite database identified at the binary
// header level: application_id 1296258136 (ASCII 'MCTX'), user_version
// 10000 (schema 1.0.0 = major*10000 + minor*100 + patch), WAL journal.
// ═══════════════════════════════════════════════════════════════════════════

export const APPLICATION_ID = 1296258136; // ASCII 'MCTX' == 0x4D435458
export const FORMAT_NAME = 'MCTX';
export const FORMAT_VERSION = '1.0.0';
export const MINIMUM_READER_VERSION = '1.0.0';

export const SCHEMA_VERSION_1_0_0 = 10000;
export const SUPPORTED_SCHEMA_VERSIONS: readonly number[] = [SCHEMA_VERSION_1_0_0];

export const MCTX_V1_NAMESPACE = '8f14e45f-ceea-4b6b-9a1b-2b0a6a5d3f11';

export const COMPILER_NAME = 'makos-mctx-engine';
export const COMPILER_VERSION = '1.0.0';

export function encodeUserVersion(major: number, minor: number, patch: number): number {
  return major * 10000 + minor * 100 + patch;
}

export function decodeUserVersion(value: number): [number, number, number] {
  return [Math.floor(value / 10000), Math.floor(value / 100) % 100, value % 100];
}

/** The normative `.mctx` v1 schema — an exact port of the reference DDL. */
export const MCTX_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mctx_meta (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id   TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  source_id           TEXT PRIMARY KEY,
  workspace_id        TEXT NOT NULL REFERENCES workspaces(workspace_id),
  logical_uri         TEXT NOT NULL,
  display_name        TEXT NOT NULL,
  source_kind         TEXT NOT NULL,
  media_type          TEXT,
  current_revision_id TEXT,
  visibility_label    TEXT NOT NULL DEFAULT 'workspace'
      CHECK (visibility_label IN ('public','workspace','restricted','confidential')),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT,
  UNIQUE (workspace_id, logical_uri)
);

CREATE TABLE IF NOT EXISTS source_revisions (
  source_revision_id TEXT PRIMARY KEY,
  source_id          TEXT NOT NULL REFERENCES sources(source_id),
  content_sha256     TEXT NOT NULL CHECK (length(content_sha256) = 64),
  size_bytes         INTEGER NOT NULL CHECK (size_bytes >= 0),
  modified_at        TEXT,
  connector_revision TEXT,
  extractor_id       TEXT NOT NULL,
  extractor_version  TEXT NOT NULL,
  config_fingerprint TEXT NOT NULL,
  status             TEXT NOT NULL
      CHECK (status IN ('committed','staged','failed')),
  created_at         TEXT NOT NULL,
  UNIQUE (source_id, content_sha256, extractor_id, extractor_version, config_fingerprint)
);

CREATE TABLE IF NOT EXISTS source_blobs (
  blob_id            TEXT PRIMARY KEY,
  source_revision_id TEXT NOT NULL REFERENCES source_revisions(source_revision_id),
  sha256             TEXT NOT NULL,
  media_type         TEXT,
  compression        TEXT NOT NULL DEFAULT 'none' CHECK (compression IN ('none','zlib')),
  bytes              BLOB NOT NULL,
  UNIQUE (source_revision_id, sha256)
);

CREATE TABLE IF NOT EXISTS extraction_runs (
  run_id             TEXT PRIMARY KEY,
  source_revision_id TEXT NOT NULL REFERENCES source_revisions(source_revision_id),
  extractor_id       TEXT NOT NULL,
  extractor_version  TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('ok','partial','failed')),
  started_at         TEXT NOT NULL,
  finished_at        TEXT,
  warnings_json      TEXT NOT NULL DEFAULT '[]',
  error_json         TEXT
);

CREATE TABLE IF NOT EXISTS units (
  unit_id            TEXT PRIMARY KEY,
  source_revision_id TEXT NOT NULL REFERENCES source_revisions(source_revision_id),
  parent_unit_id     TEXT REFERENCES units(unit_id),
  unit_kind          TEXT NOT NULL,
  title              TEXT,
  qualified_name     TEXT,
  language           TEXT,
  locator_json       TEXT NOT NULL,
  content_sha256     TEXT,
  is_derived         INTEGER NOT NULL DEFAULT 0 CHECK (is_derived IN (0,1)),
  trust_class        TEXT NOT NULL DEFAULT 'source_evidence'
      CHECK (trust_class IN ('source_evidence','derived','inferred')),
  attributes_json    TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_units_revision ON units(source_revision_id);
CREATE INDEX IF NOT EXISTS idx_units_parent   ON units(parent_unit_id);

CREATE TABLE IF NOT EXISTS chunks (
  chunk_id           TEXT PRIMARY KEY,
  unit_id            TEXT NOT NULL REFERENCES units(unit_id),
  source_revision_id TEXT NOT NULL REFERENCES source_revisions(source_revision_id),
  chunk_kind         TEXT NOT NULL,
  text_content       TEXT NOT NULL,
  content_sha256     TEXT NOT NULL CHECK (length(content_sha256) = 64),
  token_estimate     INTEGER,
  locator_json       TEXT NOT NULL,
  ordinal            INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunks_revision ON chunks(source_revision_id);
CREATE INDEX IF NOT EXISTS idx_chunks_unit      ON chunks(unit_id);

CREATE TABLE IF NOT EXISTS symbols (
  symbol_id          TEXT PRIMARY KEY,
  unit_id            TEXT NOT NULL REFERENCES units(unit_id),
  source_revision_id TEXT NOT NULL REFERENCES source_revisions(source_revision_id),
  name               TEXT NOT NULL,
  qualified_name     TEXT,
  symbol_kind        TEXT NOT NULL,
  language           TEXT,
  signature          TEXT,
  semantic_provider  TEXT,
  confidence         REAL
);
CREATE INDEX IF NOT EXISTS idx_symbols_name      ON symbols(name);
CREATE INDEX IF NOT EXISTS idx_symbols_qualified ON symbols(qualified_name);

CREATE TABLE IF NOT EXISTS entities (
  entity_id     TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  entity_kind   TEXT,
  description   TEXT,
  attributes_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS entity_links (
  entity_id  TEXT NOT NULL REFERENCES entities(entity_id),
  chunk_id   TEXT NOT NULL REFERENCES chunks(chunk_id),
  PRIMARY KEY (entity_id, chunk_id)
);

CREATE TABLE IF NOT EXISTS facts (
  fact_id            TEXT PRIMARY KEY,
  subject            TEXT NOT NULL,
  predicate          TEXT NOT NULL,
  value_json         TEXT NOT NULL,
  value_type         TEXT NOT NULL,
  evidence_chunk_id  TEXT NOT NULL REFERENCES chunks(chunk_id),
  confidence         REAL,
  is_derived         INTEGER NOT NULL DEFAULT 0 CHECK (is_derived IN (0,1))
);
CREATE INDEX IF NOT EXISTS idx_facts_subject ON facts(subject);

CREATE TABLE IF NOT EXISTS edges (
  edge_id            TEXT PRIMARY KEY,
  from_node_id       TEXT NOT NULL,
  to_node_id         TEXT NOT NULL,
  edge_type          TEXT NOT NULL,
  evidence_chunk_id  TEXT REFERENCES chunks(chunk_id),
  provenance_type    TEXT NOT NULL CHECK (provenance_type IN
      ('structural','parser_derived','parser_heuristic','compiler_derived','model_derived')),
  confidence         REAL,
  attributes_json    TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_edges_from_type ON edges(from_node_id, edge_type);
CREATE INDEX IF NOT EXISTS idx_edges_to_type   ON edges(to_node_id, edge_type);

CREATE TABLE IF NOT EXISTS derivations (
  derivation_id          TEXT PRIMARY KEY,
  output_unit_id         TEXT REFERENCES units(unit_id),
  derivation_type        TEXT NOT NULL,
  algorithm_id           TEXT NOT NULL,
  algorithm_version      TEXT NOT NULL,
  model_id               TEXT,
  prompt_version         TEXT,
  input_revision_set_json TEXT NOT NULL,
  input_hash_set_json    TEXT NOT NULL,
  status                 TEXT NOT NULL CHECK (status IN ('valid','stale','invalid')),
  created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS summaries (
  summary_id     TEXT PRIMARY KEY,
  scope_kind     TEXT NOT NULL,
  scope_id       TEXT NOT NULL,
  level          TEXT NOT NULL CHECK (level IN ('L0','L1','L2','L3')),
  text_content   TEXT NOT NULL,
  derivation_id  TEXT NOT NULL REFERENCES derivations(derivation_id),
  content_sha256 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS embeddings (
  embedding_id  TEXT PRIMARY KEY,
  target_kind   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  model_id      TEXT NOT NULL,
  dimensions    INTEGER NOT NULL,
  encoding      TEXT NOT NULL,
  vector_bytes  BLOB NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE (target_kind, target_id, content_sha256, model_id)
);

CREATE TABLE IF NOT EXISTS profiles (
  profile_id   TEXT NOT NULL,
  version      INTEGER NOT NULL,
  name         TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (profile_id, version)
);

CREATE TABLE IF NOT EXISTS index_generations (
  generation_id        TEXT PRIMARY KEY,
  status               TEXT NOT NULL CHECK (status IN
      ('staging','active','retired','abandoned')),
  created_at           TEXT NOT NULL,
  committed_at         TEXT,
  source_count         INTEGER NOT NULL DEFAULT 0,
  unit_count           INTEGER NOT NULL DEFAULT 0,
  chunk_count          INTEGER NOT NULL DEFAULT 0,
  integrity_report_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_generations_status ON index_generations(status);

CREATE TABLE IF NOT EXISTS generation_members (
  generation_id      TEXT NOT NULL REFERENCES index_generations(generation_id),
  source_id          TEXT NOT NULL REFERENCES sources(source_id),
  source_revision_id TEXT NOT NULL REFERENCES source_revisions(source_revision_id),
  PRIMARY KEY (generation_id, source_id)
);
CREATE INDEX IF NOT EXISTS idx_gen_members_revision ON generation_members(source_revision_id);

CREATE TABLE IF NOT EXISTS audit_events (
  event_id     TEXT PRIMARY KEY,
  occurred_at  TEXT NOT NULL,
  actor        TEXT NOT NULL,
  action       TEXT NOT NULL,
  subject      TEXT,
  details_json TEXT NOT NULL DEFAULT '{}'
);

CREATE VIRTUAL TABLE IF NOT EXISTS fts_chunks USING fts5(
  chunk_id UNINDEXED,
  title,
  qualified_name,
  text_content,
  tokenize = 'unicode61'
);
`;

export const REQUIRED_TABLES: readonly string[] = [
  'mctx_meta',
  'workspaces',
  'sources',
  'source_revisions',
  'source_blobs',
  'extraction_runs',
  'units',
  'chunks',
  'symbols',
  'entities',
  'entity_links',
  'facts',
  'edges',
  'derivations',
  'summaries',
  'embeddings',
  'profiles',
  'index_generations',
  'generation_members',
  'audit_events',
  'schema_migrations',
  'fts_chunks',
];

/** Structured error codes (machine-readable contract, API_SPEC). */
export type MctxErrorCode =
  | 'MCTX_INVALID_ARTIFACT'
  | 'MCTX_UNSUPPORTED_FORMAT_VERSION'
  | 'MCTX_BUDGET_INSUFFICIENT'
  | 'MCTX_STALE_HANDLE'
  | 'MCTX_INVALID_HANDLE'
  | 'MCTX_SOURCE_BLOCKED'
  | 'MCTX_EXTRACTOR_FAILED'
  | 'MCTX_NOT_FOUND'
  | 'MCTX_PERMISSION_DENIED';

export class MctxError extends Error {
  constructor(
    public readonly code: MctxErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'MctxError';
  }
}
