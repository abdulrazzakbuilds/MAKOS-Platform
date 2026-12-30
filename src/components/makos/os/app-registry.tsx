'use client';

/**
 * app-registry.tsx — every MAKOS surface in one business-clean registry.
 *
 * The deck is organized the way work moves, not the way computers move:
 * Direct (talk to the system) → Work (the day: your work, your people,
 * your delegates) → Knowledge (what the system knows) → System (models
 * and governance).
 *
 * v0.19 — one product, one registry. The intelligence modules (Knowledge,
 * Reasoning Core, Context, Data) are listed separately for the people
 * entitled to govern them, but they run as one base architecture (see
 * role-scope.ts): every role meets the same unified intelligence through
 * the surfaces it can see, and no role sees engineering it does not need.
 *
 * The command rail, the Overview map, the palette and the system bar all
 * read from this single source. Names are product language — no codenames.
 */

import {
  MessageSquareText,
  Database,
  BrainCircuit,
  Building2,
  BookOpenText,
  Rocket,
  Workflow,
  Sparkles,
  Bot,
  Target,
  Cpu,
  Activity,
  Network,
  ClipboardList,
  MessagesSquare,
  UserRoundSearch,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AppId } from './os-store';

export type ClusterId = 'direct' | 'work' | 'know' | 'system';

export interface ClusterMeta {
  id: ClusterId;
  /** Business-facing cluster label. */
  label: string;
  /** One line that tells a business user what this cluster is for. */
  caption: string;
}

export const CLUSTERS: ClusterMeta[] = [
  {
    id: 'direct',
    label: 'Direct',
    caption: 'Talk to the system in natural language. HUMAIN routes every question to the right engine and brings back the answer.',
  },
  {
    id: 'work',
    label: 'Work',
    caption: 'The working day: your assigned work and approvals, your department channels, and the workforce you delegate to.',
  },
  {
    id: 'know',
    label: 'Knowledge',
    caption: 'Everything the system knows, working as one: documents, live data and verified facts joined by the reasoning core — grounded answers, every claim traceable.',
  },
  {
    id: 'system',
    label: 'System',
    caption: 'Models, health and governance — for the people who run it.',
  },
];

export interface AppMeta {
  id: AppId;
  /** Business-facing name. */
  name: string;
  /** One-line product tagline. */
  tagline: string;
  icon: LucideIcon;
  /** Surface accent — the icon tile and focus hint. */
  accent: string;
  /** Soft tint of the accent for backgrounds. */
  accentSoft: string;
  /** Which cluster the surface belongs to. */
  cluster: ClusterId;
  /** Content column width on the deck. */
  contentMax: string;
  /** Keyboard hint (1–9, 0). */
  keyHint: string;
}

