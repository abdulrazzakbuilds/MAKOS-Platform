'use client';

/**
 * hq-view.tsx — MAKOS AI HQ.
 *
 * AI HQ — an org chart of AI employees, connected providers,
 * task tickets with heartbeats, budgets, goals and a live activity trail.
 * Employees are real — they execute tasks with the full stitched tool belt
 * (web, data, knowledge, files, shell, images) and every run is traced.
 */

import * as React from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  BarChart3,
  BookOpenText,
  CheckCircle2,
  Coins,
  Cpu,
  Database,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Loader2,
  Network,
  Pause,
  Play,
  Plus,
  Rocket,
  Settings2,
  Shield,
  Sparkles,
  Target,
  Terminal,
  Trash2,
  TrendingUp,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { BrandMark } from '../ui/brand-logos';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import type {
  HqEmployeeView,
  HqOverview,
  HqPermissions,
  HqRunView,
  HqTaskView,
} from '@/lib/makos/hq/types';
import { AreaChart, BarChart, DonutChart, ProgressRing } from '../charts';
import { RunDrawer } from './run-drawer';
import { HireDialog } from './hire-dialog';
import {
  ACTIVITY_ICONS,
  EMPLOYEE_STATUS,
  PRIORITY,
  TASK_STATUS,
  fmtCents,
  fmtTokens,
} from './hq-icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type HqTab = 'workforce' | 'tasks' | 'runs' | 'goals' | 'connections';

const TABS: Array<{ id: HqTab; label: string; icon: typeof Users }> = [
  { id: 'workforce', label: 'Workforce', icon: Users },
  { id: 'tasks', label: 'Tasks', icon: BarChart3 },
  { id: 'runs', label: 'Runs', icon: Activity },
  { id: 'goals', label: 'Goals', icon: Target },
  { id: 'connections', label: 'Connections', icon: Network },
];

const BOARD_COLUMNS = ['backlog', 'queued', 'active', 'interrupted', 'review', 'done'] as const;

/* ── permission chips ─────────────────────────────────────────── */

const PERM_ICONS: Array<{ key: keyof HqPermissions; icon: typeof Globe; label: string }> = [
  { key: 'web', icon: Globe, label: 'Web' },
  { key: 'computer', icon: Terminal, label: 'Computer' },
  { key: 'files', icon: FolderOpen, label: 'Files' },
  { key: 'data', icon: Database, label: 'Data' },
  { key: 'knowledge', icon: BookOpenText, label: 'Knowledge' },
  { key: 'images', icon: ImageIcon, label: 'Images' },
];

function PermStrip({ permissions }: { permissions: HqPermissions }) {
  return (
    <div className="flex items-center gap-1">
      {PERM_ICONS.map(({ key, icon: Icon, label }) => {
        const on = permissions[key];
        return (
          <span
            key={key}
            title={`${label} access — ${on ? 'granted' : 'off'}`}
            className={cn(
              'flex h-5 w-5 items-center justify-center rounded-md border',
              on
                ? 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300'
                : 'border-white/[0.05] bg-white/[0.02] text-zinc-700'
            )}
          >
            <Icon className="h-2.5 w-2.5" aria-hidden />
          </span>
        );
      })}
    </div>
  );
}

/* ── employee card ────────────────────────────────────────────── */

