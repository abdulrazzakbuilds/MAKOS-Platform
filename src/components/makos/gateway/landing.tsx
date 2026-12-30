'use client';

/**
 * landing.tsx — the MAKOS site page (v0.18).
 *
 * The front of the house. A client lands here before the console:
 * the animated MAKOS emblem and its full name, what MAKOS is, the
 * intention, the vision, the problem it solves, and the architecture
 * in business language. One door forward — the gateway — and nothing
 * else. Calm, credible, premium.
 */

import * as React from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  BookOpenText,
  BrainCircuit,
  Database,
  FileSearch,
  Layers,
  Lock,
  MessageSquareText,
  RadioTower,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { MakosMark } from '../MakosLogo';

const EASE = [0.22, 1, 0.36, 1] as const;

function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-80px' }}
      transition={{ duration: 0.7, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

const OS_MAP: Array<[string, string, string]> = [
  ['Shell / terminal', 'HUMAIN — natural language is the command line', 'Command Center'],
  ['Processes', 'Agents — the workforce, on call', 'Agents'],
  ['Scheduler / jobs', 'Missions — governed objectives with progress', 'Missions'],
  ['Filesystem', 'Knowledge base — documents with grounded answers', 'Knowledge'],
  ['Devices / I/O', 'Data sources — live SQL and analytics', 'Data Studio'],
  ['Services / daemons', 'Actions, Workflows, Skills — automation and capability', 'Work cluster'],
  ['Driver layer', 'Models — Z.ai GLM through the model gateway', 'Models'],
  ['System monitor', 'System — health, usage, governance', 'System'],
];

const CAPABILITIES: Array<{ icon: React.ComponentType<{ className?: string }>; title: string; body: string }> = [
  {
    icon: Database,
    title: 'Data intelligence',
    body: 'Connect the databases the company already runs on and ask them questions in plain language. Charts and answers, read-only by design, with the source of every figure one click away.',
  },
  {
    icon: BookOpenText,
    title: 'Grounded knowledge',
    body: 'Company documents become a governed knowledge base. Every answer is drawn from it and cited back to it — and when the base does not contain the answer, the system says so instead of inventing one.',
  },
  {
    icon: Sparkles,
    title: 'Agent workforce',
    body: 'Assistants with defined roles, tool permissions and memory policies. They run real work — multi-step pipelines with evidence at every node — and a human can watch, correct and approve.',
  },
  {
    icon: Layers,
    title: 'Governed automation',
    body: 'Actions and automations that execute, verify and record themselves. Files, reports, browser work and integrations run inside a contained, observable workspace — never quietly in the dark.',
  },
];

const PROBLEMS: Array<{ icon: React.ComponentType<{ className?: string }>; title: string; body: string }> = [
  {
    icon: FileSearch,
    title: 'Knowledge is scattered',
    body: 'The answer exists — in a drive, a chat thread, a database, somebody’s head. Every team re-finds it, re-formats it, re-disagrees about it. Nothing is grounded; nothing is cited.',
  },
  {
    icon: Layers,
    title: 'AI arrives as silos',
    body: 'A chatbot here, a copilot there — per team, per vendor, no shared memory, no governance, no audit trail. The company cannot see what its AI has done, or who allowed it.',
  },
  {
    icon: Users,
    title: 'Work disappears into tools',
    body: 'Questions, missions, approvals and documents spread across a dozen apps. Nobody — not the employee, not the manager, not the CEO — can see the work as one system.',
  },
];

const GOVERNANCE: Array<{ icon: React.ComponentType<{ className?: string }>; title: string; body: string }> = [
  {
    icon: Lock,
    title: 'Access control',
    body: 'Company → departments → people, each with a real role. The Main Admin governs everything; Department Admins govern their department; employees see their work — enforced by an 8-layer policy engine, not by hiding buttons.',
  },
  {
    icon: RadioTower,
    title: 'Communication',
    body: 'Every operator talks inside their department — and across departments through a governed exchange: requests, approvals, scoped packages with masked fields and expiry. Nothing crosses silently.',
  },
  {
    icon: ShieldCheck,
    title: 'Abstraction',
    body: 'Each operator sees only what the role needs. An employee’s MAKOS is a working surface — not a smaller admin panel. The system surface itself is the security story.',
  },
  {
    icon: Database,
    title: '24+ data providers',
    body: 'PostgreSQL, MySQL, MariaDB, MongoDB, Redis, DuckDB and SQLite as live drivers; Django and REST services, Kafka, S3, ClickHouse, Snowflake, vector stores and more through connector packs — all read-only, sealed and policy-gated.',
  },
];

const PLANES: Array<{ id: string; label: string; sub: string }> = [
  { id: 'data', label: 'DATA', sub: 'SQL · sources · governed queries' },
  { id: 'knowledge', label: 'KNOWLEDGE', sub: 'docs · SuperRAG · citations' },
  { id: 'action', label: 'ACTION', sub: 'files · generation · browser' },
  { id: 'agents', label: 'AGENTS', sub: 'mesh · personas · delegation' },
  { id: 'runtime', label: 'RUNTIME', sub: 'Z.ai GLM · local models · metered' },
  { id: 'reasoning', label: 'REASONING', sub: 'MDRC · KEV decision model' },
];

/** The floating emblem — the animated MAKOS mark, alive on the front page:
 *  a slow vertical drift, a breathing halo, and the orbiting satellites
 *  the mark itself carries. Reduced motion → a calm static emblem. */
function FloatingEmblem({ reduce }: { reduce: boolean | null }) {
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, scale: 0.82 }}
      animate={
        reduce
          ? { opacity: 1, scale: 1 }
          : {
              opacity: 1,
              scale: 1,
              y: [0, -12, 0],
            }
      }
      transition={
        reduce
          ? { duration: 0.9, ease: EASE }
          : {
              y: { duration: 7.5, repeat: Infinity, ease: 'easeInOut' },
              opacity: { duration: 1.1, ease: EASE },
              scale: { duration: 1.1, ease: EASE },
            }
      }
      className="relative mx-auto h-[150px] w-[150px]"
    >
      {/* the halo — two slow-breathing glows behind the emblem */}
      <motion.span
        aria-hidden
        className="absolute left-1/2 top-1/2 h-[118px] w-[118px] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          background:
            'radial-gradient(circle, color-mix(in oklab, var(--mk-accent) 30%, transparent) 0%, transparent 70%)',
          filter: 'blur(10px)',
        }}
        animate={reduce ? undefined : { scale: [1, 1.16, 1], opacity: [0.65, 1, 0.65] }}
        transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.span
        aria-hidden
        className="absolute left-1/2 top-1/2 h-[168px] w-[168px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
        style={{ borderColor: 'color-mix(in oklab, var(--mk-accent) 26%, transparent)' }}
        animate={reduce ? undefined : { rotate: 360 }}
        transition={{ duration: 46, repeat: Infinity, ease: 'linear' }}
      >
        <span
          className="absolute left-1/2 top-0 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background: 'var(--mk-accent)',
            boxShadow: '0 0 10px var(--mk-accent)',
          }}
        />
      </motion.span>
      <motion.span
        aria-hidden
        className="absolute left-1/2 top-1/2 h-[122px] w-[122px] -translate-x-1/2 -translate-y-1/2 rounded-full border"
        style={{ borderColor: 'color-mix(in oklab, #a78bfa 22%, transparent)' }}
        animate={reduce ? undefined : { rotate: -360 }}
        transition={{ duration: 34, repeat: Infinity, ease: 'linear' }}
      >
        <span
          className="absolute left-1/2 top-0 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ background: '#a78bfa', boxShadow: '0 0 8px #a78bfa' }}
        />
      </motion.span>
      <div className="relative flex h-full w-full items-center justify-center">
        <MakosMark size={126} />
      </div>
    </motion.div>
  );
}

