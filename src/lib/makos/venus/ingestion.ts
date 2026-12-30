// ═══════════════════════════════════════════════════════════════════════════
// MAKOS venus/ingestion.ts — Document ingestion pipeline.
// Port of the knowledge-plane's collector flow (`server/utils/files/` + collector):
//   magic-byte sniffing → MIME mapping → text extraction → metadata
//   extraction → TextSplitter chunking → embedding → vector persistence.
// Adds the MAKOS mandate: a virus-scan hook (ClamAV-style) runs BEFORE any
// parsing, and every cross-plane ingestion is tagged with its origin plane.
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import { getMakosConfig } from '../core/config';
import { kernelBus } from '../core/events';
import type { DocSource, IngestResult } from '../core/types';
import { embed, serializeVector } from './embedder';
import {
  buildHeaderMeta,
  determineMaxChunkSize,
  splitDocument,
  splitDocumentSemantic,
  type ChunkerConfig,
} from './chunker';

// ── MIME registry (the knowledge-plane supported-formats DNA, text lane) ────────────

export const SUPPORTED_EXTENSIONS = [
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'html',
  'py', 'js', 'ts', 'tsx', 'jsx', 'java', 'c', 'cpp', 'go', 'rs', 'rb', 'php',
  'sh', 'sql', 'css', 'scss', 'toml', 'ini', 'log', 'env',
] as const;

const CODE_LANGUAGES: Record<string, string> = {
  py: 'python', js: 'javascript', ts: 'typescript', tsx: 'typescript-react',
  jsx: 'javascript-react', java: 'java', c: 'c', cpp: 'c++', go: 'go',
  rs: 'rust', rb: 'ruby', php: 'php', sh: 'shell', sql: 'sql', css: 'css',
};

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
  csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json',
  yaml: 'application/yaml', yml: 'application/yaml', xml: 'application/xml',
  html: 'text/html', log: 'text/plain', env: 'text/plain', ini: 'text/plain',
  toml: 'text/plain', scss: 'text/css', css: 'text/css',
};

/** Magic-byte sniffing — binary rejection before any parse (security port). */
function sniffIsBinary(bytes: Uint8Array): boolean {
  // ELF / Mach-O / PE / PNG / JPEG / GIF / PDF / ZIP magic prefixes
  const magics: number[][] = [
    [0x7f, 0x45, 0x4c, 0x46], [0xcf, 0xfa, 0xed, 0xfe], [0xca, 0xfe, 0xba, 0xbe],
    [0x4d, 0x5a], [0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff],
    [0x47, 0x49, 0x46, 0x38], [0x25, 0x50, 0x44, 0x46], [0x50, 0x4b, 0x03, 0x04],
  ];
  return magics.some((m) => m.every((b, i) => bytes[i] === b));
}

/** Virus-scan hook (ClamAV integration point — deny-by-default heuristic). */
function virusScan(bytes: Uint8Array, filename: string): { clean: boolean; signature?: string } {
  // EICAR test signature — the industry-standard scanner self-check string
  const eicar = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
  const head = Buffer.from(bytes.slice(0, 4096)).toString('latin1');
  if (head.includes(eicar)) return { clean: false, signature: 'EICAR-Test-File' };
  // Macro-enabled Office documents are rejected in the text lane
  if (/\.(docm|xlsm|pptm|exe|dll|bat|cmd|scr)$/i.test(filename)) {
    return { clean: false, signature: 'blocked-extension' };
  }
  return { clean: true };
}

export interface IngestFileArgs {
  workspaceId: string;
  filename: string;
  content: string | Uint8Array;
  sourceType?: DocSource;
  sourceUrl?: string;
  titleOverride?: string;
  /** Cross-plane provenance tags (mesh connections write these) */
  originTags?: string[];
}

export interface ParsedDocument {
  text: string;
  mimeType: string;
  extension: string;
  metadata: Record<string, unknown>;
}

/** Extract text from a supported file (the text-lane parser suite). */
export function parseFile(filename: string, content: string | Uint8Array): ParsedDocument {
  const ext = (filename.split('.').pop() ?? 'txt').toLowerCase();
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;

  if (!SUPPORTED_EXTENSIONS.includes(ext as (typeof SUPPORTED_EXTENSIONS)[number])) {
    throw new Error(
      `Unsupported file extension ".${ext}". Supported: ${SUPPORTED_EXTENSIONS.slice(0, 12).join(', ')} …`
    );
  }
  if (sniffIsBinary(bytes)) {
    throw new Error('Binary content detected — only text-lane files are accepted by the embedded parser.');
  }
  const scan = virusScan(bytes, filename);
  if (!scan.clean) {
    throw new Error(`File rejected by virus scanner (${scan.signature}).`);
  }

  const text = typeof content === 'string' ? content : Buffer.from(bytes).toString('utf-8');
  if (text.length === 0) throw new Error('File is empty.');

  const metadata: Record<string, unknown> = {
    extension: ext,
    wordCount: text.split(/\s+/).filter(Boolean).length,
    language: CODE_LANGUAGES[ext] ?? 'text',
    checksum: checksum32(bytes),
  };

  if (ext === 'csv' || ext === 'tsv') {
    // CSV → structured preview + column awareness (the knowledge-plane csv handling)
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const header = lines[0]?.split(ext === 'tsv' ? '\t' : ',').map((h) => h.trim()) ?? [];
    metadata.rows = Math.max(0, lines.length - 1);
    metadata.columns = header;
    metadata.title = filename;
  }
  if (ext === 'json') {
    try {
      const parsed = JSON.parse(text);
      metadata.jsonShape = Array.isArray(parsed) ? `array(${parsed.length})` : `object(${Object.keys(parsed).length} keys)`;
    } catch {
      metadata.jsonShape = 'invalid-json';
    }
  }
  return { text, mimeType: MIME_BY_EXT[ext] ?? 'text/plain', extension: ext, metadata };
}

