'use client';

/**
 * SystemBar.tsx — the top line of the agent deck.
 *
 * Left — the orbital mark, the MAKOS wordmark and the focused surface.
 * Right — Ask HUMAIN (the fastest way into the system), the quick
 * switcher and the release note. Mobile keeps it to identity,
 * surface, status and search. One line, always honest, never loud.
 */

import * as React from 'react';
import { Search, MessageSquareText, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MakosMark } from '../MakosLogo';
import { ReleaseNote } from '../WhatsNew';
import { APP_BY_ID } from '../os/app-registry';
import { useOsStore } from '../os/os-store';
import { ThemeStudio } from './ThemeStudio';
import { ActingSwitcher } from './ActingSwitcher';
import type { KernelHealth } from '../os/types';

export function SystemBar({
  health,
  healthError,
  onOpenPalette,
}: {
  health: KernelHealth | null;
  healthError: string | null;
  onOpenPalette: () => void;
}) {
  const mode = useOsStore((s) => s.mode);
  const active = useOsStore((s) => s.active);
  const openApp = useOsStore((s) => s.openApp);
  const goHome = useOsStore((s) => s.goHome);

  const meta = active ? APP_BY_ID[active] : null;

  const allHealthy =
    !!health && health.planes.every((p) => p.healthy && !p.circuitOpen) && !healthError;

  return (
    <header
      className={cn(
        'relative z-20 flex h-11 shrink-0 items-center gap-3 border-b border-white/[0.06] bg-[var(--mk-void)]/85 px-3 backdrop-blur-xl',
        mode === 'mobile' && 'pt-[env(safe-area-inset-top)]'
      )}
    >
      {/* identity — one tap back to the Overview */}
      <button
        type="button"
        onClick={goHome}
        className="flex shrink-0 items-center gap-2 rounded-md px-0.5 py-1 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal-300/50"
        aria-label="MAKOS — back to Overview"
        title="MAKOS — back to Overview"
      >
        <MakosMark size={17} />
        <span className="text-[11px] font-semibold tracking-[0.24em] text-zinc-100">MAKOS</span>
      </button>

      {/* focused surface — a quiet breadcrumb to where you are */}
      {meta && (
        <>
          <ChevronRight aria-hidden className="h-3 w-3 shrink-0 text-white/25" />
          <span className="flex min-w-0 items-baseline gap-2.5">
            <span className="truncate text-xs font-medium text-zinc-200">{meta.name}</span>
            <span className="hidden truncate text-[10.5px] text-zinc-500 sm:inline">
              {meta.tagline}
            </span>
          </span>
        </>
      )}

      <div className="ml-auto flex items-center gap-2">
        {mode === 'desktop' ? (
          <>
            <ActingSwitcher />
            <button
              type="button"
              onClick={() => openApp('command')}
              className="mk-accent-btn flex h-7 items-center gap-1.5 rounded-lg px-3 text-[11.5px] font-medium transition-all hover:-translate-y-px hover:shadow-[0_0_18px_-5px_var(--mk-accent)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal-300/50"
              aria-label="Ask HUMAIN — open the Command Center"
              title="Ask HUMAIN — open the Command Center"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Ask HUMAIN</span>
              <span className="sm:hidden">Ask</span>
            </button>
            <button
              type="button"
              onClick={onOpenPalette}
              className="hidden h-7 items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2 font-mono text-[10px] text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-200 md:flex"
              aria-label="Quick switcher (Ctrl+K)"
              title="Quick switcher (Ctrl+K)"
            >
              <Search className="h-3 w-3" />
              ⌘K
            </button>
            <ThemeStudio />
            <ReleaseNote />
          </>
        ) : (
          <>
            <span
              className="flex items-center"
              title={allHealthy ? 'All systems operational' : 'Needs attention — open System'}
            >
              <span
                className={cn(
                  'makos-pulse inline-block h-1.5 w-1.5 rounded-full',
                  allHealthy ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-[var(--mk-accent-2)]'
                )}
              />
            </span>
            <button
              type="button"
              onClick={onOpenPalette}
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Quick switcher"
              title="Quick switcher"
            >
              <Search className="h-4 w-4" />
            </button>
            <ThemeStudio />
          </>
        )}
      </div>
    </header>
  );
}
