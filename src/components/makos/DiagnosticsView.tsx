'use client';

/**
 * DiagnosticsView - quiet test console for the 13-check
 * end-to-end diagnostics workflow (POST /api/makos/diagnostics/run).
 * Manifest-driven live checklist, per-check verdicts with expandable
 * detail, progress telemetry and a final system verdict banner.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { Activity, AlertTriangle, Check, Loader2, Play, Square, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorLine, FadeIn, KernelLabel, Panel, QUIET_EASE, Skeleton, ViewHeader } from './shared';
import { getDiagnosticsManifest, runDiagnostics } from './api';
import type { DiagCheckResult, DiagManifestCheck, DiagSummary } from './api';

/* ------------------------------ static content ----------------------------- */

const CAPABILITY_GROUPS: { label: string; detail: string }[] = [
  { label: 'Kernel & planes', detail: 'Orchestration, plane health and router integrity' },
  { label: 'Company data', detail: '8 Meridian company ledgers connected via Mercury' },
  { label: 'SQL engine + read-only guard', detail: 'Live queries over company data; mutations rejected' },
  { label: 'Knowledge retrieval', detail: 'Venus hybrid search over the policy corpus' },
  { label: 'Report tasks', detail: 'Mars report generation pipeline' },
  { label: 'Chart builds', detail: 'ATLAS visualization artifacts from live data' },
  { label: 'HUMAIN tool belt + formal reports', detail: 'Tool dispatch and formal report assembly' },
  { label: 'Z.ai GLM model link', detail: 'Live round-trip to the underlying model' },
  { label: 'Curated memory', detail: 'Write, recall and clean memory entries' },
  { label: 'Skills', detail: 'Skill library lifecycle and lookup' },
  { label: 'Governed missions', detail: 'Task Contract → plan → approval → execution → acceptance lifecycle' },
  { label: 'Persistence', detail: 'Database layer integrity across planes' },
];

type RowStatus = 'pending' | 'running' | 'pass' | 'fail' | 'warn';

const ROW_PILL: Record<RowStatus, { label: string; box: string }> = {
  pending: { label: 'Pending', box: 'border-white/[0.08] text-zinc-500' },
  running: { label: 'Running', box: 'border-amber-400/25 text-amber-300' },
  pass: { label: 'Pass', box: 'border-emerald-400/25 text-emerald-300' },
  fail: { label: 'Fail', box: 'border-[#ff4d2e]/25 text-[#ff8a70]' },
  warn: { label: 'Warn', box: 'border-amber-400/25 text-amber-300' },
};

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

/* --------------------------------- component ------------------------------- */

