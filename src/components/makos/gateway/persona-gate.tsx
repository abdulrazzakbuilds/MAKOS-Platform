'use client';

/**
 * persona-gate.tsx — the demo front door (v0.17).
 *
 * When the operator enters through the gateway as the demo company,
 * the console opens behind this gate: MARZ Enterprises, the real
 * personas, and the choice of seat. The choice is the abstraction
 * story told in one screen — every card states exactly what that
 * person will see of the system, because that is what the system
 * will actually show (role-scope.ts, the OS-wide matrix).
 */

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ArrowLeft, Building2, Loader2, LogIn, ShieldAlert, UserRound } from 'lucide-react';
import { makos } from '@/lib/makos-client';
import type { OrgCompanyState, OrgEmployeeRow } from '@/lib/makos-client';
import { useOsStore } from '../os/os-store';
import { tierForPersona, ROLE_SURFACE_MATRIX, TIER_META, type RoleTier, type PersonaInfo } from '../os/role-scope';
import { APP_BY_ID } from '../os/app-registry';

const EASE = [0.22, 1, 0.36, 1] as const;

const TIER_ORDER: RoleTier[] = ['admin', 'dept', 'employee', 'agent', 'suspended'];

const TIER_ACCENT: Record<RoleTier, string> = {
  owner: '#5eead4',
  admin: '#5eead4',
  dept: '#38bdf8',
  leader: '#38bdf8',
  employee: '#a78bfa',
  agent: '#f59e0b',
  suspended: '#f43f5e',
};

/** The personas worth fronting on the gate (the curated demo seats).
 *  v0.19 — one company, one people list: the employee seat is Priya Nair,
 *  the procurement analyst whose working day carries the demo workload. */
const GATE_ORDER = [
  'admin@marz.makos', // Layla Rahal — Main Admin
  'sami.ops@marz.makos', // Sami Baraka — System Admin
  'omar.haddad@marz.makos', // Omar Haddad — Department Admin (Procurement)
  'priya.nair@marz.makos', // Priya Nair — Employee (Procurement Analyst)
  'daniel.okafor@marz.makos', // Daniel Okafor — Finance Approver
  'rana.sabbagh@marz.makos', // Rana Sabbagh — Suspended
] as const;

function toPersona(e: OrgEmployeeRow): PersonaInfo {
  return {
    id: e.id,
    fullName: e.fullName,
    title: e.title,
    roleKey: e.roleKey,
    email: e.email,
    departmentName: e.department?.name ?? null,
    status: e.status,
  };
}

