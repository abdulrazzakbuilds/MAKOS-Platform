'use client';

/**
 * Mobile tabs — the five primary workspaces, thumb-reachable.
 * The full set stays available through Home and the palette.
 */
import * as React from 'react';
import { Bot, Gauge, ListChecks, MoreHorizontal, Sparkles } from 'lucide-react';
import { useConsole, type ViewId } from '../store';
import { cn } from '@/lib/utils';

const TABS: { id: ViewId; label: string; icon: typeof Gauge }[] = [
  { id: 'home', label: 'Home', icon: Gauge },
  { id: 'agent', label: 'Agent', icon: Sparkles },
  { id: 'missions', label: 'Missions', icon: ListChecks },
  { id: 'workforce', label: 'Agents', icon: Bot },
];

export function MobileTabs() {
  const view = useConsole((s) => s.view);
  const setView = useConsole((s) => s.setView);

  return (
    <nav
      aria-label="Primary mobile"
      className="flex shrink-0 items-stretch border-t border-border bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {TABS.map((t) => {
        const Icon = t.icon;
        const active = view === t.id;
        return (
          <button
            key={t.id}
            onClick={() => setView(t.id)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'console-focus flex flex-1 flex-col items-center gap-0.5 py-2 text-[10.5px] font-medium transition-colors',
              active ? 'text-primary' : 'text-muted-foreground'
            )}
          >
            <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2.2 : 1.8} />
            {t.label}
          </button>
        );
      })}
      <button
        onClick={() => setView('system')}
        aria-current={view === 'system' ? 'page' : undefined}
        className={cn(
          'console-focus flex flex-1 flex-col items-center gap-0.5 py-2 text-[10.5px] font-medium transition-colors',
          view === 'system' || view === 'knowledge' || view === 'data' || view === 'automations'
            ? 'text-primary'
            : 'text-muted-foreground'
        )}
      >
        <MoreHorizontal className="h-[18px] w-[18px]" />
        More
      </button>
    </nav>
  );
}
