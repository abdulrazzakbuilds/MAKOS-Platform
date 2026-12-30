// ═══════════════════════════════════════════════════════════════════════════
// MAKOS venus/vectorstore.ts — Vector database abstraction.
// Port of the knowledge-plane's `VectorDb` / `vectorDbProviders` architecture:
// ONE interface, many providers (the embedded vector store, Chroma, Pinecone, Qdrant, Weaviate,
// Milvus, PGVector, AstraDB — all registered in the provider registry) with
// the embedded `makos-sqlite` provider acting as the zero-config default
// (the spiritual equivalent of their the embedded vector store default).
//
// The embedded provider implements HYBRID search: cosine similarity over
// hashed embeddings + BM25 keyword ranking fused with Reciprocal Rank Fusion,
// then optional cross-attention style reranking of the fused top-K.
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import type { RetrievalHit } from '../core/types';
import { cosine, deserializeVector, embedQuery } from './embedder';

// ── Provider registry (the knowledge-plane vectorDbProviders DNA) ───────────────────

export const VECTOR_PROVIDERS = [
  { id: 'makos-sqlite', label: 'MAKOS Embedded (SQLite)', embedded: true, default: true },
  { id: 'lancedb', label: 'the embedded vector store', embedded: true, default: false },
  { id: 'chroma', label: 'Chroma', embedded: false, default: false },
  { id: 'pinecone', label: 'Pinecone', embedded: false, default: false },
  { id: 'qdrant', label: 'Qdrant', embedded: false, default: false },
  { id: 'weaviate', label: 'Weaviate', embedded: false, default: false },
  { id: 'milvus', label: 'Milvus / Zilliz', embedded: false, default: false },
  { id: 'pgvector', label: 'PGVector', embedded: false, default: false },
  { id: 'astradb', label: 'AstraDB', embedded: false, default: false },
] as const;

export interface SimilaritySearchArgs {
  namespace: string; // workspace slug — the knowledge-plane's isolation key
  input: string;
  similarityThreshold?: number;
  topN?: number;
  /** Chunk identifiers to exclude (pinned docs already injected) */
  filterIdentifiers?: string[];
  rerank?: boolean;
}

// ── BM25 index (hybrid keyword lane) ────────────────────────────────────────

interface Bm25Doc {
  chunkId: string;
  terms: string[];
  termFreq: Map<string, number>;
  length: number;
}

const BM25_K1 = 1.5;
const BM25_B = 0.75;

class Bm25Index {
  private docs: Bm25Doc[] = [];
  private df = new Map<string, number>();
  private avgLen = 0;

  constructor(corpus: Array<{ chunkId: string; content: string }>) {
    let totalLen = 0;
    for (const { chunkId, content } of corpus) {
      const terms = tokenizeForBm25(content);
      const termFreq = new Map<string, number>();
      for (const t of terms) termFreq.set(t, (termFreq.get(t) ?? 0) + 1);
      for (const t of termFreq.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ chunkId, terms, termFreq, length: terms.length });
      totalLen += terms.length;
    }
    this.avgLen = this.docs.length > 0 ? totalLen / this.docs.length : 1;
  }

  private idf(term: string): number {
    const n = this.docs.length;
    const df = this.df.get(term) ?? 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  score(query: string): Map<string, number> {
    const scores = new Map<string, number>();
    const queryTerms = tokenizeForBm25(query);
    if (queryTerms.length === 0) return scores;
    for (const doc of this.docs) {
      let score = 0;
      for (const term of queryTerms) {
        const tf = doc.termFreq.get(term);
        if (!tf) continue;
        const denom = tf + BM25_K1 * (1 - BM25_B + BM25_B * (doc.length / this.avgLen));
        score += this.idf(term) * ((tf * (BM25_K1 + 1)) / denom);
      }
      if (score > 0) scores.set(doc.chunkId, score);
    }
    return scores;
  }
}

