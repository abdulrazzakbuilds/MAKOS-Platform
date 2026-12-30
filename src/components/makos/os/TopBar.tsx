'use client';

/**
 * TopBar.tsx — the MAKOS system bar.
 *
 * Desktop: slim glass menubar. Left — the orbital mark, MAKOS wordmark and
 * the focused app. Right — a quiet system tray: kernel status, tokens,
 * quick switch, release note, clock. Technical telemetry stays behind
 * tooltips; the business surface stays clean.
 *
 * Mobile: same identity row, compact tray (status dot + clock).
 */

import * as React from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MakosMark } from '../MakosLogo';
import { ReleaseNote } from '../WhatsNew';
import { APP_BY_ID } from './app-registry';
import { useOsStore } from './os-store';
import type { KernelHealth } from './types';

export function TopBar({
  health,
  healthError,
  onOpenPalette,
}: {
  health: KernelHealth | null;
  healthError: string | null;
  onOpenPalette: () => void;
}) {
  const mode = useOsStore((s) => s.mode);
  const focusId = useOsStore((s) => s.focusId);
  const mobileApp = useOsStore((s) => s.mobileApp);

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

  const activeApp =
    mode === 'mobile' ? (mobileApp ? APP_BY_ID[mobileApp] : null) : focusId ? APP_BY_ID[focusId] : null;

  const allHealthy =
    !!health && health.planes.every((p) => p.healthy && !p.circuitOpen) && !healthError;

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-[5000] flex items-center gap-3 border-b border-white/8 bg-black/45 px-3 backdrop-blur-xl',
        mode === 'mobile'
          ? 'h-11 pt-[env(safe-area-inset-top)]'
          : 'h-10'
      )}
    >
      <MakosMark size={mode === 'mobile' ? 18 : 16} className="shrink-0" />
      <span className="text-xs font-semibold tracking-[0.22em] text-zinc-100">MAKOS</span>

      {activeApp && (
        <>
          <span aria-hidden className="text-white/20">·</span>
          <span className="truncate text-xs text-zinc-400">{activeApp.name}</span>
        </>
      )}

      <div className="ml-auto flex items-center gap-2.5">
        {/* status — one quiet dot for the whole business */}
        <span
          className="flex items-center gap-1.5"
          title={
            allHealthy
              ? 'All systems operational'
              : healthError
                ? healthError
                : 'Degraded — open System for details'
          }
        >
          <span
            className={cn(
              'makos-pulse inline-block h-1.5 w-1.5 rounded-full',
              allHealthy ? 'bg-emerald-400' : 'bg-amber-400'
            )}
          />
          {mode === 'desktop' && (
            <span className="hidden text-[11px] text-zinc-400 lg:inline">
              {allHealthy ? 'All systems nominal' : 'Needs attention'}
            </span>
          )}
        </span>

        {mode === 'desktop' && health && (
          <span
            className="makos-tabular hidden font-mono text-[11px] text-zinc-500 xl:inline"
            title={`${health.tokensUsed.toLocaleString()} tokens metered · ${health.llmCalls} model calls`}
          >
            ⬢ {abbrevNum(health.tokensUsed)}
          </span>
        )}

        {mode === 'desktop' && (
          <>
            <button
              onClick={onOpenPalette}
              className="hidden items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200 md:flex"
              aria-label="Quick switcher (Ctrl+K)"
              title="Quick switcher (Ctrl+K)"
            >
              <Search className="h-3 w-3" />
              <span className="font-mono">⌘K</span>
            </button>
            <ReleaseNote />
            <span className="makos-tabular hidden font-mono text-[11px] text-zinc-400 sm:inline">
              {dateLabel}
            </span>
          </>
        )}

        <span className="makos-tabular font-mono text-[12px] text-zinc-200" aria-live="off">
          {clock}
        </span>
      </div>
    </header>
  );
}

function abbrevNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
