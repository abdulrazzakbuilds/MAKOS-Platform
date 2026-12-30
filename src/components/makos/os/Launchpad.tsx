'use client';

/**
 * Launchpad.tsx — the full-screen app launcher.
 *
 * Blurred deep-space overlay, live search, one calm grid of every MAKOS
 * app. Opens apps and closes itself. Esc / backdrop click dismisses.
 */

import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search } from 'lucide-react';
import { APPS } from './app-registry';
import { useOsStore } from './os-store';

export function Launchpad() {
  const open = useOsStore((s) => s.launchpadOpen);
  const setLaunchpad = useOsStore((s) => s.setLaunchpad);
  const openApp = useOsStore((s) => s.openApp);
  const [query, setQuery] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      setQuery('');
      const t = setTimeout(() => inputRef.current?.focus(), 60);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setLaunchpad(false);
      };
      window.addEventListener('keydown', onKey);
      return () => {
        clearTimeout(t);
        window.removeEventListener('keydown', onKey);
      };
    }
  }, [open, setLaunchpad]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return APPS;
    return APPS.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.tagline.toLowerCase().includes(q) ||
        a.plane.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[6000] flex flex-col items-center justify-center overflow-y-auto bg-black/60 px-6 py-16 backdrop-blur-2xl"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.18 } }}
          onClick={() => setLaunchpad(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Launchpad"
        >
          <motion.div
            initial={{ y: 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 10, opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
            className="my-auto flex w-full max-w-4xl flex-col items-center py-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative w-full max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search MAKOS…"
                className="h-10 w-full rounded-xl border border-white/10 bg-white/[0.06] pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-teal-300/40 focus:outline-none focus:ring-1 focus:ring-teal-300/30"
                aria-label="Search apps"
              />
            </div>

            <div className="mt-10 grid w-full grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filtered.map((app, i) => {
                const Icon = app.icon;
                return (
                  <motion.button
                    key={app.id}
                    initial={{ opacity: 0, y: 16, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ delay: 0.03 * i, duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                    onClick={() => {
                      openApp(app.id);
                      setLaunchpad(false);
                    }}
                    className="group flex flex-col items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-white/[0.05] focus-visible:bg-white/[0.05] focus-visible:outline-none"
                    aria-label={`Open ${app.name}`}
                  >
                    <span
                      className="flex h-14 w-14 items-center justify-center rounded-2xl border transition-all duration-200 group-hover:scale-110"
                      style={{
                        background: app.accentSoft,
                        borderColor: `${app.accent}33`,
                        color: app.accent,
                        boxShadow: `0 8px 30px -12px ${app.accent}55`,
                      }}
                    >
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="flex flex-col items-center gap-0.5 text-center">
                      <span className="text-[13px] font-medium text-zinc-100">{app.name}</span>
                      <span className="max-w-[16ch] text-[10px] leading-snug text-zinc-500">
                        {app.tagline}
                      </span>
                    </span>
                  </motion.button>
                );
              })}
            </div>

            {filtered.length === 0 && (
              <p className="mt-16 text-sm text-zinc-500">No apps match “{query}”.</p>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
