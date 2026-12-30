// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — corpus sync. Bridges the EXISTING Super RAG corpus into the
// `.mctx` artifact (integrated Mode A):
//
// * KnowledgeDoc/KnowledgeChunk (Super RAG knowledge index, incl. Spider)
//   → sources kind `knowledge|web` — RAG chunk boundaries REUSED 1:1 with
//     makos_chunk_id mapping (architecture §15.2, "reuse existing chunks");
// * Document/DocumentChunk (workspace documents) → sources kind `document`,
//     structural extractors run on the reconstructed text for md/code/json/csv;
// * KnowledgeEdge (graph) → source-level edges (references/supersedes/…);
// * visibility public|team|private → public|workspace|restricted.
//
// The sync is ADDITIVE: it never writes back to the RAG corpus, and it never
// modifies Super RAG behavior. Incremental: sources whose content hash is
// unchanged are no-ops (idempotent identity).
// ═══════════════════════════════════════════════════════════════════════════
import { db as prisma } from '@/lib/db';
import type { MctxDb, ArtifactMeta } from './artifact';
import type { CompileSourceInput } from './compiler';
import { compileSources } from './compiler';
import type { ExtractionOutput, ExtractionOptions, IRUnit, SourceDescriptor } from './ir';
import type { Locator } from './locator';
import { chooseExtractor, type ExtractorSpec } from './extractors/registry';
import { splitCsvLine } from './extractors/csv';

/* ── The makos-doc extractor: REUSE existing RAG chunk boundaries ── */

export const MAKOS_DOC_EXTRACTOR_ID = 'makos-doc-v1';

interface RagChunkRow {
  id: string;
  idx: number;
  text: string;
  tokens: number;
}

export const makosDocExtractor: ExtractorSpec = {
  id: MAKOS_DOC_EXTRACTOR_ID,
  version: '1.0.0',
  extensions: [],
  extract: (source: SourceDescriptor, _options?: ExtractionOptions): ExtractionOutput => {
    const chunkIds = source.makos?.chunkIds ?? [];
    // Reconstruct paragraphs from the document text; map RAG chunk ids in
    // order onto the extracted units so the RAG bridge can resolve directly.
    const paragraphs = source.text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    const units: IRUnit[] = paragraphs.map((para, i): IRUnit => {
      const startLine = countLinesBefore(source.text, para);
      const locator: Locator = {
        type: 'document_section',
        path: source.logicalUri,
        heading_path: [source.displayName, `chunk ${i + 1}`],
        start_line: startLine,
        end_line: startLine + para.split('\n').length,
      };
      return {
        unitKind: 'paragraph',
        title: `${source.displayName} · chunk ${i + 1}`,
        key: `makos:${i}`,
        locator,
        chunks: [
          {
            chunkKind: 'paragraph',
            ordinal: i,
            locator,
            textContent: para.slice(0, 8000),
          },
        ],
      };
    });

    // If no paragraph split was possible, fall back to a single body unit.
    if (units.length === 0) {
      const locator: Locator = { type: 'file', path: source.logicalUri };
      units.push({
        unitKind: 'document',
        title: source.displayName,
        key: 'makos:0',
        locator,
        chunks: [{ chunkKind: 'body', ordinal: 0, locator, textContent: source.text.slice(0, 8000) }],
      });
    }

    // Attach the makos chunk-id mapping: units carry it in attributes.
    if (chunkIds.length > 0) {
      units.forEach((u, i) => {
        u.attributes = {
          makos: {
            docId: source.makos?.docId,
            chunkId: chunkIds[i],
            contentHash: source.makos?.contentHash,
          },
        };
      });
    }
    return { units, warnings: [], fidelity: 'exact' };
  },
};

function countLinesBefore(text: string, snippet: string): number {
  const idx = text.indexOf(snippet);
  if (idx === -1) return 1;
  return text.slice(0, idx).split('\n').length;
}

/* ── Reconstruct document text from stored RAG chunks ── */

/** KnowledgeChunk rows carry `text`; DocumentChunk rows carry `content`. */
type AnyChunkRow = { text?: string; content?: string };

function joinRagChunks(chunks: AnyChunkRow[]): string {
  return chunks.map((c) => stripRagHeader(c.text ?? c.content ?? '')).join('\n\n');
}

function stripRagHeader(content: string): string {
  return content.replace(/^<document_metadata>[\s\S]*?<\/document_metadata>\n\n/, '');
}

/* ── Visibility + kind mapping ── */

type MctxVisibility = CompileSourceInput['visibility'];

function mapVisibility(kdVisibility: string): MctxVisibility {
  switch (kdVisibility) {
    case 'public':
      return 'public';
    case 'team':
      return 'workspace';
    case 'private':
      return 'restricted';
    default:
      return 'workspace';
  }
}