export function LandingPage() {
  const reduce = useReducedMotion();
  const [heroIn, setHeroIn] = React.useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setHeroIn(true), reduce ? 0 : 120);
    return () => clearTimeout(t);
  }, [reduce]);

  return (
    <div className="min-h-screen bg-[var(--mk-void)] text-[var(--mk-ink)]">
      {/* ── nav ─────────────────────────────────────────────── */}
      <header className="sticky top-0 z-50 border-b border-[var(--mk-line)] bg-[var(--mk-void)]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-5">
          <Link href="/" className="flex items-center gap-2.5" aria-label="MAKOS — home">
            <MakosMark size={20} />
            <span className="text-[12.5px] font-semibold tracking-[0.26em]">MAKOS</span>
          </Link>
          <span className="hidden rounded-full border border-[var(--mk-line)] px-2 py-0.5 font-mono text-[10px] text-[var(--mk-ink-soft)] sm:inline">
            v0.18 · Multi-Agent Knowledge Operating System
          </span>
          <div className="ml-auto flex items-center gap-2.5">
            <a
              href="#architecture"
              className="hidden text-[12.5px] text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)] md:block"
            >
              Architecture
            </a>
            <a
              href="#governance"
              className="hidden text-[12.5px] text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)] md:block"
            >
              Governance
            </a>
            <Link
              href="/gateway"
              className="mk-accent-btn flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[12.5px] font-medium transition-all hover:-translate-y-px hover:shadow-[0_0_18px_-5px_var(--mk-accent)]"
            >
              Open the Console
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* ── hero ────────────────────────────────────────────── */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(52% 44% at 24% 0%, color-mix(in oklab, var(--mk-accent) 17%, transparent), transparent 70%), radial-gradient(40% 34% at 86% 12%, color-mix(in oklab, #a78bfa 13%, transparent), transparent 72%)',
          }}
        />
        <div className="makos-grid absolute inset-0 opacity-40" aria-hidden />
        <div className="relative mx-auto max-w-6xl px-5 pb-20 pt-16 sm:pt-20">
          {/* the emblem — animated, floating, alive */}
          <div className="mx-auto max-w-3xl text-center">
            <FloatingEmblem reduce={reduce} />
          </div>

          <motion.div
            initial={reduce ? false : { opacity: 0, y: 26 }}
            animate={heroIn ? { opacity: 1, y: 0 } : undefined}
            transition={{ duration: 0.8, ease: EASE }}
            className="mx-auto mt-9 max-w-3xl text-center"
          >
            {/* the name — wordmark and its full meaning */}
            <h2 className="makos-gradient-text text-balance text-5xl font-semibold leading-none tracking-[0.34em] sm:text-[68px]" style={{ textIndent: '0.34em' }}>
              MAKOS
            </h2>
            <p className="mt-4 text-[12px] font-semibold uppercase leading-relaxed tracking-[0.3em] text-[var(--mk-ink-soft)] sm:text-[13.5px] sm:tracking-[0.34em]" style={{ textIndent: '0.34em' }}>
              Multi&nbsp;Agent&nbsp;Knowledge&nbsp;Operating&nbsp;System
            </p>

            <div className="mt-7 flex justify-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--mk-line)] bg-[var(--mk-raised)] px-3.5 py-1.5 text-[11.5px] text-[var(--mk-ink-soft)]">
                <span className="mk-live-dot" aria-hidden />
                The world’s first agent operating system built on its own knowledge base
              </div>
            </div>

            <h1 className="mt-6 text-balance text-3xl font-semibold leading-[1.12] tracking-tight sm:text-[44px]">
              The operating system for{' '}
              <span className="makos-gradient-text">the AI workforce</span> — and the humans who direct it.
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-pretty text-[15.5px] leading-relaxed text-[var(--mk-ink-soft)] sm:text-[16.5px]">
              Every previous operating system allocated computing resources for a human at a screen.
              MAKOS allocates <strong className="font-semibold text-[var(--mk-ink)]">work</strong> — questions,
              missions, documents, pipelines — across a mesh of AI agents, with humans directing, reviewing
              and deciding. The machine it operates is the workforce itself. The operator is your business.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/gateway"
                className="mk-accent-btn flex h-11 items-center gap-2 rounded-xl px-6 text-[14px] font-medium transition-all hover:-translate-y-0.5 hover:shadow-[0_0_26px_-6px_var(--mk-accent)]"
              >
                Open the Console
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#architecture"
                className="flex h-11 items-center gap-2 rounded-xl border border-[var(--mk-line)] bg-[var(--mk-raised)] px-6 text-[14px] font-medium text-[var(--mk-ink)] transition-colors hover:border-[color-mix(in_oklab,var(--mk-accent)_45%,var(--mk-line))]"
              >
                <BrainCircuit className="h-4 w-4 text-[var(--mk-accent)]" />
                Read the architecture
              </a>
            </div>
          </motion.div>

          {/* quiet numbers */}
          <motion.div
            initial={reduce ? false : { opacity: 0, y: 26 }}
            animate={heroIn ? { opacity: 1, y: 0 } : undefined}
            transition={{ duration: 0.8, delay: 0.18, ease: EASE }}
            className="mx-auto mt-16 grid max-w-4xl grid-cols-2 gap-3 sm:grid-cols-4"
          >
            {[
              ['8', 'workspaces, one console'],
              ['6', 'kernel planes under the deck'],
              ['24+', 'data providers supported'],
              ['3', 'tiers of access — one system'],
            ].map(([n, label]) => (
              <div key={label} className="mk-surface rounded-xl p-4 text-center">
                <div className="makos-gradient-text text-2xl font-semibold tabular-nums">{n}</div>
                <div className="mt-1 text-[12px] leading-snug text-[var(--mk-ink-soft)]">{label}</div>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {/* ── the problem ─────────────────────────────────────── */}
      <section className="border-t border-[var(--mk-line)]">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <Reveal>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--mk-accent)]">
              The problem we solve
            </p>
            <h2 className="mt-3 max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[38px]">
              Companies don’t lack AI. They lack a system.
            </h2>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--mk-ink-soft)]">
              What a business buys is not a chat app with extra tabs. It buys an operating system: one
              place where its teams ask, delegate, verify and govern — while the AI workforce runs
              underneath.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {PROBLEMS.map((p, i) => (
              <Reveal key={p.title} delay={0.08 * i}>
                <div className="mk-surface mk-surface-hover h-full rounded-2xl p-6">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[color-mix(in_oklab,var(--mk-accent)_35%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_12%,transparent)]">
                    <p.icon className="h-4.5 w-4.5 text-[var(--mk-accent)]" />
                  </div>
                  <h3 className="mt-4 text-[15.5px] font-semibold">{p.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--mk-ink-soft)]">{p.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── the OS mapping ─────────────────────────────────── */}
      <section className="border-t border-[var(--mk-line)] bg-[var(--mk-sunken)]">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <Reveal>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--mk-accent)]">
              What MAKOS is
            </p>
            <h2 className="mt-3 max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[38px]">
              An operating system, exactly mapped.
            </h2>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--mk-ink-soft)]">
              The mapping is exact. Where a computer OS had processes and files, MAKOS has agents and a
              knowledge base. If your team has used a computer, they already know how to use MAKOS.
            </p>
          </Reveal>
          <Reveal delay={0.1} className="mt-10">
            <div className="mk-surface overflow-hidden rounded-2xl">
              <div className="grid grid-cols-[1.1fr_1.6fr_1fr] gap-2 border-b border-[var(--mk-line)] px-5 py-3 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[var(--mk-ink-soft)]">
                <div>Computer OS</div>
                <div>MAKOS equivalent</div>
                <div className="hidden sm:block">Surface</div>
              </div>
              {OS_MAP.map(([os, mk, surface], i) => (
                <motion.div
                  key={os}
                  initial={reduce ? false : { opacity: 0, x: -14 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.45, delay: 0.05 * i, ease: EASE }}
                  className="grid grid-cols-[1.1fr_1.6fr_1fr] items-baseline gap-2 border-b border-[var(--mk-line)]/60 px-5 py-3.5 last:border-0 transition-colors hover:bg-[var(--mk-input-soft)]/60"
                >
                  <div className="text-[12.5px] text-[var(--mk-ink-soft)]">{os}</div>
                  <div className="text-[13.5px] font-medium">{mk}</div>
                  <div className="hidden text-[12px] text-[var(--mk-accent)] sm:block">{surface}</div>
                </motion.div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── the kernel ──────────────────────────────────────── */}
      <section id="architecture" className="scroll-mt-16 border-t border-[var(--mk-line)]">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <Reveal>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--mk-accent)]">
              The kernel
            </p>
            <h2 className="mt-3 max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[38px]">
              Humans direct. Agents operate. Everything is grounded.
            </h2>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--mk-ink-soft)]">
              Under the deck, six planes do the work; the Decision &amp; Reasoning Core (MDRC) — running the
              KEV decision model — governs how decisions are formed, verified and logged; Super RAG and
              MCTX extensions keep every answer grounded in the company’s own knowledge. The knowledge base
              is the root filesystem: the OS runs on top of it, and every outcome is auditable inside it.
            </p>
          </Reveal>

          <Reveal delay={0.12} className="mt-12">
            <div className="mk-surface rounded-2xl p-5 sm:p-8">
              {/* The Deck */}
              <motion.div
                initial={reduce ? false : { opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.55, ease: EASE }}
                className="mx-auto max-w-2xl rounded-xl border border-[color-mix(in_oklab,var(--mk-accent)_40%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_8%,transparent)] px-5 py-4 text-center"
              >
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.22em] text-[var(--mk-accent)]">
                  The Deck — the human surface
                </div>
                <div className="mt-1 text-[13px] text-[var(--mk-ink-soft)]">
                  Command Center · Missions · Agents · Knowledge · Data · System
                </div>
              </motion.div>

              <div className="mx-auto h-8 w-px bg-gradient-to-b from-[var(--mk-accent)] to-transparent" aria-hidden />

              {/* HUMAIN + MDRC */}
              <div className="grid gap-4 md:grid-cols-2">
                <motion.div
                  initial={reduce ? false : { opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.55, delay: 0.08, ease: EASE }}
                  className="mk-surface rounded-xl p-5 text-center"
                >
                  <MessageSquareText className="mx-auto h-5 w-5 text-[var(--mk-accent)]" />
                  <div className="mt-2 text-[14px] font-semibold">HUMAIN — the shell</div>
                  <div className="mt-1 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                    One master agent that routes each question across the planes, shows a live plan while
                    it works, and returns the answer with citations and artifacts.
                  </div>
                </motion.div>
                <motion.div
                  initial={reduce ? false : { opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.55, delay: 0.16, ease: EASE }}
                  className="mk-surface rounded-xl p-5 text-center"
                >
                  <BrainCircuit className="mx-auto h-5 w-5 text-[#a78bfa]" />
                  <div className="mt-2 text-[14px] font-semibold">MDRC — the Decision &amp; Reasoning Core</div>
                  <div className="mt-1 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                    The KEV decision model as the base architecture of operations: facts, rules, verified
                    decisions and a decision log — how MAKOS thinks, not just answers.
                  </div>
                </motion.div>
              </div>

              <div className="mx-auto my-2 h-8 w-px bg-gradient-to-b from-[var(--mk-line)] to-transparent" aria-hidden />

              {/* the six planes */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {PLANES.map((p, i) => (
                  <motion.div
                    key={p.id}
                    initial={reduce ? false : { opacity: 0, y: 18 }}
                    whileInView={{ opacity: 1, y: 0 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.5, delay: 0.06 * i, ease: EASE }}
                    className="rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)] p-3.5 text-center"
                  >
                    <div className="text-[11px] font-semibold tracking-[0.14em] text-[var(--mk-ink)]">{p.label}</div>
                    <div className="mt-1 text-[10.5px] leading-snug text-[var(--mk-ink-soft)]">{p.sub}</div>
                  </motion.div>
                ))}
              </div>

              <div className="mx-auto my-2 h-8 w-px bg-gradient-to-b from-[var(--mk-line)] to-transparent" aria-hidden />

              {/* the substrate */}
              <motion.div
                initial={reduce ? false : { opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.55, delay: 0.2, ease: EASE }}
                className="relative mx-auto max-w-3xl overflow-hidden rounded-xl border border-[var(--mk-line)] px-5 py-4 text-center"
                style={{
                  background:
                    'linear-gradient(180deg, color-mix(in oklab, var(--mk-accent) 10%, var(--mk-raised)), var(--mk-raised))',
                }}
              >
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.22em] text-[var(--mk-accent)]">
                  The Knowledge Base — the substrate
                </div>
                <div className="mt-1 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                  documents · chunks · memory · audit trail · Super RAG fusion · MCTX context extensions —
                  every answer is grounded in it, every outcome is stored in it
                </div>
              </motion.div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ── governance ──────────────────────────────────────── */}
      <section id="governance" className="scroll-mt-16 border-t border-[var(--mk-line)] bg-[var(--mk-sunken)]">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <Reveal>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--mk-accent)]">
              Governed by design
            </p>
            <h2 className="mt-3 max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[38px]">
              Trust is engineered, not promised.
            </h2>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--mk-ink-soft)]">
              MAKOS is delivered to organizations, not individuals. Access control, communication and
              abstraction are first-class planes of the system — the reason a CIO can sign off on it.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {GOVERNANCE.map((g, i) => (
              <Reveal key={g.title} delay={0.07 * i}>
                <div className="mk-surface mk-surface-hover h-full rounded-2xl p-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[color-mix(in_oklab,var(--mk-accent)_35%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_12%,transparent)]">
                      <g.icon className="h-4.5 w-4.5 text-[var(--mk-accent)]" />
                    </div>
                    <h3 className="text-[15.5px] font-semibold">{g.title}</h3>
                  </div>
                  <p className="mt-3 text-[13.5px] leading-relaxed text-[var(--mk-ink-soft)]">{g.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── the unification — capability pillars ────────────── */}
      <section className="border-t border-[var(--mk-line)]">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <Reveal>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[var(--mk-accent)]">
              One system, fully unified
            </p>
            <h2 className="mt-3 max-w-2xl text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[38px]">
              Every capability, native and unified.
            </h2>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[var(--mk-ink-soft)]">
              These are not separate products stitched together with tabs. Data, knowledge, agents and
              automation share one database, one runtime and one kernel event bus — analyses flow into
              knowledge, knowledge enriches live answers, results become automations. Z.ai GLM is the
              primary AI support through the model gateway; local models run privately alongside it.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 md:grid-cols-2">
            {CAPABILITIES.map((c, i) => (
              <Reveal key={c.title} delay={0.07 * i}>
                <div className="mk-surface mk-surface-hover flex h-full gap-4 rounded-2xl p-6">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--mk-line)] bg-[var(--mk-input-soft)]">
                    <c.icon className="h-5 w-5 text-[var(--mk-accent)]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold">{c.title}</div>
                    <div className="mt-1.5 text-[13px] leading-relaxed text-[var(--mk-ink-soft)]">{c.body}</div>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── final CTA ───────────────────────────────────────── */}
      <section className="relative overflow-hidden border-t border-[var(--mk-line)]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(60% 60% at 50% 110%, color-mix(in oklab, var(--mk-accent) 16%, transparent), transparent 72%)',
          }}
        />
        <div className="relative mx-auto max-w-4xl px-5 py-24 text-center">
          <Reveal>
            <Sparkles className="mx-auto h-6 w-6 text-[var(--mk-accent)]" />
            <h2 className="mt-5 text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[40px]">
              The console is waiting.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-[var(--mk-ink-soft)]">
              Walk in as the Main Admin, a Department Admin, or an employee — and feel exactly what each
              role sees. Or provision your own company and connect your data.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/gateway"
                className="mk-accent-btn flex h-11 items-center gap-2 rounded-xl px-7 text-[14.5px] font-medium transition-all hover:-translate-y-0.5 hover:shadow-[0_0_26px_-6px_var(--mk-accent)]"
              >
                Enter the gateway
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <p className="mt-6 text-[12px] text-[var(--mk-ink-soft)]">
              Local-first · your data stays in your deployment · Z.ai GLM as the primary AI support
            </p>
          </Reveal>
        </div>
      </section>

      {/* ── footer ──────────────────────────────────────────── */}
      <footer className="border-t border-[var(--mk-line)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 text-[12px] text-[var(--mk-ink-soft)]">
          <div className="flex items-center gap-2">
            <MakosMark size={14} />
            <span className="font-semibold tracking-[0.2em] text-[var(--mk-ink)]">MAKOS</span>
          </div>
          <span>Multi-Agent Knowledge Operating System</span>
          <span className="font-mono">v0.18</span>
          <span className="ml-auto inline-flex items-center gap-1.5">
            <BookOpenText className="h-3.5 w-3.5" />
            Every answer grounded. Every action auditable.
          </span>
        </div>
      </footer>
    </div>
  );
}
