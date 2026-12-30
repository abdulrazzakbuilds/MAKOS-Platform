'use client';

/**
 * run-drawer.tsx — the heartbeat run viewer.
 *
 * The tool trace, presented like a mission log: every real tool call as a
 * colored node on the timeline, with its arguments, live output, duration
 * bar and artifact links — then the operator-ready result.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, ChevronDown, Clock, Coins, Cpu, PlayCircle, X, XCircle, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { HqRunView } from '@/lib/makos/hq/types';
import { toolIcon, fmtCents, fmtTokens } from './hq-icons';

function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function StepNode({ step, maxMs }: { step: HqRunView['steps'][number]; maxMs: number }) {
  const [open, setOpen] = React.useState(false);
  const glyph = React.createElement(toolIcon(step.tool), {
    className: 'h-3.5 w-3.5',
    'aria-hidden': true,
    style: { color: step.color },
  });
  const durFrac = maxMs > 0 ? Math.max(0.06, step.ms / maxMs) : 0.06;
  const hasBody =
    Boolean(step.detail) || Object.keys(step.args ?? {}).length > 0;

  return (
    <div className="relative pl-9">
      {/* timeline rail node */}
      <span
        className="absolute left-[7px] top-1.5 flex h-4 w-4 items-center justify-center rounded-full ring-4 ring-[#0b0b0e]"
        style={{ background: step.color }}
        aria-hidden
      >
        <span className="h-1.5 w-1.5 rounded-full bg-black/70" />
      </span>

      <button
        type="button"
        onClick={() => hasBody && setOpen((v) => !v)}
        className={cn(
          'group w-full rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-left transition-colors',
          hasBody ? 'cursor-pointer hover:border-white/[0.12] hover:bg-white/[0.04]' : 'cursor-default'
        )}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
            style={{ background: `${step.color}1f`, boxShadow: `inset 0 0 0 1px ${step.color}33` }}
          >
            {glyph}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-2">
              <span className="truncate text-[13px] font-medium text-zinc-100">
                {step.toolLabel}
              </span>
              <span
                className="shrink-0 rounded px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wide"
                style={{ color: step.ok ? '#34d399' : '#fb7185', background: step.ok ? 'rgba(52,211,153,0.1)' : 'rgba(251,113,133,0.1)' }}
              >
                {step.ok ? 'ok' : 'error'}
              </span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-zinc-500">
                {step.ms}ms
              </span>
            </span>
            <span className="mt-0.5 line-clamp-2 break-words text-[11.5px] leading-snug text-zinc-400">
              {step.summary}
            </span>
          </span>
          {hasBody ? (
            <ChevronDown
              className={cn('h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          ) : null}
        </div>

        {/* duration bar */}
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/[0.04]">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${durFrac * 100}%`,
              background: `linear-gradient(90deg, ${step.color}55, ${step.color})`,
            }}
          />
        </div>
      </button>

      <AnimatePresence initial={false}>
        {open && hasBody ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="mt-1.5 space-y-2 rounded-xl border border-white/[0.06] bg-black/40 p-3">
              {Object.keys(step.args ?? {}).length > 0 ? (
                <div>
                  <div className="mb-1 text-[9.5px] font-medium uppercase tracking-[0.15em] text-zinc-500">
                    Arguments
                  </div>
                  <pre className="makos-scroll max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-teal-300/80">
                    {JSON.stringify(step.args, null, 2)}
                  </pre>
                </div>
              ) : null}
              {step.detail ? (
                <div>
                  <div className="mb-1 text-[9.5px] font-medium uppercase tracking-[0.15em] text-zinc-500">
                    Tool output
                  </div>
                  <pre className="makos-scroll max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-zinc-300">
                    {step.detail}
                  </pre>
                </div>
              ) : null}
              {step.artifactId ? (
                <div className="flex items-center gap-1.5 text-[11px] text-amber-300/90">
                  <Zap className="h-3 w-3" aria-hidden />
                  Artifact {step.artifactId.slice(-8)} produced
                </div>
              ) : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export function RunDrawer({ run, onClose }: { run: HqRunView | null; onClose: () => void }) {
  const totalMs = React.useMemo(() => {
    if (!run) return 0;
    const start = new Date(run.startedAt).getTime();
    const end = run.finishedAt ? new Date(run.finishedAt).getTime() : Date.now();
    return Math.max(0, end - start);
  }, [run]);

  const maxMs = React.useMemo(
    () => (run ? Math.max(1, ...run.steps.map((s) => s.ms)) : 1),
    [run]
  );

  return (
    <AnimatePresence>
      {run ? (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
            onClick={onClose}
            aria-hidden
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 300 }}
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col border-l border-white/[0.08] bg-[var(--mk-panel)]"
            role="dialog"
            aria-label={`Run detail — ${run.taskTitle}`}
          >
            {/* header */}
            <div className="flex items-start gap-3 border-b border-white/[0.06] p-5">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-semibold text-black/80"
                style={{ background: run.employeeColor }}
              >
                {run.employeeName.slice(0, 2).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold text-zinc-100">
                  {run.taskTitle}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                  <span className="text-zinc-400">{run.employeeName}</span>
                  <span className="flex items-center gap-1"><Cpu className="h-3 w-3" aria-hidden />{run.model}</span>
                  <span className="flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden />{(totalMs / 1000).toFixed(1)}s</span>
                  <span className="flex items-center gap-1"><Zap className="h-3 w-3" aria-hidden />{fmtTokens(run.tokensUsed)} tok</span>
                  <span className="flex items-center gap-1"><Coins className="h-3 w-3" aria-hidden />{fmtCents(run.costCents)}</span>
                  <span>{relTime(run.startedAt)}</span>
                </div>
              </div>
              <span
                className="flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-wide"
                style={
                  run.status === 'succeeded'
                    ? { color: '#34d399', background: 'rgba(52,211,153,0.12)' }
                    : run.status === 'failed'
                      ? { color: '#fb7185', background: 'rgba(251,113,133,0.12)' }
                      : { color: '#fbbf24', background: 'rgba(251,191,36,0.12)' }
                }
              >
                {run.status === 'succeeded' ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : run.status === 'failed' ? <XCircle className="h-3 w-3" aria-hidden /> : <PlayCircle className="h-3 w-3" aria-hidden />}
                {run.status}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="shrink-0 rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
                aria-label="Close run detail"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {/* body */}
            <div className="makos-scroll flex-1 overflow-y-auto p-5">
              {run.steps.length === 0 ? (
                <p className="text-[13px] text-zinc-500">
                  No tool calls in this run — the employee answered directly.
                </p>
              ) : (
                <>
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-[10.5px] font-medium uppercase tracking-[0.18em] text-zinc-500">
                      Tool trace — {run.steps.length} call{run.steps.length === 1 ? '' : 's'}
                    </h3>
                    <span className="flex items-center gap-2 font-mono text-[10px] text-zinc-600">
                      {run.fromStep > 0 && (
                        <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-amber-300">
                          resumed from step {run.fromStep}
                        </span>
                      )}
                      trigger: {run.trigger}
                    </span>
                  </div>
                  <div className="relative space-y-2.5 before:absolute before:left-[14px] before:top-2 before:bottom-2 before:w-px before:bg-white/[0.08]">
                    {run.steps.map((step) => (
                      <StepNode key={step.idx} step={step} maxMs={maxMs} />
                    ))}
                  </div>
                </>
              )}

              {/* result */}
              <div className="mt-5 rounded-2xl border border-white/[0.07] bg-gradient-to-b from-white/[0.04] to-transparent p-4">
                <h3 className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.18em] text-zinc-500">
                  Employee report
                </h3>
                <div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-zinc-200">
                  {run.result || '(no report produced)'}
                </div>
              </div>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}