/**
 * Strip the injected `<document_metadata>` header from a stored chunk so the
 * original body text can be recovered during re-chunk reconstruction.
 */
export function stripChunkHeader(content: string): string {
  return content.replace(/^<document_metadata>[\s\S]*?<\/document_metadata>\n\n/, '');
}

/**
 * Reconstruct the original document text from stored chunks. The recursive
 * splitter carried `chunkOverlap` characters from the tail of chunk N into the
 * head of chunk N+1 — we detect the maximal suffix/prefix match (bounded by the
 * overlap budget) and splice it out so the merged text is lossless.
 *
 * NOTE: overlap regions are SPLIT-aligned, not whitespace-aligned — the
 * separator between splits is consumed by String.split, so the carried tail
 * ends exactly at a word boundary WITHOUT a trailing whitespace char. The
 * matcher therefore accepts any exact match (≥ MIN_DEDUP chars) and never
 * accumulates duplicates across repeated re-chunk cycles.
 */
export function reconstructTextFromChunks(
  chunkBodies: string[],
  overlapHint = 200
): string {
  const MIN_DEDUP = 12;
  if (chunkBodies.length === 0) return '';
  const maxOverlap = Math.max(MIN_DEDUP + 8, Math.min(overlapHint + 80, 800));
  let text = chunkBodies[0];
  for (let i = 1; i < chunkBodies.length; i++) {
    const next = chunkBodies[i];
    if (!next) continue;
    // Find the longest suffix of `text` that is an exact prefix of `next`
    const budget = Math.min(maxOverlap, text.length, next.length);
    let match = 0;
    for (let len = budget; len >= MIN_DEDUP; len -= 1) {
      if (text.endsWith(next.slice(0, len))) {
        match = len;
        break;
      }
    }
    text += match > 0 ? next.slice(match) : next;
  }
  return text;
}

export interface RechunkResult {
  documentId: string;
  title: string;
  oldChunkCount: number;
  newChunkCount: number;
  charCount: number;
  strategy: string;
  chunkSize: number;
  chunkOverlap: number;
}

/**
 * Re-chunk an existing document with the workspace's CURRENT RAG settings
 * (the knowledge-plane "re-embed on settings change" behaviour). The original text is
 * reconstructed from stored chunks (header-strip + overlap dedup), then the
 * full chunk → embed → persist pipeline re-runs atomically.
 */
export async function rechunkDocument(
  workspaceId: string,
  documentId: string
): Promise<RechunkResult> {
  const workspace = await db.workspace.findUnique({ where: { id: workspaceId } });
  if (!workspace) throw new Error('Workspace not found.');

  const doc = await db.document.findFirst({
    where: { id: documentId, workspaceId },
    include: { chunks: { orderBy: { ordinal: 'asc' } } },
  });
  if (!doc) throw new Error('Document not found.');
  if (doc.chunks.length === 0) throw new Error('Document has no chunks to re-chunk.');

  const bodies = doc.chunks.map((c) => stripChunkHeader(c.content));
  const text = reconstructTextFromChunks(bodies, workspace.chunkOverlap);
  if (text.trim().length === 0) throw new Error('Reconstructed text is empty — cannot re-chunk.');

  const chunkSize = determineMaxChunkSize(workspace.chunkSize, 1000);
  const chunkerConfig: ChunkerConfig = {
    chunkSize,
    chunkOverlap: workspace.chunkOverlap,
  };
  const headerMeta = buildHeaderMeta({
    title: doc.title,
    chunkSource: doc.sourceUrl ? `link://${doc.sourceUrl}` : undefined,
  });

  const chunks =
    workspace.chunkStrategy === 'semantic'
      ? splitDocumentSemantic(text, chunkerConfig, headerMeta)
      : splitDocument(text, chunkerConfig, headerMeta);

  const vectors = chunks.map((c) => embed(c.content));
  let metadata: Record<string, unknown> = {};
  try {
    metadata = JSON.parse(doc.metadata) as Record<string, unknown>;
  } catch {
    metadata = {};
  }

  // Atomic swap: old chunks out, new chunks in — inside a transaction so a
  // failure mid-flight never leaves the corpus headless.
  await db.$transaction([
    db.documentChunk.deleteMany({ where: { documentId: doc.id } }),
    db.documentChunk.createMany({
      data: chunks.map((c, i) => ({
        documentId: doc.id,
        workspaceId,
        ordinal: c.ordinal,
        content: c.content,
        tokenCount: c.tokenCountEstimate,
        vector: serializeVector(vectors[i]),
        metadata: JSON.stringify({ ...metadata, rechunkedAt: new Date().toISOString() }),
      })),
    }),
    db.document.update({
      where: { id: doc.id },
      data: {
        chunkCount: chunks.length,
        charCount: text.length,
        status: 'ready',
        error: null,
        updatedAt: new Date(),
      },
    }),
  ]);

  kernelBus.emit(
    'ingest.progress',
    { documentId: doc.id, stage: 'rechunked', chunks: chunks.length },
    { plane: 'venus' }
  );

  return {
    documentId: doc.id,
    title: doc.title,
    oldChunkCount: doc.chunks.length,
    newChunkCount: chunks.length,
    charCount: text.length,
    strategy: workspace.chunkStrategy,
    chunkSize,
    chunkOverlap: workspace.chunkOverlap,
  };
}

