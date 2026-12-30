/**
 * MAKOS Venus (knowledge plane) — hybrid retrieval.
 * BM25 + TF-IDF ranked independently, fused with Reciprocal Rank Fusion
 * (the simple KnowledgeChunk lane), plus the workspace DocumentChunk lane:
 * vector similarity (native embedder cosine) fused with BM25 keyword scoring
 * via RRF, workspace-config-aware top-K and reranking.
 */
import { db } from '@/lib/db';
import type { KnowledgeSearchResult } from '@/types/makos';
import { tokenize } from './chunker';
import { getMakosConfig } from '../core/config';
import { performSimilaritySearch } from './vectorstore';
import type { Citation, RetrievalHit, RetrievalResult } from '../core/types';

interface ChunkRow {
  id: string;
  docId: string;
  idx: number;
  text: string;
  tokens: number;
  tfJson: string;
  docTitle: string;
}

const K1 = 1.5;
const B = 0.75;
const RRF_K = 60;

/** native merger: who is asking? 'operator' sees private nodes; agents see public+team. */
export type RetrievalAudience = 'operator' | 'agent';

async function loadChunks(audience: RetrievalAudience = 'operator'): Promise<ChunkRow[]> {
  const rows = await db.knowledgeChunk.findMany({
    include: { doc: { select: { title: true, visibility: true } } },
    orderBy: [{ docId: 'asc' }, { idx: 'asc' }],
    // Per-node visibility: private knowledge never reaches agent-audience retrieval.
    ...(audience === 'agent' ? { where: { doc: { visibility: { in: ['public', 'team'] } } } } : {}),
  });
  return rows.map((r) => ({
    id: r.id,
    docId: r.docId,
    idx: r.idx,
    text: r.text,
    tokens: r.tokens,
    tfJson: r.tfJson,
    docTitle: r.doc.title,
  }));
}

/**
 * Hybrid search over all indexed chunks. Corpus is small, so scoring happens
 * in-process. Returns the topK chunks by fused rank.
 */
export async function search(
  query: string,
  topK = 5,
  audience: RetrievalAudience = 'operator'
): Promise<KnowledgeSearchResult[]> {
  const terms = tokenize(query);
  if (terms.length === 0) return [];
  const chunks = await loadChunks(audience);
  if (chunks.length === 0) return [];

  const k = Math.max(1, Math.min(20, Math.floor(topK) || 5));

  // Parse term frequency maps once.
  const tfs: Record<string, number>[] = chunks.map((c) => JSON.parse(c.tfJson) as Record<string, number>);

  // Document frequencies per query term.
  const df: Record<string, number> = {};
  for (const term of terms) {
    df[term] = tfs.reduce((acc, tf) => acc + (tf[term] ? 1 : 0), 0);
  }

  const N = chunks.length;
  const avgLen = chunks.reduce((acc, c) => acc + c.tokens, 0) / N || 1;

  // --- BM25 ---
  const bm25 = chunks.map((chunk, i) => {
    const tf = tfs[i];
    let score = 0;
    for (const term of terms) {
      const f = tf[term];
      if (!f) continue;
      const idf = Math.log(1 + (N - df[term] + 0.5) / (df[term] + 0.5));
      score +=
        (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * chunk.tokens) / avgLen));
    }
    return { id: chunk.id, score };
  });

  // --- TF-IDF ---
  const tfidf = chunks.map((chunk, i) => {
    const tf = tfs[i];
    let score = 0;
    for (const term of terms) {
      const f = tf[term];
      if (!f) continue;
      const idf = Math.log(1 + N / df[term]);
      score += (f / chunk.tokens) * idf;
    }
    return { id: chunk.id, score };
  });

  // --- Reciprocal Rank Fusion ---
  const fused = new Map<string, number>();
  for (const ranking of [bm25, tfidf]) {
    const ordered = [...ranking].sort((a, b) => b.score - a.score);
    ordered.forEach((entry, rank) => {
      fused.set(entry.id, (fused.get(entry.id) ?? 0) + 1 / (RRF_K + rank + 1));
    });
  }

  const byId = new Map(chunks.map((c) => [c.id, c]));
  const results: KnowledgeSearchResult[] = [...fused.entries()]
    .flatMap(([id, score]): KnowledgeSearchResult[] => {
      const chunk = byId.get(id);
      if (!chunk) return [];
      return [
        {
          chunkId: id,
          docTitle: chunk.docTitle,
          text: chunk.text,
          score: Math.round(score * 1e6) / 1e6,
          method: 'fused',
        },
      ];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, k);

  return results;
}

