'use client';

/**
 * MobileStrip.tsx — the surface strip under the system bar (mobile).
 *
 * One quiet horizontal line of every surface, Overview first. The
 * active pill stays centered with a soft edge fade on both sides.
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import { useOsStore } from '../os/os-store';
import { useRoleScope } from '../os/role-scope';

export function MobileStrip() {
  const active = useOsStore((s) => s.active);
  const openApp = useOsStore((s) => s.openApp);
  const goHome = useOsStore((s) => s.goHome);

  /* v0.17 — the strip offers only the persona's entitled surfaces. */
  const { apps: scopedApps } = useRoleScope();

  const homeRef = React.useRef<HTMLButtonElement>(null);
  const pillRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});

  // keep the focused surface in view — centered like an instrument dial
  React.useEffect(() => {
    const el =
      active === null ? homeRef.current : pillRefs.current[active] ?? null;
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [active, pillRefs]);

  return (
    <div
      role="tablist"
      aria-label="Surfaces"
      className="no-scrollbar mask-fade-x relative z-10 flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.06] px-4"
    >
      <button
        ref={homeRef}
        type="button"
        role="tab"
        aria-selected={active === null}
        onClick={goHome}
        className={cn(
          'shrink-0 rounded-full px-3 py-1 text-[12px] transition-colors',
          active === null ? 'bg-white/[0.08] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
        )}
      >
        Overview
      </button>
      {scopedApps.map((app) => {
        const isActive = active === app.id;
        return (
          <button
            key={app.id}
            ref={(el) => {
              pillRefs.current[app.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => openApp(app.id)}
            className={cn(
              'shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-[12px] transition-colors',
              isActive ? 'bg-white/[0.08] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
            )}
          >
            {app.name}
          </button>
        );
      })}
    </div>
  );
}
