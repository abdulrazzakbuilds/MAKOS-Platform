'use client';

// enterprise/widgets.tsx — the provenance-first visual language of the
// Enterprise Demo. Every real object shows its origin; every AI output
// shows its machine identity; every severity is readable without colour
// alone (icons + labels, PRD §23.3).

import * as React from 'react';
import { motion } from 'framer-motion';
import {
  ShieldCheck, FileSearch, Database, FlaskConical, Cpu, BadgeCheck, AlertTriangle,
  CircleDot, CheckCircle2, XCircle, Clock, Ban, Info, User, Bot, Bell, ChevronDown,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { RuleResultDto, ProofNodeDto, MessageDto, RunStepDto, CclCheckDto, Persona } from './api';

/* ── origin / provenance ─────────────────────────────────────────────── */

export type OriginKind = 'REAL_SOURCE' | 'DERIVED' | 'SYNTHETIC_DEMO' | 'SIMULATED_ACTION';

const ORIGIN_STYLE: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
  REAL_SOURCE: { label: 'REAL SOURCE · BPI 2019', cls: 'text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30', icon: <BadgeCheck className="h-3 w-3" /> },
  DERIVED: { label: 'DERIVED', cls: 'text-teal-700 dark:text-teal-300 bg-teal-500/10 border-teal-500/30', icon: <FileSearch className="h-3 w-3" /> },
  SYNTHETIC_DEMO: { label: 'SYNTHETIC DEMO', cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30', icon: <FlaskConical className="h-3 w-3" /> },
  SIMULATED_ACTION: { label: 'SIMULATED · NO LIVE ERP WRITE', cls: 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30', icon: <AlertTriangle className="h-3 w-3" /> },
};

export function OriginChip({ origin, className, label }: { origin: string; className?: string; label?: string }) {
  const s = ORIGIN_STYLE[origin] ?? ORIGIN_STYLE.DERIVED;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-[2px] text-[10px] font-medium tracking-wide', s.cls, className)}>
      {s.icon}
      <span className="uppercase">{label ?? s.label}</span>
    </span>
  );
}

/* ── severity ────────────────────────────────────────────────────────── */

const SEVERITY_STYLE: Record<string, { cls: string; icon: React.ReactNode }> = {
  none: { cls: 'text-zinc-500 bg-zinc-500/10 border-zinc-500/30', icon: <CircleDot className="h-3 w-3" /> },
  info: { cls: 'text-sky-600 dark:text-sky-300 bg-sky-500/10 border-sky-500/30', icon: <Info className="h-3 w-3" /> },
  low: { cls: 'text-teal-600 dark:text-teal-300 bg-teal-500/10 border-teal-500/30', icon: <Info className="h-3 w-3" /> },
  medium: { cls: 'text-amber-600 dark:text-amber-300 bg-amber-500/10 border-amber-500/30', icon: <AlertTriangle className="h-3 w-3" /> },
  high: { cls: 'text-rose-600 dark:text-rose-300 bg-rose-500/10 border-rose-500/30', icon: <AlertTriangle className="h-3 w-3" /> },
  critical: { cls: 'text-rose-100 bg-rose-600 border-rose-600', icon: <Ban className="h-3 w-3" /> },
};

export function SeverityChip({ severity, className }: { severity: string; className?: string }) {
  const s = SEVERITY_STYLE[severity] ?? SEVERITY_STYLE.none;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-[2px] text-[10px] font-semibold uppercase tracking-wider', s.cls, className)}>
      {s.icon}
      {severity}
    </span>
  );
}

/* ── CCL verdicts ────────────────────────────────────────────────────── */

export const CCL_VERDICT_STYLE: Record<string, string> = {
  FRESH: 'text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  STALE: 'text-amber-600 dark:text-amber-300 bg-amber-500/10 border-amber-500/30',
  MISSING: 'text-zinc-500 bg-zinc-500/10 border-zinc-500/30',
  COMPUTING: 'text-sky-600 dark:text-sky-300 bg-sky-500/10 border-sky-500/30',
  FAILED: 'text-rose-600 dark:text-rose-300 bg-rose-500/10 border-rose-500/30',
};

