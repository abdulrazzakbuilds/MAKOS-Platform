'use client';

/**
 * gateway-choice.tsx - the door into the console (v0.17).
 *
 * Two ways in, both real:
 *   1. Provision your own company - the full setup wizard (license,
 *      company, departments, people, providers, access, communication).
 *   2. Enter the demo company - MARZ Enterprises, pre-provisioned with
 *      real BPI 2019 procurement data and real personas; the operator
 *      walks the system as Main Admin, Department Admin and Employee.
 *
 * The gateway writes the mode to storage so /os knows how to greet the
 * operator: the demo opens the persona gate; a fresh setup never does.
 */

import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  KeyRound,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { MakosMark } from '../MakosLogo';

const EASE = [0.22, 1, 0.36, 1] as const;

const SETUP_STEPS = [
  'License & deployment',
  'Company identity',
  'Departments',
  'People & roles',
  'Data providers',
  'Access & abstraction',
  'Communication',
  'Launch',
];

const SETUP_POINTS: Array<{ icon: React.ComponentType<{ className?: string }>; text: string }> = [
  { icon: KeyRound, text: 'Licensing and a local-first deployment identity' },
  { icon: Users, text: 'The hierarchy, exactly as it runs: one Main Admin who sees and controls every administrator, Department Admins for each department, then employees with their details' },
  { icon: Database, text: 'Connect internal data and 24+ external providers - PostgreSQL, MySQL, MariaDB, MongoDB, Redis, DuckDB, SQLite live; Django, REST, Kafka, S3, ClickHouse, Snowflake, vector stores through connector packs' },
  { icon: ShieldCheck, text: 'Access control, communication and abstraction configured before anyone logs in - each operator will see only what their role needs' },
];

const DEMO_POINTS: Array<{ icon: React.ComponentType<{ className?: string }>; text: string }> = [
  { icon: Users, text: 'A working company on real BPI 2019 procurement data - vendors, purchase orders, events, approvals - carried by its own people' },
  { icon: ShieldCheck, text: 'Feel each role: the Main Admin (Layla), a Department Admin (Omar), an employee working the procurement day (Priya), a Finance Approver (Daniel) - and a suspended account (Rana)' },
  { icon: Database, text: 'The full governance plane live: the policy engine, cross-department exchange with masked fields, and the role-based abstraction that hides every surface a role does not need' },
  { icon: Sparkles, text: 'You run the company yourself - the guided working demo takes a flagged purchase from cold start to verified action, through the employees doing the work' },
];