function tokenizeForBm25(text: string): string[] {
  return (
    text
      .toLowerCase()
      .match(/[a-z0-9à-ÿ\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g) ?? []
  );
}

// ── Reciprocal Rank Fusion ──────────────────────────────────────────────────

function rrfFuse(
  ...rankings: Array<Map<string, number>>
): Map<string, number> {
  const K = 60;
  const fused = new Map<string, number>();
  for (const ranking of rankings) {
    const sorted = [...ranking.entries()].sort((a, b) => b[1] - a[1]);
    sorted.forEach(([id], rank) => {
      fused.set(id, (fused.get(id) ?? 0) + 1 / (K + rank + 1));
    });
  }
  return fused;
}

/**
 * The embedded vector store — the knowledge-plane `VectorDb.performSimilaritySearch`
 * port with hybrid lanes. Returns hits enriched with per-lane scores.
 */
export async function performSimilaritySearch(
  args: SimilaritySearchArgs
): Promise<{ hits: RetrievalHit[]; message: string | null }> {
  const t0 = Date.now();
  const topN = args.topN ?? 5;
  const threshold = args.similarityThreshold ?? 0.05;
  const filter = new Set(args.filterIdentifiers ?? []);

  // Resolve the namespace (workspace slug) into the workspace isolation key.
  const workspace = await db.workspace.findUnique({ where: { slug: args.namespace } });
  if (!workspace) {
    return { hits: [], message: null };
  }

  const chunks = await db.documentChunk.findMany({
    where: { workspaceId: workspace.id },
    include: { document: { select: { title: true, sourceType: true } } },
  });
  if (chunks.length === 0) {
    return { hits: [], message: null };
  }

  // Lane 1 — vector similarity (cosine over hashed embeddings)
  const queryVec = embedQuery(args.input);
  const vectorScores = new Map<string, number>();
  for (const chunk of chunks) {
    const vec = deserializeVector(chunk.vector);
    const sim = cosine(queryVec, vec);
    if (sim >= threshold) vectorScores.set(chunk.id, sim);
  }

  // Lane 2 — BM25 keyword lane
  const bm25 = new Bm25Index(
    chunks.map((c) => ({ chunkId: c.id, content: c.content }))
  );
  const keywordScores = bm25.score(args.input);

  // Fusion + rerank
  const fused = rrfFuse(vectorScores, keywordScores);
  let ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]);

  if (args.rerank) {
    // Cross-attention style rerank: lexical overlap between query and chunk
    const queryTerms = new Set(tokenizeForBm25(args.input));
    ranked = ranked
      .map(([id, rrfScore]) => {
        const chunk = chunks.find((c) => c.id === id)!;
        const chunkTerms = new Set(tokenizeForBm25(chunk.content));
        let overlap = 0;
        for (const t of queryTerms) if (chunkTerms.has(t)) overlap++;
        const coverage = queryTerms.size > 0 ? overlap / queryTerms.size : 0;
        return [id, rrfScore + coverage * 0.15] as [string, number];
      })
      .sort((a, b) => b[1] - a[1]);
  }

  const hits: RetrievalHit[] = [];
  for (const [id] of ranked) {
    if (hits.length >= topN) break;
    if (filter.has(id)) continue;
    const chunk = chunks.find((c) => c.id === id)!;
    hits.push({
      chunkId: chunk.id,
      documentId: chunk.documentId,
      documentTitle: chunk.document.title,
      ordinal: chunk.ordinal,
      content: chunk.content,
      score: ranked.find(([rid]) => rid === id)?.[1] ?? 0,
      vectorScore: vectorScores.get(id) ?? 0,
      keywordScore: keywordScores.get(id) ?? 0,
      metadata: {
        ...(safeParse(chunk.metadata) as Record<string, unknown>),
        sourceType: chunk.document.sourceType,
      },
    });
  }
  void t0;
  return { hits, message: null };
}

function safeParse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

/** Count of embeddings in a namespace (the knowledge-plane `namespaceWithCount`). */
export async function embeddingsCountFor(namespace: string): Promise<number> {
  const workspace = await db.workspace.findUnique({ where: { slug: namespace } });
  if (!workspace) return 0;
  return db.documentChunk.count({ where: { workspaceId: workspace.id } });
}