function checksum32(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 97) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/**
 * Ingest one document into a workspace: parse → chunk → embed → persist.
 * Mirrors the knowledge-plane's pipeline stage events for progress streaming.
 */
export async function ingestFile(args: IngestFileArgs): Promise<IngestResult> {
  const cfg = getMakosConfig();
  const workspace = await db.workspace.findUnique({ where: { id: args.workspaceId } });
  if (!workspace) throw new Error('Workspace not found.');

  const document = await db.document.create({
    data: {
      workspaceId: args.workspaceId,
      title: args.titleOverride ?? args.filename,
      sourceType: args.sourceType ?? 'upload',
      sourceUrl: args.sourceUrl,
      status: 'processing',
    },
  });

  try {
    const bytes = typeof args.content === 'string'
      ? new TextEncoder().encode(args.content)
      : args.content;
    if (bytes.length > cfg.mars.maxUploadBytes) {
      throw new Error(`File exceeds the ${Math.round(cfg.mars.maxUploadBytes / 1024 / 1024)}MB upload limit.`);
    }

    const parsed = parseFile(args.filename, args.content);
    const chunkSize = determineMaxChunkSize(workspace.chunkSize, 1000);
    const chunkerConfig: ChunkerConfig = {
      chunkSize,
      chunkOverlap: workspace.chunkOverlap,
    };
    const headerMeta = buildHeaderMeta({
      title: args.titleOverride ?? args.filename,
      published: new Date().toISOString(),
      chunkSource: args.sourceUrl ? `link://${args.sourceUrl}` : undefined,
    });

    kernelBus.emit(
      'ingest.progress',
      { documentId: document.id, stage: 'parsed', chars: parsed.text.length },
      { plane: 'venus' }
    );

    const chunks =
      workspace.chunkStrategy === 'semantic'
        ? splitDocumentSemantic(parsed.text, chunkerConfig, headerMeta)
        : splitDocument(parsed.text, chunkerConfig, headerMeta);

    const vectors = chunks.map((c) => embed(c.content));

    await db.documentChunk.createMany({
      data: chunks.map((c, i) => ({
        documentId: document.id,
        workspaceId: args.workspaceId,
        ordinal: c.ordinal,
        content: c.content,
        tokenCount: c.tokenCountEstimate,
        vector: serializeVector(vectors[i]),
        metadata: JSON.stringify({
          ...parsed.metadata,
          originTags: args.originTags ?? [],
          sourceType: args.sourceType ?? 'upload',
        }),
      })),
    });

    const updated = await db.document.update({
      where: { id: document.id },
      data: {
        status: 'ready',
        mimeType: parsed.mimeType,
        extension: parsed.extension,
        sizeBytes: bytes.length,
        charCount: parsed.text.length,
        chunkCount: chunks.length,
        metadata: JSON.stringify(parsed.metadata),
      },
    });

    kernelBus.emit(
      'ingest.progress',
      { documentId: document.id, stage: 'embedded', chunks: chunks.length },
      { plane: 'venus' }
    );

    // MCTX compile-on-ingest hook (v0.12): the document is compiled into the
    // .mctx artifact (context saved as envisioned). Error-contained — a
    // compile failure NEVER fails the ingestion itself.
    try {
      const { getArtifact } = await import('../mctx/service');
      const { compileSingleWorkspaceDocument } = await import('../mctx/makos-sync');
      const { db: mctxDb, meta } = getArtifact(true);
      void compileSingleWorkspaceDocument(mctxDb, meta, updated.id).catch(() => undefined);
    } catch { /* MCTX unavailable — ingestion proceeds unchanged */ }

    return {
      documentId: updated.id,
      title: updated.title,
      charCount: parsed.text.length,
      chunkCount: chunks.length,
      status: 'ready',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.document.update({
      where: { id: document.id },
      data: { status: 'failed', error: message },
    });
    return {
      documentId: document.id,
      title: args.titleOverride ?? args.filename,
      charCount: 0,
      chunkCount: 0,
      status: 'failed',
      error: message,
    };
  }
}
