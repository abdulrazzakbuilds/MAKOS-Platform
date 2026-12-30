'use client';

// ═══════════════════════════════════════════════════════════════════════════
// demo-run.tsx — the working demo run (v0.19).
//
// The demo is not a slideshow and not a pre-played showcase: the operator
// runs the company. This panel is the guided run — every step is a real
// action performed as a working person, on the standard surfaces the
// company uses every day: My Work and Communication. The system itself
// confirms completion (a case exists, an action executed, a decision was
// approved, a message was posted). When all four are done the operator
// has personally taken a flagged purchase from cold start to verified
// action and told the team — procurement work, felt end to end.
// ═══════════════════════════════════════════════════════════════════════════

import * as React from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  CircleDashed,
  ListChecks,
  RotateCcw,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { StateResponse } from './api';
import { useOsStore } from '../os/os-store';
import type { AppId } from '../os/os-store';

export type DemoStepId = 'assess' | 'propose' | 'approve' | 'message';

interface StepDef {
  id: DemoStepId;
  n: number;
  title: string;
  hint: string;
  /** The standard surface the step happens on. */
  app: Extract<AppId, 'work' | 'comms'>;
}

const STEPS: StepDef[] = [
  {
    id: 'assess',
    n: 1,
    title: 'Open your work and run the first investigation',
    hint: 'Enter as Priya Nair, Procurement Analyst. In My Work, take a flagged purchase item and run the MAKOS assessment — watch the reasoning core work over the evidence: facts, rules, verdicts.',
    app: 'work',
  },
  {
    id: 'propose',
    n: 2,
    title: 'Propose the follow-up action',
    hint: 'With the assessment in hand, propose what should happen next. Separation of duties applies — you cannot approve your own proposal.',
    app: 'work',
  },
  {
    id: 'approve',
    n: 3,
    title: 'Approve it from another seat',
    hint: 'Switch the seat at the system bar to Daniel Okafor, Finance Approver, and approve from the queue in My Work. After the action executes, the system re-reads the record and verifies the result.',
    app: 'work',
  },
  {
    id: 'message',
    n: 4,
    title: 'Tell the department what you found',
    hint: 'In Communication, post to the procurement channel. Channels stay private to their departments — cross-department communication is governed, never silent.',
    app: 'comms',
  },
];

export function isStepDone(
  id: DemoStepId,
  state: StateResponse,
  local: Record<string, boolean>,
): boolean {
  if (local[id]) return true;
  switch (id) {
    case 'assess':
      return state.counts.cases > 0;
    case 'propose':
      return state.counts.actions > 0 || state.counts.approvalsPending > 0;
    case 'approve':
      return state.counts.actions > 0;
    case 'message':
      return false;
  }
}

export function DemoRunPanel({
  state,
  local,
  onReset,
}: {
  state: StateResponse;
  local: Record<string, boolean>;
  onReset: () => void;
}) {
  const openApp = useOsStore((s) => s.openApp);
  const [open, setOpen] = React.useState(true);

  const results = STEPS.map((s) => ({ ...s, done: isStepDone(s.id, state, local) }));
  const doneCount = results.filter((r) => r.done).length;
  const allDone = doneCount === STEPS.length;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[var(--mk-accent)]/30 bg-gradient-to-br from-[var(--mk-accent)]/[0.08] via-[var(--mk-raised)] to-[var(--mk-raised)]">
      {/* header line */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--mk-accent)]/40 bg-[var(--mk-accent)]/10">
            <ListChecks className="h-4 w-4 text-[var(--mk-accent)]" />
          </span>
          <div>
            <p className="text-[13px] font-semibold leading-tight text-[var(--mk-ink)]">
              The working demo — you run the company
            </p>
            <p className="text-[10.5px] leading-tight text-[var(--mk-ink-soft)]">
              Nothing here is pre-played. Each step is a real action by a real person in a real company; the system itself confirms it.
            </p>
          </div>
        </div>

        {/* progress meter */}
        <div className="ml-auto flex items-center gap-2.5">
          <div className="flex items-center gap-1">
            {results.map((r) => (
              <span
                key={r.id}
                className={cn(
                  'h-1.5 w-7 rounded-full transition-colors',
                  r.done ? 'bg-[var(--mk-accent)]' : 'bg-[var(--mk-ink-soft)]/25'
                )}
              />
            ))}
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[var(--mk-ink-soft)]">
            {doneCount}/{STEPS.length}
          </span>
          <button
            onClick={() => setOpen((o) => !o)}
            className="rounded-lg border border-[var(--mk-border)] px-2 py-1 text-[11px] text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)]"
          >
            {open ? 'Hide' : 'Show'}
          </button>
          <button
            onClick={onReset}
            title="Reset the run record (the company state itself is reset by the Main Admin in the Company Desk laboratory)"
            className="rounded-lg border border-[var(--mk-border)] p-1.5 text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* the steps */}
      {open && (
        <div className="grid gap-2 px-4 pb-4 sm:grid-cols-2 sm:px-5">
          {results.map((s, i) => (
            <motion.button
              key={s.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05 * i, duration: 0.35 }}
              onClick={() => openApp(s.app)}
              className={cn(
                'group flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-all',
                s.done
                  ? 'border-[var(--mk-accent)]/40 bg-[var(--mk-accent)]/[0.08]'
                  : 'border-[var(--mk-border)] bg-[var(--mk-sunken)] hover:border-[var(--mk-ink-soft)]/40'
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10.5px] font-bold transition-colors',
                  s.done
                    ? 'border-[var(--mk-accent)]/60 bg-[var(--mk-accent)]/15 text-[var(--mk-accent)]'
                    : 'border-[var(--mk-border)] text-[var(--mk-ink-soft)]'
                )}
              >
                {s.done ? <Check className="h-3.5 w-3.5" /> : s.n}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--mk-ink)]">
                  {s.title}
                  {!s.done && <CircleDashed className="h-3 w-3 shrink-0 text-[var(--mk-ink-soft)]" />}
                </span>
                <span className="mt-1 block text-[11px] leading-relaxed text-[var(--mk-ink-soft)]">{s.hint}</span>
              </span>
              <ArrowRight className="mt-1.5 h-3.5 w-3.5 shrink-0 text-[var(--mk-ink-soft)] opacity-0 transition-opacity group-hover:opacity-100" />
            </motion.button>
          ))}
        </div>
      )}

      {/* completion line */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--mk-border)] px-4 py-2.5 sm:px-5">
        {allDone ? (
          <p className="text-[11.5px] font-medium text-[var(--mk-accent)]">
            Run complete — you have personally taken a flagged purchase from cold start to verified action, and told the team.
          </p>
        ) : (
          <p className="text-[11.5px] text-[var(--mk-ink-soft)]">
            Completion is read from the live company — a case, a proposal, an executed action, a message.
          </p>
        )}
      </div>
    </div>
  );
}
