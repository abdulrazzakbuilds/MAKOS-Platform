/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — the retrieval orchestrator + evidence assembler (v0.9).
 *
 * The architecture, exactly as specified:
 *
 *   User / Agent / Application
 *        │
 *   Octopus X Adapter — reasoning · intent · retrieval planning · tool calls
 *        │
 *   MAKOS Super RAG Orchestrator
 *   ├─ Key Map            exact lookup
 *   ├─ Hash Registry      content identity + versioning
 *   ├─ BM25               keyword retrieval
 *   ├─ Vector Search      semantic retrieval
 *   ├─ Graph Retrieval    relationship queries
 *   ├─ Spider Adapter     web acquisition
 *   ├─ Fusion → Reranking → Evidence Pack
 *   ├─ Answer Verifier    citation + evidence checks
 *   └─ Memory Service     scoped, approved persistence
 *
 * Spider brings knowledge in. MAKOS organises and retrieves it. Octopus X
 * reasons over it. MAKOS Memory preserves the useful results.
 * ═════════════════════════════════════════════════════════════════════════
 */
import { db } from '@/lib/db';
import { search, type RetrievalAudience } from './retrieval';
import { resolveKeys } from './keymap';
import { spiderIngest, discoverWeb } from './spider';
import { graphLane } from './graph';
import { chatComplete } from '../core/llm';
import {
  planRetrieval,
  reasonOverEvidence,
  verifyAnswer,
  proposeMemoriesFromAnswer,
  type OctopusPlan,
  type VerificationResult,
} from './octopus';
import type { KnowledgeSearchResult } from '@/types/makos';
import { runQuery } from '@/lib/makos/mercury/engine';

export type RetrievalRoute = 'exact' | 'keyword' | 'structured' | 'graph' | 'spider';

export interface RouteDecision {
  routes: RetrievalRoute[];
  reason: string;
}

export interface EvidenceItem {
  source: string;
  kind: 'knowledge' | 'data' | 'web' | 'key' | 'graph';
  text: string;
  score?: number;
  method?: string;
  /** Super RAG provenance */
  version?: number;
  contentHash?: string;
  fetchedAt?: string;
  sourceUrl?: string;
  /** MCTX bridge linkage (additive, v0.12) — MAKOS corpus ids for direct
   *  candidate resolution into compiled context units. */
  chunkId?: string;
  docId?: string;
}

export interface EvidencePack {
  question: string;
  routes: RouteDecision;
  items: EvidenceItem[];
  freshAsOf: string;
  truncated: boolean;
  notes: string[];
  /** v0.9 additions */
  plan?: OctopusPlan;
  laneCounts?: Record<string, number>;
  fused?: boolean;
}

/* ─────────────────────── route planning ─────────────────────── */

/** Identifier-ish question → exact route beats ranking. */
function looksExact(query: string): boolean {
  return /^(ds_|cc-|p[1-4]\b|humain|atlas|nova|mercury|venus|mars|acme)\b/i.test(query.trim());
}

/** Data-shaped question → structured (SQL) lane. */
function looksStructured(query: string): boolean {
  return /\b(revenue|margin|total|sum|count|average|sales|expenses|tickets|employees|inventory|deals|projects|pipeline|headcount|attrition|sla|csat|budget|actuals|burn|cost)\b/i.test(
    query
  );
}

/** Current-affairs / external question → spider (web) lane. */
function looksExternal(query: string): boolean {
  return /\b(latest|current|news|today|recent|market|competitor|announce|2025|2026|trend(ing)?\b.*web|search the web|who is|what's new|right now)\b/i.test(
    query
  );
}

/** Heuristic route plan (no model call — deterministic + instant). */
export function planRoutes(query: string): RouteDecision {
  const routes: RetrievalRoute[] = [];
  const notes: string[] = [];
  if (looksExact(query)) {
    routes.push('exact');
    notes.push('identifier-shaped question — exact resolution first');
  }
  if (looksStructured(query)) {
    routes.push('structured');
    notes.push('data-shaped question — structured lane engaged');
  }
  routes.push('keyword');
  routes.push('graph');
  if (looksExternal(query)) {
    routes.push('spider');
    notes.push('current-affairs signals — external acquisition route');
  }
  return { routes: [...new Set(routes)], reason: notes.join('; ') || 'default hybrid retrieval' };
}

