'use client';

/**
 * ActingSwitcher.tsx — the demo harness in the bar (v0.17).
 *
 * In demo mode the operator needs to feel each role: this chip shows
 * who is acting and switches the seat live. It is an operator control,
 * not a product feature — in a real deployment the seat comes from the
 * login, so the chip renders only in demo mode.
 */

import * as React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, DoorOpen, Loader2, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { makos } from '@/lib/makos-client';
import type { OrgEmployeeRow } from '@/lib/makos-client';
import { useOsStore } from '../os/os-store';
import { tierForPersona, TIER_META, type PersonaInfo, type RoleTier } from '../os/role-scope';

const TIER_ACCENT: Record<RoleTier, string> = {
  owner: '#5eead4',
  admin: '#5eead4',
  dept: '#38bdf8',
  leader: '#38bdf8',
  employee: '#a78bfa',
  agent: '#f59e0b',
  suspended: '#f43f5e',
};

export function ActingSwitcher() {
  const demoMode = useOsStore((s) => s.demoMode);
  const persona = useOsStore((s) => s.orgPersona);
  const orgActingId = useOsStore((s) => s.orgActingId);
  const setOrgActingId = useOsStore((s) => s.setOrgActingId);
  const setOrgPersona = useOsStore((s) => s.setOrgPersona);
  const goHome = useOsStore((s) => s.goHome);

  const [open, setOpen] = React.useState(false);
  const [employees, setEmployees] = React.useState<OrgEmployeeRow[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open || employees) return;
    setLoading(true);
    makos
      .orgEmployees()
      .then((rows) => setEmployees(rows))
      .catch(() => setEmployees([]))
      .finally(() => setLoading(false));
  }, [open, employees]);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const tier = tierForPersona(persona);

  /* group people by tier — computed before any early return (hooks law) */
  const grouped = React.useMemo(() => {
    if (!employees) return [] as Array<{ tier: RoleTier; people: OrgEmployeeRow[] }>;
    const byTier = new Map<RoleTier, OrgEmployeeRow[]>();
    for (const e of employees) {
      const t = tierForPersona({
        id: e.id, fullName: e.fullName, title: e.title, roleKey: e.roleKey,
        departmentName: e.department?.name ?? null, status: e.status,
      });
      if (!byTier.has(t)) byTier.set(t, []);
      byTier.get(t)!.push(e);
    }
    const order: RoleTier[] = ['owner', 'admin', 'dept', 'leader', 'employee', 'agent', 'suspended'];
    return order.filter((t) => byTier.has(t)).map((t) => ({ tier: t, people: byTier.get(t)! }));
  }, [employees]);

  if (!demoMode) return null;

  const pick = (e: OrgEmployeeRow) => {
    const p: PersonaInfo = {
      id: e.id,
      fullName: e.fullName,
      title: e.title,
      roleKey: e.roleKey,
      email: e.email,
      departmentName: e.department?.name ?? null,
      status: e.status,
    };
    setOrgActingId(e.id);
    setOrgPersona(p);
    goHome();
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-7 max-w-[210px] items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.04] px-2 text-[11px] transition-colors hover:border-white/20 hover:text-zinc-100"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch the acting persona (demo)"
      >
        <UserRound
          className="h-3.5 w-3.5 shrink-0"
          style={{ color: TIER_ACCENT[tier] }}
        />
        <span className="truncate text-zinc-300">
          {persona ? persona.fullName : 'Choose a seat'}
        </span>
        <ChevronDown className={cn('h-3 w-3 shrink-0 text-zinc-500 transition-transform', open && 'rotate-180')} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="makos-scroll absolute right-0 top-9 z-50 max-h-[380px] w-[300px] overflow-y-auto rounded-xl border border-white/10 bg-[var(--mk-overlay)] p-1.5 shadow-2xl backdrop-blur-xl"
          >
            <div className="px-2 pb-1.5 pt-1 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
              Switch seat — feel each role
            </div>
            {loading && (
              <div className="flex items-center gap-2 px-2 py-3 text-[12px] text-zinc-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading the company…
              </div>
            )}
            {grouped.map((g) => (
              <div key={g.tier} className="mb-1">
                <div className="px-2 py-1 text-[10px] font-medium" style={{ color: TIER_ACCENT[g.tier] }}>
                  {TIER_META[g.tier].label}
                </div>
                {g.people.map((e) => {
                  const active = e.id === orgActingId;
                  return (
                    <button
                      key={e.id}
                      type="button"
                      role="menuitem"
                      onClick={() => pick(e)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                        active ? 'bg-white/[0.07]' : 'hover:bg-white/[0.05]'
                      )}
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold"
                        style={{
                          background: `color-mix(in oklab, ${TIER_ACCENT[g.tier]} 14%, transparent)`,
                          color: TIER_ACCENT[g.tier],
                        }}
                      >
                        {e.fullName.split(' ').map((w) => w[0]).slice(0, 2).join('')}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] text-zinc-200">{e.fullName}</span>
                        <span className="block truncate text-[10px] text-zinc-500">
                          {e.department?.name ?? e.title}
                        </span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" style={{ color: TIER_ACCENT[g.tier] }} />}
                    </button>
                  );
                })}
              </div>
            ))}

            <div className="mt-1 border-t border-white/10 pt-1">
              <a
                href="/gateway"
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-zinc-200"
              >
                <DoorOpen className="h-3.5 w-3.5" />
                Back to the gateway
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