export function PersonaGate({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const reduce = useReducedMotion();
  const [company, setCompany] = React.useState<OrgCompanyState | null>(null);
  const [employees, setEmployees] = React.useState<OrgEmployeeRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [picking, setPicking] = React.useState<string | null>(null);
  const setOrgActingId = useOsStore((s) => s.setOrgActingId);
  const setOrgPersona = useOsStore((s) => s.setOrgPersona);
  const setGateDone = useOsStore((s) => s.setGateDone);
  const goHome = useOsStore((s) => s.goHome);

  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [co, em] = await Promise.all([makos.orgCompany(), makos.orgEmployees()]);
        if (alive) {
          setCompany(co);
          setEmployees(em);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const enter = (e: OrgEmployeeRow) => {
    const id = e.id;
    setPicking(id);
    setOrgActingId(id);
    setOrgPersona(toPersona(e));
    setGateDone(true);
    goHome();
    setTimeout(onDone, 340);
  };

  const gateList: OrgEmployeeRow[] = React.useMemo(() => {
    if (!employees) return [];
    const byEmail = new Map(employees.map((e) => [e.email, e]));
    const picked: OrgEmployeeRow[] = [];
    for (const email of GATE_ORDER) {
      const e = byEmail.get(email);
      if (e) picked.push(e);
    }
    // Any persona not in the curated list (e.g. a fresh setup's people) — one per tier.
    const seenTiers = new Set(picked.map((e) => tierForPersona(toPersona(e))));
    for (const tier of TIER_ORDER) {
      if (seenTiers.has(tier)) continue;
      const extra = employees.find((e) => tierForPersona(toPersona(e)) === tier);
      if (extra) picked.push(extra);
    }
    return picked;
  }, [employees]);

  return (
    <AnimatePresence>
      <motion.div
        key="gate"
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: picking ? 0.5 : 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.4, ease: EASE }}
        className="fixed inset-0 z-[90] overflow-y-auto bg-[var(--mk-void)]/97 backdrop-blur-md"
        role="dialog"
        aria-modal="true"
        aria-label="Choose a persona to enter the demo"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(50% 36% at 50% -4%, color-mix(in oklab, var(--mk-accent) 15%, transparent), transparent 70%)',
          }}
        />
        <div className="relative mx-auto flex min-h-full max-w-5xl flex-col px-5 py-10">
          {/* header */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => router.push('/gateway')}
              className="flex items-center gap-1.5 text-[12.5px] text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to the gateway
            </button>
            <span className="rounded-full border border-[var(--mk-line)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--mk-ink-soft)]">
              demo mode
            </span>
          </div>

          <div className="mx-auto mt-10 max-w-2xl text-center">
            <motion.div
              initial={reduce ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE }}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[color-mix(in_oklab,var(--mk-accent)_40%,transparent)] bg-[color-mix(in_oklab,var(--mk-accent)_12%,transparent)]">
                <Building2 className="h-6 w-6 text-[var(--mk-accent)]" />
              </div>
              <h1 className="mt-5 text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-[36px]">
                {company ? company.company.name : 'The demo company'}
              </h1>
              <p className="mx-auto mt-3 max-w-xl text-pretty text-[14px] leading-relaxed text-[var(--mk-ink-soft)]">
                One MAKOS deployment — many different systems, because the system each person sees
                depends on the seat they hold. Pick a persona; the console opens exactly as that
                person would see it. Switch seats anytime from the bar.
              </p>
            </motion.div>
          </div>

          {/* states */}
          {error ? (
            <div className="mx-auto mt-12 max-w-md rounded-xl border border-rose-400/30 bg-rose-400/10 p-5 text-center text-[13px] text-rose-400">
              The company could not be reached: {error}
            </div>
          ) : !employees ? (
            <div className="mt-16 flex items-center justify-center gap-2 text-[13px] text-[var(--mk-ink-soft)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Provisioning the demo company…
            </div>
          ) : (
            <div className="mx-auto mt-10 grid w-full gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {gateList.map((e, i) => {
                const p = toPersona(e);
                const tier = tierForPersona(p);
                const meta = TIER_META[tier];
                const accent = TIER_ACCENT[tier];
                const surfaces = ROLE_SURFACE_MATRIX[tier];
                return (
                  <motion.button
                    key={e.id}
                    type="button"
                    onClick={() => enter(e)}
                    initial={reduce ? false : { opacity: 0, y: 22 }}
                    animate={{ opacity: picking && picking !== e.id ? 0.4 : 1, y: 0, scale: picking === e.id ? 0.97 : 1 }}
                    transition={{ duration: 0.5, delay: 0.06 * i, ease: EASE }}
                    className="mk-surface mk-surface-hover group relative flex flex-col rounded-2xl p-5 text-left"
                    style={{ borderColor: picking === e.id ? accent : undefined }}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold"
                        style={{
                          borderColor: `color-mix(in oklab, ${accent} 45%, transparent)`,
                          background: `color-mix(in oklab, ${accent} 13%, transparent)`,
                          color: accent,
                        }}
                      >
                        {p.fullName
                          .split(' ')
                          .map((w) => w[0])
                          .slice(0, 2)
                          .join('')}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[14.5px] font-semibold">{p.fullName}</div>
                        <div className="truncate text-[12px] text-[var(--mk-ink-soft)]">{p.title}</div>
                      </div>
                    </div>

                    <div
                      className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
                      style={{ background: `color-mix(in oklab, ${accent} 15%, transparent)`, color: accent }}
                    >
                      {tier === 'suspended' ? <ShieldAlert className="h-3 w-3" /> : <UserRound className="h-3 w-3" />}
                      {meta.label}
                      {p.departmentName ? ` · ${p.departmentName}` : ''}
                    </div>

                    <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">{meta.authority}</p>

                    <div className="mt-3 flex flex-wrap gap-1">
                      {surfaces.slice(0, 6).map((id) => (
                        <span
                          key={id}
                          className="rounded-md border border-[var(--mk-line)] bg-[var(--mk-input-soft)] px-1.5 py-0.5 text-[10px] text-[var(--mk-ink-soft)]"
                        >
                          {APP_BY_ID[id].name}
                        </span>
                      ))}
                      {surfaces.length > 6 && (
                        <span className="rounded-md px-1.5 py-0.5 text-[10px] text-[var(--mk-ink-soft)]">
                          +{surfaces.length - 6}
                        </span>
                      )}
                    </div>

                    <div className="mt-auto pt-4">
                      <span
                        className="inline-flex items-center gap-1.5 text-[12px] font-medium opacity-80 transition-opacity group-hover:opacity-100"
                        style={{ color: accent }}
                      >
                        {picking === e.id ? 'Entering…' : 'Enter as this person'}
                        <LogIn className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </motion.button>
                );
              })}

              {/* every entry is a seat — the abstraction story starts here */}
            </div>
          )}

          <div className="mx-auto mt-auto pt-12 text-center text-[11.5px] text-[var(--mk-ink-soft)]">
            Access control is enforced by the policy engine, not by hiding buttons — the surface you see
            is the first wall, the server is the second.
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
