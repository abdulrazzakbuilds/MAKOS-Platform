'use client';

// enterprise/my-work.tsx — My Work / Department Workbench (§6.7): the acting
// persona's assigned tasks with live accept/start/complete actions, plus the
// approval queue for approver personas. Refreshes with the shared state.

import * as React from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Play, ClipboardList, Inbox, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, StateResponse, TraceResponse, TaskDto } from './api';
import { SectionHead, fmtDateTime, fmtAmount } from './widgets';

export function MyWork({ state, persona, onRefresh }: { state: StateResponse; persona: string; onRefresh: () => void }) {
  const [trace, setTrace] = React.useState<TraceResponse | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const activePersona = state.personas.find((p) => p.demoCode === persona);

  const load = React.useCallback(async () => {
    const t = await entApi.trace();
    if (t.ok) setTrace(t);
  }, []);
  React.useEffect(() => { void load(); }, [load, state.counts.openTasks]);

  const act = React.useCallback(async (taskId: string, action: string, note?: string) => {
    setBusy(taskId);
    const res = await entApi.work({ action: `task.${action}`, actorCode: persona, taskId, note });
    setBusy(null);
    if (res.ok) {
      setNotice(`Task ${action}ed — the case channel received a task card.`);
      await load();
      onRefresh();
    } else {
      setNotice(res.error?.message ?? 'The task action was rejected.');
    }
  }, [persona, load, onRefresh]);

  const myTasks = (trace?.tasks ?? []).filter((t) => t.assigneeCode === persona || t.targetDeptCode === activePersona?.departmentCode);
  const myApprovals = (trace?.approvals ?? []).filter((a) => a.status === 'PENDING' && a.proposerCode !== persona);
  const canWork = activePersona?.capabilities.includes('task.work');

  return (
    <div className="space-y-4">
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow={`My Work · ${activePersona?.displayName ?? ''}`}
          title={activePersona ? `${activePersona.title} — ${deptName(activePersona.departmentCode)}` : 'Workbench'}
          note="Assigned work, acceptance criteria and due dates. Actions append to the task history — nothing is silently rewritten."
          right={<span className="rounded-xl bg-[var(--mk-sunken)] px-3 py-1.5 font-mono text-[11px] text-[var(--mk-ink-soft)]">{myTasks.filter((t) => !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(t.status)).length} open</span>}
        />
        {notice && <p className="mt-2 rounded-xl border border-[var(--mk-accent)]/30 bg-[var(--mk-accent)]/10 px-3 py-2 text-[12px] text-[var(--mk-accent)]">{notice}</p>}
        <div className="mt-3 space-y-2">
          {myTasks.map((t, i) => (
            <TaskRow key={t.id} task={t} busy={busy === t.id} canWork={!!canWork} onAct={act} index={i} />
          ))}
          {myTasks.length === 0 && (
            <p className="rounded-xl border border-dashed border-[var(--mk-border)] px-3 py-6 text-center text-[12.5px] text-[var(--mk-ink-soft)]">
              No tasks for {activePersona?.displayName ?? 'this persona'} — run an assessment to create cross-department work, or switch persona.
            </p>
          )}
        </div>
      </section>

      {activePersona?.capabilities.includes('action.approve') && (
        <section className="mk-surface rounded-2xl p-4">
          <SectionHead
            eyebrow="Approval queue"
            title="Awaiting your decision"
            note="Approve or reject in the Case Workspace — decisions need the evidence view in front of you (and can never be your own proposal)."
            right={<span className="rounded-xl bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-300">{myApprovals.length} pending</span>}
          />
          <div className="mt-3 space-y-2">
            {myApprovals.map((a) => (
              <div key={a.id} className="rounded-xl border border-amber-500/30 bg-amber-500/[0.05] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-semibold text-[var(--mk-ink)]">{a.caseCode}</span>
                  <span className="font-mono text-[11px] text-[var(--mk-ink-soft)]">{fmtAmount(a.amountBand)} units · proposed by {a.proposerCode}</span>
                  <span className="ml-auto font-mono text-[10px] text-[var(--mk-ink-soft)]">{fmtDateTime(a.createdAt)}</span>
                </div>
                <p className="mt-1 text-[12px] text-[var(--mk-ink-soft)]">“{a.reason}”</p>
              </div>
            ))}
            {myApprovals.length === 0 && <p className="text-[12px] text-[var(--mk-ink-soft)]">Queue is clear.</p>}
          </div>
        </section>
      )}
    </div>
  );
}

