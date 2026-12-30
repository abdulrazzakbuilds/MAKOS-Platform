'use client';

/**
 * MAKOS Console — shared primitives.
 *
 * The vocabulary of the console: panels, section headers, stat chips,
 * status dots, empty states, buttons, toolbars. Everything an operator
 * sees is built from these — consistent, dense, quiet.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

/* ───────────────────────────────── panel ────────────────────────────────── */

export function Panel({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('panel', className)} {...rest}>
      {children}
    </div>
  );
}

export function PanelHeader({
  title,
  desc,
  actions,
  className,
}: {
  title: React.ReactNode;
  desc?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3 border-b border-border px-4 py-3',
        className
      )}
    >
      <div className="min-w-0">
        <h2 className="text-[13.5px] font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {desc && (
          <p className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-muted-foreground">
            {desc}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}

/* ─────────────────────────────── section label ───────────────────────────── */

export function SectionLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground',
        className
      )}
    >
      {children}
    </div>
  );
}

/* ────────────────────────────────── buttons ──────────────────────────────── */

type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'subtle' | 'danger';
type ButtonSize = 'xs' | 'sm' | 'md';

const buttonBase =
  'console-focus inline-flex select-none items-center justify-center gap-1.5 rounded-md font-medium ' +
  'transition-colors disabled:pointer-events-none disabled:opacity-50 active:translate-y-px';

const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90',
  ghost:
    'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
  outline:
    'border border-border bg-card text-foreground hover:bg-accent/60 hover:text-accent-foreground',
  subtle:
    'bg-sunken text-foreground hover:bg-accent/70',
  danger:
    'bg-destructive text-white shadow-sm hover:bg-destructive/90',
};

const buttonSizes: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-[11.5px]',
  sm: 'h-7 px-2.5 text-[12.5px]',
  md: 'h-9 px-4 text-[13.5px]',
};

export function Btn({
  variant = 'outline',
  size = 'sm',
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      className={cn(buttonBase, buttonVariants[variant], buttonSizes[size], className)}
      {...rest}
    >
      {children}
    </button>
  );
}

/* ──────────────────────────────── status dot ─────────────────────────────── */

export type Tone = 'ok' | 'warn' | 'fail' | 'idle' | 'run' | 'info';

const toneColor: Record<Tone, string> = {
  ok: 'bg-emerald-600',
  warn: 'bg-amber-500',
  fail: 'bg-red-600',
  idle: 'bg-stone-400 dark:bg-stone-500',
  run: 'bg-primary',
  info: 'bg-sky-600',
};

const toneTextColor: Record<Tone, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-amber-700 dark:text-amber-400',
  fail: 'text-red-700 dark:text-red-400',
  idle: 'text-muted-foreground',
  run: 'text-primary',
  info: 'text-sky-700 dark:text-sky-400',
};

export function Dot({ tone, pulse, className }: { tone: Tone; pulse?: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex h-1.5 w-1.5 shrink-0', className)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', toneColor[tone])} />
      {pulse && (
        <span
          className={cn(
            'absolute inset-0 animate-ping rounded-full opacity-60',
            toneColor[tone]
          )}
        />
      )}
    </span>
  );
}

/* ─────────────────────────────── stat chip ───────────────────────────────── */

export function Stat({
  label,
  value,
  sub,
  tone,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <div className={cn('panel flex flex-col gap-1 px-4 py-3', className)}>
      <SectionLabel>{label}</SectionLabel>
      <div
        className={cn(
          'text-[22px] font-semibold leading-none tracking-tight tabular-nums',
          tone ? toneTextColor[tone] : 'text-foreground'
        )}
      >
        {value}
      </div>
      {sub && <div className="text-[12px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

/* ─────────────────────────────── empty state ─────────────────────────────── */

export function Empty({
  icon,
  title,
  hint,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 px-6 py-12 text-center',
        className
      )}
    >
      {icon && (
        <div className="flex h-9 w-9 items-center justify-center rounded-md border border-border bg-sunken text-muted-foreground">
          {icon}
        </div>
      )}
      <div className="text-[13.5px] font-medium text-foreground">{title}</div>
      {hint && (
        <div className="max-w-[46ch] text-[12.5px] leading-relaxed text-muted-foreground">
          {hint}
        </div>
      )}
      {action && <div className="mt-1.5">{action}</div>}
    </div>
  );
}

/* ─────────────────────────────── key-value row ───────────────────────────── */

export function KV({
  k,
  v,
  mono,
  className,
}: {
  k: React.ReactNode;
  v: React.ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-4 border-b border-border/60 py-1.5 last:border-0',
        className
      )}
    >
      <span className="shrink-0 text-[12px] text-muted-foreground">{k}</span>
      <span
        className={cn(
          'min-w-0 truncate text-right text-[12.5px] font-medium text-foreground',
          mono && 'font-mono text-[12px]'
        )}
      >
        {v}
      </span>
    </div>
  );
}

/* ─────────────────────────────── input field ─────────────────────────────── */

export function TextInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'console-focus h-9 w-full rounded-md border border-border bg-card px-3 text-[13.5px] ' +
          'text-foreground placeholder:text-muted-foreground/70',
        className
      )}
      {...rest}
    />
  );
}

/* ──────────────────────────────── toolbar ───────────────────────────────── */

export function Toolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5',
        className
      )}
    >
      {children}
    </div>
  );
}

/* ─────────────────────────────── state badge ───────────────────────────── */

const stateTone: Record<string, Tone> = {
  pass: 'ok', done: 'ok', completed: 'ok', connected: 'ok', active: 'ok', ready: 'ok',
  succeed: 'ok', succeeded: 'ok', indexed: 'ok',
  running: 'run', executing: 'run', streaming: 'run', scheduled: 'info',
  pending: 'idle', draft: 'idle', registered: 'idle', queued: 'idle',
  warn: 'warn', stale: 'warn', failed: 'fail', fail: 'fail', error: 'fail',
  cancelled: 'fail', rejected: 'fail', disconnected: 'fail',
};

export function StateBadge({ state, className }: { state: string; className?: string }) {
  const tone = stateTone[state?.toLowerCase?.() ?? ''] ?? 'info';
  const label = (state ?? '—').replace(/_/g, ' ');
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded border border-border bg-sunken px-1.5 py-0.5',
        'text-[11px] font-medium capitalize',
        toneTextColor[tone],
        className
      )}
    >
      <Dot tone={tone} />
      {label}
    </span>
  );
}

/* ────────────────────────────── spinner row ─────────────────────────────── */

export function Loading({ label = 'Loading', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-center gap-2.5 py-14 text-[13px] text-muted-foreground', className)}>
      <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-primary" />
      {label}…
    </div>
  );
}