const EDGE_TYPE_MAP: Record<string, string> = {
  cites: 'references',
  supersedes: 'supersedes',
  contradicts: 'contradicts',
  'part-of': 'parent',
  related: 'references',
};

/* ── The sync ── */

export interface CorpusSyncResult {
  knowledgeDocs: number;
  documents: number;
  blocked: Array<{ uri: string; reason: string }>;
  createdGeneration: boolean;
  generationId: string | null;
  durationMs: number;
}

export async function syncMakosCorpus(
  db: MctxDb,
  meta: ArtifactMeta,
  opts: { limitKnowledgeDocs?: number; limitDocuments?: number } = {}
): Promise<CorpusSyncResult> {
  const t0 = Date.now();
  const inputs: CompileSourceInput[] = [];

  /* Knowledge docs (Super RAG index, incl. Spider pages). */
  const kdLimit = opts.limitKnowledgeDocs ?? 400;
  const docs = await prisma.knowledgeDoc.findMany({
    include: { chunks: { orderBy: { idx: 'asc' } } },
    take: kdLimit,
    orderBy: { createdAt: 'asc' },
  });
  const docIdToUri = new Map<string, string>();
  for (const doc of docs) {
    const uri = doc.sourceUrl
      ? `makos://web/${encodeURIComponent(doc.canonicalUrl ?? doc.sourceUrl).slice(0, 180)}`
      : `makos://knowledge/${doc.id}`;
    docIdToUri.set(doc.id, uri);
  }

  for (const doc of docs) {
    const text = joinRagChunks(doc.chunks);
    if (text.trim().length === 0) continue;
    const uri = docIdToUri.get(doc.id)!;
    const descriptor: SourceDescriptor = {
      logicalUri: uri,
      displayName: doc.title,
      sourceKind: doc.sourceUrl ? 'web' : 'knowledge',
      mediaType: 'text/markdown',
      extension: 'md',
      text,
      sizeBytes: Buffer.byteLength(text, 'utf8'),
      makos: {
        docId: doc.id,
        chunkIds: doc.chunks.map((c: { id: string }) => c.id),
        contentHash: doc.contentHash ?? undefined,
        version: doc.version,
        sourceUrl: doc.sourceUrl ?? undefined,
        fetchedAt: doc.fetchedAt?.toISOString(),
      },
    };
    inputs.push({
      source: descriptor,
      visibility: mapVisibility(doc.visibility),
      extractorOverride: makosDocExtractor,
    });
  }

  /* Workspace documents (structural extraction for md/code/json/csv). */
  const docLimit = opts.limitDocuments ?? 300;
  const documents = await prisma.document.findMany({
    include: { chunks: { orderBy: { ordinal: 'asc' } } },
    where: { status: 'ready' },
    take: docLimit,
    orderBy: { createdAt: 'asc' },
  });
  for (const doc of documents) {
    const text = joinRagChunks(doc.chunks);
    if (text.trim().length === 0) continue;
    const uri = `makos://document/${doc.id}`;
    docIdToUri.set(doc.id, uri);
    const ext = doc.extension.toLowerCase();
    const descriptor: SourceDescriptor = {
      logicalUri: uri,
      displayName: doc.title,
      sourceKind: 'document',
      mediaType: doc.mimeType,
      extension: ext,
      text,
      sizeBytes: Buffer.byteLength(text, 'utf8'),
      makos: {
        docId: doc.id,
        chunkIds: doc.chunks.map((c: { id: string }) => c.id),
        version: doc.chunkCount,
      },
    };
    inputs.push({ source: descriptor, visibility: 'workspace' });
  }

  /* Knowledge graph edges → source-level relations. */
  const edges = await prisma.knowledgeEdge.findMany({ take: 800 });
  const uriByDocId = new Map(docIdToUri);
  for (const input of inputs) {
    const docId = (input.source.makos?.docId ?? '') as string;
    const relations: Array<{ toLogicalUri: string; edgeType: string; weight?: number }> = [];
    for (const edge of edges) {
      if (edge.fromDocId === docId) {
        const toUri = uriByDocId.get(edge.toDocId);
        if (toUri) {
          relations.push({
            toLogicalUri: toUri,
            edgeType: EDGE_TYPE_MAP[edge.relation] ?? 'references',
            weight: edge.weight,
          });
        }
      }
    }
    if (relations.length > 0) input.relations = relations;
  }

  const compile = compileSources(db, meta, inputs, { actor: 'makos:sync' });
  return {
    knowledgeDocs: docs.length,
    documents: documents.length,
    blocked: compile.sources.filter((s) => s.status === 'blocked').map((s) => ({ uri: s.logicalUri, reason: s.reason ?? '' })),
    createdGeneration: compile.createdGeneration,
    generationId: compile.generationId,
    durationMs: compile.durationMs,
  };
}

