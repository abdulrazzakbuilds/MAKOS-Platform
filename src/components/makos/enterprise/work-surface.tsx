'use client';

// ═══════════════════════════════════════════════════════════════════════════
// work-surface.tsx — My Work, the OS surface for the working day (v0.19).
//
// The procurement workload is not a separate product: it arrives here, as
// the assigned work of the company's people. One seat — the persona acting
// at the system bar — bridges into the company's operations, and this
// surface carries that person's day: assigned tasks with live actions,
// the approval queue for authorised approvers, and the investigations the
// work runs through. Everything the operator does here is a real action
// confirmed by the system itself.
// ═══════════════════════════════════════════════════════════════════════════

import * as React from 'react';
import { motion } from 'framer-motion';
import { Briefcase, ClipboardList, Inbox, Loader2 } from 'lucide-react';
import { entApi, type StateResponse } from './api';
import { MyWork } from './my-work';
import { CaseWorkspace } from './case-workspace';
import { seatForPersona } from '@/lib/makos/enterprise/persona-bridge';
import { useOsStore } from '../os/os-store';
import { useRoleScope } from '../os/role-scope';

export function WorkSurface() {
  const demoMode = useOsStore((s) => s.demoMode);
  const { persona } = useRoleScope();

  const [state, setState] = React.useState<StateResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshKey, setRefreshKey] = React.useState(0);

  const seat = React.useMemo(() => seatForPersona(persona), [persona]);

  React.useEffect(() => {
    if (!demoMode) return;
    let alive = true;
    void (async () => {
      try {
        const s = await entApi.state();
        if (alive) {
          if (s.ok) { setState(s); setError(null); }
          else setError('The company work service could not be reached.');
        }
      } catch {
        if (alive) setError('The company work service is not responding.');
      }
    })();
    return () => { alive = false; };
  }, [demoMode, refreshKey]);

  const refresh = React.useCallback(() => setRefreshKey((k) => k + 1), []);

  /* ── a company of one's own (fresh setup): the day starts empty and
     honest — the surface is the same, the work has not begun yet. ── */
  if (!demoMode) {
    return (
      <FreshWorkDay />
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-4 sm:px-6">
      {/* the acting person and their seat in the operations */}
      <div className="mk-hero-band relative overflow-hidden rounded-2xl border border-[var(--mk-border)] px-5 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[var(--mk-ink-soft)]">My Work — the working day</p>
            <h2 className="mt-1 flex items-center gap-2 text-[19px] font-semibold tracking-tight text-[var(--mk-ink)] sm:text-[22px]">
              <ClipboardList className="h-5 w-5 text-[var(--mk-accent)]" />
              {persona?.fullName ?? 'Your seat'}
            </h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
              {persona?.title}
              {persona?.departmentName ? ` · ${persona.departmentName}` : ''}
              {seat ? ` · acting in company operations as ${seat.persona.title.toLowerCase()}` : ''}
            </p>
          </div>
          {state && (
            <div className="flex items-center gap-2">
              <span className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-3 py-1.5 font-mono text-[11px] text-[var(--mk-ink-soft)]">
                {state.counts.openTasks} open tasks
              </span>
              <span className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-3 py-1.5 font-mono text-[11px] text-[var(--mk-ink-soft)]">
                {state.counts.approvalsPending} awaiting approval
              </span>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-600 dark:text-rose-300">{error}</div>
      )}
      {state && !state.boot.dataReady && (
        <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
          {state.boot.dataReadyMessage ?? 'Company data import pending.'}
        </div>
      )}

      {/* no seat: this person's role carries no casework — said plainly */}
      {state && !seat && <NoSeatState fullName={persona?.fullName} departmentName={persona?.departmentName} />}

      {/* the day itself */}
      {state && seat && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="mt-4 space-y-4">
          <MyWork state={state} persona={seat.demoCode} onRefresh={refresh} />
          <CaseWorkspace state={state} persona={seat.demoCode} onRefresh={refresh} />
        </motion.div>
      )}
    </div>
  );
}

function NoSeatState({ fullName, departmentName }: { fullName?: string | null; departmentName?: string | null }) {
  return (
    <div className="mt-4 rounded-2xl border border-dashed border-[var(--mk-border)] bg-[var(--mk-sunken)] px-5 py-8 text-center">
      <Inbox className="mx-auto h-6 w-6 text-[var(--mk-ink-soft)]" />
      <p className="mt-3 text-[14px] font-semibold text-[var(--mk-ink)]">
        {fullName ? `${fullName}'s day is clear` : 'No casework on this seat'}
      </p>
      <p className="mx-auto mt-1.5 max-w-md text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
        {departmentName ? `The ${departmentName} department runs its casework through its own analysts and approvers. ` : ''}
        Switch the seat at the system bar to a working person — an analyst, an approver, a lead — and their day appears here: tasks, approvals and open investigations.
      </p>
    </div>
  );
}

function FreshWorkDay() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-16 pt-4 sm:px-6">
      <div className="mk-hero-band relative overflow-hidden rounded-2xl border border-[var(--mk-border)] px-5 py-4 sm:px-6 sm:py-5">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[var(--mk-ink-soft)]">My Work — the working day</p>
          <h2 className="mt-1 flex items-center gap-2 text-[19px] font-semibold tracking-tight text-[var(--mk-ink)] sm:text-[22px]">
            <Briefcase className="h-5 w-5 text-[var(--mk-accent)]" />
            Your workspace, ready for the first day of work
          </h2>
          <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
            Assigned tasks, approvals and investigations arrive here as your company works. Connect your data providers, define departments and roles, and the day fills itself.
          </p>
        </div>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        {[
          { title: 'Assigned work', body: 'Tasks land on the right people with acceptance criteria, due dates and a complete history.' },
          { title: 'Approvals', body: 'Proposals route to authorised approvers — never the proposer, always with evidence attached.' },
          { title: 'Investigations', body: 'Flagged items open into a full assessment: evidence, rules, verdicts and a traceable decision.' },
        ].map((c) => (
          <div key={c.title} className="rounded-2xl border border-[var(--mk-border)] bg-[var(--mk-raised)] p-4">
            <p className="text-[13px] font-semibold text-[var(--mk-ink)]">{c.title}</p>
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">{c.body}</p>
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--mk-border)] bg-[var(--mk-sunken)] px-5 py-8 text-center">
        <Loader2 className="h-4 w-4 animate-spin text-[var(--mk-ink-soft)] opacity-0" aria-hidden />
        <p className="text-[12.5px] text-[var(--mk-ink-soft)]">
          To see a fully working company, return to the gateway and enter the demonstration company.
        </p>
      </div>
    </div>
  );
}
