'use client';

/**
 * DesktopIcons.tsx - the desktop surface shortcuts.
 *
 * Desktop mode: a quiet column of glass tiles under the system bar,
 * one per primary app - the Windows muscle-memory entry point.
 *
 * Mobile mode: this becomes the home screen - a large clock, a greeting
 * and a two-column grid of every app tile (iPadOS muscle memory).
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import { APPS } from './app-registry';
import { useOsStore } from './os-store';

export function DesktopIcons() {
  const mode = useOsStore((s) => s.mode);
  const openApp = useOsStore((s) => s.openApp);
  const apps = APPS.filter((a) => a.onDesktop);

  if (mode === 'mobile') return null;

  return (
    <div
      aria-label="Desktop shortcuts"
      className="absolute left-2 top-12 z-10 flex w-32 flex-col gap-1"
    >
      {apps.map((app, i) => {
        const Icon = app.icon;
        return (
          <motion.button
            key={app.id}
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.2 + i * 0.05, duration: 0.3 }}
            onClick={() => openApp(app.id)}
            className="group flex flex-col items-center gap-1 rounded-xl p-2 transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.06] focus-visible:outline-none"
            aria-label={`Open ${app.name}`}
          >
            <span
              className="flex h-12 w-12 items-center justify-center rounded-xl border backdrop-blur-md transition-transform duration-150 group-hover:scale-105"
              style={{
                background: app.accentSoft,
                borderColor: `${app.accent}2b`,
                color: app.accent,
              }}
            >
              <Icon className="h-5 w-5" />
            </span>
            <span className="w-full truncate text-center text-[10.5px] font-medium text-zinc-300 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
              {app.name}
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}

/** Mobile home screen - the desktop's other face. */
export function MobileHome() {
  const openApp = useOsStore((s) => s.openApp);

  return (
    <div className="flex h-full flex-col overflow-y-auto px-5 pb-28 pt-16">
      <div className="mb-6 mt-4">
        <div className="makos-tabular text-5xl font-light tracking-tight text-zinc-100">
          <MobileClock />
        </div>
        <p className="mt-2 text-[13px] text-zinc-400">
          Welcome to MAKOS - your agent desktop.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {APPS.map((app, i) => {
          const Icon = app.icon;
          return (
            <motion.button
              key={app.id}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.04 * i, duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => openApp(app.id)}
              className="flex flex-col gap-2.5 rounded-2xl border border-white/8 bg-white/[0.035] p-4 text-left transition-all duration-150 hover:border-white/15 hover:bg-white/[0.06] active:scale-[0.98]"
              aria-label={`Open ${app.name}`}
            >
              <span
                className="flex h-10 w-10 items-center justify-center rounded-xl border"
                style={{
                  background: app.accentSoft,
                  borderColor: `${app.accent}30`,
                  color: app.accent,
                }}
              >
                <Icon className="h-5 w-5" />
              </span>
              <span className="flex flex-col">
                <span className="text-[13px] font-medium text-zinc-100">{app.name}</span>
                <span className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-zinc-500">
                  {app.tagline}
                </span>
              </span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

function MobileClock() {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      {now
        ? now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
        : '––:––'}
    </>
  );
}
