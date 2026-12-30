// ═══════════════════════════════════════════════════════════════════════════
// MCTX context profiles — reusable context recipes (architecture §12).
// Profiles are versioned; a profile change is visible in bundle metadata.
// ═══════════════════════════════════════════════════════════════════════════
import type { DetailLevel, TaskType, VisibilityLabel } from './retrieval';

export interface ContextProfile {
  profileId: string;
  version: string;
  description: string;
  taskType: TaskType;
  detailLevel: DetailLevel;
  defaultBudget: number;
  maxDependencyHops: number;
  perSourceCap?: number;
  requireExactSourceForEdit?: boolean;
  visibility: VisibilityLabel[];
}

export const PROFILES: ContextProfile[] = [
  {
    profileId: 'general_qa',
    version: '1.0',
    description: 'Relevant passages, source summary, exact references. Default balanced use.',
    taskType: 'qa',
    detailLevel: 'evidence',
    defaultBudget: 4000,
    maxDependencyHops: 1,
    visibility: ['public', 'workspace', 'restricted', 'confidential'],
  },
  {
    profileId: 'coding',
    version: '1.0',
    description: 'Exact symbols, signatures, bodies, imports, tests. Never summary-only for edits.',
    taskType: 'coding',
    detailLevel: 'evidence',
    defaultBudget: 6000,
    maxDependencyHops: 2,
    perSourceCap: 8,
    requireExactSourceForEdit: true,
    visibility: ['public', 'workspace', 'restricted', 'confidential'],
  },
  {
    profileId: 'architecture',
    version: '1.0',
    description: 'Modules, boundaries, outlines — low-level implementation only on expansion.',
    taskType: 'analysis',
    detailLevel: 'structure',
    defaultBudget: 4000,
    maxDependencyHops: 1,
    visibility: ['public', 'workspace', 'restricted', 'confidential'],
  },
  {
    profileId: 'document_research',
    version: '1.0',
    description: 'Headings, excerpts, tables, citation locators. Boilerplate excluded.',
    taskType: 'research',
    detailLevel: 'evidence',
    defaultBudget: 5000,
    maxDependencyHops: 1,
    visibility: ['public', 'workspace', 'restricted', 'confidential'],
  },
  {
    profileId: 'agent_handoff',
    version: '1.0',
    description: 'Task goal, current state, decisions, relevant files — no conversation replay.',
    taskType: 'handoff',
    detailLevel: 'structure',
    defaultBudget: 3000,
    maxDependencyHops: 1,
    visibility: ['public', 'workspace', 'restricted', 'confidential'],
  },
  {
    profileId: 'operator_private',
    version: '1.0',
    description: 'Operator-audience retrieval: all visibility labels including private nodes.',
    taskType: 'qa',
    detailLevel: 'evidence',
    defaultBudget: 5000,
    maxDependencyHops: 1,
    visibility: ['public', 'workspace', 'restricted', 'confidential'],
  },
  {
    profileId: 'agent_public',
    version: '1.0',
    description: 'Agent-audience retrieval: public + workspace knowledge only (private excluded).',
    taskType: 'qa',
    detailLevel: 'evidence',
    defaultBudget: 4000,
    maxDependencyHops: 1,
    visibility: ['public', 'workspace'],
  },
];

export function getProfile(profileId: string): ContextProfile | undefined {
  return PROFILES.find((p) => p.profileId === profileId);
}