/* ─────────────────────── retrieval lanes ─────────────────────── */

/** KEY MAP lane — exact record resolution. */
async function exactLane(query: string): Promise<EvidenceItem[]> {
  const hits = await resolveKeys(query);
  return hits.map((h) => ({
    source: `Key Map · ${h.displayName}`,
    kind: 'key' as const,
    text: `Canonical record "${h.canonicalKey}" (${h.kind}): ${JSON.stringify(h.resolution).slice(0, 420)}`,
    method: 'keymap/exact',
    score: 1,
  }));
}

/** Hybrid keyword lane — BM25 + TF-IDF + RRF over internal chunks. */
async function keywordLane(query: string, k: number, audience: RetrievalAudience = 'operator'): Promise<EvidenceItem[]> {
  const hits = await search(query, k, audience);
  if (hits.length === 0) return [];
  // Provenance lookup: docs that carry Spider metadata (hash/version/url).
  const docIds = new Set<string>();
  const byTitle = new Map<string, KnowledgeSearchResult[]>();
  for (const h of hits) {
    if (!byTitle.has(h.docTitle)) byTitle.set(h.docTitle, []);
    byTitle.get(h.docTitle)!.push(h);
  }
  const docs = await db.knowledgeDoc.findMany({
    where: { title: { in: [...byTitle.keys()] } },
    select: { id: true, title: true, contentHash: true, version: true, fetchedAt: true, sourceUrl: true },
  });
  for (const d of docs) docIds.add(d.id);
  const provenance = new Map(
    docs.map((d) => [d.title, d])
  );
  return hits.map((h: KnowledgeSearchResult) => {
    const prov = provenance.get(h.docTitle);
    return {
      source: h.docTitle,
      kind: 'knowledge' as const,
      text: h.text.slice(0, 500),
      score: h.score,
      method: h.method === 'fused' ? 'bm25+tfidf/rrf' : h.method,
      version: prov?.version,
      contentHash: prov?.contentHash ?? undefined,
      fetchedAt: prov?.fetchedAt?.toISOString(),
      sourceUrl: prov?.sourceUrl ?? undefined,
      chunkId: h.chunkId,
      docId: prov?.id,
    };
  });
}

const STRUCTURED_SQL = `
SELECT 'revenue_by_division' AS metric, division AS dim, ROUND(SUM(revenue)/1000000.0, 2) AS value_m
FROM ds_mer_financials GROUP BY division
UNION ALL
SELECT 'gross_margin_pct', division, ROUND(AVG(1.0*(revenue-cogs)/NULLIF(revenue,0))*100, 1)
FROM ds_mer_financials GROUP BY division
UNION ALL
SELECT 'headcount', division, COUNT(*) FROM ds_mer_employees GROUP BY division
UNION ALL
SELECT 'open_deals', stage, COUNT(*) FROM ds_mer_deals GROUP BY stage
LIMIT 24`;

/** Structured lane — read-only SQL over approved Mercury ledgers. */
async function structuredLane(): Promise<EvidenceItem[]> {
  try {
    const result = await runQuery(STRUCTURED_SQL, { log: false });
    const rows = (result.rows ?? []) as Record<string, unknown>[];
    const text = rows
      .map((r) => `${r.metric}: ${r.dim} = ${r.value_m}`)
      .join(' · ');
    return [
      {
        source: 'Meridian company ledgers (live SQL)',
        kind: 'data',
        text: text.slice(0, 1200) || '(no rows)',
        method: 'structured/sql',
      },
    ];
  } catch {
    return [];
  }
}

