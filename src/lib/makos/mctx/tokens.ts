// ═══════════════════════════════════════════════════════════════════════════
// MAKOS MCTX — token accounting: conservative estimator (port of tokens.py).
//
// Honest accounting invariants:
// * an unknown model NEVER silently gets "exact" counts — the fallback
//   estimator is explicitly labeled `estimated` in every response;
// * the full serialized envelope is counted, not just chunk bodies;
// * a conservative safety margin is applied by the packer.
// ═══════════════════════════════════════════════════════════════════════════

export interface TokenCount {
  count: number;
  method: 'exact_tokenizer' | 'estimated';
  tokenizerId: string;
}

const WORD_RE = /[A-Za-z0-9]+(?:['\-][A-Za-z0-9]+)*/g;
const IDENT_MIN = 12;
const CJK_RE = /[\u3000-\u9fff\uac00-\ud7af]/g;

export const CONSERVATIVE_ESTIMATOR_ID = 'makos/conservative-estimator-1';
export const SAFETY_MARGIN_PCT = 5;

/**
 * Default estimator — deterministic, intentionally biased high:
 * 1. base = word count of latin-script text;
 * 2. long identifiers (>= 12 chars) count as 2 tokens (real BPE splits them);
 * 3. punctuation/symbol characters add 1 token per 2 characters;
 * 4. CJK code points count 1 token each;
 * 5. never below chars/4 (pathological-input floor).
 * This is an ESTIMATE; every response using it says so.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const words = text.match(WORD_RE) ?? [];
  let total = words.length;
  for (const w of words) if (w.length >= IDENT_MIN) total += 1;
  const letters = words.reduce((acc, w) => acc + w.length, 0);
  const nonSpace = [...text].filter((c) => !/\s/.test(c)).length;
  const punct = Math.max(0, nonSpace - letters);
  total += Math.floor((punct + 1) / 2);
  total += (text.match(CJK_RE) ?? []).length;
  return Math.max(total, Math.floor((text.length + 3) / 4));
}

export function countTokens(text: string): TokenCount {
  return {
    count: estimateTokens(text),
    method: 'estimated',
    tokenizerId: CONSERVATIVE_ESTIMATOR_ID,
  };
}

/** Tokens reserved for provider formatting overhead. */
export function marginTokens(budget: number, safetyMarginPct = SAFETY_MARGIN_PCT): number {
  return Math.round((budget * safetyMarginPct) / 100);
}