export function CclVerdictChip({ verdict, changed, className }: { verdict: string; changed?: string[]; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-[1px] font-mono text-[10px] font-semibold', CCL_VERDICT_STYLE[verdict] ?? CCL_VERDICT_STYLE.MISSING, className)}>
      {verdict}
      {changed && changed.length > 0 && <span className="opacity-70">· {changed.join(', ')}</span>}
    </span>
  );
}

/* ── rule status ─────────────────────────────────────────────────────── */

export const RULE_STATUS_STYLE: Record<string, { cls: string; icon: React.ReactNode }> = {
  FIRED: { cls: 'text-rose-600 dark:text-rose-300 bg-rose-500/10 border-rose-500/30', icon: <AlertTriangle className="h-3 w-3" /> },
  NOT_FIRED: { cls: 'text-emerald-600 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30', icon: <CheckCircle2 className="h-3 w-3" /> },
  NOT_APPLICABLE: { cls: 'text-zinc-500 bg-zinc-500/10 border-zinc-500/30', icon: <CircleDot className="h-3 w-3" /> },
  INSUFFICIENT_DATA: { cls: 'text-amber-600 dark:text-amber-300 bg-amber-500/10 border-amber-500/30', icon: <Info className="h-3 w-3" /> },
};

export function RuleStatusChip({ status }: { status: string }) {
  const s = RULE_STATUS_STYLE[status] ?? RULE_STATUS_STYLE.NOT_APPLICABLE;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-[1px] font-mono text-[10px] font-semibold', s.cls)}>
      {s.icon}
      {status}
    </span>
  );
}

/* ── persona ─────────────────────────────────────────────────────────── */

export function PersonaChip({ persona, size = 'sm' }: { persona: Persona | undefined; size?: 'sm' | 'md' }) {
  if (!persona) return null;
  return (
    <span className={cn('inline-flex items-center gap-2 rounded-full border border-[var(--mk-border)] bg-[var(--mk-raised)]', size === 'sm' ? 'px-2 py-[2px] text-[11px]' : 'px-2.5 py-1 text-xs')}>
      <span
        className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white"
        style={{ background: `hsl(${persona.avatarHue} 55% 45%)` }}
      >
        {persona.displayName.split(' ').map((n) => n[0]).slice(0, 2).join('')}
      </span>
      <span className="font-medium text-[var(--mk-ink)]">{persona.displayName}</span>
      <span className="text-[var(--mk-ink-soft)]">{persona.title}</span>
    </span>
  );
}

/* ── the orchestrator run timeline (animated) ─────────────────────────── */

export function RunTimeline({ steps, ccl }: { steps: RunStepDto[]; ccl?: CclCheckDto[] }) {
  return (
    <div className="space-y-2">
      {ccl && ccl.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-3 py-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">CCL</span>
          {ccl.map((c) => (
            <span key={c.subtask} className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[var(--mk-ink)]">
              <CclVerdictChip verdict={c.verdict} changed={c.changedDependencies} />
              <span className="opacity-60">{c.subtask}</span>
            </span>
          ))}
        </div>
      )}
      {steps.map((s, i) => (
        <motion.div
          key={s.key}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: Math.min(i * 0.12, 0.8), duration: 0.3 }}
          className="flex items-start gap-3 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2.5"
        >
          <span
            className={cn(
              'mt-[2px] grid h-6 w-6 shrink-0 place-items-center rounded-lg border',
              s.status === 'REUSED'
                ? 'border-teal-500/30 bg-teal-500/10 text-teal-600 dark:text-teal-300'
                : s.status === 'FAILED'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                  : 'border-[var(--mk-accent)]/30 bg-[var(--mk-accent)]/10 text-[var(--mk-accent)]'
            )}
          >
            {s.agent.includes('database') ? <Database className="h-3 w-3" /> : s.agent.includes('knowledge') ? <FileSearch className="h-3 w-3" /> : s.agent.includes('krn') ? <Cpu className="h-3 w-3" /> : s.agent.includes('orchestrator') ? <Bot className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[13px] font-medium text-[var(--mk-ink)]">{s.title}</p>
              <span className={cn('shrink-0 rounded px-1.5 py-[1px] font-mono text-[10px] font-semibold', s.status === 'REUSED' ? 'bg-teal-500/15 text-teal-600 dark:text-teal-300' : 'bg-[var(--mk-accent)]/15 text-[var(--mk-accent)]')}>
                {s.status === 'REUSED' ? 'REUSED · 0 tool calls' : `OK · ${s.latencyMs}ms`}
              </span>
            </div>
            <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--mk-ink-soft)]">{s.agent}</p>
            {s.status !== 'REUSED' && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {Object.entries(s.detail).slice(0, 6).map(([k, v]) => (
                  <span key={k} className="max-w-full truncate rounded bg-[var(--mk-sunken)] px-1.5 py-[1px] font-mono text-[10px] text-[var(--mk-ink-soft)]">
                    {k}: {typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 72)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </motion.div>
      ))}
    </div>
  );
}