/** Graph lane — typed relationships between knowledge docs. */
async function graphLaneResult(query: string): Promise<EvidenceItem[]> {
  try {
    const g = await graphLane(query);
    if (g.neighbors.length === 0) return [];
    const seeds = await db.knowledgeDoc.findMany({
      where: { id: { in: g.seedDocIds } },
      select: { title: true },
    });
    return [
      {
        source: 'Knowledge graph',
        kind: 'graph',
        text:
          `Seeds: ${seeds.map((s) => s.title).join(', ')}. Linked context: ` +
          g.neighbors.map((n) => `${n.docTitle} (${n.relation}, ${n.direction})`).join(' · '),
        method: 'graph/1-hop',
      },
    ];
  } catch {
    return [];
  }
}

/**
 * SPIDER lane — real external acquisition. Discover the best official URL
 * via the search provider, fetch + hash + index it, then return freshly
 * crawled passages as evidence. Only runs when the plan flags external.
 */
async function spiderLane(query: string): Promise<EvidenceItem[]> {
  try {
    const candidates = await discoverWeb(query, 4);
    if (candidates.length === 0) return [];
    // Prefer stable doc/reference pages over churny news.
    const preferred =
      candidates.find((c) => /docs?\.|\/documentation|reference|guide/i.test(c.url)) ??
      candidates[0];

    let report;
    try {
      report = await spiderIngest({ url: preferred.url });
    } catch {
      return [
        {
          source: `Spider (discovery only — ${preferred.url})`,
          kind: 'web',
          text: candidates.map((c, i) => `[${i + 1}] ${c.title} — ${c.snippet}`.slice(0, 300)).join('\n'),
          method: 'spider/discovery',
          fetchedAt: new Date().toISOString(),
          sourceUrl: preferred.url,
        },
      ];
    }

    // Pull the freshly indexed passages back through the keyword engine.
    const hits = await search(query, 3);
    const fresh = hits.filter((h) => h.docTitle === report.page.title);
    const items: EvidenceItem[] = (fresh.length > 0 ? fresh : hits).slice(0, 3).map((h) => ({
      source: h.docTitle,
      kind: 'web' as const,
      text: h.text.slice(0, 500),
      score: h.score,
      method: 'spider/crawl+index',
      version: report.version,
      contentHash: report.hash,
      fetchedAt: new Date().toISOString(),
      sourceUrl: report.page.url,
    }));
    if (items.length === 0) {
      items.push({
        source: report.page.title,
        kind: 'web',
        text: report.page.title,
        method: 'spider/crawl+index',
        version: report.version,
        contentHash: report.hash,
        fetchedAt: new Date().toISOString(),
        sourceUrl: report.page.url,
      });
    }
    return items;
  } catch {
    return [];
  }
}

/* ─────────────────────── fusion + reranking ─────────────────────── */

const RRF_K = 60;

/**
 * Reciprocal Rank Fusion ACROSS lanes: raw relevance scores from BM25,
 * vectors, SQL and web crawls are not directly comparable — ranks are.
 * RRF is the fusion method the architecture mandates (before any learned
 * reranker is evaluated against a labelled retrieval dataset).
 */
export function fuseEvidence(items: EvidenceItem[]): EvidenceItem[] {
  // Group items by lane method family.
  const lanes: Array<(it: EvidenceItem) => boolean> = [
    (it) => it.kind === 'key',
    (it) => it.kind === 'knowledge',
    (it) => it.kind === 'data',
    (it) => it.kind === 'web',
    (it) => it.kind === 'graph',
  ];
  const scores = new Map<EvidenceItem, number>();
  for (const lane of lanes) {
    const laneItems = items.filter(lane);
    const ordered = [...laneItems].sort((a, b) => (b.score ?? 0.5) - (a.score ?? 0.5));
    ordered.forEach((it, rank) => {
      scores.set(it, (scores.get(it) ?? 0) + 1 / (RRF_K + rank + 1));
    });
  }
  return items
    .map((it) => ({ it, fused: scores.get(it) ?? 0 }))
    .sort((a, b) => b.fused - a.fused)
    .map((x) => x.it);
}

/**
 * Deterministic reranking pass over the fused list:
 *   + exact/key-map items float to the top (identity beats ranking)
 *   + freshness: web evidence fetched in the last 48h gets a boost
 *   + dedup by content hash — one version of the truth
 */