function TaskRow({ task, busy, canWork, onAct, index }: { task: TaskDto; busy: boolean; canWork: boolean; onAct: (id: string, action: string, note?: string) => void; index: number }) {
  const [note, setNote] = React.useState('');
  const [expanded, setExpanded] = React.useState(false);
  const open = !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(task.status);
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04 }} className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('rounded-full px-2 py-[1px] font-mono text-[9.5px] font-bold uppercase',
          task.status === 'COMPLETED' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
          : ['ACCEPTED', 'IN_PROGRESS'].includes(task.status) ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
          : 'bg-amber-500/15 text-amber-600 dark:text-amber-300')}>
          {task.status.replace('_', ' ')}
        </span>
        <span className="text-[12.5px] font-semibold text-[var(--mk-ink)]">{task.title}</span>
        <span className="rounded-full bg-[var(--mk-sunken)] px-2 py-[1px] font-mono text-[9.5px] uppercase text-[var(--mk-ink-soft)]">{task.priority}</span>
        <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-[var(--mk-ink-soft)]">
          {task.dueAt && <><Clock className="h-3 w-3" />{fmtDateTime(task.dueAt)}</>}
        </span>
      </div>
      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--mk-ink-soft)]">{task.description}</p>
      <p className="mt-1 font-mono text-[10px] text-[var(--mk-ink-soft)]">acceptance: {task.acceptanceCriteria}</p>
      {open && canWork && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {task.status === 'ASSIGNED' && <button disabled={busy} onClick={() => onAct(task.id, 'accept')} className="flex items-center gap-1 rounded-lg border border-[var(--mk-border)] px-2.5 py-1 text-[11.5px] text-[var(--mk-ink)] hover:bg-[var(--mk-sunken)] disabled:opacity-40"><Inbox className="h-3 w-3" />Accept</button>}
          {task.status === 'ACCEPTED' && <button disabled={busy} onClick={() => onAct(task.id, 'start')} className="flex items-center gap-1 rounded-lg border border-[var(--mk-border)] px-2.5 py-1 text-[11.5px] text-[var(--mk-ink)] hover:bg-[var(--mk-sunken)] disabled:opacity-40"><Play className="h-3 w-3" />Start</button>}
          <button disabled={busy} onClick={() => setExpanded(!expanded)} className="flex items-center gap-1 rounded-lg border border-[var(--mk-border)] px-2.5 py-1 text-[11.5px] text-[var(--mk-ink)] hover:bg-[var(--mk-sunken)] disabled:opacity-40">
            <ClipboardList className="h-3 w-3" />{expanded ? 'Hide note' : 'Complete with note'}
          </button>
        </div>
      )}
      {expanded && (
        <div className="mt-2 flex gap-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Findings posted to the case channel…"
            className="flex-1 rounded-lg border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-2.5 py-1.5 text-[12px] text-[var(--mk-ink)] outline-none focus:border-[var(--mk-accent)]/60" />
          <button disabled={busy || !note.trim()} onClick={() => onAct(task.id, 'complete', note)} className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40">
            <CheckCircle2 className="h-3 w-3" />Complete
          </button>
        </div>
      )}
      {task.completionNote && <p className="mt-1.5 text-[11.5px] italic text-[var(--mk-ink-soft)]">“{task.completionNote}”</p>}
    </motion.div>
  );
}

function deptName(code: string): string {
  const map: Record<string, string> = { exec: 'Executive Office', procurement: 'Procurement Operations', finance: 'Accounts Payable & Finance', receiving: 'Receiving & Warehouse', supplier: 'Supplier Management', compliance: 'Risk & Compliance', it: 'IT & MAKOS Administration' };
  return map[code] ?? code;
}
