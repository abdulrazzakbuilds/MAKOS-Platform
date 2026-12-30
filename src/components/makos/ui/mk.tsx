'use client';

/**
 * mk.tsx — the MAKOS deck component kit.
 *
 * One visual language for every internal surface. Panels share the same
 * glass DNA, headers share the same rhythm, stats count up, empty states
 * carry the orbit, and everything reveals with intent. This kit is what
 * makes the product feel like ONE instrument instead of separate objects.
 */

import * as React from 'react';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';

/* ── Reveal: stagger-anchored entrance ─────────────────────────────────── */

export function Reveal({
  i = 0,
  className,
  children,
  as: As = 'div',
}: {
  i?: number;
  className?: string;
  children: React.ReactNode;
  as?: 'div' | 'section' | 'li' | 'article';
}) {
  return (
    <As className={cn('mk-reveal', className)} style={{ ['--mk-i' as string]: i }}>
      {children}
    </As>
  );
}

/* ── MkSurface: the unified panel ──────────────────────────────────────── */

export function MkSurface({
  className,
  accent,
  hover = true,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & { accent?: boolean; hover?: boolean }) {
  return (
    <div
      className={cn('mk-surface', hover && 'mk-surface-hover', accent && 'mk-surface-accent', className)}
      {...rest}
    >
      {children}
    </div>
  );
}

/* ── MkHeader: one rhythm for every surface ────────────────────────────── */

export function MkHeader({
  eyebrow,
  icon: Icon,
  title,
  sub,
  right,
  className,
}: {
  eyebrow?: string;
  icon?: LucideIcon;
  title: React.ReactNode;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-4 px-1', className)}>
      <div className="flex min-w-0 items-center gap-3">
        {Icon ? (
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl border border-[color-mix(in_oklab,var(--mk-accent)_30%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_10%,transparent)]">
            <Icon className="h-4.5 w-4.5" style={{ color: 'var(--mk-accent)' }} size={18} />
          </span>
        ) : null}
        <div className="min-w-0">
          {eyebrow ? (
            <div className="font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-500">
              {eyebrow}
            </div>
          ) : null}
          <h2 className="truncate text-[17px] font-semibold tracking-tight text-zinc-100">{title}</h2>
          {sub ? <p className="mt-0.5 text-[12.5px] leading-snug text-zinc-500">{sub}</p> : null}
        </div>
      </div>
      {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
    </div>
  );
}

/* ── MkStat: the animated number ───────────────────────────────────────── */

export function MkStat({
  icon: Icon,
  label,
  value,
  hint,
  color,
  className,
}: {
  icon?: LucideIcon;
  label: string;
  value: React.ReactNode;
  hint?: string;
  color?: string;
  className?: string;
}) {
  return (
    <MkSurface className={cn('flex items-center gap-3 px-4 py-3', className)} hover>
      {Icon ? (
        <span
          className="flex h-8 w-8 flex-none items-center justify-center rounded-lg"
          style={{
            background: `color-mix(in srgb, ${color ?? 'var(--mk-accent)'} 13%, transparent)`,
            color: color ?? 'var(--mk-accent)',
          }}
        >
          <Icon size={15} />
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.16em] text-zinc-500">
          {label}
        </div>
        <div className="mt-0.5 truncate text-[16px] font-semibold tabular-nums leading-tight text-zinc-100">
          {value}
        </div>
        {hint ? <div className="truncate text-[11px] text-zinc-500">{hint}</div> : null}
      </div>
    </MkSurface>
  );
}

/* ── MkChip: one pill language ─────────────────────────────────────────── */

export function MkChip({
  tone = 'neutral',
  live,
  className,
  children,
}: {
  tone?: 'neutral' | 'accent' | 'amber' | 'rose' | 'violet' | 'sky' | 'emerald';
  live?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const tones: Record<string, string> = {
    neutral: 'text-zinc-400 border-white/10 bg-white/[0.04]',
    accent: 'border-[color-mix(in_oklab,var(--mk-accent)_30%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_10%,transparent)] text-[var(--mk-accent)]',
    amber: 'text-amber-300 border-amber-400/25 bg-amber-400/10',
    rose: 'text-rose-300 border-rose-400/25 bg-rose-400/10',
    violet: 'text-violet-300 border-violet-400/25 bg-violet-400/10',
    sky: 'text-sky-300 border-sky-400/25 bg-sky-400/10',
    emerald: 'text-emerald-300 border-emerald-400/25 bg-emerald-400/10',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]',
        tones[tone],
        className
      )}
    >
      {live ? <span className="mk-live-dot" style={{ background: 'currentColor' }} /> : null}
      {children}
    </span>
  );
}

/* ── MkButton: one button DNA ──────────────────────────────────────────── */

export function MkButton({
  variant = 'ghost',
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'accent' | 'ghost' | 'danger';
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold disabled:opacity-50 disabled:pointer-events-none';
  const variants: Record<string, string> = {
    accent: 'mk-accent-btn border',
    ghost:
      'border border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-zinc-100',
    danger: 'border border-rose-400/25 bg-rose-400/10 text-rose-300 hover:bg-rose-400/20',
  };
  return (
    <button className={cn(base, variants[variant], className)} {...rest}>
      {children}
    </button>
  );
}

/* ── MkEmpty: guidance, not dead ends ──────────────────────────────────── */

export function MkEmpty({
  icon: Icon,
  title,
  sub,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  sub?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-16 text-center', className)}>
      <div className="relative mb-5 flex h-16 w-16 items-center justify-center">
        <span
          className="absolute inset-0 rounded-full border border-dashed opacity-40 mk-orbit"
          style={{ borderColor: 'var(--mk-accent)' }}
        />
        <span
          className="absolute inset-2 rounded-full border border-dashed opacity-25 mk-orbit"
          style={{ borderColor: 'var(--mk-accent-2)', animationDirection: 'reverse', animationDuration: '19s' }}
        />
        {Icon ? (
          <Icon size={20} style={{ color: 'var(--mk-accent)' }} />
        ) : (
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ background: 'var(--mk-accent)' }}
          />
        )}
      </div>
      <h3 className="text-[15px] font-semibold text-zinc-200">{title}</h3>
      {sub ? <p className="mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-zinc-500">{sub}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

/* ── MkSkeleton ────────────────────────────────────────────────────────── */

export function MkSkeleton({ className }: { className?: string }) {
  return <div className={cn('mk-shimmer rounded-lg', className)} />;
}

/* ── CountUp: numbers that arrive ──────────────────────────────────────── */

export function CountUp({ to, ms = 650 }: { to: number; ms?: number }) {
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setN(Math.round(to * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{n.toLocaleString()}</>;
}

/* ── useNow: a shared clock for live chrome ────────────────────────────── */

export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
