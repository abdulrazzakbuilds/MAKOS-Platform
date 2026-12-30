'use client';

/**
 * context-engine.tsx — the MCTX Context Intelligence surface (v0.12).
 *
 * The internal core as a living panel: the compiled `.mctx` artifact (a
 * standard SQLite database — application_id 1296258136, format 1.0.0), its
 * generations, the source registry, the query playground (token-budgeted
 * bundles with locators, sufficiency and expansion handles), integrity
 * verification, and the portable artifact download (the community format).
 */

import * as React from 'react';
import {
  BadgeCheck,
  Boxes,
  Database,
  Download,
  FileSearch,
  Layers3,
  Loader2,
  Package,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  UnfoldVertical,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import { Section } from './legacy-shared';

type MctxStatusData = Awaited<ReturnType<typeof makos.mctxStatus>>;
type BundleData = Awaited<ReturnType<typeof makos.mctxQuery>>;
type SourceRow = NonNullable<Awaited<ReturnType<typeof makos.mctxSources>>['sources'][number]>;

const STATUS_TONE: Record<string, string> = {
  sufficient: 'bg-emerald-400/15 text-emerald-300',
  partial: 'bg-amber-400/15 text-amber-300',
  insufficient: 'bg-rose-400/15 text-rose-300',
};

const VIS_TONE: Record<string, string> = {
  public: 'text-emerald-300',
  workspace: 'text-sky-300',
  restricted: 'text-amber-300',
  confidential: 'text-rose-300',
};

const PROFILE_OPTIONS = ['general_qa', 'coding', 'architecture', 'document_research', 'agent_handoff'];

export function ContextEnginePanel() {
  const [status, setStatus] = React.useState<MctxStatusData | null>(null);
  const [sources, setSources] = React.useState<SourceRow[]>([]);
  const [compiling, setCompiling] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [verifyReport, setVerifyReport] = React.useState<Awaited<ReturnType<typeof makos.mctxVerify>> | null>(null);

  // Query playground state.
  const [query, setQuery] = React.useState('');
  const [profileId, setProfileId] = React.useState('general_qa');
  const [budget, setBudget] = React.useState(4000);
  const [audience, setAudience] = React.useState<'operator' | 'agent'>('operator');
  const [running, setRunning] = React.useState(false);
  const [bundle, setBundle] = React.useState<BundleData | null>(null);
  const [expanded, setExpanded] = React.useState<BundleData | null>(null);
  const [expanding, setExpanding] = React.useState(false);
  const [showRendered, setShowRendered] = React.useState(false);

  const loadStatus = React.useCallback(() => {
    makos
      .mctxStatus()
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  const loadSources = React.useCallback(() => {
    makos
      .mctxSources(100)
      .then((d) => setSources(d.sources))
      .catch(() => undefined);
  }, []);

  React.useEffect(() => {
    loadStatus();
    loadSources();
  }, [loadStatus, loadSources]);

  const compile = async () => {
    setCompiling(true);
    try {
      const r = await makos.mctxCompile();
      toast.success('Corpus compiled into .mctx', {
        description: `${r.knowledgeDocs} knowledge docs + ${r.documents} documents · ${r.createdGeneration ? 'new generation committed' : 'no change (idempotent)'} · ${r.durationMs}ms`,
      });
      loadStatus();
      loadSources();
    } catch (err) {
      toast.error('Compile failed', { description: err instanceof Error ? err.message : 'unknown error' });
    } finally {
      setCompiling(false);
    }
  };

  const runQuery = async () => {
    const q = query.trim();
    if (!q) return;
    setRunning(true);
    setBundle(null);
    setExpanded(null);
    try {
      const b = await makos.mctxQuery(q, { profileId, tokenBudget: budget, audience });
      setBundle(b);
      toast[b.status === 'insufficient' ? 'warning' : 'success'](`Context bundle: ${b.status}`, {
        description: `${b.includedCount}/${b.candidateCount} candidates included · ${b.tokenAccounting.used}/${b.tokenAccounting.budget} tokens · ${b.tokenAccounting.method}`,
      });
    } catch (err) {
      toast.error('Context query failed', { description: err instanceof Error ? err.message : 'unknown error' });
    } finally {
      setRunning(false);
    }
  };

  const expand = async () => {
    if (!bundle?.expandHandle) return;
    setExpanding(true);
    try {
      const e = await makos.mctxExpand(bundle.expandHandle, 2500);
      setExpanded(e as unknown as BundleData);
      toast.success('Handle expanded', {
        description: `${e.items.length} items · ${e.tokenAccounting.used}/${e.tokenAccounting.budget} tokens`,
      });
    } catch (err) {
      toast.error('Expansion failed', { description: err instanceof Error ? err.message : 'unknown error' });
    } finally {
      setExpanding(false);
    }
  };

  const verify = async () => {
    setVerifying(true);
    try {
      const report = await makos.mctxVerify(true);
      setVerifyReport(report);
      toast[report.ok ? 'success' : 'error'](report.ok ? 'Artifact verified' : 'Verification FAILED', {
        description: report.ok ? `${report.checks.length} checks passed (deep)` : 'See the check list for failures',
      });
    } catch (err) {
      toast.error('Verify failed', { description: err instanceof Error ? err.message : 'unknown error' });
    } finally {
      setVerifying(false);
    }
  };

  const compiled = status?.compiled ?? false;

  return (
    <Section
      title="Context Engine"
      subtitle="MCTX — the .mctx context-intelligence core compiled around Super RAG. Sources are compiled once into a portable, verifiable SQLite artifact; every task retrieves the smallest sufficient, source-traceable evidence within a strict token budget."
      plane="venus"
    >
      <div className="space-y-4">
        {/* ── artifact identity + actions ── */}
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-md bg-teal-400/15 px-2 py-1 font-mono text-[10px] font-semibold text-teal-300">
              <Package className="h-3 w-3" aria-hidden />
              .mctx · format {status?.format.version ?? '1.0.0'}
            </span>
            <span className="rounded-md bg-white/[0.05] px-2 py-1 font-mono text-[10px] text-zinc-400">
              app_id 1296258136
            </span>
            <span className="rounded-md bg-white/[0.05] px-2 py-1 font-mono text-[10px] text-zinc-400">
              mode {status?.format.mode ?? 'workspace-index'}
            </span>
            {status?.generation && (
              <span className="flex items-center gap-1 rounded-md bg-violet-400/10 px-2 py-1 font-mono text-[10px] text-violet-300">
                <Layers3 className="h-3 w-3" aria-hidden />
                gen {status.generation.id.slice(4, 16)}…
              </span>
            )}
            <span className={cn(
              'flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-semibold',
              compiled ? 'bg-emerald-400/15 text-emerald-300' : 'bg-zinc-400/10 text-zinc-400'
            )}>
              <BadgeCheck className="h-3 w-3" aria-hidden />
              {compiled ? 'compiled' : 'not compiled'}
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void compile()}
                disabled={compiling}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11px] font-semibold',
                  'bg-teal-400/90 text-black transition-colors hover:bg-teal-300 disabled:opacity-50'
                )}
              >
                {compiling ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RefreshCw className="h-3 w-3" aria-hidden />}
                {compiling ? 'compiling…' : 'Compile corpus'}
              </button>
              <button
                type="button"
                onClick={() => void verify()}
                disabled={verifying || !compiled}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2.5 text-[11px] font-medium text-zinc-300',
                  'transition-colors hover:bg-white/[0.08] disabled:opacity-50'
                )}
              >
                {verifying ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <ShieldCheck className="h-3 w-3" aria-hidden />}
                Verify
              </button>
              <a
                href="/api/makos/mctx/artifact"
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-md border border-sky-400/25 bg-sky-400/10 px-2.5 text-[11px] text-sky-300',
                  'transition-colors hover:bg-sky-400/20',
                  !compiled && 'pointer-events-none opacity-50'
                )}
                title="Download the portable .mctx artifact (community format)"
              >
                <Download className="h-3 w-3" aria-hidden />
                .mctx
              </a>
            </div>
          </div>

          {/* counts strip */}
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
            {[
              { label: 'sources', value: status?.counts.sources ?? 0, tone: 'text-zinc-200' },
              { label: 'revisions', value: status?.counts.revisions ?? 0, tone: 'text-zinc-200' },
              { label: 'units', value: status?.counts.units ?? 0, tone: 'text-teal-300' },
              { label: 'chunks', value: status?.counts.chunks ?? 0, tone: 'text-teal-300' },
              { label: 'symbols', value: status?.counts.symbols ?? 0, tone: 'text-sky-300' },
              { label: 'edges', value: status?.counts.edges ?? 0, tone: 'text-violet-300' },
            ].map((c) => (
              <div key={c.label} className="rounded-lg border border-white/[0.05] bg-white/[0.02] px-2 py-1.5">
                <div className={cn('font-mono text-[15px] font-bold leading-none', c.tone)}>{c.value}</div>
                <div className="mt-1 text-[9px] uppercase tracking-[0.12em] text-zinc-600">{c.label}</div>
              </div>
            ))}
          </div>

          {/* verify report */}
          {verifyReport && (
            <div className="mt-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
              <div className="mb-1.5 flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                <ShieldCheck className="h-3 w-3" aria-hidden />
                Deep verification — {verifyReport.checks.filter((c) => c.status === 'pass').length}/{verifyReport.checks.length} checks passed
              </div>
              <div className="grid gap-1 sm:grid-cols-2">
                {verifyReport.checks.map((c) => (
                  <div key={c.check} className="flex items-center gap-1.5 font-mono text-[10px]">
                    <span className={c.status === 'pass' ? 'text-emerald-400' : 'text-rose-400'}>
                      {c.status === 'pass' ? '✓' : '✗'}
                    </span>
                    <span className="text-zinc-300">{c.check}</span>
                    <span className="truncate text-zinc-600">{c.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── query playground ── */}
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
          <h4 className="mb-2.5 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
            <FileSearch className="h-3 w-3 text-teal-300" aria-hidden />
            Context query — smallest sufficient evidence within a token budget
          </h4>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !running && void runQuery()}
                placeholder="e.g. How does authentication validate access tokens? or an exact symbol name"
                className={cn(
                  'h-10 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] pl-9 pr-3',
                  'text-[12.5px] text-zinc-200 outline-none transition-colors',
                  'focus:border-teal-300/40 placeholder:text-zinc-600'
                )}
                aria-label="MCTX context query"
              />
            </div>
            <select
              value={profileId}
              onChange={(e) => setProfileId(e.target.value)}
              className="h-10 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2 text-[11.5px] text-zinc-300 outline-none focus:border-teal-300/40"
              aria-label="Context profile"
            >
              {PROFILE_OPTIONS.map((p) => (
                <option key={p} value={p} className="bg-zinc-900">
                  {p}
                </option>
              ))}
            </select>
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value as 'operator' | 'agent')}
              className="h-10 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2 text-[11.5px] text-zinc-300 outline-none focus:border-teal-300/40"
              aria-label="Audience"
              title="agent audience never sees private/restricted knowledge"
            >
              <option value="operator" className="bg-zinc-900">operator</option>
              <option value="agent" className="bg-zinc-900">agent</option>
            </select>
            <div className="flex h-10 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3">
              <input
                type="number"
                min={200}
                max={20000}
                step={500}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value) || 4000)}
                className="w-16 bg-transparent font-mono text-[11.5px] text-zinc-200 outline-none"
                aria-label="Token budget"
              />
              <span className="text-[10px] text-zinc-600">tokens</span>
            </div>
            <button
              type="button"
              onClick={() => void runQuery()}
              disabled={running || !query.trim() || !compiled}
              className={cn(
                'flex h-10 items-center gap-2 rounded-xl px-4 text-[12px] font-semibold',
                'bg-teal-400/90 text-black transition-colors hover:bg-teal-300',
                'disabled:opacity-50'
              )}
            >
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
              {running ? 'packing…' : 'Build bundle'}
            </button>
          </div>

          {bundle && (
            <div className="mt-3 space-y-3">
              {/* accounting bar */}
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('rounded-md px-2 py-1 text-[10.5px] font-semibold', STATUS_TONE[bundle.status] ?? 'bg-zinc-400/10 text-zinc-400')}>
                  {bundle.status}
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {bundle.tokenAccounting.used} / {bundle.tokenAccounting.budget} tokens (margin {bundle.tokenAccounting.margin})
                </span>
                <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-500">
                  {bundle.tokenAccounting.method} · {bundle.tokenAccounting.tokenizerId}
                </span>
                <span className="font-mono text-[10px] text-zinc-600">
                  {bundle.includedCount}/{bundle.candidateCount} candidates
                </span>
                {bundle.omissions.length > 0 && (
                  <span className="rounded bg-amber-400/10 px-1.5 py-0.5 font-mono text-[9.5px] text-amber-300">
                    {bundle.omissions.length} omitted
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void expand()}
                  disabled={!bundle.expandHandle || expanding}
                  className={cn(
                    'ml-auto flex h-6.5 items-center gap-1.5 rounded-md border border-violet-400/25 bg-violet-400/10 px-2.5 text-[10.5px] font-medium text-violet-300',
                    'transition-colors hover:bg-violet-400/20 disabled:opacity-50'
                  )}
                  title="Progressive expansion — a signed, expiring integrity handle"
                >
                  {expanding ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <UnfoldVertical className="h-3 w-3" aria-hidden />}
                  expand context
                </button>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-teal-400 to-sky-400 transition-all"
                  style={{ width: `${Math.min(100, (bundle.tokenAccounting.used / bundle.tokenAccounting.budget) * 100)}%` }}
                />
              </div>

              {/* bundle items */}
              <div className="space-y-1.5">
                {bundle.items.map((item, i) => (
                  <div key={item.chunkId} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex h-4.5 min-w-4.5 items-center justify-center rounded bg-teal-400/15 px-1 font-mono text-[9.5px] font-bold text-teal-300">
                        {i + 1}
                      </span>
                      <span className="truncate text-[11.5px] font-medium text-zinc-200">{item.title}</span>
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] text-zinc-500">
                        {item.kind} · {item.source.chunkKind} · {item.level}
                      </span>
                      <span className="truncate font-mono text-[9px] text-zinc-600">{item.source.locatorText}</span>
                      <span className="ml-auto shrink-0 font-mono text-[9.5px] text-zinc-500">
                        ~{item.tokenCount}t · {item.retrieval.reasons[0]}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-zinc-400">
                      {item.content}
                    </p>
                  </div>
                ))}
                {bundle.items.length === 0 && (
                  <p className="text-[11.5px] text-zinc-600">
                    No matching evidence — the engine says insufficient instead of padding the prompt.
                  </p>
                )}
              </div>

              {/* expansion result */}
              {expanded && (
                <div className="rounded-lg border border-violet-400/20 bg-violet-400/[0.03] p-2.5">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="rounded bg-violet-400/15 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-violet-300">
                      expanded
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      {expanded.tokenAccounting?.used ?? 0} / {expanded.tokenAccounting?.budget ?? 0} tokens · {expanded.items?.length ?? 0} items
                    </span>
                  </div>
                  {(expanded.items ?? []).slice(0, 5).map((it, i) => (
                    <div key={i} className="flex items-center gap-2 py-0.5">
                      <span className="truncate text-[11px] text-zinc-300">{it.title}</span>
                      <span className="ml-auto shrink-0 font-mono text-[9px] text-zinc-600">{it.source?.locatorText}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* rendered envelope toggle */}
              <button
                type="button"
                onClick={() => setShowRendered((v) => !v)}
                className="flex items-center gap-1.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:text-zinc-300"
              >
                <Layers3 className="h-3 w-3" aria-hidden />
                {showRendered ? 'hide' : 'show'} the exact token-counted envelope (untrusted-evidence labeled)
              </button>
              {showRendered && (
                <pre className="max-h-72 overflow-auto makos-scroll whitespace-pre-wrap rounded-lg border border-white/[0.06] bg-black/40 p-3 font-mono text-[10px] leading-relaxed text-zinc-400">
                  {bundle.rendered}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* ── source registry ── */}
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
          <h4 className="mb-2.5 flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
            <Database className="h-3 w-3 text-sky-300" aria-hidden />
            Compiled sources — {sources.length} · mapped to the Super RAG corpus
          </h4>
          {sources.length === 0 ? (
            <p className="text-[11.5px] text-zinc-600">
              No sources compiled yet — run <span className="text-zinc-400">Compile corpus</span> to build the artifact from the
              existing Super RAG knowledge index and workspace documents.
            </p>
          ) : (
            <div className="max-h-64 space-y-1 overflow-y-auto makos-scroll pr-1">
              {sources.map((src) => (
                <div
                  key={src.sourceId}
                  className="flex items-center gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5"
                >
                  <Boxes className="h-3 w-3 shrink-0 text-zinc-600" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] font-medium text-zinc-200">{src.displayName}</div>
                    <div className="truncate font-mono text-[9px] text-zinc-600">{src.logicalUri}</div>
                  </div>
                  <span className="shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9px] text-zinc-500">
                    {src.sourceKind}
                  </span>
                  <span className={cn('shrink-0 font-mono text-[9px]', VIS_TONE[src.visibility] ?? 'text-zinc-500')}>
                    {src.visibility}
                  </span>
                  <span className="shrink-0 font-mono text-[9.5px] text-zinc-500">
                    {src.unitCount}u/{src.chunkCount}c
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}
