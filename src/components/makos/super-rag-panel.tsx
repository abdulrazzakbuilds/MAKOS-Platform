'use client';

/**
 * super-rag-panel.tsx — the MAKOS Super RAG control surface (v0.9).
 *
 * The architecture as a living panel:
 *   Octopus X plans → five retrieval lanes (Key Map / BM25 / SQL / graph /
 *   Spider crawl) → RRF fusion → rerank → evidence pack → grounded
 *   synthesis → citation verifier → approval-gated memory proposals.
 * Plus the Spider source registry: approved external pages, hashed and
 * versioned on every crawl.
 */

import * as React from 'react';
import {
  AlertTriangle,
  Check,
  Globe,
  Hash,
  Layers,
  Loader2,
  Network,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import { Section } from './legacy-shared';
import { useRoleScope } from './os/role-scope';

/* ── lane colors (the five retrieval routes) ───────────────────────── */

const LANE_META: Record<string, { label: string; color: string }> = {
  exact: { label: 'Key Map', color: '#2dd4bf' },
  keyword: { label: 'BM25+Vector', color: '#10b981' },
  structured: { label: 'SQL', color: '#f59e0b' },
  graph: { label: 'Graph', color: '#a78bfa' },
  spider: { label: 'Spider', color: '#38bdf8' },
};

const KIND_COLOR: Record<string, string> = {
  key: '#2dd4bf',
  knowledge: '#10b981',
  data: '#f59e0b',
  web: '#38bdf8',
  graph: '#a78bfa',
};

type RagResult = Awaited<ReturnType<typeof makos.superRagQuery>>;

/* ── the panel ──────────────────────────────────────────────────────── */

export function SuperRagPanel() {
  const [question, setQuestion] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<RagResult | null>(null);

  const [sources, setSources] = React.useState<
    Array<{
      id: string;
      label: string;
      url: string;
      kind: string;
      status: string;
      lastCrawledAt: string | null;
      lastHash: string | null;
      lastVersion: number;
    }>
  >([]);
  const [crawlingId, setCrawlingId] = React.useState<string | null>(null);
  const [newUrl, setNewUrl] = React.useState('');
  const [newLabel, setNewLabel] = React.useState('');

  const [proposals, setProposals] = React.useState<
    Array<{ id: string; kind: string; content: string; sourceRefs: string[]; status: string }>
  >([]);

  /* v0.18 — within-section abstraction: business roles get the clean ask
     surface (question, grounded answer, sources); the engineering panels
     (retrieval lanes, source crawling, memory governance) are for the
     administrators who run the machinery. */
  const { tier } = useRoleScope();
  const engineeringVisible = tier === 'admin' || tier === 'owner';

  const loadSources = React.useCallback(() => {
    makos
      .spiderSources()
      .then((d) => setSources(d.sources))
      .catch(() => undefined);
  }, []);

  const loadProposals = React.useCallback(() => {
    makos
      .superRagProposals()
      .then((d) => setProposals(d.proposals.filter((p) => p.status === 'pending')))
      .catch(() => undefined);
  }, []);

  React.useEffect(() => {
    loadSources();
    loadProposals();
  }, [loadSources, loadProposals]);

  const runPipeline = async () => {
    const q = question.trim();
    if (!q) return;
    setRunning(true);
    setResult(null);
    try {
      const r = await makos.superRagQuery(q);
      setResult(r);
      loadProposals();
      toast.success('Super RAG pipeline complete', {
        description: `${r.routes.routes.join(' + ')} · ${r.evidence.length} evidence items · ${r.verification.verdict}`,
      });
    } catch (err) {
      toast.error('Super RAG failed', {
        description: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setRunning(false);
    }
  };

  const crawl = async (sourceId: string) => {
    setCrawlingId(sourceId);
    try {
      const d = await makos.spiderCrawl(sourceId);
      toast.success('Spider crawl complete', {
        description: `${d.report.page.title.slice(0, 52)} — v${d.report.version}, ${d.report.chunkCount} chunks, hash ${d.report.hash.slice(0, 8)}…`,
      });
      loadSources();
    } catch (err) {
      toast.error('Crawl failed', {
        description: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setCrawlingId(null);
    }
  };

  const addSource = async () => {
    const url = newUrl.trim();
    const label = newLabel.trim() || new URL(url).host;
    if (!/^https?:\/\//.test(url)) {
      toast.error('A valid http(s) URL is required.');
      return;
    }
    try {
      await makos.spiderAddSource({ url, label });
      toast.success('Source approved for Spider');
      setNewUrl('');
      setNewLabel('');
      loadSources();
    } catch (err) {
      toast.error('Could not add source', {
        description: err instanceof Error ? err.message : 'unknown error',
      });
    }
  };

  const decide = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await makos.superRagDecide(id, decision);
      toast.success(decision === 'approve' ? 'Memory approved — persisted' : 'Memory rejected');
      loadProposals();
    } catch {
      toast.error('Decision failed');
    }
  };

  return (
    <Section
      title={engineeringVisible ? 'Super RAG' : 'Ask your documents'}
      subtitle={
        engineeringVisible
          ? 'Octopus X plans · five retrieval lanes · fusion and rerank · citation verifier · approval-gated memory. Spider brings knowledge in, MAKOS organises it, Octopus X reasons over it, Memory preserves it.'
          : 'Ask a question and get the grounded answer — every source the answer came from is listed, and when the documents do not contain the answer, the system says so.'
      }
      plane="venus"
    >
      <div className="space-y-4">
        {/* ── the ask ── */}
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" aria-hidden />
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !running && void runPipeline()}
              placeholder={
                engineeringVisible
                  ? 'Ask across key map, documents, SQL, graph and the live web — e.g. did Acme change its API rate limit?'
                  : 'Ask your documents — e.g. what is our retention period for audit logs?'
              }
              className={cn(
                'h-10 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] pl-9 pr-3',
                'text-[12.5px] text-zinc-200 outline-none transition-colors',
                'focus:border-teal-300/40 placeholder:text-zinc-600'
              )}
              aria-label="Ask your documents"
            />
          </div>
          <button
            type="button"
            onClick={() => void runPipeline()}
            disabled={running || !question.trim()}
            className={cn(
              'flex h-10 items-center gap-2 rounded-xl px-4 text-[12px] font-semibold',
              'bg-teal-400/90 text-[#ffffff] transition-colors hover:bg-teal-300 dark:text-[#022c26]',
              'disabled:opacity-50'
            )}
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
            {running ? 'working…' : engineeringVisible ? 'Run pipeline' : 'Get the answer'}
          </button>
        </div>

        {result && (
          <div className="space-y-3.5">
            {/* business view: the verdict + answer + sources, nothing else */}
            {!engineeringVisible && (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-2 py-1 text-[10.5px] font-semibold',
                      result.verification.verdict === 'grounded'
                        ? 'bg-emerald-400/15 text-emerald-300'
                        : result.verification.verdict === 'partially-grounded'
                          ? 'bg-amber-400/15 text-amber-300'
                          : 'bg-rose-400/15 text-rose-300'
                    )}
                  >
                    <ShieldCheck className="h-3 w-3" aria-hidden />
                    {result.verification.verdict === 'grounded'
                      ? 'Grounded in your documents'
                      : result.verification.verdict === 'partially-grounded'
                        ? 'Partially grounded'
                        : 'Not grounded'}
                  </span>
                  <span className="text-[10.5px] text-zinc-500">{result.evidence.length} sources</span>
                </div>
                <div className="makos-scroll max-h-72 overflow-y-auto whitespace-pre-wrap text-[12.5px] leading-relaxed text-zinc-300">
                  {result.answer}
                </div>
                {result.evidence.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-2.5">
                    {result.evidence.slice(0, 6).map((it, i) => (
                      <div key={`${it.source}-${i}`} className="flex items-baseline gap-2 text-[11px] text-zinc-400">
                        <span className="shrink-0 font-mono text-[9.5px] text-zinc-600">{i + 1}</span>
                        <span className="truncate">{it.source}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* engineering view: plan + lanes + memory proposals */}
            {engineeringVisible && (
              <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-white/[0.05] px-2 py-1 font-mono text-[10px] text-zinc-400">
                intent: {result.plan.intent}
              </span>
              {Object.entries(LANE_META).map(([lane, meta]) => {
                const count = result.laneCounts[lane] ?? 0;
                const active = (result.routes.routes as string[]).includes(lane);
                return (
                  <span
                    key={lane}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-medium transition-opacity',
                      !active && 'opacity-35'
                    )}
                    style={{
                      color: meta.color,
                      background: `color-mix(in oklab, ${meta.color} 12%, transparent)`,
                      border: `1px solid color-mix(in oklab, ${meta.color} 30%, transparent)`,
                    }}
                  >
                    <Layers className="h-3 w-3" aria-hidden />
                    {meta.label}
                    <span className="font-mono">{count}</span>
                  </span>
                );
              })}
              <span className="ml-auto font-mono text-[10px] text-zinc-500">
                {result.durationMs}ms · fused+reranked
              </span>
            </div>

            {/* evidence pack */}
            <div>
              <h4 className="mb-2 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                <Network className="h-3 w-3" aria-hidden />
                Evidence pack — {result.evidence.length} item(s)
              </h4>
              <div className="space-y-1.5">
                {result.evidence.map((it, i) => (
                  <div
                    key={`${it.source}-${i}`}
                    className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-4.5 min-w-4.5 items-center justify-center rounded px-1 font-mono text-[9.5px] font-bold"
                        style={{
                          color: KIND_COLOR[it.kind] ?? '#a1a1aa',
                          background: `color-mix(in oklab, ${KIND_COLOR[it.kind] ?? '#a1a1aa'} 15%, transparent)`,
                        }}
                      >
                        E{i + 1}
                      </span>
                      <span className="truncate text-[11.5px] font-medium text-zinc-200">{it.source}</span>
                      {it.method && (
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] text-zinc-500">
                          {it.method}
                        </span>
                      )}
                      {it.version !== undefined && it.version > 0 && (
                        <span className="flex items-center gap-1 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] text-zinc-500">
                          <Hash className="h-2.5 w-2.5" aria-hidden />
                          v{it.version}
                        </span>
                      )}
                      {it.fetchedAt && (
                        <span className="ml-auto shrink-0 font-mono text-[9px] text-zinc-600">
                          {new Date(it.fetchedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">{it.text}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* verdict + answer */}
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'flex items-center gap-1.5 rounded-md px-2 py-1 text-[10.5px] font-semibold',
                    result.verification.verdict === 'grounded'
                      ? 'bg-emerald-400/15 text-emerald-300'
                      : result.verification.verdict === 'partially-grounded'
                        ? 'bg-amber-400/15 text-amber-300'
                        : 'bg-rose-400/15 text-rose-300'
                  )}
                >
                  <ShieldCheck className="h-3 w-3" aria-hidden />
                  {result.verification.verdict}
                </span>
                <span className="text-[10.5px] text-zinc-500">{result.verification.note}</span>
              </div>
              <div className="max-h-72 overflow-y-auto makos-scroll whitespace-pre-wrap text-[12.5px] leading-relaxed text-zinc-300">
                {result.answer}
              </div>
            </div>

            {/* fresh memory proposals from this run */}
            {result.memoryProposals.length > 0 && (
              <div className="rounded-xl border border-fuchsia-400/15 bg-fuchsia-400/[0.03] p-3">
                <h4 className="mb-2 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                  <Sparkles className="h-3 w-3 text-fuchsia-300" aria-hidden />
                  Memory proposals from this run
                </h4>
                {result.memoryProposals.map((p) => (
                  <div key={p.id} className="flex items-start gap-2 py-1">
                    <span className="mt-0.5 rounded bg-fuchsia-400/15 px-1.5 py-0.5 font-mono text-[9px] text-fuchsia-300">
                      {p.kind}
                    </span>
                    <p className="flex-1 text-[11.5px] leading-relaxed text-zinc-300">{p.content}</p>
                  </div>
                ))}
              </div>
            )}
              </>
            )}
          </div>
        )}

        {/* ── spider sources + approval queue side by side (engineering) ── */}
        {engineeringVisible && (
        <div className="grid gap-3.5 lg:grid-cols-2">
          {/* spider registry */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
            <h4 className="mb-2.5 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
              <Globe className="h-3 w-3 text-sky-300" aria-hidden />
              Spider sources — approved external knowledge
            </h4>
            <div className="space-y-1.5">
              {sources.map((src) => (
                <div
                  key={src.id}
                  className="flex items-center gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2"
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      src.lastCrawledAt ? 'bg-emerald-400' : 'bg-zinc-600'
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] font-medium text-zinc-200">{src.label}</div>
                    <div className="truncate font-mono text-[9.5px] text-zinc-600">{src.url}</div>
                  </div>
                  {src.lastVersion > 0 && (
                    <span className="shrink-0 font-mono text-[9.5px] text-zinc-500">v{src.lastVersion}</span>
                  )}
                  {src.lastHash && (
                    <span className="shrink-0 font-mono text-[9.5px] text-zinc-600">{src.lastHash.slice(0, 6)}…</span>
                  )}
                  <button
                    type="button"
                    onClick={() => void crawl(src.id)}
                    disabled={crawlingId === src.id}
                    className={cn(
                      'flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[10px] font-medium',
                      'bg-sky-400/15 text-sky-300 transition-colors hover:bg-sky-400/25 disabled:opacity-50'
                    )}
                    title="Crawl, hash and index this source now"
                  >
                    {crawlingId === src.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                    ) : (
                      <Globe className="h-3 w-3" aria-hidden />
                    )}
                    {src.lastCrawledAt ? 're-crawl' : 'crawl'}
                  </button>
                </div>
              ))}
              {/* add source */}
              <div className="flex gap-1.5 pt-1">
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="label"
                  className="h-8 w-28 shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 text-[11px] text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-sky-300/40"
                  aria-label="Source label"
                />
                <input
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://docs.example.com"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 text-[11px] text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-sky-300/40"
                  aria-label="Source URL"
                />
                <button
                  type="button"
                  onClick={() => void addSource()}
                  className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-sky-400/25 bg-sky-400/10 px-2.5 text-[11px] text-sky-300 transition-colors hover:bg-sky-400/20"
                >
                  <Plus className="h-3 w-3" aria-hidden />
                  add
                </button>
              </div>
            </div>
          </div>

          {/* memory approval queue */}
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
            <h4 className="mb-2.5 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
              <AlertTriangle className="h-3 w-3 text-amber-300" aria-hidden />
              Memory proposals — Octopus X proposes, the operator governs
            </h4>
            {proposals.length === 0 ? (
              <p className="text-[11.5px] text-zinc-600">
                No pending proposals. Run the pipeline — grounded answers propose reusable memories here.
              </p>
            ) : (
              <div className="space-y-1.5">
                {proposals.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-start gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2"
                  >
                    <span className="mt-0.5 shrink-0 rounded bg-amber-400/15 px-1.5 py-0.5 font-mono text-[9px] text-amber-300">
                      {p.kind}
                    </span>
                    <p className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-zinc-300">{p.content}</p>
                    <span className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={() => void decide(p.id, 'approve')}
                        className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-400/15 text-emerald-300 transition-colors hover:bg-emerald-400/30"
                        title="Approve — persist to memory"
                        aria-label="Approve memory"
                      >
                        <Check className="h-3 w-3" aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => void decide(p.id, 'reject')}
                        className="flex h-6 w-6 items-center justify-center rounded-md bg-rose-400/15 text-rose-300 transition-colors hover:bg-rose-400/30"
                        title="Reject"
                        aria-label="Reject memory"
                      >
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </Section>
  );
}
