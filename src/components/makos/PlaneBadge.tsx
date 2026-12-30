'use client';

/**
 * PlaneBadge — mono kernel tag, e.g. [MERCURY], tinted with the plane accent.
 */
import { cn } from '@/lib/utils';
import type { Plane } from '@/types/makos';
import type { AccentName } from './types';
import { accent, PLANE_ACCENT, PLANE_TAG } from './theme';

export function PlaneBadge({
  plane,
  accentName,
  className,
}: {
  plane?: Plane;
  accentName?: AccentName;
  className?: string;
}) {
  const name: AccentName = accentName ?? (plane ? PLANE_ACCENT[plane] : 'neutral');
  const a = accent(name);
  const label = plane ? PLANE_TAG[plane] : 'KERNEL';
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.18em]',
        a.chip,
        className
      )}
    >
      [{label}]
    </span>
  );
}