/** Compile a single freshly-ingested document (compile-on-ingest hook).
 *  pruneMissing=false → the rest of the corpus keeps its membership. */
export async function compileSingleKnowledgeDoc(
  db: MctxDb,
  meta: ArtifactMeta,
  docId: string
): Promise<{ createdGeneration: boolean; durationMs: number; status: string }> {
  const doc = await prisma.knowledgeDoc.findUnique({
    where: { id: docId },
    include: { chunks: { orderBy: { idx: 'asc' } } },
  });
  if (!doc) return { createdGeneration: false, durationMs: 0, status: 'not_found' };

  const text = joinRagChunks(doc.chunks);
  if (text.trim().length === 0) {
    return { createdGeneration: false, durationMs: 0, status: 'empty' };
  }
  const uri = doc.sourceUrl
    ? `makos://web/${encodeURIComponent(doc.canonicalUrl ?? doc.sourceUrl).slice(0, 180)}`
    : `makos://knowledge/${doc.id}`;
  const source: SourceDescriptor = {
    logicalUri: uri,
    displayName: doc.title,
    sourceKind: doc.sourceUrl ? 'web' : 'knowledge',
    mediaType: 'text/markdown',
    extension: 'md',
    text,
    sizeBytes: Buffer.byteLength(text, 'utf8'),
    makos: {
      docId: doc.id,
      chunkIds: doc.chunks.map((c: { id: string }) => c.id),
      contentHash: doc.contentHash ?? undefined,
      version: doc.version,
      sourceUrl: doc.sourceUrl ?? undefined,
      fetchedAt: doc.fetchedAt?.toISOString(),
    },
  };
  const compile = compileSources(
    db,
    meta,
    [{ source, visibility: mapVisibility(doc.visibility), extractorOverride: makosDocExtractor }],
    { actor: 'makos:ingest-hook', pruneMissing: false }
  );
  return {
    createdGeneration: compile.createdGeneration,
    durationMs: compile.durationMs,
    status: compile.sources[0]?.status ?? 'compiled',
  };
}

/** Compile a single freshly-created workspace document (ingest hook).
 *  Structural extractor chosen by content; pruneMissing=false. */
export async function compileSingleWorkspaceDocument(
  db: MctxDb,
  meta: ArtifactMeta,
  documentId: string
): Promise<{ createdGeneration: boolean; durationMs: number; status: string }> {
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: { chunks: { orderBy: { ordinal: 'asc' } } },
  });
  if (!doc || doc.status !== 'ready') return { createdGeneration: false, durationMs: 0, status: 'not_ready' };
  const text = joinRagChunks(doc.chunks);
  if (text.trim().length === 0) return { createdGeneration: false, durationMs: 0, status: 'empty' };

  const source: SourceDescriptor = {
    logicalUri: `makos://document/${doc.id}`,
    displayName: doc.title,
    sourceKind: 'document',
    mediaType: doc.mimeType,
    extension: doc.extension.toLowerCase(),
    text,
    sizeBytes: Buffer.byteLength(text, 'utf8'),
    makos: {
      docId: doc.id,
      chunkIds: doc.chunks.map((c: { id: string }) => c.id),
    },
  };
  const compile = compileSources(
    db,
    meta,
    [{ source, visibility: 'workspace' }],
    { actor: 'makos:ingest-hook', pruneMissing: false }
  );
  return {
    createdGeneration: compile.createdGeneration,
    durationMs: compile.durationMs,
    status: compile.sources[0]?.status ?? 'compiled',
  };
}

/** Structural extraction for a single workspace document (used at ingest). */
export function structuralDescriptorFor(
  docId: string,
  title: string,
  extension: string,
  mimeType: string,
  text: string,
  chunkIds: string[]
): CompileSourceInput {
  const uri = `makos://document/${docId}`;
  const source: SourceDescriptor = {
    logicalUri: uri,
    displayName: title,
    sourceKind: 'document',
    mediaType: mimeType,
    extension: extension.toLowerCase(),
    text,
    sizeBytes: Buffer.byteLength(text, 'utf8'),
    makos: { docId, chunkIds, contentHash: undefined },
  };
  return { source, visibility: 'workspace' };
}

/** Pick the structural extractor for a document (no override). */
export function structuralChoice(source: SourceDescriptor): ExtractorSpec {
  return chooseExtractor(source).extractor;
}

export { splitCsvLine };
