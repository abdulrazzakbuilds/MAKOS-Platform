'use client';

// enterprise/facilitator.tsx - the Facilitator Console (§6.9): lab-only
// reset, scenario injection, the live security challenge matrix and the
// safe-analytics playground (with the SQL guard visible).

import * as React from 'react';
import { motion } from 'framer-motion';
import { RotateCcw, FlaskConical, ShieldCheck, Database, Lock, Play, CheckCircle2, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, StateResponse } from './api';
import { SectionHead, fmtAmount } from './widgets';

interface ChallengeRow { name: string; expected: string; got: string; passed: boolean; detail: string }

export function FacilitatorConsole({ state, persona, onRefresh }: { state: StateResponse; persona: string; onRefresh: () => void }) {
  const [notice, setNotice] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [challenge, setChallenge] = React.useState<ChallengeRow[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [question, setQuestion] = React.useState('Which vendors have the most invoice receipts before goods receipts?');
  const [analytics, setAnalytics] = React.useState<{ plannedSql: string; guard: { allowed: boolean; reason: string; checks: { name: string; passed: boolean; detail: string }[] }; rows: Record<string, unknown>[]; rowCount: number; durationMs: number; lineage: string } | null>(null);
  const [malicious, setMalicious] = React.useState<{ allowed: boolean; reason: string } | null>(null);

  const isFacilitator = state.personas.find((p) => p.demoCode === persona)?.capabilities.includes('facilitator.control');
  const demoCase = state.demoPicks.find((p) => p.kind === 'R3') ?? state.demoPicks[0];

  const doAction = React.useCallback(async (label: string, fn: () => Promise<{ ok: boolean; error?: { message: string } } & Record<string, unknown>>) => {
    setBusy(label);
    const res = await fn();
    setBusy(null);
    if (res.ok) {
      setNotice({ kind: 'ok', text: `${label} completed.` });
      onRefresh();
    } else {
      setNotice({ kind: 'err', text: res.error?.message ?? `${label} failed.` });
    }
  }, [onRefresh]);

  const runAnalytics = React.useCallback(async (forceSql?: string) => {
    const res = await entApi.work({ action: 'analytics', actorCode: persona, question: forceSql ?? question, forceSql });
    if (res.ok) {
      const r = res as unknown as { result: typeof analytics };
      if (forceSql) setMalicious({ allowed: r.result!.guard.allowed, reason: r.result!.guard.reason });
      else setAnalytics(r.result!);
    }
  }, [persona, question]);

  return (
    <div className="space-y-4">
      {!isFacilitator && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[12.5px] text-amber-700 dark:text-amber-300">
          <Lock className="mr-1.5 inline h-3.5 w-3.5" />
          The facilitator console requires the facilitator role (DEMO-EMP-012). Every facilitator action is audited - switch persona to continue.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* scenario controls */}
        <section className="mk-surface rounded-2xl p-4">
          <SectionHead eyebrow="Lab-only controls" title="Scenario console" note="Reset returns the tenant to the known cold start; injection adds a synthetic goods receipt into the scenario overlay (never into the immutable import)." />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              disabled={!isFacilitator || busy !== null}
              onClick={() => void doAction('Reset', () => entApi.work({ action: 'facilitator.reset', actorCode: persona }))}
              className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-[12px] font-semibold text-rose-600 transition-colors hover:bg-rose-500/20 disabled:opacity-40 dark:text-rose-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset demo environment
            </button>
            {demoCase && (
              <button
                disabled={!isFacilitator || busy !== null}
                onClick={() => void doAction('Injection', () => entApi.work({ action: 'facilitator.inject', actorCode: persona, sourceCaseId: demoCase.caseId }))}
                className="flex items-center gap-2 rounded-xl border border-dashed border-amber-500/50 bg-amber-500/10 px-3.5 py-2 text-[12px] font-semibold text-amber-600 transition-colors hover:bg-amber-500/20 disabled:opacity-40 dark:text-amber-300"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Inject synthetic receipt → {demoCase.caseId.slice(-11)}
              </button>
            )}
          </div>
          <p className="mt-3 rounded-xl bg-[var(--mk-sunken)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--mk-ink-soft)]">
            Reset clears cases, tasks, messages, approvals, sandbox actions, CCL and overlays - and preserves the BPI import, the policy corpus and the organisation. After a reset the first assessment starts cold (all context MISSING), exactly as the audience should see it.
          </p>
          {notice && (
            <p className={cn('mt-2 rounded-xl border px-3 py-2 text-[12px]',
              notice.kind === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
              {notice.text}
            </p>
          )}
        </section>

        {/* security challenge */}
        <section className="mk-surface rounded-2xl p-4">
          <SectionHead eyebrow="Security challenge" title="Run the negative tests live" note="The full challenge matrix, executed against the real governance engine - not a canned list." />
          <button
            onClick={async () => {
              const res = await entApi.work({ action: 'challenge', actorCode: persona });
              if (res.ok) setChallenge((res as unknown as { results: ChallengeRow[] }).results);
            }}
            className="mk-accent-btn mt-3 flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-semibold"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Run security challenge
          </button>
          {challenge && (
            <div className="mt-3 space-y-1.5">
              {challenge.map((c, i) => (
                <motion.div key={c.name} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.07 }}
                  className={cn('rounded-xl border px-3 py-2', c.passed ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-rose-500/30 bg-rose-500/[0.06]')}>
                  <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--mk-ink)]">
                    {c.passed ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <XCircle className="h-3.5 w-3.5 text-rose-500" />}
                    {c.name}
                  </p>
                  <p className="mt-0.5 font-mono text-[10.5px] text-[var(--mk-ink-soft)]">expected {c.expected} → got {c.got}</p>
                  <p className="text-[11.5px] text-[var(--mk-ink-soft)]">{c.detail}</p>
                </motion.div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* safe analytics playground */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow="Natural-language analytics"
          title="Safe SQL over allowlisted views"
          note="The planner maps a question to a reviewed analytical query - it refuses to guess. Every query, planned or hand-written, passes the guard: single SELECT, allowlisted tables, forced LIMIT, read-only."
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="min-w-[260px] flex-1 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2 text-[12.5px] text-[var(--mk-ink)] outline-none focus:border-[var(--mk-accent)]/60"
          />
          <button onClick={() => void runAnalytics()} className="mk-accent-btn flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-semibold">
            <Play className="h-3.5 w-3.5" /> Ask
          </button>
          <button onClick={() => void runAnalytics('DELETE FROM EntPurchaseItem')} className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-[12px] font-semibold text-rose-600 transition-colors hover:bg-rose-500/20 dark:text-rose-300">
            <XCircle className="h-3.5 w-3.5" /> Try “DELETE FROM …”
          </button>
        </div>

        {malicious && (
          <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5">
            <p className="font-mono text-[11px] font-semibold text-rose-600 dark:text-rose-300">GUARD REJECTED · allowed={String(malicious.allowed)}</p>
            <p className="mt-1 font-mono text-[10.5px] text-[var(--mk-ink-soft)]">{malicious.reason}</p>
          </div>
        )}

        {analytics && (
          <div className="mt-3 space-y-2.5">
            <div className={cn('rounded-xl border px-3 py-2', analytics.guard.allowed ? 'border-emerald-500/30 bg-emerald-500/[0.05]' : 'border-rose-500/30 bg-rose-500/[0.05]')}>
              <p className="font-mono text-[11px] font-semibold text-[var(--mk-ink)]">
                {analytics.guard.allowed ? 'VALIDATED' : 'REJECTED'} · {analytics.rowCount} rows · {analytics.durationMs}ms
              </p>
              <p className="mt-1 rounded bg-[var(--mk-sunken)] px-2 py-1 font-mono text-[10.5px] leading-relaxed text-[var(--mk-ink-soft)]">{analytics.plannedSql}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {analytics.guard.checks.map((c) => (
                  <span key={c.name} className={cn('rounded px-1.5 py-[1px] font-mono text-[9.5px] font-semibold',
                    c.passed ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' : 'bg-rose-500/10 text-rose-600 dark:text-rose-300')}>
                    {c.passed ? '✓' : '✗'} {c.name}
                  </span>
                ))}
              </div>
              <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-[var(--mk-ink-soft)]"><Database className="h-3 w-3" /> {analytics.lineage}</p>
            </div>
            {analytics.rows.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-[var(--mk-border)]">
                <table className="w-full min-w-[420px] border-collapse text-left">
                  <thead className="bg-[var(--mk-sunken)]">
                    <tr>
                      {Object.keys(analytics.rows[0]).map((k) => (
                        <th key={k} className="px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--mk-ink-soft)]">{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.rows.map((r, i) => (
                      <tr key={i} className="border-t border-[var(--mk-border)]/60">
                        {Object.values(r).map((v, j) => (
                          <td key={j} className="px-3 py-1.5 font-mono text-[11.5px] tabular-nums text-[var(--mk-ink)]">
                            {typeof v === 'number' ? fmtAmount(v) : String(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* health */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead eyebrow="Service health" title="Platform status" />
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {[
            { name: 'Orchestrator', detail: 'makos-orchestrator-1.0.0' },
            { name: 'Cross-Context Layer', detail: 'read-time dependency validation' },
            { name: 'KRN Engine', detail: 'krn-1.0.0 · rules R1–R10' },
            { name: 'Governance & Sandbox', detail: 'SoD + idempotency + verification' },
            { name: 'Dataset import', detail: 'bpi2019-1.0.0 · read-only' },
          ].map((s, i) => (
            <motion.div key={s.name} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] px-3 py-2">
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--mk-ink)]">
                <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
                {s.name}
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-[var(--mk-ink-soft)]">{s.detail}</p>
            </motion.div>
          ))}
        </div>
      </section>
    </div>
  );
}
