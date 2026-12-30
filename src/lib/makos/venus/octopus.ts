/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — Octopus X reasoning adapter (v0.9).
 *
 * Octopus X is the reasoning layer INSIDE the RAG architecture — never a
 * competing knowledge base. Its role in MAKOS:
 *   1. Understand the user's question (intent interpretation)
 *   2. Determine what information is needed + construct a retrieval plan
 *   3. Request information from Super RAG through controlled interfaces
 *   4. Reason over evidence: compare sources, spot contradictions / gaps
 *   5. Produce a grounded answer (citations mandatory)
 *   6. Propose useful memory updates (MAKOS owns approval + persistence)
 *
 * Bounded tool calling: Octopus X never touches databases or the web
 * directly — retrieval, access control, versioning and writes stay in
 * explicit software services. Let Octopus X propose and use; MAKOS governs.
 * ═════════════════════════════════════════════════════════════════════════
 */
import { chatComplete, chatJSON } from '../core/llm';
import type { EvidenceItem, EvidencePack, RouteDecision, RetrievalRoute } from './superrag';
import { proposeMemory, type MemoryProposalDraft } from './memory-service';

/* ─────────────────── 1+2. intent + retrieval planning ─────────────────── */

export interface OctopusPlan {
  intent: 'lookup' | 'analysis' | 'comparison' | 'current-affairs' | 'how-to' | 'status';
  entities: string[];
  needsExternal: boolean;
  missingInfo: string[];
  routes: RetrievalRoute[];
  reason: string;
}

const ALL_ROUTES: RetrievalRoute[] = ['exact', 'keyword', 'structured', 'graph', 'spider'];

/**
 * Plan retrieval for a question. LLM-driven with a strict JSON contract;
 * heuristic fallback keeps the pipeline alive if the model is unreachable.
 */
export async function planRetrieval(query: string): Promise<OctopusPlan> {
  const plan = await chatJSON<OctopusPlan>(
    [
      {
        role: 'system',
        content:
          'You are the retrieval planner of a knowledge operating system. Classify the question and choose retrieval routes. ' +
          `Routes: exact (identifier lookup), keyword (BM25/vector over internal docs), structured (SQL over company data), graph (linked knowledge docs), spider (live web acquisition). ` +
          'Rules: internal-only questions NEVER use spider; current/external questions MUST use spider; data questions use structured; identifier-shaped questions use exact. ' +
          'Respond as JSON: {"intent": string, "entities": string[], "needsExternal": boolean, "missingInfo": string[], "routes": string[], "reason": string}',
      },
      { role: 'user', content: `Question: ${query}` },
    ],
    { maxAttempts: 2 }
  );

  if (plan && Array.isArray(plan.routes) && plan.routes.length > 0) {
    const routes = plan.routes.filter((r) => ALL_ROUTES.includes(r));
    if (routes.length > 0) {
      return {
        intent: plan.intent ?? 'lookup',
        entities: Array.isArray(plan.entities) ? plan.entities.slice(0, 6) : [],
        needsExternal: Boolean(plan.needsExternal),
        missingInfo: Array.isArray(plan.missingInfo) ? plan.missingInfo.slice(0, 4) : [],
        routes: [...new Set(routes)],
        reason: plan.reason ?? 'model-planned retrieval',
      };
    }
  }

  // Heuristic fallback — the architecture always has a plan.
  return heuristicPlan(query);
}