function EmployeeCard({
  employee,
  onToggle,
}: {
  employee: HqEmployeeView;
  onToggle: () => void;
}) {
  const st = EMPLOYEE_STATUS[employee.status] ?? EMPLOYEE_STATUS.idle;
  const spendFrac =
    employee.budgetCents > 0
      ? Math.min(100, (employee.spentCents / employee.budgetCents) * 100)
      : 0;

  return (
    <motion.div
      layout
      className="group relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-b from-white/[0.035] to-white/[0.01] p-4 transition-colors hover:border-white/[0.12]"
    >
      <div
        className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-[0.13] blur-2xl transition-opacity group-hover:opacity-25"
        style={{ background: employee.avatarColor }}
        aria-hidden
      />
      <div className="flex items-start gap-3">
        <div className="relative shrink-0">
          <span
            className="flex h-11 w-11 items-center justify-center rounded-xl text-[13px] font-bold text-black/80"
            style={{ background: employee.avatarColor }}
          >
            <BrandMark brand={employee.adapterBrand} size={20} />
          </span>
          <span
            className={cn(
              'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#0b0b0e]',
              employee.status === 'active' && 'animate-pulse'
            )}
            style={{ background: st.color }}
            title={st.label}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold text-zinc-100">{employee.name}</span>
            <span
              className="shrink-0 rounded-md px-1.5 py-px text-[9.5px] font-medium uppercase tracking-wide"
              style={{ color: employee.avatarColor, background: `${employee.avatarColor}1f` }}
            >
              {employee.adapterLabel}
            </span>
          </div>
          <div className="truncate text-[11.5px] text-zinc-500">
            {employee.title}
            {employee.managerName ? ` · reports to ${employee.managerName}` : ''}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggle}
          className="shrink-0 rounded-lg p-1.5 text-zinc-500 opacity-0 transition-all hover:bg-white/[0.06] hover:text-zinc-200 group-hover:opacity-100"
          title={employee.status === 'paused' ? 'Resume' : 'Pause'}
          aria-label={employee.status === 'paused' ? 'Resume employee' : 'Pause employee'}
        >
          {employee.status === 'paused' ? (
            <Play className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <Pause className="h-3.5 w-3.5" aria-hidden />
          )}
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <PermStrip permissions={employee.permissions} />
        <span className="font-mono text-[10px] text-zinc-600">{employee.model}</span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-lg border border-white/[0.04] bg-white/[0.02] py-1.5">
          <div className="text-[13px] font-semibold text-emerald-300">{employee.tasksDone}</div>
          <div className="text-[9px] uppercase tracking-wide text-zinc-500">done</div>
        </div>
        <div className="rounded-lg border border-white/[0.04] bg-white/[0.02] py-1.5">
          <div className="text-[13px] font-semibold text-teal-300">{fmtTokens(employee.tokensUsed)}</div>
          <div className="text-[9px] uppercase tracking-wide text-zinc-500">tokens</div>
        </div>
        <div className="rounded-lg border border-white/[0.04] bg-white/[0.02] py-1.5">
          <div className="text-[13px] font-semibold text-amber-300">{fmtCents(employee.spentCents)}</div>
          <div className="text-[9px] uppercase tracking-wide text-zinc-500">spent</div>
        </div>
      </div>

      <div className="mt-2.5">
        <div className="flex items-center justify-between text-[9.5px] text-zinc-600">
          <span>budget</span>
          <span>
            {fmtCents(employee.spentCents)} / {fmtCents(employee.budgetCents)}
          </span>
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.05]">
          <div
            className="h-full rounded-full transition-all"
            style={{
              width: `${spendFrac}%`,
              background:
                spendFrac > 85 ? '#f43f5e' : spendFrac > 60 ? '#f59e0b' : employee.avatarColor,
            }}
          />
        </div>
      </div>
    </motion.div>
  );
}

/* ── task card ────────────────────────────────────────────────── */