/** Registry order = cluster order = keyboard order. */
export const APPS: AppMeta[] = [
  {
    id: 'command',
    name: 'Command Center',
    tagline: 'Ask anything, run everything',
    icon: MessageSquareText,
    accent: 'var(--mk-accent)',
    accentSoft: 'rgba(94, 234, 212, 0.12)',
    cluster: 'direct',
    contentMax: 'max-w-6xl',
    keyHint: '1',
  },
  {
    id: 'work',
    name: 'My Work',
    tagline: 'Your tasks, approvals and open cases',
    icon: ClipboardList,
    accent: '#f59e0b',
    accentSoft: 'rgba(245, 158, 11, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-5xl',
    keyHint: '2',
  },
  {
    id: 'comms',
    name: 'Communication',
    tagline: 'Department channels and case threads',
    icon: MessagesSquare,
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-6xl',
    keyHint: '3',
  },
  {
    id: 'hq',
    name: 'AI HQ',
    tagline: 'Your company of AI employees',
    icon: Network,
    accent: '#a78bfa',
    accentSoft: 'rgba(167, 139, 250, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-7xl',
    keyHint: '4',
  },
  {
    id: 'missions',
    name: 'Missions',
    tagline: 'Delegate goals and track progress',
    icon: Target,
    accent: '#f59e0b',
    accentSoft: 'rgba(245, 158, 11, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-6xl',
    keyHint: '5',
  },
  {
    id: 'assistants',
    name: 'Agents',
    tagline: 'Your AI workforce, on call',
    icon: Bot,
    accent: '#f43f5e',
    accentSoft: 'rgba(244, 63, 94, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-6xl',
    keyHint: '6',
  },
  {
    id: 'action',
    name: 'Actions',
    tagline: 'Generate files, code and content',
    icon: Rocket,
    accent: '#ff4d2e',
    accentSoft: 'rgba(255, 77, 46, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-5xl',
    keyHint: '7',
  },
  {
    id: 'workflows',
    name: 'Workflows',
    tagline: 'Build and run automations',
    icon: Workflow,
    accent: '#f59e0b',
    accentSoft: 'rgba(245, 158, 11, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-7xl',
    keyHint: '8',
  },
  {
    id: 'skills',
    name: 'Skills',
    tagline: 'Tools your agents can use',
    icon: Sparkles,
    accent: 'var(--mk-accent)',
    accentSoft: 'rgba(94, 234, 212, 0.12)',
    cluster: 'work',
    contentMax: 'max-w-4xl',
    keyHint: '9',
  },
  {
    id: 'knowledge',
    name: 'Knowledge',
    tagline: 'Grounded answers, formed and verified as one',
    icon: BookOpenText,
    accent: '#10b981',
    accentSoft: 'rgba(16, 185, 129, 0.12)',
    cluster: 'know',
    contentMax: 'max-w-6xl',
    keyHint: '0',
  },
  {
    id: 'reasoning',
    name: 'Reasoning Core',
    tagline: 'The base architecture — facts, rules and the KEV decision model',
    icon: BrainCircuit,
    accent: '#a78bfa',
    accentSoft: 'rgba(167, 139, 250, 0.12)',
    cluster: 'know',
    contentMax: 'max-w-7xl',
    keyHint: '',
  },
  {
    id: 'context',
    name: 'Context Engine',
    tagline: 'The context behind every answer',
    icon: Sparkles,
    accent: '#2dd4bf',
    accentSoft: 'rgba(45, 212, 191, 0.12)',
    cluster: 'know',
    contentMax: 'max-w-6xl',
    keyHint: '',
  },
  {
    id: 'data',
    name: 'Data Studio',
    tagline: 'Query, chart and explore your data',
    icon: Database,
    accent: '#f59e0b',
    accentSoft: 'rgba(245, 158, 11, 0.12)',
    cluster: 'know',
    contentMax: 'max-w-7xl',
    keyHint: '',
  },
  {
    id: 'company',
    name: 'Company Desk',
    tagline: 'The company view — workload, data and the audit trail',
    icon: Building2,
    accent: '#2dd4bf',
    accentSoft: 'rgba(45, 212, 191, 0.12)',
    cluster: 'system',
    contentMax: 'max-w-[1400px]',
    keyHint: '',
  },
  {
    id: 'runtime',
    name: 'Models',
    tagline: 'Choose and host AI models',
    icon: Cpu,
    accent: 'var(--mk-accent)',
    accentSoft: 'rgba(94, 234, 212, 0.12)',
    cluster: 'system',
    contentMax: 'max-w-5xl',
    keyHint: '',
  },
  {
    id: 'org',
    name: 'Organization',
    tagline: 'Teams, roles and access control',
    icon: Network,
    accent: '#2dd4bf',
    accentSoft: 'rgba(45, 212, 191, 0.12)',
    cluster: 'system',
    contentMax: 'max-w-6xl',
    keyHint: 'O',
  },
  {
    id: 'roles',
    name: 'Role Experience',
    tagline: 'Walk the platform in every role — admin, manager, employee',
    icon: UserRoundSearch,
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.12)',
    cluster: 'system',
    contentMax: 'max-w-[1400px]',
    keyHint: 'R',
  },
  {
    id: 'system',
    name: 'System',
    tagline: 'Health, usage and governance',
    icon: Activity,
    accent: '#f43f5e',
    accentSoft: 'rgba(244, 63, 94, 0.12)',
    cluster: 'system',
    contentMax: 'max-w-7xl',
    keyHint: '',
  },
];

export const APP_BY_ID: Record<AppId, AppMeta> = APPS.reduce(
  (acc, app) => {
    acc[app.id] = app;
    return acc;
  },
  {} as Record<AppId, AppMeta>,
);