export function rerankEvidence(items: EvidenceItem[]): EvidenceItem[] {
  const seenHash = new Set<string>();
  const out: Array<{ it: EvidenceItem; score: number }> = [];
  for (const it of items) {
    if (it.contentHash) {
      if (seenHash.has(it.contentHash)) continue; // duplicate content
      seenHash.add(it.contentHash);
    }
    let score = 0;
    if (it.kind === 'key') score += 0.30; // exact resolution wins
    if (it.kind === 'data') score += 0.15; // live SQL is authoritative
    if (it.fetchedAt) {
      const ageH = (Date.now() - new Date(it.fetchedAt).getTime()) / 3_600_000;
      if (ageH < 48) score += 0.10 * (1 - ageH / 48);
    }
    if (it.method === 'spider/crawl+index') score += 0.05;
    out.push({ it, score });
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.it);
}

/* ─────────────────────── evidence pack assembly ─────────────────────── */

/** Assemble a full evidence pack for a question (route-transparent). */
export async function assembleEvidencePack(
  query: string,
  k = 5,
  opts: { plan?: OctopusPlan; audience?: RetrievalAudience } = {}
): Promise<EvidencePack> {
  const plan = opts.plan ?? null;
  const audience = opts.audience ?? 'operator';
  const routes: RouteDecision = plan
    ? { routes: plan.routes, reason: plan.reason }
    : planRoutes(query);

  const lanePromises = await Promise.allSettled([
    routes.routes.includes('exact') ? exactLane(query) : Promise.resolve([]),
    keywordLane(query, k, audience),
    routes.routes.includes('structured') ? structuredLane() : Promise.resolve([]),
    routes.routes.includes('graph') ? graphLaneResult(query) : Promise.resolve([]),
    routes.routes.includes('spider') ? spiderLane(query) : Promise.resolve([]),
  ]);

  const laneCounts: Record<string, number> = {};
  const raw: EvidenceItem[] = [];
  const laneNames: Array<[string, RetrievalRoute | 'keyword']> = [
    ['exact', 'exact'],
    ['keyword', 'keyword'],
    ['structured', 'structured'],
    ['graph', 'graph'],
    ['spider', 'spider'],
  ];
  lanePromises.forEach((res, i) => {
    const items = res.status === 'fulfilled' ? res.value : [];
    laneCounts[laneNames[i][0]] = items.length;
    raw.push(...items);
  });

  // Fusion → reranking → dedup — the pack is ordered, provenance-rich.
  const fused = rerankEvidence(fuseEvidence(raw));

  const notes = [routes.reason];
  if (routes.routes.includes('spider')) {
    notes.push('external route executed — Spider crawled, hashed and indexed live pages');
  }
  if (plan?.missingInfo?.length) {
    notes.push(`plan flagged missing info: ${plan.missingInfo.join('; ')}`);
  }

  return {
    question: query,
    routes,
    items: fused.slice(0, k + 5),
    freshAsOf: new Date().toISOString(),
    truncated: fused.length > k + 5,
    notes,
    plan: plan ?? undefined,
    laneCounts,
    fused: true,
  };
}

/* ─────────────────────── synthesis ─────────────────────── */

/**
 * Octopus X seam — grounded synthesis over the evidence pack. The reasoning
 * adapter is the model gateway; Super RAG supplies the evidence, the model
 * supplies the synthesis, the pack carries the citations.
 */
export async function synthesizeWithEvidence(
  query: string,
  pack: EvidencePack
): Promise<{ answer: string; routes: RouteDecision; items: EvidenceItem[] }> {
  const evidence = pack.items
    .map((it, i) => `[E${i + 1}] (${it.source}, ${it.method ?? it.kind}) ${it.text}`)
    .join('\n');
  const answer = await chatComplete([
    {
      role: 'system',
      content:
        'You synthesize grounded answers from an evidence pack. Cite evidence as [E1], [E2]. ' +
        'Distinguish supported facts from inference and unknowns. If the evidence does not answer ' +
        'the question, say so plainly.',
    },
    { role: 'user', content: `Question: ${query}\n\nEvidence pack:\n${evidence}` },
  ]);
  return { answer, routes: pack.routes, items: pack.items };
}

