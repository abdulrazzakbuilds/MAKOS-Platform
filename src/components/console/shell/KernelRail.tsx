'use client';

/**
 * The Kernel Rail - the console's primary navigation.
 * Desktop: persistent left rail with grouped views. Mobile: hidden (the
 * MobileTabs strip takes over).
 */
import * as React from 'react';
import { RAIL, useConsole } from '../store';
import { cn } from '@/lib/utils';
import { MakosMark } from './MakosMark';

export function KernelRail() {
  const view = useConsole((s) => s.view);
  const setView = useConsole((s) => s.setView);

  return (
    <nav
      aria-label="Primary"
      className="hidden h-full w-[212px] shrink-0 flex-col border-r border-border bg-sidebar md:flex"
    >
      {/* Wordmark */}
      <button
        onClick={() => setView('home')}
        className="console-focus flex items-center gap-2.5 border-b border-border px-4 py-3.5 text-left"
        aria-label="MAKOS home"
      >
        <MakosMark className="h-6 w-6 shrink-0" />
        <div className="min-w-0">
          <div className="text-[14px] font-bold leading-none tracking-[0.16em] text-foreground">
            MAKOS
          </div>
          <div className="mt-1 truncate text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
            Knowledge OS
          </div>
        </div>
      </button>

      {/* Groups */}
      <div className="console-scroll flex-1 overflow-y-auto px-2.5 py-3">
        {RAIL.map((group, gi) => (
          <div key={group.label} className={gi > 0 ? 'mt-4 border-t border-border/70 pt-3' : ''}>
            <div className="px-2 pb-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {group.label}
            </div>
            <ul className="space-y-0.5">
              {group.views.map((v) => {
                const Icon = v.icon;
                const active = view === v.id;
                return (
                  <li key={v.id} className="relative">
                    <button
                      onClick={() => setView(v.id)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'console-focus group flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors',
                        active
                          ? 'bg-accent font-semibold text-accent-foreground'
                          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-[15px] w-[15px] shrink-0',
                          active ? 'text-primary' : 'text-muted-foreground/80'
                        )}
                        strokeWidth={active ? 2.2 : 1.8}
                      />
                      <span className="truncate text-[13px] font-medium">{v.label}</span>
                      {active && (
                        <span
                          aria-hidden
                          className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-primary"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      {/* Footnote */}
      <div className="border-t border-border px-4 py-3">
        <p className="text-[11px] font-medium leading-relaxed text-foreground/75">
          Local-first · Z.ai GLM inside
        </p>
      </div>
    </nav>
  );
}
