'use client';

// enterprise/company-overview.tsx - the Company Overview (§17.2):
// organisation structure, department workload, real-data process metrics
// from BPI, the dataset provenance card and the curated demo storyline.

import * as React from 'react';
import { motion } from 'framer-motion';
import { Building2, Database, FileText, Users, Activity, ArrowRight, ShieldCheck, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { StateResponse } from './api';
import { entApi, ExplorerResponse } from './api';
import { SectionHead, StatTile, OriginChip, fmtAmount } from './widgets';

const DEPT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  exec: ShieldCheck, procurement: Building2, finance: Layers, receiving: Activity, supplier: Users, compliance: ShieldCheck, it: Database,
};

export function CompanyOverview({ state, onOpenCase }: { state: StateResponse; onOpenCase: () => void }) {
  const [categoryData, setCategoryData] = React.useState<ExplorerResponse | null>(null);
  React.useEffect(() => {
    void entApi.explorer({ page: '1' }).then(setCategoryData).catch(() => undefined);
  }, [state.counts.items]);

  const manifest = state.manifest;
  const fullLog = (manifest?.loaded as { fullLogMeasured?: Record<string, number>; explorerWorkload?: Record<string, number> } | undefined);
  const src = manifest?.sourceReported ?? {};
  const demoR3 = state.demoPicks.find((p) => p.kind === 'R3');

  return (
    <div className="space-y-4">
      {/* live company metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Open cases" value={state.counts.cases} sub="investigations" tone={state.counts.cases > 0 ? 'accent' : 'default'} />
        <StatTile label="Open work" value={state.counts.openTasks} sub="cross-department tasks" tone={state.counts.openTasks > 0 ? 'warn' : 'default'} />
        <StatTile label="Pending approvals" value={state.counts.approvalsPending} sub="awaiting a human decision" />
        <StatTile label="Applied actions" value={state.counts.actions} sub="sandbox, verified" />
        <StatTile label="CCL entries" value={state.counts.cclEntries} sub="dependency-scoped context" />
        <StatTile label="Audit events" value={state.counts.audit} sub="hash-chained, tamper-evident" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* departments */}
        <section className="mk-surface rounded-2xl p-4">
          <SectionHead
            eyebrow="Organisation · synthetic demo context"
            title="Departments & live workload"
            note="Seven departments coordinate through MAKOS. Open work is computed from the live task queue - not a mock."
          />
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {state.departments.map((d, i) => {
              const Icon = DEPT_ICON[d.code] ?? Building2;
              const load = state.deptWorkload.find((w) => w.code === d.code)?.openTasks ?? 0;
              return (
                <motion.div
                  key={d.code}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04 }}
                  className="group rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="grid h-7 w-7 place-items-center rounded-lg border border-[var(--mk-border)] bg-[var(--mk-sunken)] text-[var(--mk-accent)]"><Icon className="h-3.5 w-3.5" /></span>
                    <p className="flex-1 truncate text-[13px] font-semibold text-[var(--mk-ink)]">{d.name}</p>
                    <span className={cn('rounded-full px-2 py-[1px] font-mono text-[10px] font-bold', load > 0 ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300' : 'bg-[var(--mk-sunken)] text-[var(--mk-ink-soft)]')}>
                      {load} open
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11.5px] leading-snug text-[var(--mk-ink-soft)]">{d.mission}</p>
                </motion.div>
              );
            })}
          </div>
        </section>

        <div className="space-y-4">
          {/* dataset provenance */}
          <section className="mk-surface rounded-2xl p-4">
            <SectionHead eyebrow="Data foundation · real source" title="BPI Challenge 2019 import" />
            <div className="mt-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="text-[var(--mk-ink-soft)]">Publisher</span>
                <span className="text-right font-medium text-[var(--mk-ink)]">{manifest?.publisher ?? ' - '}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2">
                  <p className="font-mono text-[9px] uppercase tracking-widest text-emerald-600 dark:text-emerald-300">Source-reported</p>
                  <p className="mt-1 font-mono text-[13px] tabular-nums text-[var(--mk-ink)]">{fmtAmount(src.purchaseItemCases)} cases</p>
                  <p className="font-mono text-[11px] tabular-nums text-[var(--mk-ink-soft)]">{fmtAmount(src.events)} events</p>
                  <p className="font-mono text-[11px] tabular-nums text-[var(--mk-ink-soft)]">{src.subsidiaries} subsidiaries</p>
                </div>
                <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2">
                  <p className="font-mono text-[9px] uppercase tracking-widest text-[var(--mk-ink-soft)]">Measured at import</p>
                  <p className="mt-1 font-mono text-[13px] tabular-nums text-[var(--mk-ink)]">{fmtAmount(fullLog?.fullLogMeasured?.purchaseItemCases)} cases</p>
                  <p className="font-mono text-[11px] tabular-nums text-[var(--mk-ink-soft)]">{fmtAmount(fullLog?.fullLogMeasured?.events)} events</p>
                  <p className="font-mono text-[11px] tabular-nums text-[var(--mk-ink-soft)]">{fmtAmount(fullLog?.fullLogMeasured?.distinctResourceIds)} resource ids</p>
                </div>
              </div>
              <div className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--mk-ink-soft)]">
                The demo loads a deterministic 1-in-40 stratified sample ({fmtAmount(fullLog?.explorerWorkload?.purchaseItemCases)} cases / {fmtAmount(fullLog?.explorerWorkload?.events)} events) while every full-log statistic above was measured from the downloaded 728 MB file. SHA-256 {manifest?.fileSha256?.slice(0, 16)}… · {manifest?.licence}
              </div>
              <OriginChip origin="REAL_SOURCE" />
            </div>
          </section>

          {/* demo storyline */}
          <section className="mk-surface rounded-2xl p-4">
            <SectionHead eyebrow="Demo storyline" title="The primary scenario" note="A real purchase item, chosen from the imported history and validated against source records." />
            {demoR3 ? (
              <button onClick={onOpenCase} className="group mt-3 w-full rounded-xl border border-[var(--mk-accent)]/30 bg-[var(--mk-accent)]/[0.06] px-3.5 py-3 text-left transition-colors hover:border-[var(--mk-accent)]/60">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-300">R3 · invoice cleared before receipt</span>
                  <ArrowRight className="h-3.5 w-3.5 text-[var(--mk-accent)] transition-transform group-hover:translate-x-0.5" />
                </div>
                <p className="mt-1.5 font-mono text-[13px] font-semibold text-[var(--mk-ink)]">{demoR3.caseId}</p>
                <p className="mt-1 text-[12px] leading-relaxed text-[var(--mk-ink-soft)]">
                  Real source events: invoice recorded {demoR3.detail.firstIr?.slice(0, 10)} - cleared before the goods receipt {demoR3.detail.firstGr?.slice(0, 10)}. Order value {fmtAmount(demoR3.amount)} anonymised units, {demoR3.detail.events} source events, vendor {demoR3.vendor}.
                </p>
              </button>
            ) : (
              <p className="mt-3 text-[12px] text-[var(--mk-ink-soft)]">Curated demo cases appear after the data import.</p>
            )}
          </section>
        </div>
      </div>

      {/* category distribution from the real data */}
      {categoryData && (
        <section className="mk-surface rounded-2xl p-4">
          <SectionHead
            eyebrow="Real data · item flow types"
            title="How the purchase items flow"
            note="Computed from the imported sample with json_extract on the analysis flags - the same allowlisted, read-only path the analytics engine uses."
          />
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {categoryData.categoryCounts.map((c, i) => {
              const pct = categoryData.total ? Math.round((c.count / categoryData.total) * 100) : 0;
              return (
                <motion.div key={c.category} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-3 py-2.5">
                  <p className="text-[12px] font-semibold leading-tight text-[var(--mk-ink)]">{c.category || 'Unclassified'}</p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--mk-sunken)]">
                    <motion.div initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.7, delay: 0.2 + i * 0.05 }} className="h-full rounded-full bg-[var(--mk-accent)]" />
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] text-[var(--mk-ink-soft)]">{fmtAmount(c.count)} items · {pct}%</p>
                </motion.div>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-[var(--mk-ink-soft)]">
            <span className="inline-flex items-center gap-1"><FileText className="h-3 w-3" /> 42 activities</span>
            <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" /> 607 human + 20 batch source actors</span>
            <span className="inline-flex items-center gap-1"><Building2 className="h-3 w-3" /> subsidiary codes preserved as anonymised source codes</span>
          </div>
        </section>
      )}
    </div>
  );
}
