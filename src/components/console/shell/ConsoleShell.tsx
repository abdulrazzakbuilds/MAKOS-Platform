'use client';

/**
 * Console shell — rail + top bar + kernel line + active view + mobile tabs.
 * Owns the system status poll (30s) so every view reads one snapshot.
 */
import * as React from 'react';
import { getSystemStatus } from '@/components/makos/api';
import type { SystemStatus } from '@/types/makos';
import { useConsole } from '../store';
import { KernelRail } from './KernelRail';
import { TopBar, KernelLine } from './TopBar';
import { MobileTabs } from './MobileTabs';
import { CommandPalette } from './CommandPalette';

/* Views — lazy so the shell stays light */
import { HomeView } from '../views/HomeView';
import { AgentView } from '../views/AgentView';
import { MissionsView } from '../views/MissionsView';
import { KnowledgeView } from '../views/KnowledgeView';
import { DataView } from '../views/DataView';
import { WorkforceView } from '../views/WorkforceView';
import { AutomationsView } from '../views/AutomationsView';
import { SystemView } from '../views/SystemView';

const VIEW_COMPONENTS = {
  home: HomeView,
  agent: AgentView,
  missions: MissionsView,
  knowledge: KnowledgeView,
  data: DataView,
  workforce: WorkforceView,
  automations: AutomationsView,
  system: SystemView,
} as const;

export function ConsoleShell() {
  const view = useConsole((s) => s.view);
  const [status, setStatus] = React.useState<SystemStatus | null>(null);

  /* Restore persisted theme once on mount */
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem('makos.theme');
      if (saved === 'dark') {
        useConsole.setState({ theme: 'dark' });
        document.documentElement.classList.add('dark');
      }
    } catch {
      /* ignore */
    }
  }, []);

  /* System status poll — the console's own heartbeat read */
  React.useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const s = await getSystemStatus();
        if (!cancelled) setStatus(s);
      } catch {
        /* keep last known status */
      }
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  /* Keep the palette closed state consistent */
  const ActiveView = VIEW_COMPONENTS[view] ?? HomeView;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      <KernelRail />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar status={status} />
        <KernelLine />
        <main id="view-root" className="console-scroll min-h-0 flex-1 overflow-y-auto">
          <ActiveView />
        </main>
        <MobileTabs />
      </div>
      <CommandPalette />
    </div>
  );
}
