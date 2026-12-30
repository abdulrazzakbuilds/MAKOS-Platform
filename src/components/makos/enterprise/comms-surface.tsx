'use client';

// ═══════════════════════════════════════════════════════════════════════════
// comms-surface.tsx — Communication, the OS surface for company channels
// (v0.19).
//
// The work runs through conversation: department channels stay private to
// their departments, cross-department exchange is governed, and every
// message carries its origin — an employee, the system, or a MAKOS agent.
// One seat at the system bar decides who is speaking; membership is
// evaluated server-side on every read and write, so the boundary is real.
// ═══════════════════════════════════════════════════════════════════════════

import * as React from 'react';
import { motion } from 'framer-motion';
import { MessagesSquare } from 'lucide-react';
import { entApi, type StateResponse } from './api';
import { Communication } from './communication';
import { seatForPersona } from '@/lib/makos/enterprise/persona-bridge';
import { useOsStore } from '../os/os-store';
import { useRoleScope } from '../os/role-scope';

export function CommsSurface() {
  const demoMode = useOsStore((s) => s.demoMode);
  const { persona } = useRoleScope();

  const [state, setState] = React.useState<StateResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const seat = React.useMemo(() => seatForPersona(persona), [persona]);

  React.useEffect(() => {
    if (!demoMode) return;
    let alive = true;
    void (async () => {
      try {
        const s = await entApi.state();
        if (alive) {
          if (s.ok) { setState(s); setError(null); }
          else setError('The communication service could not be reached.');
        }
      } catch {
        if (alive) setError('The communication service is not responding.');
      }
    })();
    return () => { alive = false; };
  }, [demoMode]);

  /* ── fresh setup: channels appear as the company communicates ── */
  if (!demoMode) {
    return (
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 sm:px-6">
        <div className="mk-hero-band relative overflow-hidden rounded-2xl border border-[var(--mk-border)] px-5 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[var(--mk-ink-soft)]">Communication</p>
            <h2 className="mt-1 flex items-center gap-2 text-[19px] font-semibold tracking-tight text-[var(--mk-ink)] sm:text-[22px]">
              <MessagesSquare className="h-5 w-5 text-[var(--mk-accent)]" />
              Department channels, ready to open
            </h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
              Each department gets its own channel the moment it is created. Company announcements and system notices complete the picture — membership is enforced on every message.
            </p>
          </div>
        </div>
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--mk-border)] bg-[var(--mk-sunken)] px-5 py-8 text-center">
          <p className="text-[12.5px] text-[var(--mk-ink-soft)]">
            To see a company communicating, return to the gateway and enter the demonstration company.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 sm:px-6">
      <div className="mk-hero-band relative overflow-hidden rounded-2xl border border-[var(--mk-border)] px-5 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[var(--mk-ink-soft)]">Communication</p>
            <h2 className="mt-1 flex items-center gap-2 text-[19px] font-semibold tracking-tight text-[var(--mk-ink)] sm:text-[22px]">
              <MessagesSquare className="h-5 w-5 text-[var(--mk-accent)]" />
              Where the work coordinates
            </h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
              Department channels stay private to their departments; cross-department exchange is governed, never silent. Messages carry their origin — employee, system or MAKOS agent.
            </p>
          </div>
          {persona && (
            <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2 text-right">
              <p className="text-[12px] font-semibold leading-tight text-[var(--mk-ink)]">{persona.fullName}</p>
              <p className="text-[10px] leading-tight text-[var(--mk-ink-soft)]">{persona.title}</p>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-600 dark:text-rose-300">{error}</div>
      )}

      {state && !seat && (
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--mk-border)] bg-[var(--mk-sunken)] px-5 py-8 text-center">
          <p className="text-[14px] font-semibold text-[var(--mk-ink)]">This seat is listening, not speaking</p>
          <p className="mx-auto mt-1.5 max-w-md text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
            {persona?.fullName} may read the open channels, but the working conversation belongs to the departments doing the work. Switch the seat at the system bar to speak as a member.
          </p>
        </div>
      )}

      {state && seat && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="mt-4">
          <Communication state={state} persona={seat.demoCode} />
        </motion.div>
      )}
    </div>
  );
}
