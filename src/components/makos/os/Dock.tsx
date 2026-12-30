'use client';

/**
 * Dock.tsx - the MAKOS dock.
 *
 * Desktop: a centered glass pill, macOS-grade. Launchpad button on the
 * left, then every app with a running indicator dot under open windows.
 * Tap a focused app to minimize it - the taskbar contract.
 *
 * Mobile: a full-width bottom nav strip (scrollable, edge-faded) with a
 * Home button that returns to the mobile home screen.
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import { LayoutGrid, House } from 'lucide-react';
import { cn } from '@/lib/utils';
import { APPS } from './app-registry';
import { useOsStore } from './os-store';

export function Dock() {
  const mode = useOsStore((s) => s.mode);
  const windows = useOsStore((s) => s.windows);
  const focusId = useOsStore((s) => s.focusId);
  const mobileApp = useOsStore((s) => s.mobileApp);
  const openApp = useOsStore((s) => s.openApp);
  const setLaunchpad = useOsStore((s) => s.setLaunchpad);

  const openIds = React.useMemo(() => new Set(windows.map((w) => w.appId)), [windows]);

  if (mode === 'mobile') {
    return (
      <nav
        aria-label="App dock"
        className="no-scrollbar mask-fade-x fixed inset-x-0 bottom-0 z-[5100] flex items-center gap-1 overflow-x-auto border-t border-white/10 bg-black/70 px-2 pb-[max(0.375rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-2xl"
      >
        <DockIcon
          label="Home"
          active={mobileApp === null}
          running={false}
          onClick={() => useOsStore.getState().goMobileHome()}
          icon={<House className="h-5 w-5" />}
        />
        <span aria-hidden className="mx-0.5 h-7 w-px shrink-0 bg-white/10" />
        {APPS.map((app) => {
          const Icon = app.icon;
          return (
            <DockIcon
              key={app.id}
              label={app.name}
              active={mobileApp === app.id}
              running={false}
              onClick={() => openApp(app.id)}
              icon={<Icon className="h-5 w-5" />}
              accent={app.accent}
            />
          );
        })}
      </nav>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[5100] flex justify-center pb-3">
      <motion.nav
        aria-label="App dock"
        initial={{ y: 56, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.15, type: 'spring', stiffness: 300, damping: 30 }}
        className="pointer-events-auto flex items-center gap-1 rounded-2xl border border-white/10 bg-black/55 px-2 py-1.5 shadow-[0_16px_50px_-12px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
      >
        <button
          onClick={() => setLaunchpad(true)}
          className="group relative flex h-11 w-11 items-center justify-center rounded-xl text-zinc-300 transition-all duration-150 hover:-translate-y-1 hover:bg-white/10 hover:text-white"
          aria-label="Open Launchpad"
          title="Launchpad"
        >
          <LayoutGrid className="h-5 w-5" />
        </button>
        <span aria-hidden className="mx-1 h-8 w-px bg-white/10" />
        {APPS.map((app) => {
          const Icon = app.icon;
          const running = openIds.has(app.id);
          const focused = focusId === app.id && running;
          return (
            <button
              key={app.id}
              onClick={() => openApp(app.id)}
              className={cn(
                'group relative flex h-11 w-11 items-center justify-center rounded-xl transition-all duration-150 hover:-translate-y-1',
                focused ? 'bg-white/10' : 'hover:bg-white/5'
              )}
              aria-label={`${app.name}${running ? ' (open)' : ''}`}
              aria-pressed={running}
            >
              <span
                className="flex h-9 w-9 items-center justify-center rounded-lg border transition-transform duration-150 group-hover:scale-110"
                style={{
                  background: `color-mix(in srgb, ${app.accent} 16%, transparent)`,
                  borderColor: `${app.accent}38`,
                  color: app.accent,
                  boxShadow: focused ? `0 0 20px -4px ${app.accent}80` : `0 0 14px -6px ${app.accent}55`,
                }}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
              {running && (
                <span
                  aria-hidden
                  className={cn(
                    'absolute -bottom-[3px] left-1/2 h-1 -translate-x-1/2 rounded-full transition-all',
                    focused ? 'w-4' : 'w-1.5 bg-white/70'
                  )}
                  style={focused ? { background: app.accent } : undefined}
                />
              )}
              <span className="pointer-events-none absolute -top-10 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/10 bg-black/90 px-2 py-1 text-[11px] text-zinc-200 opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100">
                {app.name}
              </span>
            </button>
          );
        })}
      </motion.nav>
    </div>
  );
}

function DockIcon({
  label,
  icon,
  active,
  running,
  onClick,
  accent,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  running?: boolean;
  onClick: () => void;
  accent?: string;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'relative flex h-11 w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg transition-colors',
        active ? 'bg-white/12 text-white' : 'text-zinc-400 hover:text-white'
      )}
      aria-label={label}
      aria-current={active ? 'true' : undefined}
    >
      <span style={active && accent ? { color: accent } : undefined}>{icon}</span>
      {running !== undefined && running && (
        <span className="h-1 w-1 rounded-full bg-white" aria-hidden />
      )}
    </button>
  );
}
