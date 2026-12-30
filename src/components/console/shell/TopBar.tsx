'use client';

/**
 * Top bar — the console's command strip.
 * View title, live kernel status, global search trigger, theme, avatar.
 */
import * as React from 'react';
import { Check, Search, Sun, Moon } from 'lucide-react';
import { useConsole, viewDef, fmtUptime } from '../store';
import type { SystemStatus } from '@/types/makos';
import { Dot } from '../primitives';
import { cn } from '@/lib/utils';
import { MakosGlyph } from './MakosMark';

export function TopBar({ status }: { status: SystemStatus | null }) {
  const view = useConsole((s) => s.view);
  const setView = useConsole((s) => s.setView);
  const setPaletteOpen = useConsole((s) => s.setPaletteOpen);
  const theme = useConsole((s) => s.theme);
  const setTheme = useConsole((s) => s.setTheme);
  const def = viewDef(view);

  const planes = status?.planes ?? [];
  const healthy = planes.length > 0 && planes.every((p) => p.status === 'nominal');

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-card px-3 md:px-4">
      {/* Mobile mark */}
      <button
        onClick={() => setView('home')}
        className="console-focus flex items-center gap-2 text-primary md:hidden"
        aria-label="MAKOS home"
      >
        <MakosGlyph className="h-6 w-6" />
      </button>

      {/* View title */}
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="truncate text-[14px] font-semibold tracking-tight text-foreground">
          {def.label}
        </h1>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {/* Global search / command palette trigger */}
        <button
          onClick={() => setPaletteOpen(true)}
          className={cn(
            'console-focus hidden h-8 items-center gap-2 rounded-md border border-border bg-sunken px-2.5',
            'text-[12.5px] text-muted-foreground transition-colors hover:border-hairline-strong hover:text-foreground sm:flex'
          )}
          aria-label="Open command palette"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="pr-6">Search or run…</span>
          <span className="kbd">⌘K</span>
        </button>
        <button
          onClick={() => setPaletteOpen(true)}
          className="console-focus flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:hidden"
          aria-label="Search"
        >
          <Search className="h-4 w-4" />
        </button>

        {/* Kernel status */}
        <div
          className="hidden items-center gap-2 rounded-md border border-border bg-sunken px-2.5 py-1 lg:flex"
          title={healthy ? 'All planes nominal' : 'Degraded — see System'}
        >
          <Dot tone={healthy ? 'ok' : 'warn'} pulse={healthy} />
          <span className="font-mono text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
            kernel
          </span>
          <span className="text-[11.5px] tabular-nums text-foreground/80">
            {status ? fmtUptime(status.uptimeSec) : '…'}
          </span>
        </div>

        {/* Theme toggle */}
        <button
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          className="console-focus flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* Operator */}
        <div
          className="flex h-8 w-8 items-center justify-center rounded-full border border-border bg-accent text-[11px] font-bold text-accent-foreground"
          title="Operator — MAKOS workspace"
        >
          OP
        </div>
      </div>
    </header>
  );
}

/** The kernel line — a 2px live heartbeat strip under the top bar. */
export function KernelLine() {
  const busy = useConsole((s) => s.kernelBusy);
  return (
    <div className="kernel-line shrink-0" data-active={busy} aria-hidden>
      {/* Segmented ticks — reads like instrumentation, quietly */}
      <div
        className="absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            'repeating-linear-gradient(90deg, transparent 0 11px, var(--border) 11px 12px)',
        }}
      />
    </div>
  );
}

export { Check };
