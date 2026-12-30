'use client';

/**
 * ActionDeck — Mars action plane. Task launcher with dynamic inputs per task
 * type, run history with status, and output/artifact panels.
 */
import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { FileText, Globe, Lightbulb, Play, ScrollText, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type { TaskRun } from '@/types/makos';
import { createTask, getTasks } from './api';
import { ArtifactRenderer } from './ArtifactRenderer';
import { EmptyState, ErrorLine, KernelLabel, Panel, Skeleton, Spinner, StatusDot, ViewHeader, QUIET_EASE } from './shared';
import { PlaneBadge } from './PlaneBadge';

type TaskType = TaskRun['type'];

const TASK_META: Record<TaskType, { label: string; icon: React.ElementType; hint: string }> = {
  report: { label: 'Report', icon: FileText, hint: 'Generate a structured report artifact.' },
  summarize: { label: 'Summarize', icon: ScrollText, hint: 'Condense long text into a brief.' },
  fetch: { label: 'Fetch', icon: Globe, hint: 'Retrieve a URL and extract its content.' },
  insight: { label: 'Insight', icon: Lightbulb, hint: 'Ask a question — get an analytical answer.' },
};

const STATUS_ACCENT: Record<TaskRun['status'], 'amber' | 'emerald' | 'vermilion'> = {
  queued: 'amber',
  running: 'amber',
  done: 'emerald',
  error: 'vermilion',
};

export function ActionDeck() {
  const { toast } = useToast();
  const [type, setType] = React.useState<TaskType>('report');
  const [topic, setTopic] = React.useState('');
  const [context, setContext] = React.useState('');
  const [text, setText] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [question, setQuestion] = React.useState('');
  const [launching, setLaunching] = React.useState(false);
  const [launchError, setLaunchError] = React.useState<string | null>(null);

  const [tasks, setTasks] = React.useState<TaskRun[] | null>(null);
  const [tasksError, setTasksError] = React.useState<string | null>(null);
  const [activeTask, setActiveTask] = React.useState<TaskRun | null>(null);

  const loadTasks = React.useCallback(async () => {
    try {
      setTasksError(null);
      setTasks(await getTasks());
    } catch (e) {
      setTasksError(e instanceof Error ? e.message : 'Mars link failure');
    }
  }, []);

  React.useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const payload = React.useMemo<Record<string, string>>(() => {
    const p: Record<string, string> = {};
    if (type === 'report') {
      p.topic = topic.trim();
      if (context.trim()) p.context = context.trim();
    } else if (type === 'summarize') {
      p.text = text.trim();
    } else if (type === 'fetch') {
      p.url = url.trim();
    } else {
      p.question = question.trim();
    }
    return p;
  }, [type, topic, context, text, url, question]);

  const primaryValue = type === 'report' ? topic : type === 'summarize' ? text : type === 'fetch' ? url : question;

  const launch = async () => {
    if (!primaryValue.trim() || launching) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      const task = await createTask(type, payload);
      setActiveTask(task);
      toast({
        title: 'Task dispatched',
        description: `${TASK_META[type].label} · ${task.title || primaryValue.slice(0, 48)}`,
      });
      await loadTasks();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Dispatch failed';
      setLaunchError(msg);
      toast({ title: 'Dispatch failed', description: msg, variant: 'destructive' });
    } finally {
      setLaunching(false);
    }
  };

  const Meta = TASK_META[type];

  return (
    <div className="flex h-full flex-col overflow-y-auto pr-1">
      <ViewHeader
        tag="MARS"
        title="Action deck"
        subtitle="Dispatch reports, summaries, fetches and insights"
        accentName="vermilion"
        right={<PlaneBadge plane="mars" />}
      />

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        {/* launcher */}
        <div className="space-y-4">
          <Panel className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Zap className="size-4 text-[#ff6a4d]" />
                <KernelLabel>Task launcher</KernelLabel>
              </span>
              <div className="w-48">
                <Select value={type} onValueChange={(v) => setType(v as TaskType)}>
                  <SelectTrigger className="h-8 w-full rounded-lg border-white/[0.07] bg-white/[0.03] text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-white/[0.08] bg-[var(--mk-panel)]">
                    {(Object.keys(TASK_META) as TaskType[]).map((t) => {
                      const M = TASK_META[t];
                      return (
                        <SelectItem key={t} value={t} className="text-[13px]">
                          {M.label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <p className="mt-2 text-[12px] text-zinc-500">{Meta.hint}</p>

            <div className="mt-3 space-y-3">
              {type === 'report' && (
                <>
                  <Field label="Topic">
                    <Input
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      placeholder="e.g. Q4 performance"
                      className="h-9 rounded-lg border-white/[0.07] bg-white/[0.03] text-sm"
                    />
                  </Field>
                  <Field label="Context (optional)">
                    <Textarea
                      value={context}
                      onChange={(e) => setContext(e.target.value)}
                      placeholder="Extra context, metrics, focus areas…"
                      rows={3}
                      className="resize-none rounded-lg border-white/[0.07] bg-white/[0.03] text-sm"
                    />
                  </Field>
                </>
              )}
              {type === 'summarize' && (
                <Field label="Text">
                  <Textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="Paste long text to condense…"
                    rows={6}
                    className="resize-y rounded-lg border-white/[0.07] bg-white/[0.03] text-sm"
                  />
                </Field>
              )}
              {type === 'fetch' && (
                <Field label="URL">
                  <Input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://…"
                    className="h-9 rounded-lg border-white/[0.07] bg-white/[0.03] font-mono text-sm"
                  />
                </Field>
              )}
              {type === 'insight' && (
                <Field label="Question">
                  <Textarea
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="e.g. Which region is at risk of churn?"
                    rows={3}
                    className="resize-none rounded-lg border-white/[0.07] bg-white/[0.03] text-sm"
                  />
                </Field>
              )}

              {launchError && <ErrorLine>{launchError}</ErrorLine>}

              <Button
                onClick={() => void launch()}
                disabled={launching || !primaryValue.trim()}
                className="h-9 gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] text-[13px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
              >
                {launching ? <Spinner /> : <Play className="size-3.5" />}
                Dispatch to Mars
              </Button>
            </div>
          </Panel>

          {/* output */}
          <AnimatePresence mode="wait">
            {activeTask && (
              <motion.div
                key={activeTask.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.24, ease: QUIET_EASE }}
                className="space-y-4"
              >
                <Panel className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <StatusDot name={STATUS_ACCENT[activeTask.status]} pulse={activeTask.status === 'running' || activeTask.status === 'queued'} />
                      <KernelLabel>
                        {TASK_META[activeTask.type].label} · {activeTask.status}
                      </KernelLabel>
                    </span>
                    {activeTask.durationMs !== undefined && (
                      <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                        {activeTask.durationMs}ms
                      </span>
                    )}
                  </div>
                  {activeTask.output && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
                      {activeTask.output}
                    </p>
                  )}
                  {!activeTask.output && activeTask.status !== 'error' && (
                    <p className="mt-2 text-[13px] text-zinc-500">
                      {activeTask.status === 'done'
                        ? 'No text output — check the artifacts below.'
                        : 'Executing on the action plane…'}
                    </p>
                  )}
                </Panel>
                {activeTask.artifacts?.map((artifact, i) => (
                  <ArtifactRenderer key={`${activeTask.id}-${i}`} artifact={artifact} />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* task list */}
        <div className="space-y-2">
          <KernelLabel>{tasks ? `${tasks.length} task runs` : 'Scanning…'}</KernelLabel>
          {tasksError && <ErrorLine>{tasksError}</ErrorLine>}
          {tasks === null && !tasksError && (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14 rounded-lg" />
              ))}
            </div>
          )}
          <div className="max-h-[56vh] space-y-1.5 overflow-y-auto pr-1">
            {tasks?.map((task, i) => {
              const M = TASK_META[task.type] ?? TASK_META.report;
              const Icon = M.icon;
              return (
                <motion.button
                  key={task.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04, duration: 0.24, ease: QUIET_EASE }}
                  onClick={() => setActiveTask(task)}
                  className={cn(
                    'w-full rounded-lg border px-3 py-2.5 text-left transition-colors',
                    activeTask?.id === task.id
                      ? 'border-[#ff4d2e]/30 bg-[#ff4d2e]/[0.07]'
                      : 'border-white/[0.06] bg-white/[0.02] hover:border-white/15'
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="size-3.5 shrink-0 text-[#ff6a4d]/70" />
                    <span className="truncate text-[13px] text-zinc-300">{task.title || task.input.slice(0, 48)}</span>
                    <StatusDot
                      name={STATUS_ACCENT[task.status]}
                      pulse={task.status === 'running' || task.status === 'queued'}
                      className="ml-auto"
                    />
                  </span>
                  <span className="mt-1 block text-[12px] text-zinc-500">
                    {M.label} · {task.status}
                    {task.createdAt ? (
                      <>
                        {' · '}
                        <span className="font-mono">{new Date(task.createdAt).toLocaleTimeString()}</span>
                      </>
                    ) : null}
                  </span>
                </motion.button>
              );
            })}
            {tasks?.length === 0 && (
              <EmptyState
                icon={Zap}
                title="No task runs yet"
                description="Dispatch one from the launcher above."
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <KernelLabel>{label}</KernelLabel>
      {children}
    </div>
  );
}
