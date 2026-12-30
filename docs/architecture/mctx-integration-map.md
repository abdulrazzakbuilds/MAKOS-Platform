# MCTX Integration Map - Current System (Phase 0 Audit)

**Date:** 2026-12-29 · **Version:** MAKOS v0.12.0 target · **Spec:** `upload/MAKOS_SuperRAG_MCTX_Integrated_Architecture_v1.md`
**Community reference implementations (audited, deployed):**
- `github.com/abdulrazzakbuilds/MAKOS` - the `.mctx` engine (Python 3.11, v0.1.1, 102 tests): format spec, DDL (`schema.py`), identity recipes (`ids.py`), security gate (`security.py`), hashing (`hashing.py`), token estimator (`tokens.py`), retrieval pipeline (RETRIEVAL_SPEC).
- `github.com/abdulrazzakbuilds/MAKOS-Super-RAG` - coordinated retrieval engine (Spider/KeyMap/HashRegistry/BM25/vector/graph/RRF/evidence/verifier/memory).

**Decision (§0.1 of the spec):** Keep the existing MAKOS Super RAG. Add MCTX as an additive context compilation + representation + delivery layer around it. No parallel indexes in integrated mode. Feature-flagged, shadow-mode-safe, reversible by flag change.

## Existing components (verified in code - `existing` / `adapt` / `new`)

| Architecture concept | Local implementation | Status | MCTX mapping |
|---|---|---|---|
| Spider (external acquisition) | `src/lib/makos/venus/spider.ts` - `spiderIngest()` writes `KnowledgeDoc` (sourceUrl, canonicalUrl, contentHash, version, fetchedAt) | existing | `sources` (kind `web`) + `source_revisions.sha256` = contentHash |
| Hash Map / content registry | `KnowledgeDoc.contentHash` (SHA-256 normalized) + `version` bump on change | existing | `source_revisions.content_sha256`, identity reused, never re-hashed differently |
| Key Map (exact resolution) | `prisma KeyMapEntry` + `venus/keymap.ts` | existing | `entities`/`facts` alias references, not duplicated |
| BM25 / lexical | `venus/retrieval.ts` - BM25 + TF-IDF + RRF (k=60) over `KnowledgeChunk` | existing | primary retrieval authority in integrated mode, MCTX does not duplicate |
| Vector search | `venus/vectorstore.ts` + `embedder.ts` (native embedder) | existing | not duplicated (MCTX `embeddings` table left empty in v1) |
| Graph retrieval | `venus/graph.ts` + `KnowledgeEdge` (related/cites/supersedes/contradicts/part-of) | existing | mapped to `edges` at compile time (types: `references`, `supersedes`, `contradicts`, `related`) |
| Fusion / rerank | `venus/superrag.ts` - `fuseEvidence` (RRF K=60) + `rerankEvidence` | existing | `original_rank` / `original_score` preserved in bundle items |
| Evidence Pack | `superrag.ts` `EvidencePack` / `EvidenceItem` (source, kind, text, score, method, version, contentHash, fetchedAt, sourceUrl) | existing → adapt | `EvidenceItem.chunkId`/`docId` added (additive) → RAG bridge candidates |
| Octopus X (reasoning) | `venus/octopus.ts` - planRetrieval / reasonOverEvidence / verifyAnswer / proposeMemories | existing | receives context bundle in shadow mode, `useMctxContext` canary flag switches synthesis envelope |
| Memory Service | `MemoryProposal` (approval-gated) + `memory-service.ts` | existing | MCTX never writes memory directly (§15.6) |
| Internal doc ingestion | `venus/ingestion.ts` - parse → chunk → embed → `Document`/`DocumentChunk` | existing → adapt | compile-on-ingest hook (post-commit, error-contained) |
| Workspace documents (chunks) | `Document` + `DocumentChunk` (Prisma) | existing | `sources` (kind `document`) + units/chunks with `makos_*` mapping |
| Knowledge index (chunks) | `KnowledgeDoc` + `KnowledgeChunk` | existing | `sources` (kind `knowledge`) - RAG chunk boundaries reused 1:1 |
| MCP host | `core/mcp-host.ts` - `MCP_TOOLS` registry + JSON-RPC | existing → adapt | +4 `mctx_*` tools |
| UI deck | `os/app-registry.tsx` + `makos-app.tsx` (clusters: know/system/…) | existing → adapt | + "Context Engine" app in `know` cluster |
| **MCTX engine** | - | **new** | `src/lib/makos/mctx/*` (TypeScript port of the reference engine, byte-compatible format) |

