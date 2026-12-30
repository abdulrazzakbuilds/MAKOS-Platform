'use client';

/**
 * Home — the command center.
 * One question drives everything here: what needs doing?
 * The hero input hands off to the Agent console; the rest of the
 * surface shows the organisation's live operating state — real,
 * always, never decorative.
 */
import * as React from 'react';
import {
  ArrowRight,
  Bot,
  ChevronRight,
  Clock3,
  Database,
  FileStack,
  ListChecks,
  Sparkles,
} from 'lucide-react';
import { useConsole, fmtAgo } from '../store';
import { Panel, PanelHeader, SectionLabel, Stat, Dot, Empty, Loading } from '../primitives';
import {
  getSystemStatus,
  listMissions,
  getKnowledgeDocs,
  getDataSources,
  getTasks,
} from '@/components/makos/api';
import { humainSessions } from '../clients';
import type { SystemStatus, TaskRun } from '@/types/makos';
import type { MissionListItem } from '@/components/makos/api';

interface MissionLite {
  id: string;
  intent: string;
  state: string;
  createdAt?: string | number;
}

export function HomeView() {
  const setView = useConsole((s) => s.setView);
  const setAgentHandoff = useConsole((s) => s.setAgentHandoff);
  const [draft, setDraft] = React.useState('');
  const [status, setStatus] = React.useState<SystemStatus | null>(null);
  const [missions, setMissions] = React.useState<MissionLite[] | null>(null);
  const [sessions, setSessions] = React.useState<{ id: string; title: string; updatedAt: string }[]>([]);
  const [docCount, setDocCount] = React.useState<number | null>(null);
  const [sourceCount, setSourceCount] = React.useState<number | null>(null);
  const [tasks, setTasks] = React.useState<TaskRun[] | null>(null);

  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [st, ms, ss, docs, srcs, tks] = await Promise.all([
          getSystemStatus(),
          listMissions().catch(() => [] as MissionLite[]),
          humainSessions(),
          getKnowledgeDocs().catch(() => []),
          getDataSources().catch(() => []),
          getTasks().catch(() => [] as TaskRun[]),
        ]);
        if (!alive) return;
        setStatus(st);
        setMissions(ms as MissionLite[]);
        setSessions(ss.slice(0, 5));
        setDocCount(docs.length);
        setSourceCount(srcs.length);
        setTasks(tks.slice(0, 6));
      } catch {
        /* partial load is fine */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const send = () => {
    const msg = draft.trim();
    if (!msg) return;
    setAgentHandoff({ message: msg });
    setView('agent');
  };

  const recentMissions = (missions ?? []).slice(0, 5);
  const activeMissions = (missions ?? []).filter((m) =>
    ['draft', 'qualified', 'contracted', 'planned', 'approval_pending', 'scheduled', 'running'].includes(
      m.state
    )
  );
  const planes = status?.planes ?? [];
  const healthy = planes.length > 0 && planes.every((p) => p.status === 'nominal');

  return (
    <div className="mx-auto w-full max-w-[1160px] px-4 py-6 md:px-8 md:py-10">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="mb-8" aria-label="Command">
        <div className="mb-4 flex items-center gap-2.5">
          <Dot tone={healthy ? 'ok' : 'warn'} pulse={healthy} />
          <SectionLabel>
            {healthy ? 'All systems nominal' : 'System degraded'}
          </SectionLabel>
        </div>
        <h1 className="max-w-[30ch] text-balance text-[26px] font-semibold leading-[1.15] tracking-tight text-foreground md:text-[34px]">
          What needs doing?
        </h1>
        <p className="mt-2.5 max-w-[58ch] text-[14.5px] leading-relaxed text-muted-foreground">
          Ask anything — the agent plans, queries your data and knowledge, runs the work
          and returns the evidence. One mission, end to end.
        </p>

        {/* Command input */}
        <div className="panel mt-6 flex items-center gap-1 p-1 pl-2 shadow-sm">
          <Sparkles className="ml-1 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send();
            }}
            placeholder="Review Q4 revenue by division…"
            aria-label="Ask the agent"
            className="console-focus h-11 min-w-0 flex-1 bg-transparent px-2.5 text-[14.5px] text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <button
            onClick={send}
            disabled={!draft.trim()}
            className="console-focus inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:opacity-40"
          >
            Run
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {[
            'What led FY2024 revenue?',
            'Summarise the expense policy',
            'Which projects are at risk?',
            'Draft the quarterly business review',
          ].map((s) => (
            <button
              key={s}
              onClick={() => {
                setAgentHandoff({ message: s });
                setView('agent');
              }}
              className="console-focus max-w-[260px] truncate rounded-full border border-border bg-card px-3 py-1 text-[12px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {s}
            </button>
          ))}
        </div>
      </section>

      {/* ── Operating stats ─────────────────────────────────────────────── */}
      <section className="mb-10 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Operating state">
        <Stat
          label="Missions"
          value={missions === null ? <span className="skeleton inline-block h-6 w-10 align-middle" aria-label="loading" /> : activeMissions.length}
          sub={missions === null ? ' ' : `${activeMissions.length} active · ${missions.length} total`}
        />
        <Stat
          label="Knowledge"
          value={docCount ?? <span className="skeleton inline-block h-6 w-10 align-middle" aria-label="loading" />}
          sub={docCount === null ? ' ' : 'documents in corpus'}
        />
        <Stat
          label="Data sources"
          value={sourceCount ?? <span className="skeleton inline-block h-6 w-10 align-middle" aria-label="loading" />}
          sub={sourceCount === null ? ' ' : 'connected ledgers'}
        />
        <Stat
          label="Agent sessions"
          value={sessions.length}
          sub="recent conversations"
        />
      </section>

      {/* ── Missions + activity ─────────────────────────────────────────── */}
      <div className="mb-8 grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Recent missions"
            desc="Governed objectives — contract, plan, execution, evidence."
            actions={
              <button
                onClick={() => setView('missions')}
                className="console-focus inline-flex items-center gap-0.5 text-[12px] font-medium text-primary hover:underline"
              >
                All missions <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          />
          {missions === null ? (
            <Loading label="Loading missions" />
          ) : recentMissions.length === 0 ? (
            <Empty
              icon={<ListChecks className="h-4 w-4" />}
              title="No missions yet"
              hint="Everything you ask the agent becomes a governed mission with a contract and evidence."
              action={
                <span
                  onClick={() => setView('agent')}
                  className="cursor-pointer text-[12.5px] font-medium text-primary hover:underline"
                >
                  Start the first one →
                </span>
              }
            />
          ) : (
            <ul>
              {recentMissions.map((m) => (
                <li key={m.id}>
                  <button
                    onClick={() => setView('missions')}
                    className="console-focus flex w-full items-start gap-3 border-b border-border/60 px-4 py-3 text-left transition-colors last:border-0 hover:bg-accent/40"
                  >
                    <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
                        {m.intent}
                      </div>
                      <div className="mt-1 text-[11.5px] text-muted-foreground">
                        <span className="capitalize">{(m.state ?? '').replace(/_/g, ' ')}</span>
                        {m.createdAt ? ` · ${fmtAgo(m.createdAt)}` : ''}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel>
          <PanelHeader
            title="System activity"
            desc="The kernel's recent work across all planes."
          />
          {tasks === null ? (
            <Loading label="Loading activity" />
          ) : tasks.length === 0 ? (
            <Empty
              icon={<Bot className="h-4 w-4" />}
              title="No activity yet"
              hint="Runs, queries and automations will appear here as the system works."
            />
          ) : (
            <ul>
              {tasks.map((t) => (
                <li
                  key={t.id}
                  className="flex items-start gap-3 border-b border-border/60 px-4 py-3 last:border-0"
                >
                  <Dot tone={t.status === 'done' ? 'ok' : t.status === 'error' ? 'fail' : 'idle'} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-foreground">
                      {t.title || t.type}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                      {t.type} · {t.durationMs != null ? `${Math.round(t.durationMs)}ms` : ''} ·{' '}
                      {fmtAgo(t.createdAt)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {/* ── Plane strip ─────────────────────────────────────────────────── */}
      <section className="mt-2" aria-label="Planes">
        <div className="mb-2.5 flex items-center justify-between">
          <SectionLabel>Planes</SectionLabel>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {(
            [
              ['humain', 'Agent', 'Command', sessions.length],
              ['mercury', 'Data', 'Mercury', sourceCount ?? 0],
              ['venus', 'Knowledge', 'Venus', docCount ?? 0],
              ['agents', 'Workforce', 'Runtime', null],
              ['mars', 'Automations', 'Mars', null],
            ] as const
          ).map(([id, label, hint, count]) => {
            const plane = planes.find((p) => p.plane === id);
            const target =
              id === 'humain' ? 'agent' : id === 'agents' ? 'workforce' : id === 'mars' ? 'automations' : id;
            return (
              <button
                key={id}
                onClick={() => setView(target as never)}
                className="console-focus panel group flex flex-col gap-2 p-3 text-left transition-colors hover:border-primary/40"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-foreground">{label}</span>
                  <Dot tone={plane ? (plane.status === 'nominal' ? 'ok' : 'warn') : 'idle'} />
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] text-muted-foreground">{hint}</span>
                  {count != null && (
                    <span className="text-[15px] font-semibold tabular-nums text-foreground">
                      {count}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
