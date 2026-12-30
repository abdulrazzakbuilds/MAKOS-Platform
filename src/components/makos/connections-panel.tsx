'use client';

/**
 * connections-panel.tsx — the model fleet, connected for real.
 *
 * Every major provider — cloud and local — with its true brand mark.
 * The operator connects with an API key, the lane is probed live, and HQ
 * employees hired under that provider execute on the operator's own
 * account. One glance shows what's live, at what latency, with which model.
 */

import * as React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  KeyRound,
  Link2,
  Loader2,
  Plug,
  PlugZap,
  RefreshCw,
  Unplug,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { makos } from '@/lib/makos-client';
import { BrandMark, BrandTile } from './ui/brand-logos';
import { MkChip } from './ui/mk';

interface ProviderMeta {
  id: string;
  label: string;
  brand: string;
  driver: string;
  defaultBaseUrl: string;
  defaultModel: string;
  models: string[];
  keyless: boolean;
  keyUrl: string | null;
  note: string;
}

interface ConnectionMeta {
  id: string;
  providerId: string;
  label: string;
  baseUrl: string;
  hasKey: boolean;
  status: string;
  latencyMs: number;
  models: string[];
  defaultModel: string;
  lastProbeAt: string | null;
  lastError: string;
}

export function ConnectionsPanel() {
  const [providers, setProviders] = React.useState<ProviderMeta[]>([]);
  const [connections, setConnections] = React.useState<ConnectionMeta[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [testing, setTesting] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<string | null>(null); // provider id being connected

  const load = React.useCallback(async () => {
    try {
      const data = await makos.runtimeConnections();
      setProviders(data.providers ?? []);
      setConnections(data.connections ?? []);
    } catch {
      /* the panel degrades quietly */
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const connByProvider = React.useMemo(() => {
    const map = new Map<string, ConnectionMeta>();
    for (const c of connections) map.set(c.providerId, c);
    return map;
  }, [connections]);

  const testConnection = async (c: ConnectionMeta) => {
    setTesting(c.providerId);
    try {
      await makos.runtimeConnectionTest(c.id);
      await load();
    } finally {
      setTesting(null);
    }
  };

  const liveCount = connections.filter((c) => c.status === 'live').length;

  return (
    <div className="mk-surface mk-surface-accent p-5 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
            Model connections
          </div>
          <h2 className="mt-1 text-[17px] font-semibold tracking-tight text-zinc-100">
            Connect your fleet
          </h2>
          <p className="mt-0.5 max-w-lg text-[12.5px] leading-relaxed text-zinc-500">
            Bring your own API keys — employees hired under a provider execute on your account,
            end to end. Local runtimes connect with zero keys. Everything falls back to the
            stitched house lane when a lane is down.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <MkChip tone={liveCount > 0 ? 'accent' : 'neutral'} live={liveCount > 0}>
            {liveCount} live
          </MkChip>
          <button
            onClick={() => void load()}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-zinc-400 hover:text-zinc-100"
            aria-label="Refresh connections"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="mk-shimmer h-[76px] rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {providers.map((p, i) => {
            const conn = connByProvider.get(p.id);
            const live = conn?.status === 'live';
            const down = conn?.status === 'down';
            return (
              <motion.button
                key={p.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.02, duration: 0.3 }}
                onClick={() => setOpen(p.id)}
                className={cn(
                  'group relative flex items-center gap-3 rounded-xl border p-3 text-left',
                  live
                    ? 'border-[color-mix(in_oklab,var(--mk-accent)_32%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_7%,transparent)]'
                    : 'border-white/[0.07] bg-white/[0.025] hover:border-white/[0.16] hover:bg-white/[0.05]'
                )}
              >
                <BrandTile brand={p.brand} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-semibold text-zinc-100">{p.label}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px]">
                    {live ? (
                      <>
                        <span className="mk-live-dot" />
                        <span className="font-mono text-[var(--mk-accent)]">
                          {conn.latencyMs}ms
                        </span>
                        <span className="truncate text-zinc-500">{conn.defaultModel || p.defaultModel}</span>
                      </>
                    ) : down ? (
                      <>
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
                        <span className="text-rose-300/90">offline</span>
                      </>
                    ) : (
                      <>
                        <Plug className="h-3 w-3 text-zinc-500" />
                        <span className="text-zinc-500">
                          {p.keyless ? 'local · no key' : 'connect'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </motion.button>
            );
          })}
        </div>
      )}

      <AnimatePresence>
        {open ? (
          <ConnectDialog
            provider={providers.find((p) => p.id === open)}
            connection={connByProvider.get(open)}
            onClose={() => setOpen(null)}
            onSaved={async () => {
              setOpen(null);
              await load();
            }}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/* ── the connect / manage dialog ─────────────────────────────────────── */

function ConnectDialog({
  provider,
  connection,
  onClose,
  onSaved,
}: {
  provider: ProviderMeta | undefined;
  connection: ConnectionMeta | undefined;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [apiKey, setApiKey] = React.useState('');
  const [baseUrl, setBaseUrl] = React.useState(connection?.baseUrl || provider?.defaultBaseUrl || '');
  const [model, setModel] = React.useState(connection?.defaultModel || provider?.defaultModel || '');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [models, setModels] = React.useState<string[]>(connection?.models ?? provider?.models ?? []);

  if (!provider) return null;
  const isHouse = provider.driver === 'house';

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await makos.runtimeConnectionSave({
        action: 'save',
        providerId: provider.id,
        apiKey: apiKey || undefined,
        baseUrl: baseUrl || undefined,
        defaultModel: model || undefined,
      });
      if (res.error) {
        setError(res.error);
        return;
      }
      if (res.models && res.models.length > 0) setModels(res.models);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      await makos.runtimeConnectionSave({ action: 'remove', providerId: provider.id });
      await onSaved();
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="mk-surface w-full max-w-md p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandTile brand={provider.brand} size={44} />
            <div>
              <h3 className="text-[15px] font-semibold text-zinc-100">{provider.label}</h3>
              <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                {isHouse ? 'house lane · always on' : provider.keyless ? 'local runtime' : 'api lane'}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-zinc-500 hover:text-zinc-200" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-[12.5px] leading-relaxed text-zinc-400">{provider.note}</p>

        {connection?.status === 'live' ? (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--mk-accent)_28%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_8%,transparent)] px-3 py-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--mk-accent)]" />
            <span className="text-[12px] text-zinc-200">
              Live — {connection.latencyMs}ms · {connection.models.length} models discovered
            </span>
          </div>
        ) : null}
        {connection?.status === 'down' && connection.lastError ? (
          <div className="mt-4 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-[12px] text-rose-200">
            {connection.lastError.slice(0, 200)}
          </div>
        ) : null}

        <div className="mt-4 space-y-3">
          {!provider.keyless && !isHouse ? (
            <label className="block">
              <span className="mb-1 block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                API key {connection?.hasKey && !apiKey ? '(saved — leave blank to keep)' : ''}
              </span>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={connection?.hasKey ? '••••••••••••' : 'sk-…'}
                  className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] pl-9 pr-3 text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:border-[color-mix(in_oklab,var(--mk-accent)_45%,transparent)] focus:outline-none"
                />
              </div>
              {provider.keyUrl ? (
                <a
                  href={provider.keyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] text-[var(--mk-accent)] hover:underline"
                >
                  <Link2 className="h-3 w-3" /> get a key
                </a>
              ) : null}
            </label>
          ) : null}

          <label className="block">
            <span className="mb-1 block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Base URL
            </span>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={provider.defaultBaseUrl || 'http://localhost:11434'}
              className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 font-mono text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:border-[color-mix(in_oklab,var(--mk-accent)_45%,transparent)] focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="mb-1 block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Default model
            </span>
            {models.length > 0 ? (
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-[12.5px] text-zinc-100 focus:border-[color-mix(in_oklab,var(--mk-accent)_45%,transparent)] focus:outline-none"
              >
                {!models.includes(model) && model ? <option value={model}>{model}</option> : null}
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={provider.defaultModel || 'model id'}
                className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 font-mono text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:border-[color-mix(in_oklab,var(--mk-accent)_45%,transparent)] focus:outline-none"
              />
            )}
          </label>
        </div>

        {error ? (
          <div className="mt-3 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-2 text-[12px] text-rose-200">
            {error}
          </div>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-2">
          {connection ? (
            <button
              onClick={() => void disconnect()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/25 bg-rose-400/10 px-3 py-1.5 text-[12px] font-semibold text-rose-300 hover:bg-rose-400/20 disabled:opacity-50"
            >
              <Unplug className="h-3.5 w-3.5" /> Disconnect
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-[12.5px] font-semibold text-zinc-300 hover:bg-white/[0.08]"
            >
              Cancel
            </button>
            <button
              onClick={() => void save()}
              disabled={busy}
              className="mk-accent-btn inline-flex items-center gap-2 rounded-lg border px-4 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlugZap className="h-3.5 w-3.5" />}
              {isHouse ? 'Enable lane' : 'Connect & test'}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
