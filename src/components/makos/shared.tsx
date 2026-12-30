'use client';

/**
 * MAKOS v0.4 — quiet product primitives.
 * Calm surfaces, purposeful motion, honest states. Mono type is reserved
 * for numbers, IDs, code and timestamps — never for ordinary labels.
 */
import * as React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AccentName } from './types';
import { accent } from './theme';

/* ------------------------------ shared motion ------------------------------ */

/** Quiet entrance spec — the one product-wide arrival motion. */
export const QUIET_EASE: [number, number, number, number] = [0.25, 1, 0.5, 1];
export const QUIET_VARIANTS = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0 },
} as const;

/**
 * FadeIn — staggered arrival for lists and grid children.
 * Motion explains arrival only; honors prefers-reduced-motion.
 */
export function FadeIn({
  index = 0,
  className,
  children,
}: {
  index?: number;
  className?: string;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? undefined : { opacity: 0, y: 8 }}
      animate={reduced ? undefined : { opacity: 1, y: 0 }}
      transition={
        reduced
          ? undefined
          : { duration: 0.24, ease: QUIET_EASE, delay: Math.min(index * 0.04, 0.32) }
      }
      className={className}
    >
      {children}
    </motion.div>
  );
}

/* ------------------------------- mono label -------------------------------- */

/**
 * Quiet eyebrow — small caps section label. Kept the historical export
 * name (KernelLabel) so existing imports keep working.
 */
export function KernelLabel({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'text-[11px] font-medium uppercase tracking-[0.08em] text-zinc-500',
        className
      )}
    >
      {children}
    </span>
  );
}

/** Eyebrow alias — the product name for the same primitive. */
export const Eyebrow = KernelLabel;

/* ------------------------------- status dot -------------------------------- */

export function StatusDot({
  name,
  className,
  pulse = true,
}: {
  name: AccentName;
  className?: string;
  pulse?: boolean;
}) {
  const a = accent(name === 'neutral' ? undefined : (name as AccentName));
  return (
    <span
      className={cn(
        'inline-block size-[7px] shrink-0 rounded-full',
        a.dot,
        pulse && 'animate-pulse-dot',
        className
      )}
    />
  );
}

/* ------------------------------ corner brackets ---------------------------- */
/** Legacy decoration. Panels no longer render it by default. */
export function Corners({ className }: { className?: string }) {
  const base = 'pointer-events-none absolute size-2 border-white/12';
  return (
    <span aria-hidden className={cn('pointer-events-none absolute inset-0', className)}>
      <span className={cn(base, 'left-0 top-0 border-l border-t')} />
      <span className={cn(base, 'right-0 top-0 border-r border-t')} />
      <span className={cn(base, 'bottom-0 left-0 border-b border-l')} />
      <span className={cn(base, 'bottom-0 right-0 border-b border-r')} />
    </span>
  );
}

/* -------------------------------- glass panel ------------------------------ */

/**
 * Panel — the quiet card. Border brightens on hover; nothing lifts,
 * nothing glows. Brackets are opt-in for terminal-style contexts.
 */
export function Panel({
  children,
  className,
  corners = false,
  hover = true,
}: {
  children: React.ReactNode;
  className?: string;
  corners?: boolean;
  hover?: boolean;
}) {
  return (
    <div
      className={cn(
        'relative rounded-xl border border-white/[0.05] bg-white/[0.026]',
        hover && 'transition-[border-color,background-color] duration-150 hover:border-white/[0.1] hover:bg-white/[0.04]',
        className
      )}
    >
      {corners && <Corners />}
      {children}
    </div>
  );
}

/* --------------------------------- spinner --------------------------------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-3.5 animate-spin', className)} aria-label="loading" />;
}

/* -------------------------------- error line ------------------------------- */

export function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 text-xs leading-relaxed text-[#ff8a70]">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="break-words">{children}</span>
    </p>
  );
}

/* --------------------------------- count up -------------------------------- */

export function CountUp({
  value,
  className,
  format,
}: {
  value: number;
  className?: string;
  format?: (n: number) => string;
}) {
  const reduced = useReducedMotion();
  const [display, setDisplay] = React.useState(0);
  const prev = React.useRef(0);

  React.useEffect(() => {
    const from = prev.current;
    const to = value;
    prev.current = value;
    if (from === to || reduced) {
      setDisplay(to);
      return;
    }
    const duration = 550;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced]);

  return (
    <span className={cn('font-mono tabular-nums', className)}>
      {format ? format(display) : display.toLocaleString()}
    </span>
  );
}

/* --------------------------------- skeleton -------------------------------- */

/** Quiet loading block — shimmer at rest, never animating under reduced motion. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('quiet-shimmer rounded-lg', className)} />;
}

/* -------------------------------- empty state ------------------------------- */

/**
 * EmptyState — every list and surface gets one: icon, one-line title,
 * calm guidance, optional action. No dead ends in the product.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ElementType;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="flex size-11 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-zinc-500">
        <Icon className="size-5" aria-hidden />
      </div>
      <p className="mt-4 text-sm font-medium text-zinc-300">{title}</p>
      {description && (
        <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-zinc-500">{description}</p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* ------------------------------- section header ---------------------------- */

/**
 * ViewHeader — quiet page heading: icon chip, title, one calm subtitle,
 * actions right. No boxed mono tags, no engineering jargon.
 */
export function ViewHeader({
  tag,
  title,
  subtitle,
  right,
  accentName = 'amber',
  icon: Icon,
}: {
  tag?: string;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  accentName?: AccentName;
  icon?: React.ElementType;
}) {
  const a = accent(accentName);
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.05] pb-5">
      <div className="flex items-center gap-3.5">
        {Icon && (
          <div
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-xl border',
              a.border,
              a.bgSoft
            )}
          >
            <Icon className={cn('size-[18px]', a.text)} aria-hidden />
          </div>
        )}
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight text-zinc-100">{title}</h1>
          {subtitle && <p className="mt-0.5 text-[13px] text-zinc-500">{subtitle}</p>}
          {!subtitle && tag && <KernelLabel>{tag}</KernelLabel>}
        </div>
      </div>
      {right}
    </div>
  );
}

/* --------------------------------- stat card -------------------------------- */

/**
 * StatCard — compact metric with quiet count-up. Numbers in mono tabular.
 */
export function StatCard({
  label,
  value,
  hint,
  accentName = 'neutral',
  className,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  accentName?: AccentName;
  className?: string;
}) {
  const a = accent(accentName);
  return (
    <div className={cn('quiet-card p-4', className)}>
      <p className="text-[12px] text-zinc-500">{label}</p>
      <p className={cn('mt-1.5 text-[22px] font-semibold tracking-tight text-zinc-100', a.text)}>
        {typeof value === 'number' ? <CountUp value={value} /> : value}
      </p>
      {hint && <p className="mt-0.5 text-[11.5px] text-zinc-600">{hint}</p>}
    </div>
  );
}