/* ── rule result card with expandable proof ──────────────────────────── */

export function RuleCard({ rule, defaultOpen }: { rule: RuleResultDto; defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(!!defaultOpen);
  return (
    <div className={cn(
      'rounded-xl border bg-[var(--mk-raised)] transition-colors',
      rule.status === 'FIRED' ? 'border-rose-500/30' : 'border-[var(--mk-border)]'
    )}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-3.5 py-3 text-left">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold text-[var(--mk-ink)]">{rule.ruleId}</span>
            <RuleStatusChip status={rule.status} />
            {rule.status === 'FIRED' && <SeverityChip severity={rule.severity} />}
            <span className="ml-auto font-mono text-[10px] text-[var(--mk-ink-soft)]">{rule.ruleVersion}</span>
            <ChevronDown className={cn('h-3.5 w-3.5 text-[var(--mk-ink-soft)] transition-transform', open && 'rotate-180')} />
          </div>
          <p className="text-[13px] leading-relaxed text-[var(--mk-ink)]">{rule.explanation}</p>
        </div>
      </button>
      {open && (
        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="overflow-hidden border-t border-[var(--mk-border)]">
          <div className="space-y-3 px-3.5 py-3">
            <div>
              <p className="mb-1.5 font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">Proof chain · {rule.proofId}</p>
              <div className="space-y-1.5">
                {rule.proof.map((p, i) => <ProofNodeRow key={i} node={p} />)}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {rule.evidenceRefs.slice(0, 6).map((e, i) => (
                <span key={i} className="rounded border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-1.5 py-[1px] font-mono text-[10px] text-[var(--mk-ink-soft)]">{e}</span>
              ))}
            </div>
            {rule.limitations.length > 0 && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-2">
                <p className="font-mono text-[10px] uppercase tracking-widest text-amber-600 dark:text-amber-300">Limitations</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px] text-[var(--mk-ink-soft)]">
                  {rule.limitations.map((l, i) => <li key={i}>{l}</li>)}
                </ul>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </div>
  );
}

function ProofNodeRow({ node }: { node: ProofNodeDto }) {
  const color =
    node.nodeType === 'fact' ? 'text-teal-600 dark:text-teal-300'
    : node.nodeType === 'expression' ? 'text-violet-600 dark:text-violet-300'
    : node.nodeType === 'missing' ? 'text-amber-600 dark:text-amber-300'
    : 'text-rose-600 dark:text-rose-300';
  return (
    <div className="flex items-start gap-2 rounded-lg bg-[var(--mk-sunken)] px-2.5 py-1.5">
      <span className={cn('mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full', node.nodeType === 'fact' ? 'bg-teal-500' : node.nodeType === 'expression' ? 'bg-violet-500' : node.nodeType === 'missing' ? 'bg-amber-500' : 'bg-rose-500')} />
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-[var(--mk-ink)]">{node.label}</p>
        {node.expression && <p className={cn('font-mono text-[11px]', color)}>{node.expression}</p>}
        {node.value !== undefined && node.value !== null && (
          <p className="font-mono text-[11px] text-[var(--mk-ink-soft)]">value: {String(node.value)}</p>
        )}
        {node.evidenceRef && <p className="font-mono text-[10px] text-[var(--mk-ink-soft)]">evidence: {node.evidenceRef}</p>}
      </div>
    </div>
  );
}

/* ── channel message rendering ───────────────────────────────────────── */

export function MessageBubble({ message, personas }: { message: MessageDto; personas: Persona[] }) {
  const isAgent = message.senderType === 'agent';
  const isSystem = message.senderType === 'system';
  const persona = personas.find((p) => p.demoCode === message.senderCode);
  const insight = (message.meta?.insight ?? message.meta?.approvalCard ?? message.meta?.taskCard ?? message.meta?.scenarioEvent ?? null) as Record<string, unknown> | null;

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex gap-2.5">
      <span className={cn(
        'mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border text-white',
        isAgent ? 'border-[var(--mk-accent)]/40 bg-[var(--mk-accent)]' : isSystem ? 'border-zinc-400/40 bg-zinc-500' : ''
      )}
        style={!isAgent && !isSystem && persona ? { background: `hsl(${persona.avatarHue} 55% 45%)` } : undefined}
      >
        {isAgent ? <Bot className="h-3.5 w-3.5" /> : isSystem ? <Bell className="h-3.5 w-3.5" /> : persona ? <span className="text-[9px] font-bold">{persona.displayName.split(' ').map((n) => n[0]).slice(0, 2).join('')}</span> : <User className="h-3.5 w-3.5" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold text-[var(--mk-ink)]">{message.senderName}</span>
          {isAgent && <span className="rounded-full border border-[var(--mk-accent)]/40 bg-[var(--mk-accent)]/10 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-wider text-[var(--mk-accent)]">MAKOS agent</span>}
          {isSystem && <span className="rounded-full border border-zinc-400/40 bg-zinc-500/10 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-wider text-zinc-500">system</span>}
          {message.messageType !== 'TEXT' && (
            <span className="rounded-full border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-wider text-[var(--mk-ink-soft)]">{message.messageType.replace('_', ' ')}</span>
          )}
          <span className="font-mono text-[10px] text-[var(--mk-ink-soft)]">{new Date(message.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <p className="mt-1 whitespace-pre-wrap rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2 text-[13px] leading-relaxed text-[var(--mk-ink)]">{message.body}</p>
        {insight && (
          <div className="mt-1.5 space-y-1.5 rounded-xl border border-[var(--mk-accent)]/25 bg-[var(--mk-accent)]/[0.06] px-3 py-2.5">
            {insight.fired && Array.isArray(insight.fired) ? (
              <div className="flex flex-wrap gap-1.5">
                {(insight.fired as { rule: string; severity: string }[]).map((f) => (
                  <span key={f.rule} className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-[2px] font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-300">{f.rule} · {f.severity}</span>
                ))}
              </div>
            ) : null}
            {insight.postcondition ? (
              <p className="font-mono text-[11px] text-[var(--mk-ink)]">{String(insight.postcondition)} → readback: <span className="font-bold text-emerald-600 dark:text-emerald-300">{String(insight.readBack ?? insight.verified)}</span></p>
            ) : null}
            {insight.evidence && Array.isArray(insight.evidence) ? (
              <div className="flex flex-wrap gap-1.5">
                {(insight.evidence as { code?: string; heading?: string }[]).slice(0, 4).map((e, i) => (
                  <span key={i} className="rounded border border-[var(--mk-border)] bg-[var(--mk-raised)] px-1.5 py-[1px] font-mono text-[10px] text-[var(--mk-ink-soft)]">{e.code ?? e.heading}</span>
                ))}
              </div>
            ) : null}
            {insight.statusLabel ? (
              <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--mk-accent)]">{String(insight.statusLabel)}</p>
            ) : null}
          </div>
        )}
      </div>
    </motion.div>
  );
}

/* ── generic panel header ────────────────────────────────────────────── */

export function SectionHead({ eyebrow, title, note, right }: { eyebrow: string; title: string; note?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--mk-ink-soft)]">{eyebrow}</p>
        <h3 className="mt-0.5 text-[15px] font-semibold tracking-tight text-[var(--mk-ink)]">{title}</h3>
        {note && <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">{note}</p>}
      </div>
      {right}
    </div>
  );
}

export function StatTile({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: 'default' | 'accent' | 'warn' }) {
  return (
    <div className={cn(
      'rounded-xl border bg-[var(--mk-raised)] px-3.5 py-3',
      tone === 'accent' ? 'border-[var(--mk-accent)]/35' : tone === 'warn' ? 'border-amber-500/35' : 'border-[var(--mk-border)]'
    )}>
      <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">{label}</p>
      <p className="mt-1 font-mono text-[22px] font-semibold leading-none text-[var(--mk-ink)] tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-[11px] text-[var(--mk-ink-soft)]">{sub}</p>}
    </div>
  );
}

export function fmtAmount(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  return new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  return new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
