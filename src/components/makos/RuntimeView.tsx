'use client';

/**
 * MAKOS Runtime - the Z.ai collaboration surface (v0.4).
 * Model gateway (primary GLM-4 + connectable local models), agentic
 * runtime (HUMAIN + mesh + planes) and hosting & servers. Everything
 * here reflects live system truth - no fabricated health.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  Boxes,
  Check,
  ChevronRight,
  Cpu,
  Database,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import type { LocalModelEndpoint, RuntimeSnapshot } from '@/types/makos';
import {
  addLocalModelEndpoint,
  checkLocalModelEndpoint,
  getRuntimeSnapshot,
  removeLocalModelEndpoint,
} from './api';
import { EmptyState, ErrorLine, FadeIn, Skeleton, StatCard, ViewHeader, QUIET_EASE } from './shared';
import { ConnectionsPanel } from './connections-panel';
import { cn } from '@/lib/utils';

/* --------------------------------- helpers -------------------------------- */

function fmtUptime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return ' - ';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function relTime(iso: string | null): string {
  if (!iso) return 'never';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return 'never';
  const m = Math.floor((Date.now() - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function statusTone(status: string): 'ok' | 'bad' | 'idle' {
  if (status === 'online' || status === 'nominal' || status === 'connected' || status === 'ready')
    return 'ok';
  if (status === 'offline' || status === 'degraded') return 'bad';
  return 'idle';
}

function StatusPill({ status }: { status: string }) {
  const tone = statusTone(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
        tone === 'ok' && 'border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300',
        tone === 'bad' && 'border-[#ff4d2e]/25 bg-[#ff4d2e]/[0.08] text-[#ff8a70]',
        tone === 'idle' && 'border-white/10 bg-white/[0.04] text-zinc-400'
      )}
    >
      <span
        className={cn(
          'size-1.5 rounded-full',
          tone === 'ok' && 'bg-emerald-400 animate-pulse-dot',
          tone === 'bad' && 'bg-[#ff4d2e]',
          tone === 'idle' && 'bg-zinc-500'
        )}
      />
      {status}
    </span>
  );
}

/* ------------------------------ section shell ------------------------------ */

function Section({
  title,
  description,
  right,
  children,
}: {
  title: string;
  description?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section>
      <div className="mb-3.5 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-200">{title}</h2>
          {description && <p className="mt-0.5 text-[13px] text-zinc-500">{description}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/* -------------------------------- the view -------------------------------- */

export function RuntimeView() {
  const { toast } = useToast();
  const [snap, setSnap] = React.useState<RuntimeSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);

  const load = React.useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    try {
      const s = await getRuntimeSnapshot();
      setSnap(s);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Runtime snapshot unavailable');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  /* ---- endpoint mutations ---- */

  const [checking, setChecking] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);

  const onCheck = React.useCallback(
    async (ep: LocalModelEndpoint) => {
      setChecking(ep.id);
      try {
        const res = await checkLocalModelEndpoint(ep.id);
        toast({
          title: res.reachable ? 'Model reachable' : 'Model unreachable',
          description: res.reachable
            ? `${ep.name} responded in ${res.endpoint.lastLatencyMs ?? ' - '} ms.`
            : `${ep.name} did not respond within 3 seconds.`,
        });
        await load(true);
      } catch (e) {
        toast({ title: 'Check failed', description: e instanceof Error ? e.message : 'Unknown error' });
      } finally {
        setChecking(null);
      }
    },
    [load, toast]
  );

  const onRemove = React.useCallback(
    async (ep: LocalModelEndpoint) => {
      setRemoving(ep.id);
      try {
        await removeLocalModelEndpoint(ep.id);
        toast({ title: 'Endpoint removed', description: `${ep.name} is no longer registered.` });
        await load(true);
      } catch (e) {
        toast({ title: 'Remove failed', description: e instanceof Error ? e.message : 'Unknown error' });
      } finally {
        setRemoving(null);
      }
    },
    [load, toast]
  );

  /* ---- connect form ---- */

  const [formOpen, setFormOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [baseUrl, setBaseUrl] = React.useState('');
  const [model, setModel] = React.useState('');
  const [connecting, setConnecting] = React.useState(false);

  const onConnect = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!name.trim() || !baseUrl.trim() || !model.trim()) return;
      setConnecting(true);
      try {
        const res = await addLocalModelEndpoint({ name, baseUrl, model });
        toast({
          title: res.reachable ? 'Model connected' : 'Registered - endpoint offline',
          description: res.reachable
            ? `${name} responded in ${res.endpoint.lastLatencyMs ?? ' - '} ms.`
            : `${name} is registered but did not respond. Check the base URL and try again.`,
        });
        setName('');
        setBaseUrl('');
        setModel('');
        setFormOpen(false);
        await load(true);
      } catch (err) {
        toast({
          title: 'Could not register endpoint',
          description: err instanceof Error ? err.message : 'Unknown error',
        });
      } finally {
        setConnecting(false);
      }
    },
    [name, baseUrl, model, load, toast]
  );

  /* -------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-8">
        <Skeleton className="h-14 w-80" />
        <Skeleton className="h-28 w-full" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (error || !snap) {
    return (
      <div className="mx-auto max-w-4xl">
        <ViewHeader icon={Cpu} title="Runtime" subtitle="Models, agent runtime and hosting" />
        <div className="mt-8 rounded-xl border border-white/[0.05] bg-white/[0.02] p-6">
          <ErrorLine>{error ?? 'Runtime snapshot unavailable.'}</ErrorLine>
          <button
            type="button"
            onClick={() => void load()}
            className="focus-quiet mt-4 inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-[13px] text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
          >
            <RefreshCw className="size-3.5" aria-hidden /> Retry
          </button>
        </div>
      </div>
    );
  }

  const { primary, local, agentic, hosting } = snap;

  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <FadeIn>
        <ViewHeader
          icon={Cpu}
          title="Runtime"
          subtitle="Models, connections and hosting - in collaboration with Z.ai"
          right={
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={refreshing}
              className="focus-quiet inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[13px] text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100 disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} aria-hidden />
              Refresh
            </button>
          }
        />
      </FadeIn>

      {/* ─────────────────────── Model connections - the real fleet ─────────────────────── */}
      <FadeIn index={1}>
        <ConnectionsPanel />
      </FadeIn>

      {/* ─────────────────────── Model gateway ─────────────────────── */}
      <FadeIn index={2}>
        <Section
          title="Model gateway"
          description="The primary reasoning model plus any local models you bring."
        >
          {/* primary */}
          <div className="quiet-card relative overflow-hidden p-5">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/40 to-transparent"
            />
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/[0.08]">
                  <Sparkles className="size-[18px] text-amber-300" aria-hidden />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-[15px] font-semibold text-zinc-100">{primary.label}</h3>
                    <StatusPill status={primary.status} />
                    <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
                      {primary.model}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-zinc-500">{primary.role}</p>
                  <p className="mt-0.5 text-[12px] text-zinc-600">{primary.via}</p>
                </div>
              </div>
            </div>
          </div>

          {/* local endpoints */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {local.length === 0 && !formOpen && (
              <div className="quiet-card col-span-full border-dashed">
                <EmptyState
                  icon={Boxes}
                  title="No local models connected"
                  description="Bring your own local models - an Ollama, LM Studio or OpenAI-compatible endpoint on this machine. MAKOS probes it and tracks its health."
                  action={
                    <button
                      type="button"
                      onClick={() => setFormOpen(true)}
                      className="focus-quiet inline-flex items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-3.5 py-2 text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
                    >
                      <Plus className="size-3.5" aria-hidden /> Connect a model
                    </button>
                  }
                />
              </div>
            )}

            {local.map((ep, i) => (
              <FadeIn key={ep.id} index={i} className="h-full">
                <div className="quiet-card flex h-full flex-col justify-between gap-4 p-4">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="flex size-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03]">
                          <HardDrive className="size-3.5 text-zinc-400" aria-hidden />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-medium text-zinc-200">{ep.name}</p>
                          <p className="font-mono text-[11px] text-zinc-600">{ep.baseUrl}</p>
                        </div>
                      </div>
                      <StatusPill status={ep.status} />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-zinc-500">
                      <span className="rounded-md border border-white/[0.07] bg-white/[0.02] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
                        {ep.model}
                      </span>
                      {ep.lastLatencyMs != null && <span>· {ep.lastLatencyMs} ms</span>}
                      <span>· checked {relTime(ep.lastCheckAt)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onCheck(ep)}
                      disabled={checking === ep.id}
                      className="focus-quiet inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1.5 text-[12px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200 disabled:opacity-50"
                    >
                      {checking === ep.id ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden />
                      ) : (
                        <RefreshCw className="size-3" aria-hidden />
                      )}
                      Check
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemove(ep)}
                      disabled={removing === ep.id}
                      className="focus-quiet inline-flex items-center gap-1.5 rounded-md border border-transparent px-2.5 py-1.5 text-[12px] text-zinc-500 transition-colors hover:border-[#ff4d2e]/30 hover:text-[#ff8a70] disabled:opacity-50"
                    >
                      {removing === ep.id ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden />
                      ) : (
                        <Trash2 className="size-3" aria-hidden />
                      )}
                      Remove
                    </button>
                  </div>
                </div>
              </FadeIn>
            ))}

            {/* connect form card / button */}
            {formOpen ? (
              <motion.form
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, ease: QUIET_EASE }}
                onSubmit={onConnect}
                className="quiet-card col-span-full space-y-3 p-4"
              >
                <div className="flex items-center justify-between">
                  <p className="text-[14px] font-medium text-zinc-200">Connect a local model</p>
                  <button
                    type="button"
                    onClick={() => setFormOpen(false)}
                    aria-label="Close"
                    className="focus-quiet flex size-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-white/[0.05] hover:text-zinc-300"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] text-zinc-500">Name</span>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Workstation GLM"
                      required
                      className="h-9 w-full rounded-lg border border-white/[0.09] bg-white/[0.02] px-3 text-[13px] text-zinc-200 placeholder:text-zinc-600 focus-quiet"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] text-zinc-500">Base URL</span>
                    <input
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="http://localhost:11434"
                      required
                      className="h-9 w-full rounded-lg border border-white/[0.09] bg-white/[0.02] px-3 font-mono text-[12.5px] text-zinc-200 placeholder:text-zinc-600 focus-quiet"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[12px] text-zinc-500">Model ID</span>
                    <input
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="glm-4-9b-chat"
                      required
                      className="h-9 w-full rounded-lg border border-white/[0.09] bg-white/[0.02] px-3 font-mono text-[12.5px] text-zinc-200 placeholder:text-zinc-600 focus-quiet"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[12px] leading-relaxed text-zinc-600">
                    OpenAI-compatible (/v1/models) or Ollama (/api/tags) endpoints are probed live.
                  </p>
                  <button
                    type="submit"
                    disabled={connecting || !name.trim() || !baseUrl.trim() || !model.trim()}
                    className="focus-quiet inline-flex items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.1] px-3.5 py-2 text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.16] disabled:opacity-50"
                  >
                    {connecting ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Check className="size-3.5" aria-hidden />
                    )}
                    {connecting ? 'Probing…' : 'Connect'}
                  </button>
                </div>
              </motion.form>
            ) : (
              local.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFormOpen(true)}
                  className="focus-quiet group flex min-h-[104px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.09] text-zinc-500 transition-colors hover:border-amber-400/30 hover:text-amber-200/80"
                >
                  <Plus className="size-4" aria-hidden />
                  <span className="text-[13px]">Connect another model</span>
                </button>
              )
            )}
          </div>
        </Section>
      </FadeIn>

      {/* ─────────────────────── Agentic runtime ─────────────────────── */}
      <FadeIn index={2}>
        <Section
          title="Agentic runtime"
          description="The master agent, its capabilities and the specialist mesh."
        >
          <div className="quiet-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/[0.08]">
                  <Zap className="size-[18px] text-amber-300" aria-hidden />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-[15px] font-semibold text-zinc-100">
                      {agentic.master.name}
                    </h3>
                    <StatusPill status={agentic.master.status} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {agentic.master.capabilities.map((c) => (
                      <span
                        key={c}
                        className="rounded-full border border-white/[0.07] bg-white/[0.02] px-2 py-0.5 text-[11.5px] text-zinc-400"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-5 font-mono tabular-nums">
                {[
                  { label: 'tools', value: agentic.master.tools },
                  { label: 'memories', value: agentic.master.memories },
                  { label: 'skills', value: agentic.master.skills },
                  { label: 'sessions', value: agentic.master.sessions },
                ].map((s) => (
                  <div key={s.label} className="text-center">
                    <p className="text-[16px] font-semibold text-zinc-200">{s.value}</p>
                    <p className="text-[10.5px] uppercase tracking-[0.06em] text-zinc-600">
                      {s.label}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* mesh agents */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {agentic.agents.map((a, i) => (
              <FadeIn key={a.name} index={i}>
                <div className="quiet-card flex items-center justify-between gap-3 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-8 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03]">
                      <Activity className="size-3.5 text-zinc-400" aria-hidden />
                    </div>
                    <div>
                      <p className="text-[14px] font-medium text-zinc-200">{a.name}</p>
                      <p className="text-[12px] text-zinc-500">{a.role}</p>
                    </div>
                  </div>
                  <StatusPill status={a.status} />
                </div>
              </FadeIn>
            ))}
          </div>

          {/* planes */}
          <div className="quiet-card mt-4 divide-y divide-white/[0.04] p-1">
            {agentic.planes.map((p) => (
              <div key={p.plane} className="flex items-center gap-4 px-4 py-3">
                <ChevronRight className="size-3.5 shrink-0 text-zinc-700" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-[13.5px] text-zinc-300">{p.name}</p>
                  <p className="truncate text-[12px] text-zinc-600">{p.role}</p>
                </div>
                <div className="hidden w-28 items-center gap-2 sm:flex">
                  <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full bg-amber-400/60 transition-[width] duration-500"
                      style={{ width: `${Math.min(100, Math.max(2, p.load))}%` }}
                    />
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-zinc-500">{p.load}%</span>
                </div>
                <StatusPill status={p.status} />
              </div>
            ))}
          </div>
        </Section>
      </FadeIn>

      {/* ─────────────────────── Hosting & servers ─────────────────────── */}
      <FadeIn index={3}>
        <Section
          title="Hosting & servers"
          description="Where this MAKOS instance runs - everything on this machine."
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="quiet-card flex items-start gap-3.5 p-4">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03]">
                <Server className="size-4 text-zinc-400" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14px] font-medium text-zinc-200">{hosting.server.name}</p>
                  <StatusPill status={hosting.server.status} />
                </div>
                <p className="mt-1 font-mono text-[12px] text-zinc-500">
                  port {hosting.server.port} · up {fmtUptime(hosting.server.uptimeSec)}
                </p>
              </div>
            </div>
            <div className="quiet-card flex items-start gap-3.5 p-4">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.03]">
                <Database className="size-4 text-zinc-400" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14px] font-medium text-zinc-200">{hosting.database.engine}</p>
                  <StatusPill status={hosting.database.status} />
                </div>
                <p className="mt-1 font-mono text-[12px] text-zinc-500">
                  {hosting.database.endpoints} model endpoint
                  {hosting.database.endpoints === 1 ? '' : 's'} registered
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Kernel" value={`v${hosting.kernel.version}`} hint={`build ${hosting.kernel.build}`} />
            <StatCard label="Queries" value={hosting.totals.queries} accentName="amber" />
            <StatCard label="Documents" value={hosting.totals.documents} accentName="emerald" />
            <StatCard label="Agent runs" value={hosting.totals.agentRuns} accentName="rose" />
          </div>
        </Section>
      </FadeIn>
    </div>
  );
}