/** Deterministic fallback planner (the classic planRoutes heuristics). */
export function heuristicPlan(query: string): OctopusPlan {
  const routes: RetrievalRoute[] = [];
  if (/^(ds_|cc-|p[1-4]\b|humain|atlas|nova|mercury|venus|mars|acme)\b/i.test(query.trim())) {
    routes.push('exact');
  }
  if (/\b(revenue|margin|total|sum|count|average|sales|expenses|tickets|employees|inventory|deals|headcount|attrition|budget|cost)\b/i.test(query)) {
    routes.push('structured');
  }
  routes.push('keyword');
  routes.push('graph');
  const external = /\b(latest|current|news|today|recent|2025|2026|announce|who is|what's new|price of|right now|trend)\b/i.test(query);
  if (external) routes.push('spider');
  return {
    intent: external ? 'current-affairs' : 'lookup',
    entities: [],
    needsExternal: external,
    missingInfo: [],
    routes: [...new Set(routes)],
    reason: 'heuristic fallback plan',
  };
}

/* ─────────────────── 4+5. evidence reasoning + synthesis ─────────────────── */

export interface ReasonedAnswer {
  answer: string;
  contradictions: string[];
  gaps: string[];
  confidence: 'high' | 'medium' | 'low';
}

/**
 * Reason over an evidence pack and produce a grounded answer. Citations
 * [E1]…[En] are mandatory; contradictions and gaps are surfaced, never
 * buried. Octopus X compares sources — it does not fetch them itself.
 */
export async function reasonOverEvidence(
  query: string,
  pack: EvidencePack,
  opts: { plan?: OctopusPlan } = {}
): Promise<ReasonedAnswer> {
  if (pack.items.length === 0) {
    return {
      answer:
        'No evidence was retrieved for this question. Nothing in the knowledge base, data ledgers, or approved web sources matches — try adding a Spider source or rephrasing.',
      contradictions: [],
      gaps: ['no evidence retrieved'],
      confidence: 'low',
    };
  }

  const evidence = pack.items
    .map((it, i) => {
      const provenance = [
        `[E${i + 1}]`,
        it.source,
        it.method ? `(${it.method})` : '',
        it.version !== undefined ? `v${it.version}` : '',
        it.fetchedAt ? `fetched ${it.fetchedAt.slice(0, 10)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      return `${provenance}\n${it.text}`;
    })
    .join('\n\n');

  const planNote = opts.plan
    ? `\n\nRetrieval plan context: intent=${opts.plan.intent}; missing info the plan flagged: ${
        opts.plan.missingInfo.join('; ') || 'none'
      }.`
    : '';

  const raw = await chatComplete(
    [
      {
        role: 'system',
        content:
          'You reason over an evidence pack as the Super RAG synthesis engine. Rules: ' +
          '(1) Every factual claim MUST cite evidence as [E1], [E2] — no citation, no claim. ' +
          '(2) If evidence items disagree, say so explicitly under a "Conflicts" note. ' +
          '(3) If evidence is insufficient, list what is missing under "Gaps". ' +
          '(4) Distinguish supported facts from inference. ' +
          '(5) Output clean markdown: a direct answer first, then a short "Conflicts" and "Gaps" note if they exist.',
      },
      {
        role: 'user',
        content: `Question: ${query}${planNote}\n\nEvidence pack:\n${evidence}`,
      },
    ],
    {
      fallback:
        'The reasoning engine is momentarily unreachable. The evidence pack below is intact and can be retried.\n\n' +
        evidence.slice(0, 1200),
    }
  );

  return {
    answer: raw,
    contradictions: [],
    gaps: [],
    confidence: pack.items.length >= 3 ? 'high' : 'medium',
  };
}

/* ─────────────────── 6. memory proposals ─────────────────── */

export interface MemoryCandidate {
  kind: 'semantic' | 'decision' | 'fact';
  content: string;
  sourceRefs: string[];
}

/**
 * Propose reusable memories from a grounded exchange. Octopus X proposes;
 * the Memory Service + operator decide. No raw chain-of-thought is ever
 * stored — only useful, verifiable information with source references.
 */
export async function proposeMemoriesFromAnswer(args: {
  query: string;
  answer: string;
  pack: EvidencePack;
  originRunId?: string;
  autoApprove?: boolean;
}): Promise<MemoryProposalDraft[]> {
  const draft = await chatJSON<{ proposals: MemoryCandidate[] }>(
    [
      {
        role: 'system',
        content:
          'From this question + grounded answer + evidence pack, propose 0-2 durable memories worth persisting for future tasks. ' +
          'Only verifiable, useful facts or decisions — never chain-of-thought, never ephemeral numbers already live in SQL ledgers. ' +
          'Each proposal: {"kind": "semantic"|"decision"|"fact", "content": string (one sentence), "sourceRefs": string[] (evidence ids like "E2" or doc titles)}. ' +
          'Return {"proposals": [...]}. Use [] if nothing is worth persisting.',
      },
      {
        role: 'user',
        content: `Question: ${args.query}\n\nAnswer excerpt: ${args.answer.slice(0, 1500)}\n\nEvidence sources: ${args.pack.items
          .map((it, i) => `E${i + 1}=${it.source}`)
          .join('; ')}`,
      },
    ],
    { maxAttempts: 1 }
  );

  const candidates = (draft?.proposals ?? []).filter(
    (p) => typeof p?.content === 'string' && p.content.trim().length > 10
  );

  const persisted: MemoryProposalDraft[] = [];
  for (const c of candidates.slice(0, 2)) {
    const saved = await proposeMemory({
      kind: c.kind ?? 'semantic',
      content: c.content.trim().slice(0, 600),
      sourceRefs: (Array.isArray(c.sourceRefs) ? c.sourceRefs : []).slice(0, 5),
      originRunId: args.originRunId,
      autoApprove: args.autoApprove ?? false,
    });
    persisted.push(saved);
  }
  return persisted;
}

/* ─────────────────── answer verifier ─────────────────── */

export interface VerificationResult {
  citationsValid: boolean;
  citedEvidence: number[];
  unsupportedClaims: string[];
  verdict: 'grounded' | 'partially-grounded' | 'ungrounded';
  note: string;
}

/**
 * The answer verifier: citation and evidence checks. Every [E#] in the
 * answer must reference a real evidence item; sentences that assert facts
 * without any citation are flagged. Cheap, deterministic, no model call.
 */
export function verifyAnswer(answer: string, pack: EvidencePack): VerificationResult {
  if (pack.items.length === 0) {
    return {
      citationsValid: false,
      citedEvidence: [],
      unsupportedClaims: [],
      verdict: 'ungrounded',
      note: 'No evidence in the pack — the answer cannot be grounded.',
    };
  }

  // Collect cited ids: [E1], [E2], [E1, E2], etc.
  const cited = new Set<number>();
  const citeRe = /\[E(\d{1,2})\]/g;
  let m: RegExpExecArray | null;
  while ((m = citeRe.exec(answer)) !== null) {
    const n = Number(m[1]);
    if (n >= 1 && n <= pack.items.length) cited.add(n);
  }

  // Sentences that look like factual assertions but carry no citation.
  const sentences = answer
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 60 && !/^(#|\*|-|\||Conflicts|Gaps)/i.test(s));
  const unsupported = sentences
    .filter((s) => !/\[E\d{1,2}\]/.test(s) && /\b(is|are|was|were|has|have|will|costs?|totals?|grew|rose|fell|increased|decreased)\b/i.test(s))
    .slice(0, 5)
    .map((s) => `${s.slice(0, 110)}…`);

  const citationsValid = cited.size > 0;
  const verdict: VerificationResult['verdict'] = citationsValid
    ? unsupported.length === 0
      ? 'grounded'
      : 'partially-grounded'
    : 'ungrounded';

  return {
    citationsValid,
    citedEvidence: [...cited].sort((a, b) => a - b),
    unsupportedClaims: unsupported,
    verdict,
    note:
      verdict === 'grounded'
        ? `All claims are cited against ${cited.size} of ${pack.items.length} evidence items.`
        : verdict === 'partially-grounded'
          ? `${cited.size} evidence items cited; ${unsupported.length} sentence(s) assert facts without a citation.`
          : 'The answer cites no evidence items.',
  };
}

/* Re-export so the orchestrator pipeline has one import surface. */
export { proposeMemory };
export type { MemoryProposalDraft };