export function DiagnosticsView() {
  /* manifest */
  const [checks, setChecks] = React.useState<DiagManifestCheck[] | null>(null);
  const [manifestLoading, setManifestLoading] = React.useState(true);
  const [manifestError, setManifestError] = React.useState<string | null>(null);

  /* run state */
  const [results, setResults] = React.useState<Record<string, DiagCheckResult>>({});
  const [summary, setSummary] = React.useState<DiagSummary | null>(null);
  const [running, setRunning] = React.useState(false);
  const [hasRun, setHasRun] = React.useState(false);
  const [runError, setRunError] = React.useState<string | null>(null);
  const [total, setTotal] = React.useState(0);
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});

  /* elapsed ticker */
  const [elapsedMs, setElapsedMs] = React.useState(0);
  const runStartRef = React.useRef<number | null>(null);

  /* guards against unmount / superseded runs */
  const runIdRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);

  const loadManifest = React.useCallback(async () => {
    setManifestLoading(true);
    setManifestError(null);
    try {
      const res = await getDiagnosticsManifest();
      const list = Array.isArray(res?.checks) ? res.checks : [];
      if (list.length === 0) throw new Error('Empty check manifest');
      setChecks(list);
      setTotal(list.length);
    } catch (err) {
      setChecks(null);
      setManifestError(err instanceof Error ? err.message : 'Manifest unavailable');
    } finally {
      setManifestLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadManifest();
  }, [loadManifest]);

  /* abort any in-flight run when the view unmounts */
  React.useEffect(
    () => () => {
      runIdRef.current += 1;
      abortRef.current?.abort();
    },
    []
  );

  /* elapsed-seconds ticker while a run is live */
  React.useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => {
      if (runStartRef.current != null) setElapsedMs(Date.now() - runStartRef.current);
    }, 200);
    return () => window.clearInterval(t);
  }, [running]);

  async function startRun(): Promise<void> {
    if (running || !checks || checks.length === 0) return;

    const runId = ++runIdRef.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setResults({});
    setSummary(null);
    setRunError(null);
    setExpanded({});
    setRunning(true);
    setHasRun(true);
    setElapsedMs(0);
    runStartRef.current = Date.now();

    try {
      await runDiagnostics(
        (evt) => {
          if (runIdRef.current !== runId) return;
          if (evt.type === 'start') {
            setTotal(evt.total);
          } else if (evt.type === 'check') {
            setResults((prev) => ({ ...prev, [evt.check.id]: evt.check }));
          } else {
            setSummary({
              overall: evt.overall,
              passed: evt.passed,
              failed: evt.failed,
              warned: evt.warned,
              total: evt.total,
              durationMs: evt.durationMs,
            });
          }
        },
        ctrl.signal
      );
    } catch (err) {
      if (runIdRef.current !== runId) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setRunError(err instanceof Error ? err.message : 'Diagnostics run failed');
    } finally {
      if (runIdRef.current === runId) setRunning(false);
      runStartRef.current = null;
    }
  }

  /* derived */
  const completed = Object.keys(results).length;
  const progressPct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const runningCheckId =
    running && checks ? (checks.find((c) => !results[c.id])?.id ?? undefined) : undefined;

  const srStatus = running
    ? `${completed} of ${total} checks completed`
    : summary
      ? `Run complete. Overall ${summary.overall}: ${summary.passed} passed, ${summary.warned} warned, ${summary.failed} failed.`
      : '';

  const manifestUnavailable =
    !manifestLoading && (manifestError != null || !checks || checks.length === 0);

  const runLabel = running ? 'Running…' : hasRun ? 'Re-run' : 'Run full system test';

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 pb-2 sm:space-y-6 sm:pb-4">
      {/* ------------------------------- header ------------------------------- */}
      <ViewHeader
        icon={Activity}
        title="System diagnostics"
        subtitle="End-to-end verification of every MAKOS capability on the Meridian company data."
        right={
          <button
            type="button"
            onClick={() => void startRun()}
            disabled={running || !checks || checks.length === 0}
            className="focus-quiet inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.06] px-3.5 py-2 text-[13px] font-medium text-amber-200 transition-colors hover:border-amber-400/50 hover:bg-amber-400/[0.1] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {running ? (
              <Square className="size-3.5" aria-hidden />
            ) : (
              <Play className="size-3.5" aria-hidden />
            )}
            {runLabel}
          </button>
        }
      />

      {/* --------------------------- manifest loading -------------------------- */}
      {manifestLoading && (
        <Panel className="p-3">
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        </Panel>
      )}

      {/* --------------------------- manifest failure -------------------------- */}
      {manifestUnavailable && (
        <Panel className="animate-fade-rise p-4">
          <EmptyState
            icon={Activity}
            title="Diagnostics manifest unavailable"
            description="The kernel may be restarting."
            action={
              <div className="flex flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={() => void loadManifest()}
                  className="focus-quiet inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[13px] text-zinc-300 transition-colors hover:border-white/20 hover:text-zinc-100"
                >
                  <Activity className="size-3.5" aria-hidden />
                  Retry
                </button>
                {manifestError && (
                  <p className="font-mono text-[11px] text-zinc-600">{manifestError}</p>
                )}
              </div>
            }
          />
        </Panel>
      )}

      {/* ------------------------------- console ------------------------------- */}
      {checks && checks.length > 0 && (
        <>
          {/* progress */}
          <section aria-label="Run progress">
            <div className="flex items-center justify-between gap-3">
              <KernelLabel>
                {running ? 'Run in progress' : summary ? 'Run complete' : 'Full system test'}
              </KernelLabel>
              <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                {completed}/{total}
                {running ? ` · ${Math.floor(elapsedMs / 1000)}s` : ''}
              </span>
            </div>
            <div className="mt-2 h-1 rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-amber-400 transition-[width] duration-300 ease-out"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </section>

          {/* run error */}
          {runError && <ErrorLine>Run interrupted - {runError}</ErrorLine>}

          {/* live checklist */}
          <section aria-label="System check list">
            <div aria-live="polite">
              <Panel className="animate-fade-rise py-1.5">
                <ul className="divide-y divide-white/[0.05]" role="list">
                  {checks.map((check) => {
                    const result = results[check.id] ?? null;
                    const status: RowStatus = result
                      ? result.status
                      : runningCheckId === check.id
                        ? 'running'
                        : 'pending';
                    const pill = ROW_PILL[status];
                    const isOpen = expanded[check.id] ?? false;
                    return (
                      <motion.li
                        key={`${check.id}:${status}`}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.24, ease: QUIET_EASE }}
                        className="relative"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            result &&
                            setExpanded((prev) => ({ ...prev, [check.id]: !prev[check.id] }))
                          }
                          disabled={!result}
                          aria-expanded={result ? isOpen : undefined}
                          className={cn(
                            'focus-quiet relative w-full rounded-lg px-3 py-2.5 text-left transition-colors sm:px-4',
                            status === 'running' && 'bg-amber-400/[0.04]',
                            result ? 'cursor-pointer hover:bg-white/[0.02]' : 'cursor-default'
                          )}
                        >
                          {status === 'running' && (
                            <span
                              aria-hidden
                              className="absolute bottom-2 left-0 top-2 w-[2px] rounded-full bg-amber-400/70"
                            />
                          )}
                          <span className="flex items-center gap-3">
                            <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-200">
                              {check.name}
                            </span>
                            <span
                              aria-hidden
                              className="hidden shrink-0 rounded-md border border-white/[0.07] px-1.5 py-0.5 text-[11px] text-zinc-500 sm:inline-block"
                            >
                              {check.plane}
                            </span>
                            <span
                              className={cn(
                                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                                pill.box
                              )}
                            >
                              {status === 'running' && (
                                <Loader2 className="size-3 animate-spin" aria-hidden />
                              )}
                              {pill.label}
                            </span>
                            {result && (
                              <span className="w-14 shrink-0 text-right font-mono text-[11px] tabular-nums text-zinc-500">
                                {formatDuration(result.durationMs)}
                              </span>
                            )}
                          </span>
                          {result?.detail && (
                            <p
                              className={cn(
                                'mt-1.5 text-[12px] leading-relaxed text-zinc-500',
                                isOpen
                                  ? 'whitespace-pre-wrap break-words'
                                  : 'truncate'
                              )}
                            >
                              {result.detail}
                            </p>
                          )}
                        </button>
                      </motion.li>
                    );
                  })}
                </ul>
              </Panel>
              <p className="sr-only">{srStatus}</p>
            </div>
          </section>

          {/* verdict banner */}
          {summary && (
            <motion.section
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: QUIET_EASE }}
              aria-label="System verdict"
            >
              {summary.overall === 'pass' && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.05] px-4 py-3">
                  <Check className="size-4 shrink-0 text-emerald-400" aria-hidden />
                  <p className="text-[13px] font-medium text-emerald-300">
                    All systems nominal - {summary.passed}/{summary.total} checks passed in{' '}
                    <span className="font-mono tabular-nums">
                      {(summary.durationMs / 1000).toFixed(1)}s
                    </span>
                  </p>
                </div>
              )}
              {summary.overall === 'warn' && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-400/25 bg-amber-400/[0.05] px-4 py-3">
                  <AlertTriangle className="size-4 shrink-0 text-amber-400" aria-hidden />
                  <p className="text-[13px] font-medium text-amber-300">
                    Operational with warnings - {summary.passed} passed · {summary.warned} warned
                  </p>
                </div>
              )}
              {summary.overall === 'fail' && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-[#ff4d2e]/25 bg-[#ff4d2e]/[0.05] px-4 py-3">
                  <X className="size-4 shrink-0 text-[#ff4d2e]" aria-hidden />
                  <p className="text-[13px] font-medium text-[#ff8a70]">
                    Faults detected - {summary.failed} failed
                  </p>
                </div>
              )}
            </motion.section>
          )}
        </>
      )}

      {/* ------------------------ what this verifies --------------------------- */}
      <section aria-label="What this workflow verifies">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-zinc-500" aria-hidden />
          <KernelLabel>What this workflow verifies</KernelLabel>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {CAPABILITY_GROUPS.map((group, i) => (
            <FadeIn key={group.label} index={i}>
              <div className="h-full rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2.5">
                <p className="text-[13px] font-medium text-zinc-300">{group.label}</p>
                <p className="mt-1 text-[12px] leading-relaxed text-zinc-500">{group.detail}</p>
              </div>
            </FadeIn>
          ))}
        </div>
      </section>
    </div>
  );
}