// ═════════════════════════════════════════════════════════════════════════════
// Workspace DocumentChunk lane (the knowledge-plane retrieval port used by
// VenusEngine.query / .chat and the AWEL rag operator).
// ═════════════════════════════════════════════════════════════════════════════

/** Chat history turn for conversational RAG. */
export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * The sane-default system prompt for grounded answering (the knowledge-plane
 * prompt contract — {datetime} is substituted at call time).
 */
export const SANE_DEFAULT_SYSTEM_PROMPT = `You are a professional knowledge base assistant. It is now {datetime}.

Constraints:
1. Answer strictly and only from the provided context.
2. Cite sources inline where possible (e.g. [1], [2]).
3. If the context does not contain the answer, say so plainly — never fabricate facts.
4. Be concise, structured, and use clean markdown.`;

export interface RetrieveArgs {
  workspaceSlug: string;
  workspaceId: string;
  query: string;
  topN?: number;
  history?: HistoryMessage[];
  threadId?: string;
}

/**
 * Workspace-scoped hybrid retrieval: vector similarity (cosine over native
 * embeddings) + BM25 keyword lane, RRF-fused and optionally reranked, with
 * the workspace's top-K / reranking settings honored.
 */
export async function retrieve(args: RetrieveArgs): Promise<RetrievalResult> {
  const started = Date.now();
  const cfg = getMakosConfig();
  const workspace = await db.workspace.findUnique({ where: { id: args.workspaceId } });

  const topN = Math.max(
    1,
    Math.min(20, Math.floor(args.topN ?? workspace?.topK ?? cfg.venus.defaultTopK) || cfg.venus.defaultTopK)
  );
  const rerankFlag = workspace
    ? workspace.reranking !== 'none' &&
      workspace.reranking !== 'off' &&
      workspace.reranking !== 'false' &&
      workspace.reranking !== '0'
    : cfg.venus.reranking;

  const { hits } = await performSimilaritySearch({
    namespace: args.workspaceSlug,
    input: args.query,
    topN,
    rerank: rerankFlag,
  });

  const hasVector = hits.some((h) => h.vectorScore > 0);
  const hasKeyword = hits.some((h) => h.keywordScore > 0);
  const strategy: RetrievalResult['strategy'] =
    hits.length === 0 ? 'hybrid' : hasVector && hasKeyword ? 'hybrid' : hasVector ? 'vector' : 'keyword';

  void args.history;
  void args.threadId;

  return {
    hits,
    strategy,
    durationMs: Date.now() - started,
    contextWindow: assembleContextWindow(hits),
  };
}

/**
 * Assemble the RAG context window from retrieval hits: numbered source
 * headers + chunk bodies, hard-capped at the configured context budget.
 */
export function assembleContextWindow(hits: RetrievalHit[]): string {
  if (hits.length === 0) return '';
  const maxChars = getMakosConfig().venus.maxContextChars;
  const parts: string[] = [];
  let used = 0;
  hits.forEach((hit, i) => {
    const header = `[${i + 1}] ${hit.documentTitle} · chunk ${hit.ordinal + 1}`;
    const body = hit.content.trim();
    if (body.length === 0) return;
    const block = `${header}\n${body}`;
    if (used + block.length > maxChars) {
      const remaining = maxChars - used;
      if (remaining > 240) {
        parts.push(block.slice(0, remaining));
        used = maxChars;
      }
      return;
    }
    parts.push(block);
    used += block.length + 2;
  });
  return parts.join('\n\n');
}

/** Map retrieval hits onto answer citations (the knowledge-plane citation port). */
export function hitsToCitations(hits: RetrievalHit[]): Citation[] {
  return hits.map((hit) => ({
    plane: 'venus' as const,
    label: hit.documentTitle,
    locator: `${hit.documentTitle}#chunk-${hit.ordinal + 1}`,
    snippet: hit.content.trim().slice(0, 240),
    score: hit.score,
  }));
}