export function GatewayChoice() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [entering, setEntering] = React.useState<'setup' | 'demo' | null>(null);

  const goSetup = () => {
    setEntering('setup');
    try {
      localStorage.setItem('makos.demoMode', '0');
      localStorage.removeItem('makos.gateDone');
    } catch {
      /* private mode */
    }
    setTimeout(() => router.push('/setup'), 260);
  };

  const goDemo = () => {
    setEntering('demo');
    try {
      localStorage.setItem('makos.demoMode', '1');
      localStorage.removeItem('makos.gateDone');
      localStorage.removeItem('makos.orgActing');
      localStorage.removeItem('makos.orgPersona');
    } catch {
      /* private mode */
    }
    setTimeout(() => router.push('/os'), 260);
  };

  const enterMotion = (kind: 'setup' | 'demo') => ({
    initial: false,
    animate:
      entering === kind
        ? { scale: 1.03, opacity: 0.6 }
        : entering === null
          ? { scale: 1, opacity: 1 }
          : { scale: 0.985, opacity: 0.35 },
    transition: { duration: 0.45, ease: EASE },
  });

  return (
    <div className="relative min-h-screen overflow-hidden bg-[var(--mk-void)] text-[var(--mk-ink)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(46% 40% at 18% 0%, color-mix(in oklab, var(--mk-accent) 14%, transparent), transparent 70%), radial-gradient(42% 38% at 88% 20%, color-mix(in oklab, #a78bfa 11%, transparent), transparent 72%)',
        }}
      />
      <div className="makos-grid absolute inset-0 opacity-30" aria-hidden />

      <div className="relative mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-10">
        {/* top line */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <MakosMark size={19} />
            <span className="text-[12px] font-semibold tracking-[0.26em]">MAKOS</span>
          </div>
          <Link
            href="/"
            className="flex items-center gap-1.5 text-[12.5px] text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to the site
          </Link>
        </div>

        {/* heading */}
        <motion.div
          initial={reduce ? false : { opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: EASE }}
          className="mx-auto mt-14 max-w-2xl text-center"
        >
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--mk-line)] bg-[var(--mk-raised)] px-3 py-1 text-[11.5px] text-[var(--mk-ink-soft)]">
            <span className="mk-live-dot" aria-hidden />
            The gateway - two ways into the console
          </div>
          <h1 className="text-balance text-3xl font-semibold leading-[1.14] tracking-tight sm:text-[40px]">
            How would you like to enter MAKOS?
          </h1>
          <p className="mt-4 text-pretty text-[14.5px] leading-relaxed text-[var(--mk-ink-soft)]">
            Provision your own organization on a clean deployment - or walk a fully provisioned demo
            company and feel the system from every seat in the house.
          </p>
        </motion.div>

        {/* the two doors */}
        <div className="mx-auto mt-12 grid w-full max-w-5xl gap-5 md:grid-cols-2">
          {/* ── 1 · Fresh setup ─────────────────────────────── */}
          <motion.button
            type="button"
            onClick={goSetup}
            {...enterMotion('setup')}
            initial={reduce ? false : { opacity: 0, y: 26 }}
            className="mk-surface mk-surface-hover group relative flex flex-col rounded-2xl p-7 text-left"
            style={{ minHeight: 460 }}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
              style={{ background: 'linear-gradient(90deg, transparent, var(--mk-accent), transparent)' }}
            />
            <div className="flex items-center gap-3">
              <div
                className="flex h-11 w-11 items-center justify-center rounded-xl border"
                style={{
                  borderColor: 'color-mix(in oklab, var(--mk-accent) 40%, transparent)',
                  background: 'color-mix(in oklab, var(--mk-accent) 13%, transparent)',
                }}
              >
                <Building2 className="h-5 w-5 text-[var(--mk-accent)]" />
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-[var(--mk-accent)]">
                  Option 1 - for your company
                </div>
                <div className="text-[19px] font-semibold leading-tight">Clean, fresh setup</div>
              </div>
            </div>

            <p className="mt-4 text-[13.5px] leading-relaxed text-[var(--mk-ink-soft)]">
              Provision MAKOS for a real organization, end to end: licensing, the company, departments,
              every person and role - then the data and the rules. Eight guided steps; a client watches
              their company take shape inside the system.
            </p>

            {/* step rail preview */}
            <div className="mt-5 flex flex-wrap gap-1.5">
              {SETUP_STEPS.map((s, i) => (
                <span
                  key={s}
                  className="rounded-md border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-2 py-1 text-[10.5px] text-[var(--mk-ink-soft)]"
                >
                  <span className="font-mono text-[var(--mk-accent)]">{i + 1}</span> {s}
                </span>
              ))}
            </div>

            <ul className="mt-5 space-y-2.5">
              {SETUP_POINTS.map((p) => (
                <li key={p.text.slice(0, 24)} className="flex gap-2.5 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                  <p.icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--mk-accent)]" />
                  <span>{p.text}</span>
                </li>
              ))}
            </ul>

            <div className="mt-auto pt-6">
              <span className="mk-accent-btn inline-flex h-10 items-center gap-2 rounded-xl px-5 text-[13.5px] font-medium transition-all group-hover:-translate-y-px">
                Start the setup
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </motion.button>

          {/* ── 2 · The demo ────────────────────────────────── */}
          <motion.button
            type="button"
            onClick={goDemo}
            {...enterMotion('demo')}
            initial={reduce ? false : { opacity: 0, y: 26 }}
            transition={{ duration: 0.7, delay: 0.1, ease: EASE }}
            className="mk-surface mk-surface-hover group relative flex flex-col rounded-2xl p-7 text-left"
            style={{ minHeight: 460 }}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
              style={{ background: 'linear-gradient(90deg, transparent, #a78bfa, transparent)' }}
            />
            <div className="flex items-center gap-3">
              <div
                className="flex h-11 w-11 items-center justify-center rounded-xl border"
                style={{ borderColor: 'color-mix(in oklab, #a78bfa 45%, transparent)', background: 'color-mix(in oklab, #a78bfa 14%, transparent)' }}
              >
                <PlayCircle className="h-5 w-5 text-[#a78bfa]" />
              </div>
              <div>
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-[#a78bfa]">
                  Option 2 - for the walkthrough
                </div>
                <div className="text-[19px] font-semibold leading-tight">Enter the demo company</div>
              </div>
            </div>

            <p className="mt-4 text-[13.5px] leading-relaxed text-[var(--mk-ink-soft)]">
              MARZ Enterprises - a fully provisioned organization on real BPI 2019 data. The operator picks a seat and the system opens exactly as that person
              would see it. No two seats see the same MAKOS.
            </p>

            {/* persona strip */}
            <div className="mt-5 grid grid-cols-2 gap-1.5">
              {[
                ['Layla Rahal', 'Main Admin'],
                ['Omar Haddad', 'Dept Admin · Procurement'],
                ['Priya Nair', 'Employee · Procurement'],
                ['Daniel Okafor', 'Finance Approver'],
              ].map(([name, role]) => (
                <div
                  key={name}
                  className="rounded-lg border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-2.5 py-2"
                >
                  <div className="text-[12px] font-medium">{name}</div>
                  <div className="text-[10.5px] text-[var(--mk-ink-soft)]">{role}</div>
                </div>
              ))}
            </div>

            <ul className="mt-5 space-y-2.5">
              {DEMO_POINTS.map((p) => (
                <li key={p.text.slice(0, 24)} className="flex gap-2.5 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                  <p.icon className="mt-0.5 h-4 w-4 shrink-0 text-[#a78bfa]" />
                  <span>{p.text}</span>
                </li>
              ))}
            </ul>

            <div className="mt-auto pt-6">
              <span
                className="inline-flex h-10 items-center gap-2 rounded-xl border px-5 text-[13.5px] font-medium transition-all group-hover:-translate-y-px"
                style={{
                  borderColor: 'color-mix(in oklab, #a78bfa 45%, transparent)',
                  background: 'color-mix(in oklab, #a78bfa 12%, transparent)',
                }}
              >
                Choose a persona &amp; enter
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </motion.button>
        </div>

        {/* bottom line */}
        <motion.div
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4, duration: 0.8 }}
          className="mx-auto mt-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-6 gap-y-1.5 pt-14 text-center text-[11.5px] text-[var(--mk-ink-soft)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--mk-accent)]" />
            Local-first - the data stays in the deployment
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--mk-accent)]" />
            Z.ai GLM as the primary AI support, local models welcome
          </span>
          <span className="font-mono">MAKOS v0.17</span>
        </motion.div>
      </div>
    </div>
  );
}
