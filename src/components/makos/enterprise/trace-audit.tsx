'use client';

// enterprise/trace-audit.tsx — the AgentOps surface (§6.3 + §6.5):
// orchestrator runs with their plans and CCL verdicts, the CCL entry
// table, and the tamper-evident audit chain with live verification.

import * as React from 'react';
import { motion } from 'framer-motion';
import { Link2, ShieldCheck, ChevronDown, Bot } from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, StateResponse, TraceResponse } from './api';
import { SectionHead, RunTimeline, CclVerdictChip, OriginChip, fmtDateTime, fmtAmount } from './widgets';

export function TraceAudit({ state, onRefresh }: { state: StateResponse; onRefresh: () => void }) {
  const [trace, setTrace] = React.useState<TraceResponse | null>(null);
  const [openRun, setOpenRun] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const t = await entApi.trace();
    if (t.ok) setTrace(t);
  }, []);
  React.useEffect(() => { void load(); }, [load, state.counts.audit]);

  const chain = trace?.chain;

  return (
    <div className="space-y-4">
      {/* audit chain */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow="Append-only audit history"
          title="Hash-chained event log"
          note="Tamper-evident, not immutable: every entry links to its predecessor, and the live walk below re-verifies the whole chain on every load. A database administrator could theoretically rewrite it — external checkpoints are the mitigation."
          right={
            chain && (
              <span className={cn('flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono text-[11px] font-semibold',
                chain.ok ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' : 'bg-rose-500/10 text-rose-600 dark:text-rose-300')}>
                <ShieldCheck className="h-3.5 w-3.5" />
                {chain.ok ? 'CHAIN VERIFIED' : 'CHAIN BROKEN'} · {chain.length} entries
              </span>
            )
          }
        />
        {chain && (
          <p className="mt-2 rounded-xl bg-[var(--mk-sunken)] px-3 py-2 font-mono text-[10.5px] text-[var(--mk-ink-soft)]">
            root {chain.root.slice(0, 24)}… · checked {fmtDateTime(chain.checkedAt)}
          </p>
        )}
        <div className="makos-scroll mt-3 max-h-[360px] space-y-1 overflow-y-auto pr-1">
          {trace?.audit.map((a, i) => (
            <motion.div key={a.seq} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: Math.min(i * 0.015, 0.4) }}
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-1.5">
              <span className="font-mono text-[10px] text-[var(--mk-ink-soft)]">#{a.seq}</span>
              <span className="font-mono text-[11px] font-semibold text-[var(--mk-ink)]">{a.eventType}</span>
              <span className="font-mono text-[10px] text-[var(--mk-ink-soft)]">{a.actorType}:{a.actorCode}</span>
              <span className="ml-auto flex items-center gap-1.5 font-mono text-[9.5px] text-[var(--mk-ink-soft)]">
                <Link2 className="h-2.5 w-2.5" />
                {a.prevHash}→{a.hash}
              </span>
              <OriginChip origin={a.originType} label="derived" />
            </motion.div>
          ))}
        </div>
      </section>

      {/* CCL table */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow="Cross-Context Layer"
          title="Stored context entries"
          note="Each row is a dependency-scoped result: request key + subtask + access scope + versioned dependency manifest. A hit is valid only when every dependency still matches (read-time validation)."
        />
        <div className="makos-scroll mt-3 max-h-[300px] overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left">
            <thead>
              <tr className="text-[10px] uppercase tracking-wider text-[var(--mk-ink-soft)]">
                <th className="px-2 py-1.5 font-medium">Subtask</th>
                <th className="px-2 py-1.5 font-medium">Status</th>
                <th className="px-2 py-1.5 font-medium">Reuse ×</th>
                <th className="px-2 py-1.5 font-medium">Request key</th>
                <th className="px-2 py-1.5 font-medium">Dependencies (manifest)</th>
              </tr>
            </thead>
            <tbody>
              {trace?.ccl.map((c) => (
                <tr key={c.id} className="border-t border-[var(--mk-border)]/60">
                  <td className="px-2 py-1.5 font-mono text-[11px] font-semibold text-[var(--mk-ink)]">{c.subtaskKey}</td>
                  <td className="px-2 py-1.5"><CclVerdictChip verdict={c.status} /></td>
                  <td className="px-2 py-1.5 font-mono text-[11px] text-[var(--mk-ink-soft)]">{c.reuseCount}</td>
                  <td className="px-2 py-1.5 font-mono text-[10px] text-[var(--mk-ink-soft)]">{c.requestKey.slice(0, 14)}…</td>
                  <td className="px-2 py-1.5 font-mono text-[10px] leading-relaxed text-[var(--mk-ink-soft)]">
                    {Object.entries(c.dependencies).map(([k, v]) => `${k}=${String(v).slice(0, 14)}`).join('  ·  ')}
                  </td>
                </tr>
              ))}
              {trace && trace.ccl.length === 0 && (
                <tr><td colSpan={5} className="px-2 py-4 text-center text-[12px] text-[var(--mk-ink-soft)]">No context entries — run an assessment first.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* orchestrator runs */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead eyebrow="AgentOps" title="Orchestrator runs" note="Typed plans, agent identities, tool calls and CCL decisions for every run — sensitive payloads are never stored in traces." />
        <div className="mt-3 space-y-2">
          {trace?.runs.map((r) => {
            const open = openRun === r.id;
            const reused = r.reusedFromRun !== null;
            return (
              <div key={r.id} className={cn('rounded-xl border', reused ? 'border-teal-500/30 bg-teal-500/[0.04]' : 'border-[var(--mk-border)] bg-[var(--mk-raised)]')}>
                <button onClick={() => setOpenRun(open ? null : r.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
                  <Bot className={cn('h-4 w-4', reused ? 'text-teal-500' : 'text-[var(--mk-accent)]')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-[var(--mk-ink)]">“{r.requestText}”</span>
                    <span className="block truncate font-mono text-[10px] text-[var(--mk-ink-soft)]">{r.id.slice(-8)} · {r.caseCode} · {r.actorCode} · {r.latencyMs}ms · {r.engineVersion}</span>
                  </span>
                  {reused && <span className="rounded-full bg-teal-500/15 px-2 py-[1px] font-mono text-[9.5px] font-bold text-teal-600 dark:text-teal-300">REUSED</span>}
                  <ChevronDown className={cn('h-3.5 w-3.5 text-[var(--mk-ink-soft)] transition-transform', open && 'rotate-180')} />
                </button>
                {open && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="border-t border-[var(--mk-border)] px-3 py-3">
                    <RunTimeline steps={r.steps} ccl={r.ccl} />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {Object.entries(r.result).map(([k, v]) => (
                        <span key={k} className="rounded bg-[var(--mk-sunken)] px-1.5 py-[1px] font-mono text-[10px] text-[var(--mk-ink-soft)]">{k}: {JSON.stringify(v).slice(0, 48)}</span>
                      ))}
                    </div>
                  </motion.div>
                )}
              </div>
            );
          })}
          {trace && trace.runs.length === 0 && <p className="text-[12px] text-[var(--mk-ink-soft)]">No runs yet.</p>}
        </div>
      </section>
    </div>
  );
}