/* ─────────────────────── the full pipeline ─────────────────────── */

export interface SuperRagResult {
  question: string;
  plan: OctopusPlan;
  routes: RouteDecision;
  laneCounts: Record<string, number>;
  evidence: EvidenceItem[];
  answer: string;
  verification: VerificationResult;
  memoryProposals: Array<{ id: string; kind: string; content: string; status: string }>;
  durationMs: number;
  freshAsOf: string;
  /** MCTX shadow bundle (v0.12) — metrics only by default; the answer path
   *  is UNCHANGED (architecture §3.4). Null when MCTX is disabled or the
   *  artifact is not compiled. */
  mctx?: {
    contextId: string;
    status: string;
    usedTokens: number;
    budget: number;
    included: number;
    candidates: number;
    rag: { candidates: number; resolved: number; unresolved: number };
    omissions: number;
  } | null;
}

/**
 * The complete Super RAG pipeline — the architecture as one governed call:
 *   plan (Octopus X) → lanes (Key Map / BM25 / SQL / graph / Spider)
 *   → fusion (RRF) → rerank → evidence pack → grounded synthesis
 *   → verify (citation checks) → memory proposals (approval-gated)
 * With MCTX_ENABLED, the evidence pack is additionally compiled into a
 * token-budgeted context bundle in SHADOW MODE (metrics only — Octopus X
 * still receives the same evidence pack; rollout is a flag change).
 */
export async function superRagAnswer(args: {
  question: string;
  topK?: number;
  autoApproveMemories?: boolean;
  audience?: RetrievalAudience;
  /** Canary: synthesize from the MCTX bundle envelope instead of the raw pack. */
  useMctxContext?: boolean;
}): Promise<SuperRagResult> {
  const t0 = Date.now();
  const plan = await planRetrieval(args.question);
  const pack = await assembleEvidencePack(args.question, args.topK ?? 5, {
    plan,
    audience: args.audience,
  });

  // MCTX shadow bundle (error-contained; never breaks the RAG answer path).
  let mctxBundle: {
    contextId: string;
    status: string;
    tokenAccounting: { used: number; budget: number };
    includedCount: number;
    candidateCount: number;
    rag: { candidates: number; resolved: number; unresolved: number };
    omissions: Array<{ reference: string; reason: string }>;
  } | null = null;
  try {
    const { shadowBundleFromEvidence } = await import('../mctx/service');
    mctxBundle = shadowBundleFromEvidence(pack, {
      audience: args.audience === 'agent' ? 'agent' : 'operator',
    });
  } catch {
    mctxBundle = null;
  }

  const reasoned = await reasonOverEvidence(args.question, pack, { plan });
  const verification = verifyAnswer(reasoned.answer, pack);
  const proposals =
    verification.verdict === 'grounded' || verification.verdict === 'partially-grounded'
      ? await proposeMemoriesFromAnswer({
          query: args.question,
          answer: reasoned.answer,
          pack,
          autoApprove: args.autoApproveMemories ?? false,
        }).catch(() => [])
      : [];

  return {
    question: args.question,
    plan,
    routes: pack.routes,
    laneCounts: pack.laneCounts ?? {},
    evidence: pack.items,
    answer: reasoned.answer,
    verification,
    memoryProposals: proposals.map((p) => ({ id: p.id, kind: p.kind, content: p.content, status: p.status })),
    durationMs: Date.now() - t0,
    freshAsOf: pack.freshAsOf,
    mctx: mctxBundle
      ? {
          contextId: mctxBundle.contextId,
          status: mctxBundle.status,
          usedTokens: mctxBundle.tokenAccounting.used,
          budget: mctxBundle.tokenAccounting.budget,
          included: mctxBundle.includedCount,
          candidates: mctxBundle.candidateCount,
          rag: mctxBundle.rag,
          omissions: mctxBundle.omissions.length,
        }
      : null,
  };
}