## Adapter mappings (§15.2)

- `KnowledgeDoc` / `Document` → `sources` (logical_uri `makos://knowledge/<id>` / `makos://document/<id>`, spider docs keep canonical URL in attributes)
- `KnowledgeChunk` / `DocumentChunk` → `units` + `chunks` with `attributes.makos_chunk_id` (RAG boundaries reused, structural extractors run only for md/code/json/csv sources)
- `contentHash` → `source_revisions.content_sha256` (recomputed only when missing)
- `visibility` (`public|team|private`) → `visibility_label` (`public|workspace|restricted`), `RetrievalAudience` ('operator'|'agent') → effective visibility set before ranking (§16.3)
- `EvidenceItem` → bundle candidate with preserved `original_rank`, `original_score`, `method`, permission decision
- Spider page → source kind `web` with URL provenance

## Format contract (byte-compatible with the community engine)

- SQLite artifact, `PRAGMA application_id = 1296258136`, `user_version = 10000`, WAL, single `BEGIN IMMEDIATE` generation flip
- Full DDL port from `schema.py` (21 tables + FTS5 `fts_chunks` with compound-split shadow)
- Identity: UUIDv5 namespace `8f14e45f-ceea-4b6b-9a1b-2b0a6a5d3f11`, prefixes (`src_`, `rev_`, `unit_`, `chk_`, `gen_`, …), `sha256_hex_digest_of_parts` NUL-separated hashing, canonical JSON (sorted keys, no whitespace)
- Security gate port: credential filenames/extensions, blocking secret patterns (PEM/AWS/GitHub/GitLab/Slack/Google/JWT), sensitive-key value redaction, 10 MiB limit
- Token estimator port: `mctx/conservative-estimator-1` (words + long-ident + punctuation + CJK + chars/4 floor), 5% safety margin, `estimated` labeling
- Retrieval: exact / lexical (FTS5 BM25, phrase-quoted MATCH - injection-safe) / structural channels, RRF k=60 + term coverage + task affinity + shape bonuses, overlap collapse, bounded graph expansion (hops, fan-out, allowlist `imports|references|tested_by|parent`, decay 0.5^hop), progressive levels `map|structure|evidence`, sufficiency `sufficient|partial|insufficient`, HMAC-SHA256 expand handles (1h TTL), envelope render labeled untrusted data
- Packer: mandatory signatures first → phase 1 ≥50% of best non-exact score → phase 2 ≥10% + per-source cap 6, budget applies to the complete serialized envelope

## Feature flags (§25)

`MCTX_ENABLED` (default on - shadow metrics only), `MCTX_COMPILE_ON_INGEST` (default on), `MCTX_USE_EXISTING_RAG_CANDIDATES` (default on), `MCTX_PROGRESSIVE_CONTEXT` (default on). Rollback = flag change, no RAG data migration. When `MCTX_ENABLED` is off, Super RAG behavior is byte-identical to v0.11.

## Risks / notes

- Turbopack CSS cache: `globals.css` changes require `rm -rf .next` + cold restart (rule).
- Prisma client cache: schema change → regenerate + cold restart.
- better-sqlite3 v13 is already a dependency (used by Mercury) - no new dependency.
- The artifact is a single `.mctx` file at `storage/mctx/makos.mctx`, concurrent readers + one writer via WAL, never on network FS.
