'use client';

/**
 * CommandRail.tsx - the left rail of the agent deck.
 *
 * Surfaces grouped the way work moves: Direct, Work, Knowledge, System.
 * One focused surface at a time - the active row lights up in its own
 * accent, with an indicator bar that glides between rows. Keyboard hints
 * (1–9, 0) sit in quiet chips on the right edge, legible on every deck.
 * Below lg the rail collapses to icons only.
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import { MakosMark } from '../MakosLogo';
import { CLUSTERS } from '../os/app-registry';
import { useOsStore } from '../os/os-store';
import { useRoleScope } from '../os/role-scope';

export function CommandRail({ degraded }: { degraded: boolean }) {
  const active = useOsStore((s) => s.active);
  const openApp = useOsStore((s) => s.openApp);
  const goHome = useOsStore((s) => s.goHome);

  /* v0.17 - the OS-wide abstraction: the rail only offers the surfaces
     this persona's role is entitled to. Different seat, different MAKOS. */
  const { apps: scopedApps } = useRoleScope();

  const homeActive = active === null;

  return (
    <nav
      aria-label="MAKOS surfaces"
      className="makos-scroll relative z-10 hidden w-14 shrink-0 flex-col overflow-y-auto border-r border-white/[0.06] py-3 pb-16 md:flex lg:w-60 lg:px-1"
    >
      {/* Overview - the start page */}
      <button
        type="button"
        onClick={goHome}
        title="Overview - the start page"
        aria-current={homeActive ? 'page' : undefined}
        className={cn(
          'group relative flex h-9 w-full items-center justify-center gap-2.5 rounded-lg transition-colors lg:h-8 lg:justify-start lg:px-2.5',
          homeActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'
        )}
      >
        {homeActive && (
          <motion.span
            layoutId="rail-active-bar"
            aria-hidden
            className="absolute left-0 top-1/2 h-[18px] w-[3px] -translate-y-1/2 rounded-full"
            style={{
              background: 'var(--mk-accent)',
              boxShadow: '0 0 8px color-mix(in oklab, var(--mk-accent) 70%, transparent)',
            }}
            transition={{ type: 'spring', stiffness: 500, damping: 42 }}
          />
        )}
        <MakosMark size={15} className={homeActive ? '' : 'opacity-70 transition-opacity group-hover:opacity-100'} />
        <span
          className={cn(
            'hidden truncate text-[12.5px] transition-colors lg:block',
            homeActive ? 'text-zinc-100' : 'text-zinc-400 group-hover:text-zinc-200'
          )}
        >
          Overview
        </span>
      </button>

      {CLUSTERS.map((cluster) => (
        <div key={cluster.id} className="mt-1">
          <div
            aria-hidden
            className="hidden items-center gap-2 px-3 pb-1.5 pt-5 text-[9.5px] font-medium uppercase tracking-[0.2em] text-zinc-500 lg:flex"
          >
            {cluster.label}
            <span className="h-px flex-1 bg-gradient-to-r from-white/[0.09] to-transparent" />
          </div>
          {scopedApps.filter((a) => a.cluster === cluster.id).map((app) => {
            const Icon = app.icon;
            const isActive = active === app.id;
            return (
              <button
                key={app.id}
                type="button"
                onClick={() => openApp(app.id)}
                title={`${app.name} - ${app.tagline}`}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'group relative flex h-9 w-full items-center justify-center gap-2.5 rounded-lg transition-colors lg:h-8 lg:justify-start lg:px-2.5',
                  isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="rail-active-bar"
                    aria-hidden
                    className="absolute left-0 top-1/2 h-[18px] w-[3px] -translate-y-1/2 rounded-full"
                    style={{
                      background: app.accent,
                      boxShadow: `0 0 8px color-mix(in oklab, ${app.accent} 70%, transparent)`,
                    }}
                    transition={{ type: 'spring', stiffness: 500, damping: 42 }}
                  />
                )}
                <Icon
                  className={cn(
                    'h-[15px] w-[15px] shrink-0 transition-all duration-200 group-hover:scale-[1.12]',
                    isActive ? undefined : 'text-zinc-400 group-hover:text-zinc-200'
                  )}
                  style={{ color: isActive ? app.accent : undefined }}
                  aria-hidden
                />
                <span
                  className={cn(
                    'hidden min-w-0 flex-1 truncate text-left text-[12.5px] transition-colors lg:block',
                    isActive ? 'font-medium text-zinc-100' : 'text-zinc-400 group-hover:text-zinc-200'
                  )}
                >
                  {app.name}
                </span>
                {app.id === 'system' && degraded ? (
                  <span className="hidden h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--mk-accent-2)] lg:block" />
                ) : app.keyHint ? (
                  <span className="hidden shrink-0 rounded-md bg-white/[0.06] px-1.5 py-px font-mono text-[9px] leading-[1.5] text-zinc-400 transition-colors group-hover:text-zinc-300 lg:block">
                    {app.keyHint}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
