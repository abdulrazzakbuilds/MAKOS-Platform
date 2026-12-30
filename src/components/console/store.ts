/**
 * MAKOS Console — theme, view registry and shared view state.
 *
 * The Console is the operator surface of the Multi-Agent Knowledge
 * Operating System: eight workspaces arranged the way work moves —
 * operate, understand, run, govern.
 */
import { create } from 'zustand';
import {
  Activity,
  Bot,
  Database,
  FileStack,
  Gauge,
  ListChecks,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';

/* ──────────────────────────────── views ────────────────────────────────── */

export type ViewId =
  | 'home'
  | 'agent'
  | 'missions'
  | 'knowledge'
  | 'data'
  | 'workforce'
  | 'automations'
  | 'system';

export interface ViewDef {
  id: ViewId;
  label: string;
  short: string;
  hint: string;
  icon: LucideIcon;
}

export interface RailGroup {
  label: string;
  views: ViewDef[];
}

export const RAIL: RailGroup[] = [
  {
    label: 'Operate',
    views: [
      { id: 'home', label: 'Home', short: 'Home', hint: 'Command center', icon: Gauge },
      { id: 'agent', label: 'Agent', short: 'Agent', hint: 'The HUMAIN console', icon: Sparkles },
      { id: 'missions', label: 'Missions', short: 'Missions', hint: 'Governed objectives', icon: ListChecks },
    ],
  },
  {
    label: 'Understand',
    views: [
      { id: 'knowledge', label: 'Knowledge', short: 'Know', hint: 'Documents & answers', icon: FileStack },
      { id: 'data', label: 'Data', short: 'Data', hint: 'Sources & queries', icon: Database },
    ],
  },
  {
    label: 'Run',
    views: [
      { id: 'workforce', label: 'Workforce', short: 'Agents', hint: 'Agents & pipelines', icon: Bot },
      { id: 'automations', label: 'Automations', short: 'Actions', hint: 'Tasks, files & sandbox', icon: Activity },
    ],
  },
  {
    label: 'Govern',
    views: [
      { id: 'system', label: 'System', short: 'System', hint: 'Runtime & health', icon: Gauge },
    ],
  },
];

export const ALL_VIEWS: ViewDef[] = RAIL.flatMap((g) => g.views);

export function viewDef(id: ViewId): ViewDef {
  return ALL_VIEWS.find((v) => v.id === id) ?? ALL_VIEWS[0];
}

/* ──────────────────────────────── store ────────────────────────────────── */

/** Pending hand-off into the Agent console (cleared on consume). */
export interface AgentHandoff {
  message: string;
  /** Session to open ('new' starts a fresh mission). */
  sessionId?: string;
}

interface ConsoleStore {
  view: ViewId;
  setView: (view: ViewId) => void;
  /** Handed-off prompt for the Agent console. */
  agentHandoff: AgentHandoff | null;
  setAgentHandoff: (handoff: AgentHandoff | null) => void;
  /** Whether the kernel is currently executing anything (drives the kernel line). */
  kernelBusy: boolean;
  setKernelBusy: (busy: boolean) => void;
  /** Command palette open state. */
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** Theme: 'light' | 'dark'. */
  theme: 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
}

export const useConsole = create<ConsoleStore>((set) => ({
  view: 'home',
  setView: (view) => set({ view, paletteOpen: false }),
  agentHandoff: null,
  setAgentHandoff: (agentHandoff) => set({ agentHandoff }),
  kernelBusy: false,
  setKernelBusy: (kernelBusy) => set({ kernelBusy }),
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  theme: 'light',
  setTheme: (theme) => {
    set({ theme });
    try {
      localStorage.setItem('makos.theme', theme);
      document.documentElement.classList.toggle('dark', theme === 'dark');
    } catch {
      /* private mode */
    }
  },
}));

/* ─────────────────────────────── formatting ────────────────────────────── */

export function fmtUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

export function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function fmtMoney(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

export function fmtAgo(iso: string | number | Date): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const d = Date.now() - t;
  if (d < 45_000) return 'just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}h ago`;
  if (d < 7 * 86_400_000) return `${Math.floor(d / 86_400_000)}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function fmtBytes(kb: number): string {
  if (!Number.isFinite(kb)) return '—';
  if (kb >= 1024 * 1024) return `${(kb / 1024 / 1024).toFixed(1)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb.toFixed(0)} KB`;
}
