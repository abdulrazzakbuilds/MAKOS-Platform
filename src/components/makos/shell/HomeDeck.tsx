'use client';

/**
 * HomeDeck.tsx — the Overview: the start page of MAKOS.
 *
 * A blend that is ours: Claude's warm editorial greeting, ChatGPT's
 * centered ask, Z.ai's deep-space glow, the workspace feel,
 * Google AI's colorful cards and Kimi's quiet chrome — organized as a
 * mission control for an AI-first company. The AI HQ company card leads,
 * the live work reads honestly, every surface stays one tap away.
 */

import * as React from 'react';
import { animate, motion, useMotionValue, useReducedMotion } from 'framer-motion';
import { ArrowRight, CornerDownLeft, Search, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { makos } from '@/lib/makos-client';
import { MakosMark } from '../MakosLogo';
import { APPS, CLUSTERS, type ClusterMeta } from '../os/app-registry';
import { useRoleScope } from '../os/role-scope';
import { useOsStore } from '../os/os-store';
import { DemoRunPanel } from '../enterprise/demo-run';
import { entApi, type StateResponse } from '../enterprise/api';
import type { KernelHealth } from '../os/types';
import type { HqOverview } from '@/lib/makos/hq/types';
import { Sparkline } from '../charts';

const EASE = [0.22, 1, 0.36, 1] as const;

const SUGGESTIONS: Array<{ label: string; ask: string }> = [
  { label: 'Analyze my data', ask: 'What tables do I have and what do they say?' },
  { label: 'Research the web', ask: 'Research the latest in AI agent orchestration.' },
  { label: 'Delegate to AI HQ', ask: 'Draft a task for my AI company to research competitors.' },
  { label: 'Write a report', ask: 'Write a status report on the current system.' },
];

function greeting(): { hello: string; accent: string } {
  const h = new Date().getHours();
  if (h < 5) return { hello: 'Still up', accent: 'the night shift' };
  if (h < 12) return { hello: 'Good morning', accent: 'the system is warm' };
  if (h < 17) return { hello: 'Good afternoon', accent: 'the fleet is working' };
  if (h < 22) return { hello: 'Good evening', accent: 'the day winds down' };
  return { hello: 'Good night', accent: 'the agents stand watch' };
}

/* ── the honest number: counts up to its target on first read ────────── */

const fmtInt = (n: number) => String(Math.round(n));

function CountUp({ value, format }: { value: number | null; format: (n: number) => string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const [text, setText] = React.useState('0');

  React.useEffect(() => {
    if (value == null) return;
    if (reduce || value === 0) {
      mv.set(value);
      setText(format(value));
      return;
    }
    const controls = animate(mv, value, { duration: 0.8, ease: EASE });
    return () => controls.stop();
  }, [value, reduce, mv, format]);

  React.useEffect(() => mv.on('change', (v) => setText(format(v))), [mv, format]);

  if (value == null) return <>—</>;
  return <>{text}</>;
}

export function HomeDeck({
  health,
  onOpenPalette,
}: {
  health: KernelHealth | null;
  onOpenPalette: () => void;
}) {
  const openApp = useOsStore((s) => s.openApp);
  const setPendingAsk = useOsStore((s) => s.setPendingAsk);
  /* v0.17 — the overview map offers only the persona's entitled
     surfaces: the abstraction, visible at a glance. */
  const { apps: scopedApps, meta: scopeMeta, persona } = useRoleScope();
  const [ask, setAsk] = React.useState('');
  const [askFocused, setAskFocused] = React.useState(false);
  const [counts, setCounts] = React.useState<{ docs: number; agents: number } | null>(null);
  const [hq, setHq] = React.useState<HqOverview | null>(null);

  /* ── the working demo (v0.19): in demo mode the Overview carries the
     guided run — the operator works the company themselves. ── */
  const demoMode = useOsStore((s) => s.demoMode);
  const [entState, setEntState] = React.useState<StateResponse | null>(null);
  const [demoLocal, setDemoLocal] = React.useState<Record<string, boolean>>({});

  React.useEffect(() => {
    try {
      const raw = localStorage.getItem('makos.demoRun');
      if (raw) setDemoLocal(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      /* fresh run */
    }
  }, []);

  const markDemoStep = React.useCallback((id: string) => {
    setDemoLocal((prev) => {
      if (prev[id]) return prev;
      const next = { ...prev, [id]: true };
      try {
        localStorage.setItem('makos.demoRun', JSON.stringify(next));
      } catch {
        /* private mode */
      }
      return next;
    });
  }, []);

  const resetDemoRun = React.useCallback(() => {
    setDemoLocal({});
    try {
      localStorage.removeItem('makos.demoRun');
    } catch {
      /* private mode */
    }
  }, []);

  React.useEffect(() => {
    if (!demoMode) return;
    let alive = true;
    const t = setInterval(() => {
      void (async () => {
        try {
          const s = await entApi.state();
          if (alive && s.ok) {
            setEntState(s);
            if (s.counts.messages > 0) markDemoStep('message');
          }
        } catch {
          /* the panel waits quietly */
        }
      })();
    }, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [demoMode, markDemoStep]);

  React.useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [docs, assistants, hqData] = await Promise.all([
          makos.documents(),
          makos.assistants(),
          makos.hqOverview().catch(() => null),
        ]);
        if (alive) {
          setCounts({
            docs: Array.isArray(docs) ? docs.length : 0,
            agents: assistants.assistants.length,
          });
          setHq(hqData);
        }
      } catch {
        /* the deck stays quiet when the count is unavailable */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = ask.trim();
    if (!q) return;
    setAsk('');
    setPendingAsk(q);
    openApp('command');
  };

  const g = greeting();
  const hqEmployees = (hq?.employees ?? []).filter((e) => e.status !== 'offboarded').slice(0, 5);

  const stats = [
    { label: 'Live threads', value: health ? health.activeThreads : null, color: 'var(--mk-accent)', format: fmtInt },
    { label: 'AI employees', value: hq ? hq.stats.headcount : null, color: 'var(--mk-stat-hq)', format: fmtInt },
    { label: 'Documents', value: counts ? counts.docs : null, color: 'var(--mk-accent)', format: fmtInt },
    { label: 'Tokens metered', value: health ? health.tokensUsed : null, color: 'var(--mk-accent-2)', format: abbrevNum },
  ];

  return (
    <div className="makos-scroll h-full overflow-y-auto">
      {/* theme-aware stat ink — the HQ violet stays legible on every deck */}
      <style>{`
        :root { --mk-stat-hq: #a78bfa; }
        [data-makos-theme='bright'] { --mk-stat-hq: #7c3aed; }
      `}</style>
      <div className="mx-auto w-full max-w-5xl px-5 pb-12 pt-10 sm:px-8 lg:pt-14">
        {/* ── identity + warm greeting (Claude × Kimi) ─────────── */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE }}
          aria-label="MAKOS"
          className="relative text-center"
        >
          {/* the sheen — one soft aurora breath behind the greeting */}
          <motion.span
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-[-56px] h-72 w-[42rem] max-w-[120%] -translate-x-1/2 rounded-full blur-3xl"
            style={{ background: 'radial-gradient(closest-side, var(--mk-ambience-a), transparent 70%)' }}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.9, ease: EASE }}
          />
          <motion.span
            aria-hidden
            className="pointer-events-none absolute -left-10 top-10 h-44 w-56 rounded-full blur-3xl"
            style={{ background: 'radial-gradient(closest-side, var(--mk-ambience-b), transparent 70%)' }}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.9, delay: 0.12, ease: EASE }}
          />
          <div className="group/logo relative mb-5 flex items-center justify-center gap-3.5">
            <MakosMark
              size={40}
              className="transition-transform duration-500 ease-out group-hover/logo:rotate-[28deg]"
            />
            <motion.h1
              className="makos-gradient-text text-[24px] font-semibold leading-none tracking-[0.3em] sm:text-[28px]"
              style={{ textIndent: '0.3em', backgroundSize: '220% 100%' }}
              initial={{ backgroundPosition: '120% 0%' }}
              animate={{ backgroundPosition: '0% 0%' }}
              whileHover={{ backgroundPosition: '100% 0%' }}
              transition={{ duration: 0.8, ease: EASE }}
            >
              MAKOS
            </motion.h1>
          </div>
          <h2 className="relative text-balance text-[26px] font-bold leading-tight tracking-tight text-zinc-100 sm:text-[34px]">
            {g.hello}, operator.{' '}
            <span className="makos-gradient-text italic">{g.accent}.</span>
          </h2>
          <p className="relative mx-auto mt-3 max-w-lg text-[13.5px] leading-relaxed text-zinc-400">
            A company of AI employees on your knowledge base — ask in plain
            language, delegate real work, and watch it get done with tools.
          </p>

          {/* v0.17 — the seat line: whose MAKOS this is right now */}
          <div className="relative mt-4 inline-flex max-w-full flex-wrap items-center justify-center gap-1.5 text-[11px] text-zinc-500">
            <span className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1">
              {persona ? (
                <>
                  Working as{' '}
                  <strong className="font-semibold text-zinc-200">{persona.fullName}</strong>
                  {' — '}
                  <span className="text-[var(--mk-accent)]">{scopeMeta.label}</span>
                  {persona.departmentName ? ` · ${persona.departmentName}` : ''}
                </>
              ) : (
                <>
                  Default seat — <span className="text-[var(--mk-accent)]">Main Administrator</span>
                </>
              )}
            </span>
            <span className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 font-mono text-[10px]">
              {scopedApps.length}/{APPS.length} surfaces
            </span>
          </div>
        </motion.section>

        {/* ── the ask — centered, glowing (ChatGPT × Z.ai) ─────── */}
        <motion.form
          onSubmit={submit}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08, duration: 0.5, ease: EASE }}
          className="relative mx-auto mt-8 max-w-2xl"
          role="search"
          aria-label="Ask HUMAIN"
        >
          <div
            aria-hidden
            className={cn(
              'pointer-events-none absolute -inset-[1px] rounded-[18px] blur-[7px] transition-opacity duration-300',
              askFocused ? 'opacity-100' : 'opacity-60'
            )}
            style={{
              background:
                'linear-gradient(90deg, color-mix(in oklab, var(--mk-accent) 38%, transparent), color-mix(in oklab, var(--mk-accent-2) 32%, transparent), color-mix(in oklab, var(--mk-accent) 38%, transparent))',
            }}
          />
          <div
            className={cn(
              'relative flex items-center gap-2 rounded-2xl border bg-[var(--mk-panel)] p-1.5 pl-4 transition-all duration-300',
              askFocused
                ? 'border-teal-300/60 shadow-[0_0_28px_-8px_var(--mk-accent)]'
                : 'border-white/[0.09]'
            )}
          >
            {/* the glint — one light sweep across the bar on arrival */}
            <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
              <motion.span
                className="absolute inset-y-0 left-0 w-2/5"
                style={{
                  background:
                    'linear-gradient(105deg, transparent, color-mix(in oklab, var(--mk-accent) 10%, transparent), transparent)',
                }}
                initial={{ x: '-140%', skewX: '-8deg' }}
                animate={{ x: '320%' }}
                transition={{ duration: 0.9, delay: 0.6, ease: EASE }}
              />
            </span>
            <Search aria-hidden className="h-4 w-4 shrink-0 text-teal-300/80" />
            <input
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              onFocus={() => setAskFocused(true)}
              onBlur={() => setAskFocused(false)}
              placeholder="Ask HUMAIN anything — data, documents, missions…"
              aria-label="Ask HUMAIN anything — your data, documents, missions"
              className="h-11 min-w-0 flex-1 bg-transparent text-[13.5px] text-zinc-100 outline-none placeholder:text-zinc-500"
            />
            <button
              type="submit"
              disabled={!ask.trim()}
              className="flex h-11 shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-teal-300 to-teal-400 px-4 text-[13px] font-semibold text-[#ffffff] transition-all dark:text-[#022c26] hover:opacity-90 hover:shadow-[0_0_20px_-6px_var(--mk-accent)] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
            >
              <span className="hidden sm:inline">Ask</span>
              <CornerDownLeft aria-hidden className="h-3.5 w-3.5" />
            </button>
          </div>
        </motion.form>

        {/* suggestion pills (Gemini-style) */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.14, duration: 0.5 }}
          className="mx-auto mt-3 flex max-w-2xl flex-wrap items-center justify-center gap-1.5"
        >
          {SUGGESTIONS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => {
                setPendingAsk(s.ask);
                openApp('command');
              }}
              className="rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 py-1.5 text-[11.5px] text-zinc-300 transition-all duration-200 hover:scale-[1.05] hover:border-teal-300/45 hover:bg-white/[0.06] hover:text-zinc-100 hover:shadow-[0_0_16px_-6px_var(--mk-accent)] active:scale-[0.97]"
            >
              {s.label}
            </button>
          ))}
        </motion.div>

        {/* ── the working demo run — the operator drives the company ── */}
        {demoMode && entState && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.16, duration: 0.5, ease: EASE }}
            className="mt-8"
          >
            <DemoRunPanel state={entState} local={demoLocal} onReset={resetDemoRun} />
          </motion.div>
        )}

        {/* ── AI HQ — the company card (the flagship) ─────────── */}
        <motion.button
          type="button"
          onClick={() => openApp('hq')}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.18, duration: 0.55, ease: EASE }}
          className="group relative mt-9 block w-full overflow-hidden rounded-3xl border border-white/[0.06] bg-gradient-to-br from-violet-500/[0.14] via-[var(--mk-panel)] to-amber-500/[0.07] p-5 text-left transition-[translate,box-shadow] duration-300 ease-out hover:-translate-y-0.5 hover:shadow-[0_12px_44px_-16px_rgba(13,17,23,0.28)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-300/50 sm:p-6 dark:hover:shadow-[0_0_40px_-12px_rgba(167,139,250,0.45)]"
          aria-label="Open AI HQ — your company of AI employees"
        >
          {/* the signature edge — an animated gradient ring, theme-true */}
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-3xl"
            style={{
              padding: 1,
              background:
                'linear-gradient(120deg, rgba(167,139,250,0.6), rgba(245,158,11,0.45), rgba(94,234,212,0.55), rgba(167,139,250,0.6))',
              backgroundSize: '300% 300%',
              WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
              mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
              WebkitMaskComposite: 'xor',
              maskComposite: 'exclude',
            }}
            initial={{ opacity: 0, backgroundPosition: '0% 0%' }}
            animate={{ opacity: 1, backgroundPosition: '100% 100%' }}
            transition={{ duration: 1.1, delay: 0.25, ease: EASE }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-14 -top-14 h-48 w-48 rounded-full bg-violet-500/25 blur-3xl transition-opacity group-hover:opacity-80"
          />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-violet-400/15 px-2.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-violet-300 ring-1 ring-violet-400/25">
                  New — the model fleet is live
                </span>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2.5">
                <span className="text-[19px] font-bold tracking-tight text-zinc-50 sm:text-[21px]">
                  AI HQ
                </span>
                <span className="text-[12.5px] text-zinc-400">
                  hire agents as employees — they work with real tools
                </span>
              </div>
              <div className="mt-3.5 flex items-center gap-2.5">
                {hqEmployees.length > 0 ? (
                  <>
                    <div className="flex -space-x-2">
                      {hqEmployees.map((e) => (
                        <span
                          key={e.id}
                          title={`${e.name} — ${e.title}`}
                          className="flex h-8 w-8 items-center justify-center rounded-full text-[10px] font-bold text-black/80 ring-2 ring-[var(--mk-panel)]"
                          style={{ background: e.avatarColor }}
                        >
                          {e.name.slice(0, 2).toUpperCase()}
                        </span>
                      ))}
                    </div>
                    <span className="flex items-center gap-1.5 text-[11.5px] text-zinc-400">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden />
                      {hq ? `${hq.stats.activeTasks} active · ${hq.stats.runsTotal} runs · ${hq.stats.toolCalls} tool calls` : 'waking up…'}
                    </span>
                  </>
                ) : (
                  <span className="text-[11.5px] text-zinc-500">
                    Install the ready-made team — a CEO, engineer, analyst and curator.
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2.5">
              {hq && hq.stats.runsByDay.some((d) => d.runs > 0) ? (
                <Sparkline
                  values={hq.stats.runsByDay.map((d) => d.runs)}
                  color="#8b5cf6"
                  width={110}
                  height={34}
                />
              ) : null}
              <span className="flex items-center gap-1.5 rounded-xl bg-violet-400 px-3.5 py-2 text-[12px] font-semibold text-[#ffffff] transition-all duration-300 group-hover:translate-x-0.5 group-hover:shadow-[0_0_22px_-6px_rgba(139,92,246,0.55)] dark:text-[#17122e]">
                Open AI HQ
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </span>
            </div>
          </div>
        </motion.button>

        {/* ── the live work — colorful honest numbers (Z.ai) ──── */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {stats.map((s, i) => (
            <motion.div
              key={s.label}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.24 + i * 0.06, duration: 0.4, ease: EASE }}
              className="mk-surface mk-surface-hover group relative overflow-hidden rounded-2xl px-4 py-3"
            >
              <span
                aria-hidden
                className="absolute inset-x-0 top-0 h-[2px] opacity-70 transition-opacity duration-300 group-hover:opacity-100"
                style={{
                  background: `linear-gradient(90deg, color-mix(in oklab, ${s.color} 30%, transparent), ${s.color})`,
                }}
              />
              <div className="text-[9.5px] uppercase tracking-[0.16em] text-zinc-500">
                {s.label}
              </div>
              <div className="makos-tabular mt-1 font-mono text-[17px] font-semibold" style={{ color: s.color }}>
                <CountUp value={s.value} format={s.format} />
              </div>
            </motion.div>
          ))}
        </div>

        {/* ── surfaces map (Google AI cards × the knowledge plane rows) ── */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3, duration: 0.5, ease: EASE }}
          className="mt-10"
        >
          <div className="mb-3 flex items-center justify-between px-1">
            <h2 className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">
              <Sparkles className="h-3.5 w-3.5 text-[var(--mk-accent-2)]" aria-hidden />
              Surfaces
            </h2>
            <button
              type="button"
              onClick={onOpenPalette}
              className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 font-mono text-[10px] text-zinc-500 transition-colors hover:border-white/25 hover:text-zinc-200"
              aria-label="Open the quick switcher"
            >
              ⌘K
            </button>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {scopedApps.map((app, i) => (
              <SurfaceTile key={app.id} app={app} index={i} />
            ))}
          </div>
        </motion.div>

        {/* ── cluster captions (the map legend) ───────────────── */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.42, duration: 0.6 }}
          className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
        >
          {CLUSTERS.filter((c) => scopedApps.some((a) => a.cluster === c.id)).map((c) => (
            <div key={c.id} className="rounded-xl border border-white/[0.05] bg-white/[0.015] p-3">
              <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-400">
                {c.label}
              </div>
              <p className="mt-1 line-clamp-2 text-[10.5px] leading-relaxed text-zinc-500">
                {c.caption}
              </p>
            </div>
          ))}
        </motion.div>

        {/* ── vision line ──────────────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5, duration: 0.6 }}
          className="mt-12 flex flex-col items-center gap-2 text-center"
        >
          <p className="max-w-md text-[11.5px] leading-relaxed text-zinc-500">
            The world&apos;s first agent operating system, built on its own
            knowledge base — local, on-premise, and powered by Z.ai.
          </p>
        </motion.div>
      </div>
    </div>
  );
}

/* ── a surface tile — colorful, Google-AI-calm ─────────────────── */

function SurfaceTile({
  app,
  index,
}: {
  app: (typeof APPS)[number];
  index: number;
}) {
  const openApp = useOsStore((s) => s.openApp);
  const Icon = app.icon;

  return (
    <motion.button
      type="button"
      onClick={() => openApp(app.id)}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.3 + index * 0.035, duration: 0.4, ease: EASE }}
      className="mk-surface mk-surface-hover group relative flex items-center gap-3 overflow-hidden rounded-2xl p-3.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/25"
      aria-label={`${app.name} — ${app.tagline}`}
    >
      {/* the accent hairline — lights up along the top edge on hover */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-4 top-0 h-px opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background: `linear-gradient(90deg, transparent, color-mix(in oklab, ${app.accent} 80%, transparent), transparent)`,
        }}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-25"
        style={{ background: app.accent }}
      />
      <span
        aria-hidden
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-transform duration-300 ease-out group-hover:scale-[1.08]"
        style={{
          background: app.accentSoft,
          borderColor: `color-mix(in oklab, ${app.accent} 30%, transparent)`,
          color: app.accent,
        }}
      >
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-zinc-100">
          {app.name}
        </span>
        <span className="block truncate text-[10.5px] text-zinc-500">
          {app.tagline}
        </span>
      </span>
      <ArrowRight
        aria-hidden
        className="h-3.5 w-3.5 shrink-0 -translate-x-1 text-zinc-600 opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:text-zinc-400 group-hover:opacity-100"
      />
      {app.keyHint ? (
        <span className="absolute right-2 top-2 font-mono text-[8.5px] text-zinc-500">
          {app.keyHint}
        </span>
      ) : null}
    </motion.button>
  );
}

function abbrevNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
