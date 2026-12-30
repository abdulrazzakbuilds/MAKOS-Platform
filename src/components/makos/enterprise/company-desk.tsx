'use client';

// ═══════════════════════════════════════════════════════════════════════════
// company-desk.tsx — the Company Desk (v0.19), the administrators' view of
// the company: the workload by department, the real purchase-to-pay data
// behind it, and the complete audit trail. The laboratory console (reset,
// scenarios, security challenges) is here too — for the Main Admin.
//
// There is no persona station in this desk: the seat comes from the system
// bar, the same one seat everywhere. Department admins see the same honest
// company view; the policy engine still scopes what their own tools return.
// ═══════════════════════════════════════════════════════════════════════════

import * as React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Building2, Database, ShieldCheck, FlaskConical, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, type StateResponse } from './api';
import { CompanyOverview } from './company-overview';
import { DataExplorer } from './data-explorer';
import { TraceAudit } from './trace-audit';
import { FacilitatorConsole } from './facilitator';
import { seatForPersona } from '@/lib/makos/enterprise/persona-bridge';
import { useOsStore } from '../os/os-store';
import { useRoleScope } from '../os/role-scope';

type DeskSection = 'company' | 'data' | 'trace' | 'lab';

export function CompanyDesk() {
  const demoMode = useOsStore((s) => s.demoMode);
  const { persona } = useRoleScope();

  const [state, setState] = React.useState<StateResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [section, setSection] = React.useState<DeskSection>('company');
  const [refreshKey, setRefreshKey] = React.useState(0);

  const seat = React.useMemo(() => seatForPersona(persona), [persona]);
  const canLab = !!seat?.persona.capabilities.includes('facilitator.control');

  React.useEffect(() => {
    if (!demoMode) return;
    let alive = true;
    void (async () => {
      try {
        const s = await entApi.state();
        if (alive) {
          if (s.ok) { setState(s); setError(null); }
          else setError('The company view could not be loaded.');
        }
      } catch {
        if (alive) setError('The company service is not responding.');
      }
    })();
    return () => { alive = false; };
  }, [demoMode, refreshKey]);

  const refresh = React.useCallback(() => setRefreshKey((k) => k + 1), []);
  const openApp = useOsStore((s) => s.openApp);

  if (!demoMode) {
    return (
      <div className="mx-auto w-full max-w-[1400px] px-4 pb-16 pt-4 sm:px-6">
        <div className="mk-hero-band relative overflow-hidden rounded-2xl border border-[var(--mk-border)] px-5 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[var(--mk-ink-soft)]">Company Desk</p>
            <h2 className="mt-1 flex items-center gap-2 text-[19px] font-semibold tracking-tight text-[var(--mk-ink)] sm:text-[22px]">
              <Building2 className="h-5 w-5 text-[var(--mk-accent)]" />
              Your company, ready to fill
            </h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
              The moment your company is provisioned, this desk shows it honestly: departments and their live workload, the connected data, and the audit trail behind every decision.
            </p>
          </div>
        </div>
        <div className="mt-4 rounded-2xl border border-dashed border-[var(--mk-border)] bg-[var(--mk-sunken)] px-5 py-8 text-center">
          <p className="text-[12.5px] text-[var(--mk-ink-soft)]">
            To see a fully working company desk, return to the gateway and enter the demonstration company.
          </p>
        </div>
      </div>
    );
  }

  const SECTIONS: { id: DeskSection; label: string; icon: React.ComponentType<{ className?: string }>; hint: string }[] = [
    { id: 'company', label: 'Company', icon: Building2, hint: 'Departments and live workload' },
    { id: 'data', label: 'Data', icon: Database, hint: 'Real purchase-to-pay history' },
    { id: 'trace', label: 'Trace & Audit', icon: ShieldCheck, hint: 'Agent runs, verification, hash chain' },
    ...(canLab ? [{ id: 'lab' as DeskSection, label: 'Laboratory', icon: FlaskConical, hint: 'Reset, scenarios, security' }] : []),
  ];

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 pb-16 pt-4 sm:px-6">
      {/* company hero */}
      <div className="mk-hero-band relative overflow-hidden rounded-2xl border border-[var(--mk-border)] px-5 py-4 sm:px-6 sm:py-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[var(--mk-ink-soft)]">Company Desk — the administrators' view</p>
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-[2px] text-[9px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-300">
              Academic demo · simulated actions
            </span>
          </div>
          <h2 className="mt-1 flex items-center gap-2 text-[19px] font-semibold tracking-tight text-[var(--mk-ink)] sm:text-[22px]">
            <Building2 className="h-5 w-5 text-[var(--mk-accent)]" />
            {state?.tenant.name ?? 'MARZ Enterprises'}
          </h2>
          <p className="mt-1 max-w-3xl text-[12.5px] leading-relaxed text-[var(--mk-ink-soft)]">
            {state?.tenant.tagline ?? 'A company environment coordinated by MAKOS: real anonymised procurement data, governed departments, deterministic reasoning, human approvals.'}
          </p>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-600 dark:text-rose-300">{error}</div>
      )}
      {state && !state.boot.dataReady && (
        <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
          {state.boot.dataReadyMessage ?? 'Company data import pending.'}
        </div>
      )}

      {/* section rail */}
      <div className="makos-scroll mt-3 flex gap-1.5 overflow-x-auto pb-1">
        {SECTIONS.map((s) => {
          const Icon = s.icon;
          const active = section === s.id;
          return (
            <button
              key={s.id}
              onClick={() => setSection(s.id)}
              title={s.hint}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12px] font-medium transition-all',
                active
                  ? 'border-[var(--mk-accent)]/60 bg-[var(--mk-accent)]/10 text-[var(--mk-accent)] shadow-[0_0_18px_-6px_var(--mk-accent)]'
                  : 'border-[var(--mk-border)] bg-[var(--mk-raised)] text-[var(--mk-ink-soft)] hover:border-[var(--mk-ink-soft)]/40 hover:text-[var(--mk-ink)]'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {s.label}
            </button>
          );
        })}
        <button onClick={refresh} className="ml-auto flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-2.5 py-1.5 text-[11px] text-[var(--mk-ink-soft)] transition-colors hover:text-[var(--mk-ink)]" title="Refresh company state">
          <RefreshCw className="h-3 w-3" />
        </button>
      </div>

      {/* content */}
      <div className="mt-4">
        <AnimatePresence mode="wait">
          <motion.div key={section} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
            {section === 'company' && state && <CompanyOverview state={state} onOpenCase={() => openApp('work')} />}
            {section === 'data' && state && <DataExplorer state={state} onOpenCase={() => openApp('work')} />}
            {section === 'trace' && state && <TraceAudit state={state} onRefresh={refresh} />}
            {section === 'lab' && state && seat && <FacilitatorConsole state={state} persona={seat.demoCode} onRefresh={refresh} />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