function TaskCard({
  task,
  employees,
  executing,
  onExecute,
  onAssign,
  onStatus,
  onDelete,
  onOpenLatest,
  onResume,
}: {
  task: HqTaskView;
  employees: HqEmployeeView[];
  executing: boolean;
  onExecute: () => void;
  onAssign: (employeeId: string) => void;
  onStatus: (status: string) => void;
  onDelete: () => void;
  onOpenLatest: () => void;
  onResume: () => void;
}) {
  const pr = PRIORITY[task.priority] ?? PRIORITY.medium;
  const longTask = task.totalSteps > 0;
  const resumedFrom = task.progressStep;
  return (
    <motion.div
      layout
      className={cn(
        'group relative rounded-xl border border-white/[0.06] bg-white/[0.025] p-3 transition-all hover:border-white/[0.13] hover:bg-white/[0.045]',
        executing && 'border-amber-400/40 bg-amber-400/[0.05]'
      )}
    >
      <span
        className="absolute left-0 top-3 bottom-3 w-[3px] rounded-full"
        style={{ background: pr.color }}
        aria-hidden
      />
      <div className="flex items-start gap-2 pl-2.5">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[12.5px] font-medium leading-snug text-zinc-100">
            {task.title}
          </div>
          {longTask && (
            <div className="mt-2 pl-0.5">
              <div className="flex items-center justify-between text-[9.5px] text-zinc-500">
                <span className="font-mono">
                  step {task.progressStep}/{task.totalSteps}
                </span>
                {task.resumeCount > 0 && (
                  <span className="text-amber-300/90">{task.resumeCount}× resumed</span>
                )}
              </div>
              <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, (task.progressStep / task.totalSteps) * 100)}%`,
                    background: task.status === 'interrupted' ? '#fbbf24' : 'var(--mk-accent)',
                  }}
                />
              </div>
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
            {task.assigneeName ? (
              <span
                className="flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium"
                style={{
                  color: task.assigneeColor ?? '#a1a1aa',
                  background: `${task.assigneeColor ?? '#a1a1aa'}1a`,
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: task.assigneeColor ?? '#a1a1aa' }} aria-hidden />
                {task.assigneeName}
              </span>
            ) : (
              <select
                defaultValue=""
                onChange={(e) => e.target.value && onAssign(e.target.value)}
                className="cursor-pointer rounded-md border border-dashed border-white/[0.12] bg-transparent px-1.5 py-0.5 text-[10px] text-zinc-400 outline-none hover:border-white/25"
                aria-label="Assign employee"
              >
                <option value="" disabled className="bg-zinc-900">
                  assign…
                </option>
                {employees
                  .filter((e) => e.status !== 'offboarded')
                  .map((e) => (
                    <option key={e.id} value={e.id} className="bg-zinc-900">
                      {e.name}
                    </option>
                  ))}
              </select>
            )}
            {task.goalTitle ? (
              <span className="flex items-center gap-1 rounded-md bg-emerald-400/10 px-1.5 py-0.5 text-emerald-300">
                <Target className="h-2.5 w-2.5" aria-hidden />
                goal
              </span>
            ) : null}
            {task.tokensUsed > 0 ? (
              <span className="font-mono text-zinc-600">{fmtTokens(task.tokensUsed)} tok</span>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {task.status === 'interrupted' && task.assigneeName ? (
            <button
              type="button"
              onClick={onResume}
              disabled={executing}
              className="flex h-6 items-center gap-1 rounded-md bg-amber-400/90 px-2 text-[10px] font-semibold text-black hover:bg-amber-300 disabled:opacity-60"
              title={`Resume from step ${resumedFrom} of ${task.totalSteps} — checkpoint preserved, no loss`}
            >
              {executing ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <Play className="h-3 w-3" aria-hidden />
              )}
              {executing ? 'resuming' : `resume @ ${resumedFrom}`}
            </button>
          ) : task.status !== 'done' && task.status !== 'active' && task.assigneeName ? (
            <button
              type="button"
              onClick={onExecute}
              disabled={executing}
              className="flex h-6 items-center gap-1 rounded-md bg-amber-400/90 px-2 text-[10px] font-semibold text-black hover:bg-amber-300 disabled:opacity-60"
              title="Run a heartbeat"
            >
              {executing ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              ) : (
                <Zap className="h-3 w-3" aria-hidden />
              )}
              {executing ? 'running' : 'execute'}
            </button>
          ) : null}
          {task.status === 'review' ? (
            <button
              type="button"
              onClick={() => onStatus('done')}
              className="flex h-6 items-center gap-1 rounded-md bg-emerald-400/90 px-2 text-[10px] font-semibold text-black hover:bg-emerald-300"
            >
              <CheckCircle2 className="h-3 w-3" aria-hidden />
              accept
            </button>
          ) : null}
          {task.status !== 'done' ? (
            <button
              type="button"
              onClick={onOpenLatest}
              className="h-6 rounded-md border border-white/[0.1] px-2 text-[10px] text-zinc-300 hover:bg-white/[0.06]"
            >
              trace
            </button>
          ) : null}
          <button
            type="button"
            onClick={onDelete}
            className="rounded-md p-1 text-zinc-600 hover:bg-white/[0.06] hover:text-rose-400"
            aria-label="Delete task"
          >
            <Trash2 className="h-3 w-3" aria-hidden />
          </button>
        </div>
      </div>
    </motion.div>
  );
}

/* ── the view ─────────────────────────────────────────────────── */

export function HqView() {
  const [overview, setOverview] = React.useState<HqOverview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<HqTab>('workforce');
  const [runOpen, setRunOpen] = React.useState<HqRunView | null>(null);
  const [hireOpen, setHireOpen] = React.useState(false);
  const [taskDialogOpen, setTaskDialogOpen] = React.useState(false);
  const [executingId, setExecutingId] = React.useState<string | null>(null);

  /* new task form */
  const [ntTitle, setNtTitle] = React.useState('');
  const [ntDesc, setNtDesc] = React.useState('');
  const [ntPriority, setNtPriority] = React.useState('medium');
  const [ntAssignee, setNtAssignee] = React.useState('');
  const [ntGoal, setNtGoal] = React.useState('');
  const [ntSteps, setNtSteps] = React.useState('');
  const [localRuntime, setLocalRuntime] = React.useState<{
    online: boolean;
    runtime: string;
    baseUrl: string;
    models: Array<{ id: string }>;
    error?: string;
    fallback: string | null;
  } | null>(null);

  React.useEffect(() => {
    if (tab !== 'connections') return;
    let cancelled = false;
    makos
      .hqLocalModels()
      .then((d) => { if (!cancelled) setLocalRuntime(d); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [tab]);
  const [creating, setCreating] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      const data = await makos.hqOverview();
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'HQ unreachable');
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 20000);
    return () => clearInterval(t);
  }, [refresh]);

  const execute = async (taskId: string, mode: 'execute' | 'resume' = 'execute') => {
    setExecutingId(taskId);
    const task = overview?.tasks.find((t) => t.id === taskId);
    toast.info(mode === 'resume' ? 'Resuming from checkpoint' : 'Heartbeat started', {
      description:
        mode === 'resume'
          ? `${task?.assigneeName ?? 'Employee'} picks the mission up from step ${task?.progressStep ?? 0}/${task?.totalSteps ?? '?'} — state preserved, no loss.`
          : `${task?.assigneeName ?? 'Employee'} is waking up for "${task?.title.slice(0, 48) ?? 'task'}" — watch the trace when they finish.`,
    });
    try {
      const run =
        mode === 'resume'
          ? await makos.hqResumeTask(taskId)
          : await makos.hqExecuteTask(taskId);
      setRunOpen(run);
      if (run.status === 'succeeded') {
        toast.success(`${run.employeeName} finished the task`, {
          description: `${run.steps.length} tool call(s) — the trace is open in the drawer.`,
        });
      } else if (run.status === 'interrupted') {
        toast.info(`Checkpoint saved at step ${run.fromStep + run.steps.length}/${task?.totalSteps ?? '?'}`, {
          description: 'State preserved — resume any time, or hand the task to another AI.',
        });
      } else {
        toast.error('Run failed — trace open for inspection');
      }
      await refresh();
    } catch (err) {
      toast.error('Heartbeat failed', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setExecutingId(null);
    }
  };

  const toggleEmployee = async (employee: HqEmployeeView) => {
    try {
      await makos.hqUpdateEmployee(employee.id, {
        status: employee.status === 'paused' ? 'active' : 'paused',
      });
      toast.success(
        employee.status === 'paused' ? `${employee.name} resumed` : `${employee.name} paused`
      );
      await refresh();
    } catch (err) {
      toast.error('Update failed', { description: err instanceof Error ? err.message : '' });
    }
  };

  const createTask = async () => {
    if (!ntTitle.trim()) {
      toast.error('The task needs a title.');
      return;
    }
    setCreating(true);
    try {
      const totalSteps = Number(ntSteps);
      await makos.hqCreateTask({
        title: ntTitle.trim(),
        description: ntDesc.trim(),
        priority: ntPriority,
        assigneeId: ntAssignee || null,
        goalId: ntGoal || null,
        ...(Number.isFinite(totalSteps) && totalSteps > 0
          ? { totalSteps: Math.min(500, Math.floor(totalSteps)) }
          : {}),
      });
      toast.success('Task created', {
        description: ntAssignee
          ? 'Queued for the assignee — run a heartbeat when ready.'
          : 'In the backlog — assign an employee next.',
      });
      setNtTitle('');
      setNtDesc('');
      setNtPriority('medium');
      setNtAssignee('');
      setNtGoal('');
      setNtSteps('');
      setTaskDialogOpen(false);
      setTab('tasks');
      await refresh();
    } catch (err) {
      toast.error('Create failed', { description: err instanceof Error ? err.message : '' });
    } finally {
      setCreating(false);
    }
  };

  const openLatestRun = async (taskId: string) => {
    const run = overview?.runs.find((r) => r.taskId === taskId);
    if (run) setRunOpen(run);
    else toast.info('No run yet — execute the task first.');
  };

  if (error) {
    return (
      <div className="p-8 text-[13px] text-rose-300">AI HQ unreachable: {error}</div>
    );
  }

  if (!overview) {
    return (
      <div className="flex h-64 items-center justify-center gap-2 text-[13px] text-zinc-500">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Opening the HQ…
      </div>
    );
  }

  const { stats, employees, tasks, runs, activity, goals, connections, catalog } = overview;
  const liveEmployees = employees.filter((e) => e.status !== 'offboarded');

  return (
    <div className="makos-scroll h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-5 pb-16 pt-6 md:px-8">
        {/* ── hero band ─────────────────────────────────────── */}
        <div className="mk-hero-band relative overflow-hidden rounded-3xl border border-white/[0.07] p-6 md:p-8">
          <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-violet-500/20 blur-3xl" aria-hidden />
          <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-amber-500/10 blur-3xl" aria-hidden />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-400/15 text-violet-300 ring-1 ring-violet-400/30">
                  <Network className="h-4.5 w-4.5" aria-hidden />
                </span>
                <h1 className="text-[22px] font-bold tracking-tight text-zinc-50 md:text-[26px]">
                  AI HQ
                </h1>
                <span className="rounded-full border border-[color-mix(in_oklab,var(--mk-accent)_30%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_10%,transparent)] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--mk-accent)]">
                  <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: 'var(--mk-accent)' }} />
                  Workforce online
                </span>
              </div>
              <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-zinc-400">
                A company of AI employees — hire any agent, give them work, and they execute with
                the full tool belt: web, data, knowledge, files and the computer itself. Every
                run is traced, metered and reported.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {overview.bootstrapped ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await makos.hqBootstrap();
                    toast.success('Ready-made team installed');
                    await refresh();
                  }}
                  className="border-white/[0.12] bg-white/[0.03] text-zinc-200"
                >
                  <Rocket className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                  Install team
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setTaskDialogOpen(true)}
                className="border-white/[0.12] bg-white/[0.03] text-zinc-200"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                New task
              </Button>
              <Button
                size="sm"
                onClick={() => setHireOpen(true)}
                className="bg-violet-400 font-semibold text-[#ffffff] hover:bg-violet-300 dark:text-[#17122e]"
              >
                <UserPlus className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                Hire
              </Button>
            </div>
          </div>

          {/* stat strip — one accent voice, staggered reveal */}
          <div className="relative mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Employees', value: String(stats.headcount), icon: Users },
              { label: 'Open tasks', value: String(stats.openTasks), icon: BarChart3 },
              { label: 'Runs', value: String(stats.runsTotal), icon: Activity },
              { label: 'Tool calls', value: String(stats.toolCalls), icon: Zap },
              { label: 'Spend', value: fmtCents(stats.spendCents), icon: Coins },
              { label: 'Success', value: `${stats.successRate}%`, icon: TrendingUp },
            ].map((s, i) => {
              const Icon = s.icon;
              return (
                <div
                  key={s.label}
                  className="mk-reveal flex items-center gap-2.5 rounded-2xl border border-white/[0.06] bg-[var(--mk-input-soft)] px-3.5 py-3 backdrop-blur-sm transition-colors hover:border-[color-mix(in_oklab,var(--mk-accent)_35%,transparent)]"
                  style={{ ['--mk-i' as string]: i }}
                >
                  <span
                    className="flex h-7 w-7 items-center justify-center rounded-lg"
                    style={{
                      background: 'color-mix(in srgb, var(--mk-accent) 12%, transparent)',
                      color: 'var(--mk-accent)',
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-[15px] font-bold leading-tight text-zinc-100">
                      {s.value}
                    </span>
                    <span className="block text-[9.5px] uppercase tracking-[0.12em] text-zinc-500">
                      {s.label}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* ── analytics band ───────────────────────────────── */}
        <div className="mt-5 grid gap-4 lg:grid-cols-3">
          <div className="mk-reveal rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4" style={{ ['--mk-i' as string]: 0 }}>
            <h3 className="mb-1 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              <Activity className="h-3.5 w-3.5 text-amber-300" aria-hidden />
              Runs — last 7 days
            </h3>
            <AreaChart
              data={stats.runsByDay.map((d) => ({ x: d.day, y: d.runs }))}
              color="var(--mk-accent-2)"
              height={150}
            />
          </div>
          <div className="mk-reveal rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4" style={{ ['--mk-i' as string]: 1 }}>
            <h3 className="mb-1 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              <Zap className="h-3.5 w-3.5 text-[var(--mk-accent)]" aria-hidden />
              Tool usage
            </h3>
            <DonutChart
              data={stats.toolUsage.slice(0, 6).map((t) => ({
                label: t.tool.replace(/_/g, ' '),
                value: t.count,
                color: t.color,
              }))}
              size={150}
              centerLabel={String(stats.toolCalls)}
              centerSub="tool calls"
            />
          </div>
          <div className="mk-reveal rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4" style={{ ['--mk-i' as string]: 2 }}>
            <h3 className="mb-1 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
              <BarChart3 className="h-3.5 w-3.5 text-violet-300" aria-hidden />
              Task pipeline
            </h3>
            <BarChart
              data={stats.statusBreakdown.map((s) => ({
                label: TASK_STATUS[s.status]?.label ?? s.status,
                value: s.count,
                color: TASK_STATUS[s.status]?.color,
              }))}
              height={150}
            />
          </div>
        </div>

        {/* ── tabs ──────────────────────────────────────────── */}
        <div className="sticky top-0 z-20 -mx-5 mt-6 border-b border-white/[0.06] bg-[var(--mk-panel)]/90 px-5 py-2 backdrop-blur md:-mx-8 md:px-8">
          <div className="flex items-center gap-1 overflow-x-auto">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors',
                  tab === id
                    ? 'bg-white/[0.07] text-zinc-100'
                    : 'text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300'
                )}
                aria-current={tab === id ? 'page' : undefined}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* ── tab panels ────────────────────────────────────── */}
        {tab === 'workforce' ? (
          liveEmployees.length === 0 ? (
            <div className="mt-10 flex flex-col items-center gap-3 text-center">
              <Users className="h-8 w-8 text-zinc-700" aria-hidden />
              <p className="text-[13px] text-zinc-500">
                No one is on the payroll yet. Install the ready-made team or hire from the catalog.
              </p>
            </div>
          ) : (
            <div className="mt-5 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
              {liveEmployees.map((e) => (
                <EmployeeCard key={e.id} employee={e} onToggle={() => void toggleEmployee(e)} />
              ))}
            </div>
          )
        ) : null}

        {tab === 'tasks' ? (
          <div className="makos-scroll mt-5 grid gap-3 overflow-x-auto pb-2 md:grid-cols-2 xl:grid-cols-5">
            {BOARD_COLUMNS.map((col) => {
              const meta = TASK_STATUS[col];
              const items = tasks.filter((t) => t.status === col);
              return (
                <div key={col} className="min-w-[240px]">
                  <div className="mb-2.5 flex items-center justify-between px-1">
                    <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: meta.color }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} aria-hidden />
                      {meta.label}
                    </span>
                    <span className="rounded-md bg-white/[0.05] px-1.5 py-px font-mono text-[10px] text-zinc-500">
                      {items.length}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {items.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/[0.07] p-4 text-center text-[11px] text-zinc-600">
                        empty
                      </div>
                    ) : (
                      items.map((t) => (
                        <TaskCard
                          key={t.id}
                          task={t}
                          employees={liveEmployees}
                          executing={executingId === t.id}
                          onExecute={() => void execute(t.id)}
                          onResume={() => void execute(t.id, 'resume')}
                          onAssign={async (empId) => {
                            await makos.hqUpdateTask(t.id, { assigneeId: empId }).catch(() => null);
                            await refresh();
                          }}
                          onStatus={async (status) => {
                            await makos.hqUpdateTask(t.id, { status }).catch(() => null);
                            await refresh();
                          }}
                          onDelete={async () => {
                            await makos.hqDeleteTask(t.id).catch(() => null);
                            await refresh();
                          }}
                          onOpenLatest={() => void openLatestRun(t.id)}
                        />
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {tab === 'runs' ? (
          runs.length === 0 ? (
            <div className="mt-10 flex flex-col items-center gap-3 text-center">
              <Activity className="h-8 w-8 text-zinc-700" aria-hidden />
              <p className="text-[13px] text-zinc-500">
                No runs yet — execute a task and the trace lands here.
              </p>
            </div>
          ) : (
            <div className="mt-5 overflow-hidden rounded-2xl border border-white/[0.06]">
              {runs.map((r, i) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRunOpen(r)}
                  className={cn(
                    'flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.04]',
                    i > 0 && 'border-t border-white/[0.05]'
                  )}
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold text-black/80"
                    style={{ background: r.employeeColor }}
                  >
                    {r.employeeName.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-zinc-100">
                      {r.taskTitle}
                    </span>
                    <span className="block text-[11px] text-zinc-500">
                      {r.employeeName} · {new Date(r.startedAt).toLocaleString()}
                    </span>
                  </span>
                  <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
                    {r.steps.slice(0, 5).map((s) => (
                      <span
                        key={s.idx}
                        className="h-2 w-2 rounded-full"
                        style={{ background: s.color, opacity: s.ok ? 1 : 0.5 }}
                        title={`${s.toolLabel} — ${s.summary}`}
                      />
                    ))}
                    {r.steps.length > 5 ? (
                      <span className="font-mono text-[10px] text-zinc-600">+{r.steps.length - 5}</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-zinc-600">
                    {fmtTokens(r.tokensUsed)} tok
                  </span>
                  <span
                    className="shrink-0 rounded-md px-2 py-0.5 text-[9.5px] font-medium uppercase tracking-wide"
                    style={
                      r.status === 'succeeded'
                        ? { color: '#34d399', background: 'rgba(52,211,153,0.1)' }
                        : r.status === 'failed'
                          ? { color: '#fb7185', background: 'rgba(251,113,133,0.1)' }
                          : { color: '#fbbf24', background: 'rgba(251,191,36,0.1)' }
                    }
                  >
                    {r.status}
                  </span>
                </button>
              ))}
            </div>
          )
        ) : null}

        {tab === 'goals' ? (
          <div className="mt-5 grid gap-3.5 md:grid-cols-2">
            {goals.map((g) => {
              const pct = Math.min(100, Math.round((g.current / Math.max(1, g.target)) * 100));
              return (
                <div
                  key={g.id}
                  className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5"
                >
                  <div className="flex items-start gap-4">
                    <ProgressRing value={pct} size={64} color="#10b981" label={`${pct}%`} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-semibold text-zinc-100">{g.title}</div>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-zinc-500">
                        {g.description}
                      </p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10.5px] text-zinc-500">
                        <span className="rounded-md bg-white/[0.05] px-2 py-0.5">
                          {g.metric || 'progress'}
                        </span>
                        <span className="rounded-md bg-emerald-400/10 px-2 py-0.5 text-emerald-300">
                          {g.current} / {g.target}
                        </span>
                        <span className="rounded-md bg-white/[0.05] px-2 py-0.5">
                          {g.doneCount}/{g.taskCount} tasks done
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {goals.length === 0 ? (
              <div className="col-span-2 mt-10 flex flex-col items-center gap-3 text-center">
                <Target className="h-8 w-8 text-zinc-700" aria-hidden />
                <p className="text-[13px] text-zinc-500">No goals set — define what the company is for.</p>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'connections' ? (
          <div className="mt-5 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {connections.map((c) => (
              <div key={c.id} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-400/10 text-teal-300 ring-1 ring-teal-400/20">
                      <Shield className="h-4 w-4" aria-hidden />
                    </span>
                    <span>
                      <span className="block text-[13px] font-semibold text-zinc-100">{c.label}</span>
                      <span className="block text-[10.5px] text-zinc-500">{c.kind}</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden />
                    {c.status}
                  </span>
                </div>
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-zinc-500">{c.detail}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {c.scopes.map((s) => (
                    <span
                      key={s}
                      className="rounded-md bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-400"
                    >
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            {/* local runtime — the operator's own models (Ollama / LM Studio / vLLM) */}
            <div className="rounded-2xl border border-fuchsia-400/15 bg-fuchsia-400/[0.03] p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-fuchsia-400/10 text-fuchsia-300 ring-1 ring-fuchsia-400/20">
                    <Cpu className="h-4 w-4" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-[13px] font-semibold text-zinc-100">Local models — Ollama / LM Studio / vLLM</span>
                    <span className="block text-[10.5px] text-zinc-500 font-mono">
                      {localRuntime?.baseUrl ?? 'http://127.0.0.1:11434/v1'}
                    </span>
                  </span>
                </span>
                <span
                  className={cn(
                    'flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium',
                    localRuntime?.online
                      ? 'bg-emerald-400/10 text-emerald-300'
                      : 'bg-amber-400/10 text-amber-300'
                  )}
                >
                  <span
                    className={cn('h-1.5 w-1.5 rounded-full', localRuntime?.online ? 'animate-pulse bg-emerald-400' : 'bg-amber-400')}
                    aria-hidden
                  />
                  {localRuntime ? (localRuntime.online ? 'online' : 'offline') : 'probing…'}
                </span>
              </div>
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-zinc-500">
                {localRuntime?.online
                  ? `${localRuntime.runtime} detected — ${localRuntime.models.length} model(s): ${localRuntime.models.slice(0, 4).map((m) => m.id).join(', ')}${localRuntime.models.length > 4 ? '…' : ''}. Hire a local-adapter employee and they run privately on your machine.`
                  : (localRuntime?.fallback ??
                      'Probe your local OpenAI-compatible runtime (Ollama default). Offline → local-adapter employees fall back to the stitched Z.ai gateway.')}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {['gemma', 'llama', 'qwen', 'mistral', 'deepseek'].map((fam) => (
                  <span
                    key={fam}
                    className="rounded-md bg-white/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-400"
                  >
                    {fam}
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                toast.info('Connections grow with your org', {
                  description:
                    'The Z.ai gateway is wired for every employee. Connect external providers, MCP servers or webhooks as you scale.',
                })
              }
              className="flex min-h-[140px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-white/[0.1] text-zinc-600 transition-colors hover:border-white/20 hover:text-zinc-400"
            >
              <Settings2 className="h-5 w-5" aria-hidden />
              <span className="text-[12px]">Add connection</span>
            </button>
          </div>
        ) : null}

        {/* ── activity rail ─────────────────────────────────── */}
        <div className="mt-8">
          <h3 className="mb-3 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden />
            Company activity
          </h3>
          <div className="makos-scroll max-h-72 space-y-1.5 overflow-y-auto pr-1">
            {activity.length === 0 ? (
              <p className="text-[12px] text-zinc-600">Quiet day at the office.</p>
            ) : (
              activity.map((a) => {
                const Icon = ACTIVITY_ICONS[a.kind] ?? Activity;
                return (
                  <div
                    key={a.id}
                    className="flex items-center gap-2.5 rounded-lg border border-white/[0.04] bg-white/[0.015] px-3 py-2"
                  >
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                      style={{ background: `${a.color}1f`, color: a.color }}
                    >
                      <Icon className="h-3 w-3" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-300">
                      <span className="font-medium" style={{ color: a.color }}>
                        {a.actor}
                      </span>{' '}
                      {a.message}
                    </span>
                    <span className="shrink-0 font-mono text-[9.5px] text-zinc-600">
                      {new Date(a.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* ── overlays ──────────────────────────────────────── */}
      <RunDrawer run={runOpen} onClose={() => setRunOpen(null)} />
      <HireDialog
        open={hireOpen}
        catalog={catalog}
        onClose={() => setHireOpen(false)}
        onHired={() => void refresh()}
      />

      {/* new task dialog */}
      {taskDialogOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setTaskDialogOpen(false)}
            aria-hidden
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.08] bg-[var(--mk-panel-2)] shadow-2xl"
            role="dialog"
            aria-label="New task"
          >
            <div className="border-b border-white/[0.06] px-5 py-4">
              <div className="text-[14px] font-semibold text-zinc-100">New task</div>
              <div className="text-[11px] text-zinc-500">
                Describe the outcome — the assigned employee handles the how.
              </div>
            </div>
            <div className="space-y-3.5 p-5">
              <div>
                <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                  Title
                </span>
                <Input
                  value={ntTitle}
                  onChange={(e) => setNtTitle(e.target.value)}
                  placeholder="e.g. Research the top 5 competitor pricing pages"
                  className="h-9 border-white/[0.08] bg-white/[0.03] text-[13px]"
                />
              </div>
              <div>
                <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                  Brief
                </span>
                <textarea
                  value={ntDesc}
                  onChange={(e) => setNtDesc(e.target.value)}
                  rows={3}
                  placeholder="What does done look like? Any sources, files or formats to use?"
                  className="makos-scroll w-full resize-none rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-[12.5px] text-zinc-200 placeholder:text-zinc-600 focus:border-white/[0.16] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    Priority
                  </span>
                  <select
                    value={ntPriority}
                    onChange={(e) => setNtPriority(e.target.value)}
                    className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 text-[12.5px] text-zinc-200 outline-none"
                  >
                    {['low', 'medium', 'high', 'urgent'].map((p) => (
                      <option key={p} value={p} className="bg-zinc-900">
                        {PRIORITY[p].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    Assignee
                  </span>
                  <select
                    value={ntAssignee}
                    onChange={(e) => setNtAssignee(e.target.value)}
                    className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 text-[12.5px] text-zinc-200 outline-none"
                  >
                    <option value="" className="bg-zinc-900">backlog</option>
                    {liveEmployees.map((e) => (
                      <option key={e.id} value={e.id} className="bg-zinc-900">
                        {e.name} — {e.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    Goal
                  </span>
                  <select
                    value={ntGoal}
                    onChange={(e) => setNtGoal(e.target.value)}
                    className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 text-[12.5px] text-zinc-200 outline-none"
                  >
                    <option value="" className="bg-zinc-900">none</option>
                    {goals.map((g) => (
                      <option key={g.id} value={g.id} className="bg-zinc-900">
                        {g.title.slice(0, 28)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="mb-1.5 block text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    Steps <span className="normal-case tracking-normal text-zinc-600">(long mission)</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    inputMode="numeric"
                    value={ntSteps}
                    onChange={(e) => setNtSteps(e.target.value)}
                    placeholder="e.g. 50 — empty = single run"
                    className="h-9 w-full rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 text-[12.5px] text-zinc-200 outline-none placeholder:text-zinc-600"
                  />
                  <span className="mt-1 block text-[10px] leading-relaxed text-zinc-600">
                    Long missions checkpoint after every step — if an AI is interrupted at 44/50, a new AI resumes from exactly 44.
                  </span>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.06] px-5 py-3.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setTaskDialogOpen(false)}
                className="text-zinc-400"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => void createTask()}
                disabled={creating}
                className="bg-teal-400 font-semibold text-black hover:bg-teal-300"
              >
                {creating ? 'Creating…' : 'Create task'}
              </Button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </div>
  );
}
