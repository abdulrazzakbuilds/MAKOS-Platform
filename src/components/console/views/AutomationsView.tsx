'use client';

/**
 * Automations - the Mars plane.
 * Run tasks, browse the file workspace, execute guarded sandbox code.
 * The automation foundation: local action, contained and observable.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import {
  ChevronRight,
  Code2,
  File,
  FileText,
  Folder,
  Loader2,
  Play,
  Terminal,
} from 'lucide-react';
import { Panel, PanelHeader, SectionLabel, Btn, StateBadge, Empty, Loading, Dot } from '../primitives';
import { getTasks, createTask } from '@/components/makos/api';
import { marsFiles, marsSandbox, type MarsEntry, type MarsSandboxResult } from '../clients';
import { fmtAgo, fmtBytes } from '../store';
import type { TaskRun } from '@/types/makos';
import { cn } from '@/lib/utils';

const TASK_KINDS = [
  { type: 'report', label: 'Report', desc: 'Formal document from a topic + context' },
  { type: 'insight', label: 'Insight', desc: 'Analytical brief with findings' },
  { type: 'summarize', label: 'Summarize', desc: 'Condense long material' },
  { type: 'fetch', label: 'Fetch', desc: 'Retrieve and structure a source' },
] as const;

const SAMPLE_CODE = `// Sandbox: no network, hard timeout, pure compute
const divisions = ['Hardware', 'Software', 'Services', 'Subscriptions'];
const base = { Hardware: 3100000, Software: 1900000, Services: 1250000, Subscriptions: 980000 };
const growth = { Hardware: 0.011, Software: 0.019, Services: 0.008, Subscriptions: 0.024 };
const fy2024 = {};
for (const d of divisions) {
  let total = 0;
  for (let m = 24; m < 36; m++) total += base[d] * Math.pow(1 + growth[d], m);
  fy2024[d] = Math.round(total);
}
return fy2024;`;

export function AutomationsView() {
  const [tasks, setTasks] = React.useState<TaskRun[] | null>(null);
  const [topic, setTopic] = React.useState('');
  const [running, setRunning] = React.useState(false);

  const [dir, setDir] = React.useState('');
  const [entries, setEntries] = React.useState<MarsEntry[] | null>(null);

  const [code, setCode] = React.useState(SAMPLE_CODE);
  const [boxResult, setBoxResult] = React.useState<MarsSandboxResult | null>(null);
  const [boxBusy, setBoxBusy] = React.useState(false);

  const loadTasks = React.useCallback(async () => {
    try {
      setTasks(await getTasks());
    } catch {
      setTasks([]);
    }
  }, []);

  const loadFiles = React.useCallback(async (d: string) => {
    try {
      setEntries(await marsFiles(d));
    } catch {
      setEntries([]);
    }
  }, []);

  React.useEffect(() => {
    loadTasks();
    loadFiles('');
  }, [loadTasks, loadFiles]);

  const runKind = async (type: 'report' | 'summarize' | 'fetch' | 'insight') => {
    if (running) return;
    setRunning(true);
    try {
      await createTask(type, {
        topic: topic.trim() || `${type} - ${new Date().toLocaleDateString()}`,
        context: 'Meridian Group operating data',
      });
      await loadTasks();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const runBox = async () => {
    if (boxBusy) return;
    setBoxBusy(true);
    setBoxResult(null);
    try {
      setBoxResult(await marsSandbox(code));
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBoxBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1160px] px-4 py-6 md:px-8">
      <div className="mb-5">
        <h2 className="text-[20px] font-semibold tracking-tight text-foreground">Automations</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          The action plane - run tasks, keep the file workspace, execute guarded code. Local, contained, observable.
        </p>
      </div>

      {/* Task runner */}
      <Panel className="mb-4">
        <PanelHeader title="Run a task" desc="Pick a kind; the Mars plane does the work and files the output." />
        <div className="p-3.5">
          <div className="mb-3 flex items-center gap-1.5">
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Topic or objective…"
              aria-label="Task topic"
              className="console-focus h-9 min-w-0 flex-1 rounded-md border border-border bg-card px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {TASK_KINDS.map((k) => (
              <button
                key={k.type}
                onClick={() => runKind(k.type)}
                disabled={running}
                className="console-focus panel flex flex-col gap-1 px-3 py-2.5 text-left transition-colors hover:border-primary/40 disabled:opacity-50"
              >
                <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                  {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 text-primary" />}
                  {k.label}
                </span>
                <span className="text-[11px] leading-snug text-muted-foreground">{k.desc}</span>
              </button>
            ))}
          </div>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        {/* Task log */}
        <Panel className="min-w-0">
          <PanelHeader title="Task log" desc="Every automation with its output." />
          {tasks === null ? (
            <Loading label="Loading tasks" />
          ) : tasks.length === 0 ? (
            <Empty icon={<Terminal className="h-4 w-4" />} title="No tasks yet" hint="Run your first automation above." />
          ) : (
            <ul className="console-scroll max-h-[480px] divide-y divide-border/60 overflow-y-auto">
              {tasks.slice(0, 12).map((t) => (
                <li key={t.id} className="px-4 py-3">
                  <details className="group">
                    <summary className="cursor-pointer select-none">
                      <div className="flex items-center gap-2">
                        <StateBadge state={t.status} />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                          {t.title || t.type}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {t.durationMs != null ? `${Math.round(t.durationMs)}ms` : ''} · {fmtAgo(t.createdAt)}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                      </div>
                    </summary>
                    {t.output && (
                      <div className="md-block console-scroll mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-sunken px-3 py-2.5 text-foreground/90">
                        {t.output.slice(0, 4000)}
                      </div>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {/* File workspace */}
        <Panel className="min-w-0">
          <PanelHeader
            title="File workspace"
            desc="The jailed workspace - organised by the system."
            actions={
              dir && (
                <Btn size="xs" variant="ghost" onClick={() => { setDir(''); loadFiles(''); }}>
                  Root
                </Btn>
              )
            }
          />
          {entries === null ? (
            <Loading label="Loading workspace" />
          ) : entries.length === 0 ? (
            <Empty icon={<Folder className="h-4 w-4" />} title="Empty directory" />
          ) : (
            <ul className="console-scroll max-h-[480px] divide-y divide-border/60 overflow-y-auto">
              {entries.map((e) => (
                <li key={e.path}>
                  <button
                    onClick={() => {
                      if (e.type === 'directory') {
                        setDir(e.path);
                        loadFiles(e.path);
                      }
                    }}
                    className="console-focus flex w-full items-center gap-2.5 px-4 py-2 text-left transition-colors hover:bg-accent/40"
                  >
                    {e.type === 'directory' ? (
                      <Folder className="h-4 w-4 shrink-0 text-primary" />
                    ) : (
                      <File className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                      {e.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                      {e.type === 'file' ? fmtBytes(e.size / 1024) : ''}
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">{fmtAgo(e.modifiedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* Sandbox */}
      <Panel className="mt-4">
        <PanelHeader
          title="Sandbox"
          desc="Guarded JavaScript - no network, no filesystem, hard timeout, pure compute."
          actions={
            <Btn size="xs" variant="primary" onClick={runBox} disabled={boxBusy}>
              {boxBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Execute
            </Btn>
          }
        />
        <div className="grid gap-0 md:grid-cols-2">
          <div className="border-b border-border md:border-b-0 md:border-r">
            <div className="flex items-center gap-2 border-b border-border bg-sunken px-3 py-1.5">
              <Code2 className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="font-mono text-[11px] text-muted-foreground">javascript</span>
            </div>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              aria-label="Sandbox code"
              className="console-focus console-scroll h-56 w-full resize-none bg-card p-3 font-mono text-[12px] leading-relaxed text-foreground outline-none"
            />
          </div>
          <div>
            <div className="flex items-center gap-2 border-b border-border bg-sunken px-3 py-1.5">
              <Terminal className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="font-mono text-[11px] text-muted-foreground">output</span>
              {boxResult && (
                <span className="ml-auto flex items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
                  <Dot tone={boxResult.timedOut ? 'warn' : 'ok'} />
                  {boxResult.durationMs}ms
                </span>
              )}
            </div>
            <pre className="console-scroll console-scroll h-56 overflow-auto whitespace-pre-wrap p-3 font-mono text-[12px] leading-relaxed text-foreground">
              {boxResult
                ? [
                    ...(boxResult.logs ?? []).map((l) => `log: ${l}`),
                    `→ ${typeof boxResult.result === 'object' ? JSON.stringify(boxResult.result, null, 1) : String(boxResult.result)}`,
                  ].join('\n')
                : 'Run the sandbox to see output here.'}
            </pre>
          </div>
        </div>
      </Panel>
    </div>
  );
}
