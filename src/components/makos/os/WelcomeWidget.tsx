'use client';

/**
 * WelcomeWidget.tsx — the desktop briefing card.
 *
 * The business first surface: a big clock, the date, a one-line system
 * verdict, three quiet stats and two one-tap actions. Dismissable and
 * remembered. Desktop only — mobile gets the home screen instead.
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import { MessageSquareText, Target, X } from 'lucide-react';
import { MakosMark } from '../MakosLogo';
import { useOsStore } from './os-store';
import type { KernelHealth } from './types';

const DISMISS_KEY = 'makos-welcome-dismissed';

export function WelcomeWidget({ health, healthError }: { health: KernelHealth | null; healthError: string | null }) {
  const openApp = useOsStore((s) => s.openApp);
  const mode = useOsStore((s) => s.mode);
  const windowCount = useOsStore((s) => s.windows.length);
  const [dismissed, setDismissed] = React.useState(true);

  React.useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
  }, []);

  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  // Widgets yield to windows — the desktop shows its briefing only on a clear desk.
  if (mode !== 'desktop' || dismissed || windowCount > 0) return null;

  const allHealthy = !!health && health.planes.every((p) => p.healthy && !p.circuitOpen) && !healthError;

  const clock = now
    ? now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    : '––:––';
  const dateLabel = now
    ? now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
    : '';

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* private mode */
    }
    setDismissed(true);
  };

  return (
    <motion.aside
      initial={{ opacity: 0, y: -10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ delay: 0.35, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="absolute right-5 top-14 z-[9] w-[320px] rounded-2xl border border-white/10 bg-black/40 p-5 shadow-[0_24px_70px_-24px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      aria-label="System briefing"
    >
      <div className="flex items-center gap-2.5 pr-6">
        <MakosMark size={22} animate />
        <span className="text-[10px] uppercase tracking-[0.22em] text-zinc-500">
          System briefing
        </span>
      </div>

      <button
        onClick={dismiss}
        className="absolute right-2.5 top-2.5 rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/10 hover:text-white"
        aria-label="Dismiss briefing"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      <div className="makos-tabular mt-3 text-[44px] font-light leading-none tracking-tight text-zinc-50">
        {clock}
      </div>
      <p className="mt-1.5 text-[12px] text-zinc-400">{dateLabel}</p>

      <div className="mt-4 flex items-center gap-2">
        <span
          className={`makos-pulse inline-block h-1.5 w-1.5 rounded-full ${
            allHealthy ? 'bg-emerald-400' : 'bg-amber-400'
          }`}
        />
        <span className="text-[12px] text-zinc-300">
          {allHealthy ? 'All systems nominal' : 'System needs attention'}
        </span>
        {health && (
          <span className="ml-auto font-mono text-[10px] text-zinc-600">v{health.version}</span>
        )}
      </div>

      {health && (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {[
            { label: 'Threads', value: health.activeThreads },
            { label: 'Calls', value: health.llmCalls },
            { label: 'Tokens', value: abbreviate(health.tokensUsed) },
          ].map((s) => (
            <div key={s.label} className="rounded-lg border border-white/5 bg-white/[0.03] px-2.5 py-1.5">
              <div className="whitespace-nowrap text-[9px] uppercase tracking-wider text-zinc-500">{s.label}</div>
              <div className="makos-tabular whitespace-nowrap font-mono text-[13px] text-zinc-200">{s.value}</div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button
          onClick={() => openApp('command')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-teal-300/30 bg-teal-300/10 px-3 py-2 text-[12px] font-medium text-teal-200 transition-colors hover:bg-teal-300/20"
        >
          <MessageSquareText className="h-3.5 w-3.5" />
          Ask HUMAIN
        </button>
        <button
          onClick={() => openApp('missions')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[12px] font-medium text-amber-200 transition-colors hover:bg-amber-400/20"
        >
          <Target className="h-3.5 w-3.5" />
          Missions
        </button>
      </div>
    </motion.aside>
  );
}

function abbreviate(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
