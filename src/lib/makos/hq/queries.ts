/**
 * MAKOS AI HQ — read layer: builds the HQ overview in one pass.
 * Stats power the analytics dashboards (tool usage, run trends, spend).
 */
import { db } from '@/lib/db';
import { HQ_ADAPTERS, adapterMeta } from './adapters';
import {
  DEFAULT_PERMISSIONS,
  type HqActivityView,
  type HqConnectionView,
  type HqEmployeeView,
  type HqGoalView,
  type HqOverview,
  type HqPermissions,
  type HqRunView,
  type HqStats,
  type HqStep,
  type HqTaskView,
} from './types';

const TOOL_COLORS: Record<string, string> = {
  web_search: '#5eead4',
  web_read: '#2dd4bf',
  sql_query: '#f59e0b',
  knowledge_search: '#10b981',
  knowledge_write: '#34d399',
  file_write: '#f43f5e',
  file_read: '#fb7185',
  shell: '#ff4d2e',
  chart_create: '#a78bfa',
  report_write: '#e879f9',
  image_generate: '#fb923c',
  delegate_task: '#38bdf8',
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return JSON.parse(raw ?? '') as T;
  } catch {
    return fallback;
  }
}

function perm(raw: string): HqPermissions {
  return { ...DEFAULT_PERMISSIONS, ...parseJson<Partial<HqPermissions>>(raw, {}) };
}

export function employeeView(
  e: {
    id: string; name: string; title: string; adapter: string; model: string; persona: string;
    avatarColor: string; status: string; managerId: string | null; skillsJson: string;
    permissionsJson: string; budgetCents: number; spentCents: number; tokensUsed: number;
    tasksDone: number; tasksFailed: number; connectionId: string | null; createdAt: Date;
  },
  managerName: string | null
): HqEmployeeView {
  return {
    id: e.id,
    name: e.name,
    title: e.title,
    adapter: e.adapter,
    adapterLabel: adapterMeta(e.adapter).label,
    adapterBrand: adapterMeta(e.adapter).brand ?? 'custom',
    model: e.model,
    persona: e.persona,
    avatarColor: e.avatarColor,
    status: e.status,
    managerId: e.managerId,
    managerName,
    skills: parseJson<string[]>(e.skillsJson, []),
    permissions: perm(e.permissionsJson),
    budgetCents: e.budgetCents,
    spentCents: e.spentCents,
    tokensUsed: e.tokensUsed,
    tasksDone: e.tasksDone,
    tasksFailed: e.tasksFailed,
    connectionId: e.connectionId,
    createdAt: e.createdAt.toISOString(),
  };
}

