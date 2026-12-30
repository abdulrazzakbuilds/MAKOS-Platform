'use client';

/**
 * SystemLine.tsx — the live kernel line at the bottom of the deck.
 *
 * The one always-honest strip: system verdict, live threads, metered
 * tokens, date and clock. It replaces the computer-OS dock — this is
 * what an agent OS shows at the bottom edge: the state of the work.
 * A soft accent sweep travels the top hairline, in the kernel-line
 * language: the system is alive and watching.
 */

import * as React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';
import type { KernelHealth } from '../os/types';

export function SystemLine({
  health,
  healthError,
}: {
  health: KernelHealth | null;
  healthError: string | null;
}) {
  const reduce = useReducedMotion();
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  const clock = now
    ? now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : '––:––';
  const dateLabel = now
    ? now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
    : '';

  const allHealthy =
    !!health && health.planes.every((p) => p.healthy && !p.circuitOpen) && !healthError;

  return (
    <footer
      aria-label="System status"
      className="relative z-20 flex h-8 shrink-0 items-center gap-3.5 border-t border-white/[0.06] bg-[var(--mk-void)]/85 px-4 font-mono text-[10.5px] text-zinc-500 backdrop-blur-xl"
    >
      {/* the kernel sweep — one accent pulse travelling the top hairline */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden">
        {!reduce && (
          <motion.span
            className="absolute inset-y-0 left-0 w-2/5"
            style={{
              background:
                'linear-gradient(90deg, transparent, color-mix(in oklab, var(--mk-accent) 55%, transparent), transparent)',
            }}
            initial={{ x: '-110%' }}
            animate={{ x: '280%' }}
            transition={{ duration: 3.2, ease: 'easeInOut', repeat: Infinity }}
          />
        )}
      </span>

      <span
        className="flex items-center gap-1.5"
        title={
          allHealthy
            ? 'All systems operational'
            : healthError || 'Degraded — open System for details'
        }
      >
        <span className="relative flex h-1.5 w-1.5" aria-hidden>
          <span
            className={cn(
              'absolute inset-0 rounded-full opacity-60',
              allHealthy ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-[var(--mk-accent-2)]'
            )}
          />
          <span
            className={cn(
              'relative inline-block h-1.5 w-1.5 rounded-full',
              allHealthy ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-[var(--mk-accent-2)]'
            )}
          />
        </span>
        <span className={allHealthy ? 'text-zinc-400' : 'text-[var(--mk-accent-2)]'}>
          {allHealthy ? 'All systems nominal' : 'Needs attention'}
        </span>
      </span>

      <span aria-hidden className="text-white/[0.12]">
        |
      </span>
      <span className="makos-tabular whitespace-nowrap">
        {health ? health.activeThreads : '–'} live threads
      </span>
      <span aria-hidden className="text-white/[0.12]">
        |
      </span>
      <span
        className="makos-tabular whitespace-nowrap"
        title="Tokens metered across the system"
      >
        ⬢ {health ? abbrevNum(health.tokensUsed) : '–'} tokens
      </span>

      <div className="ml-auto flex items-center gap-3.5">
        <span className="makos-tabular hidden whitespace-nowrap sm:inline">{dateLabel}</span>
        <span className="makos-tabular text-zinc-300" aria-live="off">
          {clock}
        </span>
      </div>
    </footer>
  );
}

function abbrevNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
