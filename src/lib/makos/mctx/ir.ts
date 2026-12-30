// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — canonical extraction IR contract (port of ir.py essentials).
// Every extractor produces the same high-level IR: units (semantic /
// structural), chunks (retrievable exact evidence), symbols, edges.
// ═══════════════════════════════════════════════════════════════════════════
import type { Locator } from './locator';

export type ProvenanceType =
  | 'structural'
  | 'parser_derived'
  | 'parser_heuristic'
  | 'compiler_derived'
  | 'model_derived';

/** How faithfully the extractor parsed this source (honesty labels). */
export type ParserFidelity = 'exact' | 'parser_heuristic';

export interface IRSymbol {
  name: string;
  qualifiedName?: string;
  symbolKind: string; // function | class | type | interface | key | section | …
  language?: string;
  signature?: string;
  confidence?: number; // < 1.0 for heuristic parsers
}

export interface IREdge {
  fromNode: string; // qualified name or unit key
  toNode: string;
  edgeType: string; // imports | references | tested_by | parent | contains | …
  provenance: ProvenanceType;
  confidence?: number;
}

export interface IRChunk {
  chunkKind: string; // file_outline | section | paragraph | signature | body | docstring | key_value | table_row | record | …
  textContent: string; // EXACT source text (never a lossy rewrite)
  locator: Locator;
  ordinal: number;
}

export interface IRUnit {
  unitKind: string; // file | module | section | function | class | type | key | table | document | record | paragraph
  title?: string;
  qualifiedName?: string;
  language?: string;
  locator: Locator;
  parentUnitKey?: string; // link to another unit's `key` within this extraction
  /** Stable per-extraction key used for parent linking before real IDs exist. */
  key: string;
  attributes?: Record<string, unknown>;
  chunks: IRChunk[];
  symbols?: IRSymbol[];
  edges?: IREdge[];
}

export interface ExtractionWarning {
  code: string;
  message: string;
  locator?: Locator;
}

export interface ExtractionOutput {
  units: IRUnit[];
  warnings: ExtractionWarning[];
  fidelity: ParserFidelity;
  /** Relationship edges discovered during extraction (imports, tested_by…). */
  edges?: IREdge[];
}

/** A source descriptor handed to extractors — no filesystem access needed. */
export interface SourceDescriptor {
  logicalUri: string;
  displayName: string;
  sourceKind: string; // knowledge | document | web | file
  mediaType?: string;
  extension?: string;
  text: string; // exact source text (already acquired)
  sizeBytes: number;
  /** MAKOS linkage (integrated mode): ids from the existing Super RAG corpus. */
  makos?: {
    docId?: string;
    chunkIds?: string[];
    contentHash?: string;
    version?: number;
    sourceUrl?: string;
    fetchedAt?: string;
  };
  attributes?: Record<string, unknown>;
}

export interface ExtractionOptions {
  maxUnitChars?: number;
  maxChunkChars?: number;
}

/** Shared validation: no empty text content, valid chunk kinds linkage. */
export function validateExtraction(output: ExtractionOutput): ExtractionWarning[] {
  const warnings: ExtractionWarning[] = [...output.warnings];
  const seenKeys = new Set(output.units.map((u) => u.key));
  for (const unit of output.units) {
    if (unit.parentUnitKey && !seenKeys.has(unit.parentUnitKey)) {
      warnings.push({
        code: 'orphan_parent',
        message: `unit "${unit.key}" references unknown parent "${unit.parentUnitKey}"`,
      });
    }
    for (const chunk of unit.chunks) {
      if (chunk.textContent.trim().length === 0) {
        warnings.push({
          code: 'empty_chunk',
          message: `unit "${unit.key}" chunk ${chunk.ordinal} is empty`,
          locator: chunk.locator,
        });
      }
    }
  }
  return warnings;
}