export async function hqOverview(): Promise<HqOverview> {
  const [employees, tasksRaw, runsRaw, activityRaw, goalsRaw, connectionsRaw] = await Promise.all([
    db.hqEmployee.findMany({
      orderBy: { createdAt: 'asc' },
      include: { manager: { select: { name: true } } },
    }),
    db.hqTask.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 80,
      include: { assignee: { select: { id: true, name: true, avatarColor: true } }, goal: { select: { id: true, title: true } } },
    }),
    db.hqRun.findMany({
      orderBy: { startedAt: 'desc' },
      take: 40,
      include: { employee: { select: { name: true, avatarColor: true } }, task: { select: { title: true } } },
    }),
    db.hqActivity.findMany({ orderBy: { createdAt: 'desc' }, take: 40 }),
    db.hqGoal.findMany({ orderBy: { createdAt: 'asc' }, include: { _count: { select: { tasks: true } } } }),
    db.hqConnection.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);

  const employeesView = employees.map((e) =>
    employeeView(
      {
        id: e.id, name: e.name, title: e.title, adapter: e.adapter, model: e.model,
        persona: e.persona, avatarColor: e.avatarColor, status: e.status, managerId: e.managerId,
        skillsJson: e.skillsJson, permissionsJson: e.permissionsJson, budgetCents: e.budgetCents,
        spentCents: e.spentCents, tokensUsed: e.tokensUsed, tasksDone: e.tasksDone,
        tasksFailed: e.tasksFailed, connectionId: e.connectionId, createdAt: e.createdAt,
      },
      e.manager?.name ?? null
    )
  );
  const empById = new Map(employeesView.map((e) => [e.id, e]));

  const tasks: HqTaskView[] = tasksRaw.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    assigneeId: t.assigneeId,
    assigneeName: t.assignee?.name ?? null,
    assigneeColor: t.assignee?.avatarColor ?? null,
    goalId: t.goalId,
    goalTitle: t.goal?.title ?? null,
    tags: parseJson<string[]>(t.tagsJson, []),
    costCents: t.costCents,
    tokensUsed: t.tokensUsed,
    dueAt: t.dueAt ? t.dueAt.toISOString() : null,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    totalSteps: t.totalSteps,
    progressStep: t.progressStep,
    resumeCount: t.resumeCount,
    lastCheckpointAt: t.lastCheckpointAt ? t.lastCheckpointAt.toISOString() : null,
  }));

  const runs: HqRunView[] = runsRaw.map((r) => ({
    id: r.id,
    taskId: r.taskId,
    taskTitle: r.task.title,
    employeeId: r.employeeId,
    employeeName: r.employee.name,
    employeeColor: r.employee.avatarColor,
    status: r.status,
    trigger: r.trigger,
    steps: parseJson<HqStep[]>(r.stepsJson, []),
    result: r.result,
    model: r.model,
    costCents: r.costCents,
    tokensUsed: r.tokensUsed,
    fromStep: r.fromStep,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  }));

  const activity: HqActivityView[] = activityRaw.map((a) => ({
    id: a.id,
    kind: a.kind,
    actor: a.actor,
    color: a.color,
    message: a.message,
    taskId: a.taskId,
    runId: a.runId,
    createdAt: a.createdAt.toISOString(),
  }));

  const goalTaskCounts = new Map<string, { total: number; done: number }>();
  for (const t of tasks) {
    if (!t.goalId) continue;
    const c = goalTaskCounts.get(t.goalId) ?? { total: 0, done: 0 };
    c.total += 1;
    if (t.status === 'done') c.done += 1;
    goalTaskCounts.set(t.goalId, c);
  }

  const goals: HqGoalView[] = goalsRaw.map((g) => {
    const c = goalTaskCounts.get(g.id) ?? { total: 0, done: 0 };
    return {
      id: g.id,
      title: g.title,
      description: g.description,
      metric: g.metric,
      target: g.target,
      current: g.current,
      status: g.status,
      taskCount: c.total,
      doneCount: c.done,
      createdAt: g.createdAt.toISOString(),
    };
  });

  const connections: HqConnectionView[] = connectionsRaw.map((c) => ({
    id: c.id,
    kind: c.kind,
    label: c.label,
    detail: c.detail,
    status: c.status,
    scopes: parseJson<string[]>(c.scopesJson, []),
    callsCount: c.callsCount,
    createdAt: c.createdAt.toISOString(),
  }));

  /* ── stats ─────────────────────────────────────────────── */
  const dayKey = (d: Date) => {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return days[d.getDay()];
  };
  const now = new Date();
  const runsByDay: Array<{ day: string; runs: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    const key = d.toDateString();
    runsByDay.push({
      day: dayKey(d),
      runs: runsRaw.filter(
        (r) => new Date(r.startedAt).toDateString() === key
      ).length,
    });
  }

  const toolCounter = new Map<string, number>();
  let toolCalls = 0;
  for (const r of runsRaw) {
    for (const step of parseJson<HqStep[]>(r.stepsJson, [])) {
      toolCalls += 1;
      toolCounter.set(step.tool, (toolCounter.get(step.tool) ?? 0) + 1);
    }
  }
  const toolUsage = [...toolCounter.entries()]
    .map(([tool, count]) => ({ tool, count, color: TOOL_COLORS[tool] ?? '#a1a1aa' }))
    .sort((a, b) => b.count - a.count);

  const statusOrder = ['backlog', 'queued', 'active', 'review', 'done', 'blocked'];
  const statusBreakdown = statusOrder
    .map((status) => ({ status, count: tasks.filter((t) => t.status === status).length }))
    .filter((s) => s.count > 0);

  const employeeLoad = employeesView.map((e) => ({
    name: e.name,
    tasks: tasks.filter((t) => t.assigneeId === e.id).length,
    done: tasks.filter((t) => t.assigneeId === e.id && t.status === 'done').length,
    color: e.avatarColor,
  }));

  const runCount = await db.hqRun.count();
  const runSuccess = await db.hqRun.count({ where: { status: 'succeeded' } });
  const todayKey = now.toDateString();

  const stats: HqStats = {
    headcount: employees.filter((e) => e.status !== 'offboarded').length,
    activeEmployees: employees.filter((e) => e.status === 'active').length,
    openTasks: tasks.filter((t) => !['done'].includes(t.status)).length,
    activeTasks: tasks.filter((t) => t.status === 'active').length,
    doneTasks: tasks.filter((t) => t.status === 'done').length,
    runsToday: runsRaw.filter((r) => new Date(r.startedAt).toDateString() === todayKey).length,
    runsTotal: runCount,
    toolCalls,
    spendCents: employees.reduce((n, e) => n + e.spentCents, 0),
    budgetCents: employees.reduce((n, e) => n + e.budgetCents, 0),
    tokensUsed: employees.reduce((n, e) => n + e.tokensUsed, 0),
    successRate: runCount === 0 ? 100 : Math.round((runSuccess / runCount) * 100),
    runsByDay,
    toolUsage,
    statusBreakdown,
    employeeLoad,
  };

  return {
    stats,
    employees: employeesView,
    tasks,
    runs,
    activity,
    goals,
    connections,
    catalog: HQ_ADAPTERS,
    bootstrapped: employees.length > 0,
  };
}
