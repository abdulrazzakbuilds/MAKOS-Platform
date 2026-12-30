'use client';

// enterprise/case-workspace.tsx - the flagship client view (§6.2): one
// real purchase item becomes a living investigation. Run the MAKOS
// assessment, watch the orchestrator plan execute, inspect rule proofs,
// assign cross-department work, propose a hold, approve it under
// separation of duties, and watch the sandbox action being verified.

import * as React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Play, ChevronRight, ShieldAlert, CheckCircle2, XCircle, Gavel, FlaskConical, Clock, User, Cpu,
  FileSearch, RefreshCw, Star, Send,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, StateResponse, CaseBundle, AuditRunResultDto } from './api';
import { SectionHead, OriginChip, SeverityChip, RunTimeline, RuleCard, CclVerdictChip, MessageBubble, StatTile, fmtAmount, fmtDateTime } from './widgets';

const STATUS_STEPS = ['OPEN', 'INVESTIGATING', 'AWAITING_APPROVAL', 'ACTION_EXECUTED'];

export function CaseWorkspace({ state, persona, onRefresh }: { state: StateResponse; persona: string; onRefresh: () => void }) {
  const [bundle, setBundle] = React.useState<CaseBundle | null>(null);
  const [selected, setSelected] = React.useState<string>('');
  const [running, setRunning] = React.useState(false);
  const [run, setRun] = React.useState<AuditRunResultDto | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [reason, setReason] = React.useState('');
  /* v0.19 - open an existing company case directly: an approver (or any
     entitled person) walks straight into the case without re-running the
     investigation. The working day continues, not restarts. */
  const [openCase, setOpenCase] = React.useState<string | null>(null);
  const activePersona = state.personas.find((p) => p.demoCode === persona);

  React.useEffect(() => {
    if (!selected && state.demoPicks.length) setSelected(state.demoPicks[0].caseId);
  }, [state.demoPicks, selected]);

  /* Loading an existing case bundle on demand. */
  React.useEffect(() => {
    if (!openCase) return;
    let alive = true;
    void (async () => {
      const b = await entApi.case(openCase);
      if (alive && b.ok) {
        setBundle(b);
        setSelected(b.case.sourceCaseId);
        setRun(null);
      }
    })();
    return () => { alive = false; };
  }, [openCase]);

  const caseCode = bundle?.case?.caseCode;
  const reload = React.useCallback(async (code: string) => {
    if (!code) return;
    const b = await entApi.case(code);
    if (b.ok) setBundle(b);
  }, []);
  React.useEffect(() => { if (caseCode) void reload(caseCode); }, [caseCode, reload]);

  // A source item without a case yet: cold start
  const runAssessment = React.useCallback(async (kind: 'audit' | 'explain' = 'audit') => {
    if (!selected) return;
    setRunning(true);
    setRun(null);
    setNotice(null);
    try {
      const res = await entApi.run({ actorCode: persona, sourceCaseId: selected, kind, note: kind === 'explain' ? 'Why was this item flagged?' : undefined });
      if (res.ok && res.result) {
        setRun(res.result);
        await reload(res.result.caseCode);
        onRefresh();
      } else {
        setNotice({ kind: 'err', text: res.error?.message ?? 'The assessment could not run.' });
      }
    } catch {
      setNotice({ kind: 'err', text: 'The orchestrator did not respond.' });
    } finally {
      setRunning(false);
    }
  }, [selected, persona, reload, onRefresh]);

  const propose = React.useCallback(async () => {
    if (!caseCode || !reason.trim()) return;
    setBusy(true);
    try {
      const res = await entApi.work({ action: 'propose', actorCode: persona, caseCode, reason: reason.trim() });
      if (res.ok) {
        setReason('');
        setNotice({ kind: 'ok', text: 'Proposed hold routed to an authorised approver with the evidence snapshot.' });
        await reload(caseCode);
        onRefresh();
      } else {
        setNotice({ kind: 'err', text: res.error?.message ?? 'The proposal was rejected.' });
      }
    } catch {
      setNotice({ kind: 'err', text: 'The governance service did not respond - try again.' });
    } finally {
      setBusy(false);
    }
  }, [caseCode, persona, reason, reload, onRefresh]);

  const decide = React.useCallback(async (requestId: string, decision: 'approve' | 'reject', note: string) => {
    setBusy(true);
    const res = await entApi.work({ action: 'decide', actorCode: persona, requestId, decision, note });
    setBusy(false);
    if (res.ok) {
      const r = res as unknown as { outcome?: string; action?: { verification?: { verified?: boolean; readBack?: string } } };
      setNotice({
        kind: 'ok',
        text: r.outcome === 'APPROVED'
          ? `Approved. Sandbox action applied and VERIFIED - invoice status readback: ${r.action?.verification?.readBack ?? ' - '}. SIMULATED: no live ERP was changed.`
          : `Decision recorded: ${r.outcome}.`,
      });
      if (caseCode) await reload(caseCode);
      onRefresh();
    } else {
      setNotice({ kind: 'err', text: res.error?.message ?? 'The decision was rejected by governance.' });
    }
  }, [persona, reload, onRefresh, caseCode]);

  const hasCase = !!bundle?.case;
  const pendingApproval = bundle?.approvals.find((a) => a.status === 'PENDING');
  const canRun = activePersona?.capabilities.includes('case.create');
  const canPropose = activePersona?.capabilities.includes('action.propose');
  const canApprove = activePersona?.capabilities.includes('action.approve');

  return (
    <div className="space-y-4">
      {/* case / item selector */}
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow="Investigation workspace"
          title={hasCase ? bundle!.case.title : 'Open an investigation on a real purchase item'}
          note="The scenario starts from a real BPI 2019 case chosen from the data explorer. The case, channel and tasks are MAKOS-created demo context - never historical BPI records."
        />
        <div className="mt-3 flex flex-wrap gap-2">
          {state.demoPicks.map((p) => (
            <button
              key={p.caseId}
              onClick={() => { setSelected(p.caseId); setRun(null); }}
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors',
                selected === p.caseId && (!caseCode || bundle?.case.sourceCaseId === p.caseId)
                  ? 'border-[var(--mk-accent)]/60 bg-[var(--mk-accent)]/10'
                  : 'border-[var(--mk-border)] bg-[var(--mk-raised)] hover:border-[var(--mk-ink-soft)]/40'
              )}
            >
              <Star className={cn('h-3 w-3', selected === p.caseId ? 'text-[var(--mk-accent)]' : 'text-[var(--mk-ink-soft)]')} />
              <span>
                <span className="block font-mono text-[11.5px] font-semibold text-[var(--mk-ink)]">{p.caseId}</span>
                <span className={cn('block text-[10px] font-bold uppercase tracking-wide',
                  p.kind === 'R3' ? 'text-rose-500' : p.kind === 'R1' ? 'text-amber-500' : 'text-emerald-500')}>
                  {p.kind === 'clean' ? 'clean flow' : p.kind} · {fmtAmount(p.amount)} units · {p.detail.events} events
                </span>
              </span>
            </button>
          ))}
        </div>

        {/* v0.19 - the company's open cases: walk straight into existing work.
            An approver does not re-run an investigation; they open the case
            and decide on the evidence in front of them. */}
        {state.caseList && state.caseList.length > 0 && (
          <div className="mt-3 border-t border-[var(--mk-border)] pt-3">
            <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--mk-ink-soft)]">The company's open cases</p>
            <div className="flex flex-wrap gap-2">
              {state.caseList.map((c) => (
                <button
                  key={c.caseCode}
                  onClick={() => { setOpenCase(c.caseCode); }}
                  className={cn(
                    'flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors',
                    caseCode === c.caseCode
                      ? 'border-[var(--mk-accent)]/60 bg-[var(--mk-accent)]/10'
                      : 'border-[var(--mk-border)] bg-[var(--mk-raised)] hover:border-[var(--mk-ink-soft)]/40'
                  )}
                >
                  <FileSearch className="h-3 w-3 text-[var(--mk-ink-soft)]" />
                  <span>
                    <span className="block font-mono text-[11.5px] font-semibold text-[var(--mk-ink)]">{c.caseCode}</span>
                    <span className={cn('block text-[9.5px] font-bold uppercase tracking-wide',
                      c.severity === 'HIGH' ? 'text-rose-500' : c.severity === 'MEDIUM' ? 'text-amber-500' : 'text-emerald-500')}>
                      {c.severity} · {c.status.replace('_', ' ').toLowerCase()} · {c.ownerCode}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!hasCase ? (
            <button
              onClick={() => void runAssessment('audit')}
              disabled={!canRun || running || !selected}
              className="mk-accent-btn flex items-center gap-2 rounded-xl px-4 py-2 text-[12.5px] font-semibold disabled:opacity-40"
            >
              {running ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              {running ? 'Orchestrator running…' : 'Run MAKOS assessment'}
            </button>
          ) : (
            <>
              <button onClick={() => void runAssessment('audit')} disabled={!canRun || running} className="mk-accent-btn flex items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-semibold disabled:opacity-40">
                {running ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3 w-3.5" />}
                Re-assess
              </button>
              <button onClick={() => void runAssessment('explain')} disabled={!canRun || running} className="flex items-center gap-2 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3.5 py-2 text-[12px] font-medium text-[var(--mk-ink)] disabled:opacity-40">
                <FileSearch className="h-3.5 w-3.5 text-[var(--mk-ink-soft)]" />
                “Why was this flagged?” (context reuse)
              </button>
            </>
          )}
          {hasCase && (
            <span className="flex items-center gap-1.5 text-[11px] text-[var(--mk-ink-soft)]">
              acting as <strong className="text-[var(--mk-ink)]">{activePersona?.displayName}</strong> ({activePersona?.title})
            </span>
          )}
          {!canRun && <span className="text-[11px] text-amber-600 dark:text-amber-300">This persona cannot open investigations - switch to an analyst or the facilitator.</span>}
        </div>

        {notice && (
          <div className={cn('mt-3 rounded-xl border px-3.5 py-2.5 text-[12.5px]',
            notice.kind === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300')}>
            {notice.text}
          </div>
        )}
      </section>

      {/* run result (animated orchestrator trace) */}
      <AnimatePresence>
        {run && (
          <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mk-surface rounded-2xl p-4">
            <SectionHead
              eyebrow={`Orchestrator run · ${run.status === 'REUSED' ? 'served from context - zero recomputation' : 'fresh computation'}`}
              title={run.assessment.headline}
              note={run.assessment.jurisdictionNote}
              right={<span className="rounded-lg bg-[var(--mk-sunken)] px-2 py-1 font-mono text-[10px] text-[var(--mk-ink-soft)]">{run.latencyMs} ms · {run.steps.filter((s) => s.status === 'OK').length} tool calls</span>}
            />
            <div className="mt-3 grid gap-3 lg:grid-cols-[1.1fr_1fr]">
              <RunTimeline steps={run.steps} ccl={run.ccl} />
              <div className="space-y-2.5">
                <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--mk-accent)]">{run.assessment.statusLabel}</p>
                  {run.assessment.body.map((b, i) => (
                    <p key={i} className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--mk-ink)]">{b}</p>
                  ))}
                  <p className="mt-2 text-[11px] text-[var(--mk-ink-soft)]">Policy profile: {run.assessment.policyProfile}</p>
                </div>
                <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-sunken)] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">Origin ledger</p>
                  <div className="mt-1.5 space-y-1">
                    {Object.entries(run.originLedger).map(([k, v]) => (
                      <p key={k} className="text-[11.5px] text-[var(--mk-ink-soft)]"><strong className="text-[var(--mk-ink)]">{k}</strong> - {v}</p>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {bundle && (
        <>
          {/* case header */}
          <section className="mk-surface rounded-2xl p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[13px] font-bold text-[var(--mk-ink)]">{bundle.case.caseCode}</span>
                  <SeverityChip severity={bundle.case.severity} />
                  <OriginChip origin="DERIVED" label="derived from real events" />
                  {bundle.case.sandbox.holdStatus ? (
                    <span className="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-[2px] font-mono text-[10px] font-bold text-rose-600 dark:text-rose-300">
                      SANDBOX: {String(bundle.case.sandbox.holdStatus)}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1.5 text-[12.5px] text-[var(--mk-ink-soft)]">
                  Source item <span className="font-mono text-[var(--mk-ink)]">{bundle.case.sourceCaseId}</span> · owner {bundle.case.ownerCode} · {bundle.item?.itemCategory} · vendor {bundle.item?.vendorCode}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {STATUS_STEPS.map((s, i) => {
                  const reached = STATUS_STEPS.indexOf(bundle.case.status) >= i;
                  return (
                    <React.Fragment key={s}>
                      {i > 0 && <ChevronRight className={cn('h-3 w-3', reached ? 'text-[var(--mk-accent)]' : 'text-[var(--mk-ink-soft)]/40')} />}
                      <span className={cn('rounded-md px-1.5 py-[2px] font-mono text-[9.5px] font-bold uppercase tracking-wide',
                        reached ? 'bg-[var(--mk-accent)]/15 text-[var(--mk-accent)]' : 'bg-[var(--mk-sunken)] text-[var(--mk-ink-soft)]/60')}>{s.replace('_', ' ')}</span>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            {/* rules + proofs */}
            <section className="mk-surface rounded-2xl p-4">
              <SectionHead eyebrow="KRN · deterministic rules R1–R10" title="Evidence & reasoning" note="Every conclusion carries its typed facts, source events, clause and proof chain. Click a rule to open the proof." />
              <div className="mt-3 space-y-2">
                {bundle.rules.filter((r) => r.status !== 'NOT_APPLICABLE' || ['R5', 'R7', 'R10'].includes(r.ruleId)).map((r) => (
                  <RuleCard key={r.ruleId} rule={r} />
                ))}
                {bundle.rules.length === 0 && <p className="text-[12px] text-[var(--mk-ink-soft)]">No rule results yet - run the assessment first.</p>}
              </div>
            </section>

            <div className="space-y-4">
              {/* source timeline + overlays */}
              <section className="mk-surface rounded-2xl p-4">
                <SectionHead eyebrow="Real source events + scenario overlays" title="Event timeline" />
                <div className="makos-scroll mt-2.5 max-h-[300px] space-y-1.5 overflow-y-auto pr-1">
                  {bundle.events.map((e) => {
                    const isIr = e.activity === 'Record Invoice Receipt';
                    const isGr = e.activity === 'Record Goods Receipt';
                    const isClear = e.activity === 'Clear Invoice';
                    return (
                      <div key={e.id} className={cn('flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border px-3 py-1.5',
                        isIr ? 'border-rose-500/25 bg-rose-500/[0.05]' : isGr ? 'border-emerald-500/25 bg-emerald-500/[0.05]' : isClear ? 'border-amber-500/25 bg-amber-500/[0.05]' : 'border-[var(--mk-border)] bg-[var(--mk-raised)]')}>
                        <span className="font-mono text-[10px] tabular-nums text-[var(--mk-ink-soft)]">{fmtDateTime(e.eventTime)}</span>
                        <span className="flex-1 text-[12px] font-medium text-[var(--mk-ink)]">{e.activity}</span>
                        {e.cumNet !== null && <span className="font-mono text-[10.5px] tabular-nums text-[var(--mk-ink-soft)]">{fmtAmount(e.cumNet)}</span>}
                        <span className="font-mono text-[9.5px] text-[var(--mk-ink-soft)]">{e.actorCode || 'no actor'}</span>
                      </div>
                    );
                  })}
                  {bundle.overlays.map((o) => (
                    <div key={o.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-dashed border-rose-500/40 bg-rose-500/[0.06] px-3 py-1.5">
                      <FlaskConical className="h-3 w-3 text-rose-500" />
                      <span className="flex-1 text-[12px] font-medium text-[var(--mk-ink)]">Synthetic goods receipt - overlay v{o.scenarioVersion}</span>
                      <OriginChip origin="SIMULATED_ACTION" label="scenario overlay" />
                    </div>
                  ))}
                </div>
              </section>

              {/* tasks */}
              <section className="mk-surface rounded-2xl p-4">
                <SectionHead eyebrow="Cross-department work" title="Case tasks" />
                <div className="mt-2.5 space-y-2">
                  {bundle.tasks.map((t) => (
                    <div key={t.id} className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12.5px] font-semibold text-[var(--mk-ink)]">{t.title}</span>
                        <span className={cn('rounded-full px-1.5 py-[1px] font-mono text-[9.5px] font-bold uppercase',
                          t.status === 'COMPLETED' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                          : t.status === 'IN_PROGRESS' || t.status === 'ACCEPTED' ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : 'bg-amber-500/15 text-amber-600 dark:text-amber-300')}>{t.status}</span>
                        <span className="ml-auto font-mono text-[10px] text-[var(--mk-ink-soft)]">{t.targetDeptCode} · {t.assigneeCode ?? 'unassigned'}</span>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--mk-ink-soft)]">{t.description}</p>
                      {t.completionNote && <p className="mt-1 text-[11.5px] italic text-[var(--mk-ink-soft)]">“{t.completionNote}”</p>}
                    </div>
                  ))}
                  {bundle.tasks.length === 0 && <p className="text-[12px] text-[var(--mk-ink-soft)]">Tasks are created automatically when an assessment fires exceptions.</p>}
                </div>
              </section>
            </div>
          </div>

          {/* approvals & sandbox action */}
          <section className="mk-surface rounded-2xl p-4">
            <SectionHead
              eyebrow="Governance · humans decide, systems verify"
              title="Propose → approve → verified sandbox action"
              note="Analysts propose. A different, authorised approver decides (separation of duties). The sandbox applies the hold and the verifier re-reads the state - SIMULATED, no live ERP write."
            />
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {/* propose */}
              <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] p-3">
                <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">
                  <Gavel className="h-3 w-3" /> Propose a simulated hold
                </p>
                {canPropose ? (
                  <div className="mt-2">
                    <textarea
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      rows={2}
                      placeholder="Reason, referencing the evidence…"
                      className="w-full resize-none rounded-lg border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-2.5 py-2 text-[12.5px] text-[var(--mk-ink)] outline-none placeholder:text-[var(--mk-ink-soft)] focus:border-[var(--mk-accent)]/60"
                    />
                    <button onClick={() => void propose()} disabled={busy || !reason.trim() || !!pendingApproval} className="mk-accent-btn mt-2 flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px] font-semibold disabled:opacity-40">
                      <Send className="h-3 w-3" />
                      {pendingApproval ? 'A request is already pending' : 'Propose hold with evidence'}
                    </button>
                  </div>
                ) : (
                  <p className="mt-2 text-[12px] text-[var(--mk-ink-soft)]">The acting persona cannot propose actions. Switch to an analyst (e.g. Priya Nair or Sofia Reyes).</p>
                )}
              </div>

              {/* approvals */}
              <div className="space-y-2.5">
                {bundle.approvals.length === 0 && (
                  <p className="rounded-xl border border-dashed border-[var(--mk-border)] px-3 py-4 text-center text-[12px] text-[var(--mk-ink-soft)]">No approval requests yet.</p>
                )}
                {bundle.approvals.map((a) => (
                  <div key={a.id} className={cn('rounded-xl border p-3',
                    a.status === 'PENDING' ? 'border-amber-500/40 bg-amber-500/[0.05]' : 'border-[var(--mk-border)] bg-[var(--mk-raised)]')}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn('rounded-full px-2 py-[1px] font-mono text-[10px] font-bold',
                        a.status === 'PENDING' ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : a.status === 'APPROVED' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : 'bg-zinc-500/15 text-zinc-500')}>
                        {a.status}
                      </span>
                      <span className="text-[12px] font-medium text-[var(--mk-ink)]">hold_invoice_sandbox · {fmtAmount(a.amountBand)} units</span>
                      <span className="ml-auto font-mono text-[10px] text-[var(--mk-ink-soft)]">evidence {a.evidenceRefs.length} refs · {a.proposerCode}</span>
                    </div>
                    <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">“{a.reason}”</p>
                    {a.status === 'PENDING' && (
                      canApprove ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button onClick={() => void decide(a.id, 'approve', 'Evidence chain verified within my delegation.')} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-40">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve (I am not the proposer)
                          </button>
                          <button onClick={() => void decide(a.id, 'reject', 'Insufficient evidence for a hold.')} disabled={busy} className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-1.5 text-[12px] font-semibold text-rose-600 transition-colors hover:bg-rose-500/10 disabled:opacity-40 dark:text-rose-300">
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                          <span className="text-[10.5px] text-[var(--mk-ink-soft)]">deciding as {activePersona?.displayName} - band {fmtAmount(activePersona?.delegationBand)} units</span>
                        </div>
                      ) : (
                        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-amber-600 dark:text-amber-300">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Awaiting an authorised approver - switch to Daniel Okafor (Finance Approver) or James Whitfield (Compliance Approver).
                        </p>
                      )
                    )}
                    {a.status !== 'PENDING' && a.decisionNote && (
                      <p className="mt-1.5 text-[11.5px] italic text-[var(--mk-ink-soft)]">Decision note: “{a.decisionNote}”</p>
                    )}
                  </div>
                ))}

                {/* sandbox action + verification */}
                {bundle.actions.map((act) => (
                  <div key={act.id} className="rounded-xl border border-rose-500/30 bg-rose-500/[0.05] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-rose-500/15 px-2 py-[1px] font-mono text-[10px] font-bold text-rose-600 dark:text-rose-300">SANDBOX ACTION · {act.status}</span>
                      <span className="font-mono text-[10.5px] text-[var(--mk-ink-soft)]">idempotency key {act.idempotencyKey.slice(0, 12)}…</span>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11.5px]">
                      <div className="rounded-lg bg-[var(--mk-sunken)] px-2.5 py-1.5">
                        <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--mk-ink-soft)]">before</p>
                        <p className="font-mono text-[var(--mk-ink)]">{String(act.before.holdStatus ?? 'OPEN')}</p>
                      </div>
                      <div className="rounded-lg bg-[var(--mk-sunken)] px-2.5 py-1.5">
                        <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--mk-ink-soft)]">after (re-read)</p>
                        <p className="font-mono text-[var(--mk-ink)]">{String(act.after.holdStatus ?? ' - ')}</p>
                      </div>
                    </div>
                    <p className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[var(--mk-ink)]">
                      {act.verification.verified ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> : <XCircle className="h-3.5 w-3.5 text-rose-500" />}
                      {String(act.verification.postcondition)} → <strong>{String(act.verification.readBack)}</strong> · verified {String(act.verification.verified)}
                    </p>
                    <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                      <ShieldAlert className="h-3 w-3" /> SIMULATED - NO LIVE ERP OR PAYMENT SYSTEM WAS CHANGED
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            {/* case channel */}
            <section className="mk-surface rounded-2xl p-4">
              <SectionHead eyebrow={bundle.channel?.name ?? 'case channel'} title="Case thread" note="Human messages, system events and MAKOS agent insights - machine output is always visually distinct." />
              <div className="makos-scroll mt-3 max-h-[420px] space-y-3 overflow-y-auto pr-1">
                {bundle.messages.map((m) => <MessageBubble key={m.id} message={m} personas={state.personas} />)}
                {bundle.messages.length === 0 && <p className="text-[12px] text-[var(--mk-ink-soft)]">The channel is created with the case - run the assessment to see the first agent insight.</p>}
              </div>
            </section>

            {/* CCL + runs */}
            <section className="mk-surface rounded-2xl p-4">
              <SectionHead eyebrow="Cross-Context Layer" title="Dependency-scoped reuse" note="Every stored result records its dependency manifest. Overlay injections mark dependent subtasks stale - policy retrieval stays fresh." />
              <div className="mt-3 space-y-1.5">
                {bundle.ccl.map((c) => (
                  <div key={c.subtaskKey} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2">
                    <span className="font-mono text-[11.5px] font-semibold text-[var(--mk-ink)]">{c.subtaskKey}</span>
                    <CclVerdictChip verdict={c.status} />
                    <span className="font-mono text-[10px] text-[var(--mk-ink-soft)]">reused ×{c.reuseCount}</span>
                    <span className="ml-auto font-mono text-[10px] text-[var(--mk-ink-soft)]">
                      {Object.entries(c.dependencies).slice(0, 3).map(([k, v]) => `${k}=${String(v).slice(0, 12)}`).join(' · ')}
                    </span>
                  </div>
                ))}
                {bundle.ccl.length === 0 && <p className="text-[12px] text-[var(--mk-ink-soft)]">No context entries - the next assessment starts cold (all MISSING).</p>}
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[var(--mk-ink-soft)]">
                <Clock className="h-3 w-3" />
                {bundle.runs.length} orchestrator run(s) recorded · latest {bundle.runs[0] ? `${bundle.runs[0].latencyMs}ms` : ' - '}
              </p>
            </section>
          </div>
        </>
      )}
      {!bundle && !running && selected && (
        <section className="mk-surface rounded-2xl px-4 py-10 text-center">
          <p className="text-[13px] text-[var(--mk-ink-soft)]">
            Selected source item <span className="font-mono font-semibold text-[var(--mk-ink)]">{selected}</span> has no case yet - a cold start.
          </p>
          <p className="mt-1 text-[12px] text-[var(--mk-ink-soft)]">Run the assessment to watch the orchestrator build the plan, consult the context layer, retrieve facts and policy, evaluate the rules and open the case workspace.</p>
        </section>
      )}
    </div>
  );
}
