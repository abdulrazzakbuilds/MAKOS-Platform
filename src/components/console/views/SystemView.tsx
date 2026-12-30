'use client';

/**
 * System — runtime, model gateway, diagnostics and the kernel event log.
 * The operator's instrument panel: everything true, nothing decorative.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { Activity, Cpu, Gauge, Loader2, Play } from 'lucide-react';
import { Panel, PanelHeader, SectionLabel, Btn, Stat, Dot, Loading, StateBadge } from '../primitives';
import { getSystemStatus, getRuntimeSnapshot, getDiagnosticsManifest, runDiagnostics } from '@/components/makos/api';
import { kernelEvents, type KernelEvent } from '../clients';
import { fmtUptime, fmtAgo } from '../store';
import type { SystemStatus, RuntimeSnapshot } from '@/types/makos';
import type { DiagCheckResult, DiagManifestCheck, DiagStreamEvent } from '@/components/makos/api';
import { cn } from '@/lib/utils';

export function SystemView() {
  const [status, setStatus] = React.useState<SystemStatus | null>(null);
  const [runtime, setRuntime] = React.useState<RuntimeSnapshot | null>(null);
  const [manifest, setManifest] = React.useState<DiagManifestCheck[] | null>(null);
  const [results, setResults] = React.useState<DiagCheckResult[]>([]);
  const [runningDiag, setRunningDiag] = React.useState(false);
  const [events, setEvents] = React.useState<KernelEvent[]>([]);

  React.useEffect(() => {
    getSystemStatus().then(setStatus).catch(() => {});
    getRuntimeSnapshot().then(setRuntime).catch(() => {});
    getDiagnosticsManifest().then((m) => setManifest(m.checks)).catch(() => setManifest([]));
    kernelEvents(24).then(setEvents).catch(() => {});
  }, []);

  const runDiag = async () => {
    if (runningDiag) return;
    setRunningDiag(true);
    setResults([]);
    try {
      await runDiagnostics((ev: DiagStreamEvent) => {
        if (ev.type === 'check') setResults((prev) => [...prev, ev.check]);
      });
    } catch {
      /* surfaced via empty results */
    } finally {
      setRunningDiag(false);
    }
  };

  const planes = status?.planes ?? [];
  const healthy = planes.length > 0 && planes.every((p) => p.status === 'nominal');
  const passed = results.filter((r) => r.status === 'pass').length;

  return (
    <div className="mx-auto w-full max-w-[1160px] px-4 py-6 md:px-8">
      <div className="mb-5">
        <h2 className="text-[20px] font-semibold tracking-tight text-foreground">System</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Kernel health, model gateway, the full diagnostics suite and the event log.
        </p>
      </div>

      {/* Stats */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Uptime"
          value={status ? fmtUptime(status.uptimeSec) : '…'}
          tone={healthy ? 'ok' : 'warn'}
          sub={healthy ? 'all planes nominal' : 'degraded'}
        />
        <Stat label="Planes" value={planes.length || '…'} sub={planes.filter((p) => p.status === 'nominal').length + ' nominal'} />
        <Stat
          label="Model gateway"
          value={runtime?.primary?.model ?? 'GLM'}
          sub={runtime?.primary?.status === 'connected' ? 'connected' : 'Z.ai GLM'}
        />
        <Stat
          label="Diagnostics"
          value={results.length ? `${passed}/${results.length}` : manifest ? `${manifest.length} checks` : '…'}
          sub={results.length ? 'last run' : 'not run yet'}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_400px]">
        {/* Left column */}
        <div className="min-w-0 space-y-4">
          {/* Diagnostics */}
          <Panel>
            <PanelHeader
              title="Diagnostics suite"
              desc={
                results.length
                  ? `${passed} passed · ${results.length - passed} attention · ${results.reduce((a, r) => a + r.durationMs, 0)}ms`
                  : `${manifest?.length ?? '…'} end-to-end checks — data pipelines, SQL, RAG, GLM link, missions.`
              }
              actions={
                <Btn size="sm" variant="primary" onClick={runDiag} disabled={runningDiag}>
                  {runningDiag ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Run suite
                </Btn>
              }
            />
            {results.length === 0 ? (
              <div className="grid grid-cols-1 gap-1 p-3.5 sm:grid-cols-2">
                {(manifest ?? []).map((c) => (
                  <div key={c.id} className="flex items-baseline gap-2 text-[12.5px] text-muted-foreground">
                    <span className="h-px w-2 shrink-0 bg-border" />
                    <span className="truncate">{c.name}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] uppercase">{c.plane}</span>
                  </div>
                ))}
              </div>
            ) : (
              <ul className="divide-y divide-border/60">
                {results.map((r) => (
                  <motion.li
                    key={r.id}
                    initial={{ opacity: 0, x: -4 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="px-4 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <Dot tone={r.status === 'pass' ? 'ok' : r.status === 'warn' ? 'warn' : 'fail'} />
                      <span className="text-[12.5px] font-medium text-foreground">{r.name}</span>
                      <span className="ml-auto font-mono text-[10.5px] uppercase text-muted-foreground">
                        {r.plane}
                      </span>
                      <span className="w-14 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-muted-foreground">
                        {r.durationMs}ms
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 pl-4 text-[11.5px] leading-relaxed text-muted-foreground">
                      {r.detail}
                    </p>
                  </motion.li>
                ))}
              </ul>
            )}
          </Panel>

          {/* Event log */}
          <Panel>
            <PanelHeader title="Kernel event log" desc="The audit trail — every plane action, newest first." />
            {events.length === 0 ? (
              <Loading label="Reading events" />
            ) : (
              <ul className="console-scroll max-h-[380px] divide-y divide-border/60 overflow-y-auto">
                {events.map((e) => (
                  <li key={e.id} className="flex items-baseline gap-2.5 px-4 py-2">
                    <span className="shrink-0 font-mono text-[10.5px] font-medium text-primary">{e.name}</span>
                    <span className="shrink-0 font-mono text-[10px] uppercase text-muted-foreground">{e.plane}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-muted-foreground">
                      {JSON.stringify(e.payload)}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{fmtAgo(e.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        {/* Right column */}
        <div className="space-y-4">
          {/* Planes */}
          <Panel>
            <PanelHeader title="Planes" desc="Live health of every subsystem." />
            <ul className="divide-y divide-border/60">
              {planes.map((p) => (
                <li key={p.plane} className="px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Dot tone={p.status === 'nominal' ? 'ok' : p.status === 'offline' ? 'fail' : 'warn'} pulse={p.status === 'nominal'} />
                    <span className="text-[12.5px] font-medium text-foreground">{p.name}</span>
                    <span className="ml-auto font-mono text-[10.5px] uppercase text-muted-foreground">{p.status}</span>
                  </div>
                  <div className="mt-0.5 flex gap-3 pl-4 text-[10.5px] text-muted-foreground">
                    {(p.metrics ?? []).slice(0, 3).map((m) => (
                      <span key={m.label}>{m.label}: <span className="tabular-nums text-foreground/80">{m.value}</span></span>
                    ))}
                  </div>
                </li>
              ))}
              {planes.length === 0 && (
                <li className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">Booting…</li>
              )}
            </ul>
          </Panel>

          {/* Model gateway */}
          {runtime && (
            <Panel>
              <PanelHeader title="Model gateway" desc="Available inference through the Z.ai partnership." />
              <div className="space-y-2 p-3.5">
                <div className="flex items-center gap-2.5 rounded-md border border-primary/30 bg-accent px-3 py-2">
                  <Cpu className="h-3.5 w-3.5 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-foreground">{runtime.primary.model}</div>
                    <div className="text-[10.5px] text-muted-foreground">
                      {runtime.primary.provider} · {runtime.primary.role} · {runtime.primary.via}
                    </div>
                  </div>
                  <span className="ml-auto text-[10.5px] font-medium capitalize text-primary">{runtime.primary.status}</span>
                </div>
                {(runtime.local ?? []).map((m) => (
                  <div key={m.id} className="flex items-center gap-2.5 rounded-md border border-border bg-sunken px-3 py-2">
                    <Cpu className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-medium text-foreground">{m.name}</div>
                      <div className="text-[10.5px] text-muted-foreground">{m.model} · {m.baseUrl}</div>
                    </div>
                    <span className="ml-auto text-[10.5px] text-muted-foreground">
                      {m.status}
                    </span>
                  </div>
                ))}
                {runtime.agentic && (
                  <div className="rounded-md border border-border bg-sunken px-3 py-2">
                    <div className="text-[11px] font-medium text-foreground">
                      {runtime.agentic.master.name} — {runtime.agentic.master.tools} tools · {runtime.agentic.master.skills} skills
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(runtime.agentic.agents ?? []).map((a) => (
                        <span key={a.name} className="rounded border border-border bg-card px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                          {a.name} · {a.status}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Panel>
          )}

          {/* Version */}
          <Panel className="p-4">
            <SectionLabel className="mb-2">Build</SectionLabel>
            <div className="space-y-1.5 text-[12.5px] text-muted-foreground">
              <div className="flex items-center justify-between">
                <span>Kernel</span>
                <span className="font-mono text-foreground">{status?.version ?? '…'}</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Deployment</span>
                <span className="font-mono text-foreground">local-first</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Inference</span>
                <span className="font-mono text-foreground">Z.ai GLM</span>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
