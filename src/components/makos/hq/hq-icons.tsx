'use client';

/**
 * hq-icons.tsx - shared visual vocabulary for the AI HQ surface.
 * Tool glyphs, status and priority palettes - one source for the whole view.
 */
import {
  Globe,
  BookOpen,
  Database,
  Search,
  NotebookPen,
  FilePlus2,
  FolderOpen,
  Terminal,
  BarChart3,
  FileText,
  Image as ImageIcon,
  UserPlus,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export const TOOL_ICONS: Record<string, LucideIcon> = {
  web_search: Globe,
  web_read: BookOpen,
  sql_query: Database,
  knowledge_search: Search,
  knowledge_write: NotebookPen,
  file_write: FilePlus2,
  file_read: FolderOpen,
  shell: Terminal,
  chart_create: BarChart3,
  report_write: FileText,
  image_generate: ImageIcon,
  delegate_task: UserPlus,
};

export function toolIcon(tool: string): LucideIcon {
  return TOOL_ICONS[tool] ?? Wrench;
}

export const TASK_STATUS: Record<
  string,
  { label: string; color: string; soft: string }
> = {
  backlog: { label: 'Backlog', color: '#a1a1aa', soft: 'rgba(161,161,170,0.12)' },
  queued: { label: 'Queued', color: '#2dd4bf', soft: 'rgba(45,212,191,0.12)' },
  active: { label: 'Active', color: '#f59e0b', soft: 'rgba(245,158,11,0.12)' },
  review: { label: 'Review', color: '#a78bfa', soft: 'rgba(167,139,250,0.12)' },
  done: { label: 'Done', color: '#10b981', soft: 'rgba(16,185,129,0.12)' },
  blocked: { label: 'Blocked', color: '#f43f5e', soft: 'rgba(244,63,94,0.12)' },
  interrupted: { label: 'Checkpointed', color: '#fbbf24', soft: 'rgba(251,191,36,0.14)' },
};

export const PRIORITY: Record<string, { label: string; color: string }> = {
  low: { label: 'Low', color: '#a1a1aa' },
  medium: { label: 'Medium', color: '#2dd4bf' },
  high: { label: 'High', color: '#f59e0b' },
  urgent: { label: 'Urgent', color: '#f43f5e' },
};

export const EMPLOYEE_STATUS: Record<string, { label: string; color: string }> = {
  active: { label: 'Active', color: '#10b981' },
  idle: { label: 'Idle', color: '#a1a1aa' },
  paused: { label: 'Paused', color: '#f59e0b' },
  offboarded: { label: 'Offboarded', color: '#f43f5e' },
};

export const ACTIVITY_ICONS: Record<string, LucideIcon> = {
  hire: UserPlus,
  task: BarChart3,
  run: Terminal,
  goal: BarChart3,
  connection: Globe,
  budget: FileText,
  delegate: UserPlus,
  comment: FileText,
  artifact: FilePlus2,
};

export function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
