// ═══════════════════════════════════════════════════════════════════════════
// MAKOS venus/embedder.ts — The native embedding engine.
// Port of the knowledge-plane's `NativeEmbedder` concept (feature-hashing embedder)
// into a deterministic, dependency-free TypeScript engine:
//   • word unigram + bigram hashing  → captures lexical semantics
//   • character trigram hashing      → robustness to typos / morphology
//   • sublinear TF weighting + L2 normalization → cosine geometry
// The model id `makos-native-hybrid-v1` honors their chunk/query prefix
// convention (e.g. "search_query:" style prefixes) used by their native
// embedder for asymmetric retrieval.
// ═══════════════════════════════════════════════════════════════════════════

import { getMakosConfig } from '../core/config';

export const EMBEDDING_MODEL_ID = 'makos-native-hybrid-v1';

/** Prefix applied to queries (asymmetric retrieval, NativeEmbedder DNA). */
export const QUERY_PREFIX = 'search_query: ';

const WORD_RE = /[a-z0-9à-ÿ\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/gi;

/** FNV-1a 32-bit hash — fast, deterministic, well-distributed. */
function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Tokenize into normalized word tokens (multilingual aware). */
function tokenize(text: string): string[] {
  const out: string[] = [];
  const matches = text.toLowerCase().matchAll(WORD_RE);
  for (const m of matches) out.push(m[0]);
  return out;
}

function addToVector(vec: Float64Array, feature: string, weight: number): void {
  const dim = vec.length;
  const h = fnv1a(feature);
  const idx = h % dim;
  const sign = (h >>> 31) & 1 ? -1 : 1; // signed hashing trick
  vec[idx] += sign * weight;
}

/**
 * Embed text into a dense deterministic vector.
 * Strategies blended: word unigrams (w=1.0), word bigrams (w=0.5),
 * character trigrams on words (w=0.35). Sublinear TF: 1 + ln(count).
 * Output is L2-normalized so cosine similarity == dot product.
 */
export function embed(text: string, dim = getMakosConfig().venus.embeddingDim): number[] {
  const vec = new Float64Array(dim);
  const prefixless = text.trim();
  if (!prefixless) return Array.from(vec);

  const words = tokenize(prefixless);
  const counts = new Map<string, number>();

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    counts.set(`u:${w}`, (counts.get(`u:${w}`) ?? 0) + 1);
    if (i + 1 < words.length) {
      const bg = `b:${w}_${words[i + 1]}`;
      counts.set(bg, (counts.get(bg) ?? 0) + 1);
    }
    // Character trigrams inside the word (with boundary markers)
    const padded = `^${w}$`;
    for (let j = 0; j + 3 <= padded.length; j++) {
      const tg = `t:${padded.slice(j, j + 3)}`;
      counts.set(tg, (counts.get(tg) ?? 0) + 1);
    }
  }

  for (const [feature, count] of counts) {
    const isBigram = feature.startsWith('b:');
    const isTrigram = feature.startsWith('t:');
    const baseWeight = isBigram ? 0.5 : isTrigram ? 0.35 : 1.0;
    const tf = 1 + Math.log(count);
    addToVector(vec, feature, baseWeight * tf);
  }

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  const out = new Array<number>(dim);
  if (norm === 0) return out.fill(0);
  for (let i = 0; i < dim; i++) out[i] = vec[i] / norm;
  return out;
}

/** Embed a query with the asymmetric query prefix. */
export function embedQuery(query: string, dim?: number): number[] {
  return embed(`${QUERY_PREFIX}${query}`, dim);
}

/** Cosine similarity (vectors are pre-normalized → dot product). */
export function cosine(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

/** Compact serialization for SQLite persistence (base-36 fixed point). */
export function serializeVector(vec: number[]): string {
  // Quantize to int16 range → compact, precision ±3e-5 (plenty for cosine)
  return vec.map((v) => Math.round(Math.max(-1, Math.min(1, v)) * 32000).toString(36)).join('.');
}

export function deserializeVector(serialized: string): number[] {
  if (!serialized) return [];
  return serialized.split('.').map((v) => parseInt(v, 36) / 32000);
}
