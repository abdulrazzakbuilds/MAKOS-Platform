/**
 * MAKOS AI HQ — shared types.
 * The AI company: connected models as employees, tasks with atomic checkout,
 * heartbeat runs that execute real tools, company goals and a live activity
 * trail. (Paperclip merger — org-chart orchestration for AI workforces.)
 */

export type HqPermissions = {
  computer: boolean;
  web: boolean;
  files: boolean;
  data: boolean;
  knowledge: boolean;
  images: boolean;
};

export const DEFAULT_PERMISSIONS: HqPermissions = {
  computer: true,
  web: true,
  files: true,
  data: true,
  knowledge: true,
  images: true,
};

/** One executed tool step inside a heartbeat run (the tool trace). */
export interface HqStep {
  idx: number;
  tool: string;
  toolLabel: string;
  color: string;
  args: Record<string, unknown>;
  summary: string;
  /** Full tool output (clipped) — feeds the model and the UI trace viewer. */
  detail?: string;
  ok: boolean;
  ms: number;
  artifactId?: string;
}

export interface HqEmployeeView {
  id: string;
  name: string;
  title: string;
  adapter: string;
  adapterLabel: string;
  adapterBrand: string;
  model: string;
  persona: string;
  avatarColor: string;
  status: string;
  managerId: string | null;
  managerName: string | null;
  skills: string[];
  permissions: HqPermissions;
  budgetCents: number;
  spentCents: number;
  tokensUsed: number;
  tasksDone: number;
  tasksFailed: number;
  connectionId: string | null;
  createdAt: string;
}

export interface HqTaskView {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeColor: string | null;
  goalId: string | null;
  goalTitle: string | null;
  tags: string[];
  costCents: number;
  tokensUsed: number;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Memory Core v0.9 — checkpoint state for long-term tasks */
  totalSteps: number;
  progressStep: number;
  resumeCount: number;
  lastCheckpointAt: string | null;
}

export interface HqRunView {
  id: string;
  taskId: string;
  taskTitle: string;
  employeeId: string;
  employeeName: string;
  employeeColor: string;
  status: string;
  trigger: string;
  steps: HqStep[];
  result: string;
  model: string;
  costCents: number;
  tokensUsed: number;
  fromStep: number;
  startedAt: string;
  finishedAt: string | null;
}

/* ── Memory Core v0.9 — the durable checkpoint state ────────────────────
 * A long task's ENTIRE working state, persisted after EVERY step so any
 * interruption (crash, budget, protocol break, offboarding) loses nothing:
 * a NEW AI resumes from exactly this point (step N of M, full transcript,
 * accumulated findings + artifacts). */
export interface HqCheckpointState {
  transcript: Array<{ role: 'user' | 'assistant'; content: string }>;
  steps: HqStep[];
  findings: string[];
  artifactIds: string[];
  stepCursor: number;
  updatedAt?: string;
}

export interface HqActivityView {
  id: string;
  kind: string;
  actor: string;
  color: string;
  message: string;
  taskId: string | null;
  runId: string | null;
  createdAt: string;
}

export interface HqConnectionView {
  id: string;
  kind: string;
  label: string;
  detail: string;
  status: string;
  scopes: string[];
  callsCount: number;
  createdAt: string;
}

export interface HqGoalView {
  id: string;
  title: string;
  description: string;
  metric: string;
  target: number;
  current: number;
  status: string;
  taskCount: number;
  doneCount: number;
  createdAt: string;
}

export interface HqStats {
  headcount: number;
  activeEmployees: number;
  openTasks: number;
  activeTasks: number;
  doneTasks: number;
  runsToday: number;
  runsTotal: number;
  toolCalls: number;
  spendCents: number;
  budgetCents: number;
  tokensUsed: number;
  successRate: number;
  runsByDay: Array<{ day: string; runs: number }>;
  toolUsage: Array<{ tool: string; count: number; color: string }>;
  statusBreakdown: Array<{ status: string; count: number }>;
  employeeLoad: Array<{ name: string; tasks: number; done: number; color: string }>;
}

export interface HqOverview {
  stats: HqStats;
  employees: HqEmployeeView[];
  tasks: HqTaskView[];
  runs: HqRunView[];
  activity: HqActivityView[];
  goals: HqGoalView[];
  connections: HqConnectionView[];
  catalog: HqAdapterMeta[];
  bootstrapped: boolean;
}

export interface HqAdapterMeta {
  id: string;
  label: string;
  vendor: string;
  description: string;
  color: string;
  glyph: string;
  /** Real brand mark id (brand-logos.tsx) — renders the vendor's true logo. */
  brand?: string;
  model: string;
  defaultTitle: string;
  defaultPersona: string;
  defaultSkills: string[];
  roles: string[];
}
