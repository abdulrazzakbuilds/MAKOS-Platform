'use client';

// enterprise/data-explorer.tsx - the real-data Data Explorer (§6.1):
// manifest, filters, the purchase-item table, and the source event
// timeline with origin labels for every row.

import * as React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Database, Search, ChevronLeft, ChevronRight, X, Star, Clock, User, Cpu, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import { entApi, ExplorerResponse, ExplorerItem, BpiEventDto, StateResponse } from './api';
import { SectionHead, OriginChip, fmtAmount, fmtDateTime } from './widgets';

const CATEGORIES = [
  '3-way match, invoice after GR',
  '3-way match, invoice before GR',
  '2-way match',
  'Consignment',
];

export function DataExplorer({ state, onOpenCase }: { state: StateResponse; onOpenCase: () => void }) {
  const [data, setData] = React.useState<ExplorerResponse | null>(null);
  const [page, setPage] = React.useState(1);
  const [category, setCategory] = React.useState('');
  const [q, setQ] = React.useState('');
  const [starOnly, setStarOnly] = React.useState(false);
  const [detail, setDetail] = React.useState<{ item: ExplorerItem; events: BpiEventDto[] } | null>(null);
  const [loading, setLoading] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    const params: Record<string, string> = { page: String(page) };
    if (category) params.category = category;
    if (q) params.q = q;
    if (starOnly) params.star = '1';
    try {
      const d = await entApi.explorer(params);
      if (d.ok) setData(d);
    } finally { setLoading(false); }
  }, [page, category, q, starOnly]);

  React.useEffect(() => { void load(); }, [load]);

  const openDetail = React.useCallback(async (caseId: string) => {
    const d = await entApi.explorer({ caseId });
    if (d.ok) {
      // detail response has item + events directly
      const res = await fetch(`/api/makos/enterprise/explorer?caseId=${encodeURIComponent(caseId)}`);
      const bundle = await res.json();
      setDetail({ item: bundle.item, events: bundle.events });
    }
  }, []);

  return (
    <div className="space-y-4">
      <section className="mk-surface rounded-2xl p-4">
        <SectionHead
          eyebrow="Real source · BPI Challenge 2019"
          title="Purchase-to-pay history"
          note="Every row is an anonymised purchase-item case from the real event log - immutable after validated import. Counts shown are computed from the imported sample, with source-reported counts on the Company page."
          right={
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--mk-ink-soft)]" />
                <input
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setPage(1); }}
                  placeholder="case id, vendor, company…"
                  className="w-48 rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] py-1.5 pl-8 pr-2.5 text-[12px] text-[var(--mk-ink)] outline-none placeholder:text-[var(--mk-ink-soft)] focus:border-[var(--mk-accent)]/60"
                />
              </div>
              <select
                value={category}
                onChange={(e) => { setCategory(e.target.value); setPage(1); }}
                className="rounded-xl border border-[var(--mk-border)] bg-[var(--mk-raised)] px-2 py-1.5 text-[12px] text-[var(--mk-ink)] outline-none focus:border-[var(--mk-accent)]/60"
              >
                <option value="">All categories</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <button
                onClick={() => { setStarOnly(!starOnly); setPage(1); }}
                className={cn('flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[12px] transition-colors',
                  starOnly ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-300' : 'border-[var(--mk-border)] bg-[var(--mk-raised)] text-[var(--mk-ink-soft)] hover:text-[var(--mk-ink)]')}
              >
                <Star className="h-3 w-3" />
                Demo cases
              </button>
            </div>
          }
        />

        <div className="mt-3 flex flex-wrap gap-1.5">
          {data?.categoryCounts.map((c) => (
            <span key={c.category} className="rounded-full border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-2 py-[2px] font-mono text-[10px] text-[var(--mk-ink-soft)]">
              {c.category}: {fmtAmount(c.count)}
            </span>
          ))}
          <span className="rounded-full border border-[var(--mk-border)] bg-[var(--mk-sunken)] px-2 py-[2px] font-mono text-[10px] text-[var(--mk-ink-soft)]">
            {fmtAmount(data?.vendorCount)} vendors
          </span>
        </div>

        {/* items table */}
        <div className="mt-3 overflow-hidden rounded-xl border border-[var(--mk-border)]">
          <div className="makos-scroll max-h-[520px] overflow-y-auto">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[var(--mk-overlay)] backdrop-blur">
                <tr className="text-[10px] uppercase tracking-wider text-[var(--mk-ink-soft)]">
                  <th className="px-3 py-2 font-medium">Case</th>
                  <th className="px-3 py-2 font-medium">Category</th>
                  <th className="px-3 py-2 font-medium">Vendor</th>
                  <th className="px-3 py-2 font-medium">Spend area</th>
                  <th className="px-3 py-2 text-right font-medium">Amount (units)</th>
                  <th className="px-3 py-2 font-medium">Flow</th>
                  <th className="px-3 py-2 font-medium">Origin</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item, i) => {
                  const a = item.analysis as { ir_before_gr?: boolean; gr_missing?: boolean; n_events?: number };
                  return (
                    <tr
                      key={item.id}
                      onClick={() => void openDetail(item.caseId)}
                      className={cn('cursor-pointer border-t border-[var(--mk-border)]/60 transition-colors hover:bg-[var(--mk-accent)]/[0.05]', i % 2 === 1 && 'bg-[var(--mk-sunken)]/40')}
                    >
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-1.5 font-mono text-[11.5px] font-semibold text-[var(--mk-ink)]">
                          {item.isDemoStar && <Star className="h-3 w-3 shrink-0 text-amber-500" />}
                          {item.caseId}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-[11.5px] text-[var(--mk-ink-soft)]">{item.itemCategory}</td>
                      <td className="px-3 py-2 font-mono text-[11.5px] text-[var(--mk-ink-soft)]">{item.vendorCode || ' - '}</td>
                      <td className="px-3 py-2 text-[11.5px] text-[var(--mk-ink-soft)]">{item.spendParent || ' - '}</td>
                      <td className="px-3 py-2 text-right font-mono text-[11.5px] tabular-nums text-[var(--mk-ink)]">{fmtAmount(item.amount)}</td>
                      <td className="px-3 py-2">
                        <span className="flex flex-wrap gap-1">
                          {a.ir_before_gr && <span className="rounded border border-rose-500/30 bg-rose-500/10 px-1 py-[1px] font-mono text-[9px] font-semibold text-rose-600 dark:text-rose-300">IR before GR</span>}
                          {a.gr_missing && <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1 py-[1px] font-mono text-[9px] font-semibold text-amber-600 dark:text-amber-300">no receipt</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2"><OriginChip origin="REAL_SOURCE" label="Real source" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-[var(--mk-ink-soft)]">
          <span>{loading ? 'Loading…' : `${fmtAmount(data?.total)} items match · page ${data?.page ?? 1}`}</span>
          <span className="flex items-center gap-1.5">
            <button disabled={(data?.page ?? 1) <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded-lg border border-[var(--mk-border)] p-1 disabled:opacity-30"><ChevronLeft className="h-3.5 w-3.5" /></button>
            <button disabled={(data?.page ?? 1) * (data?.perPage ?? 20) >= (data?.total ?? 0)} onClick={() => setPage((p) => p + 1)} className="rounded-lg border border-[var(--mk-border)] p-1 disabled:opacity-30"><ChevronRight className="h-3.5 w-3.5" /></button>
          </span>
        </div>
      </section>

      {/* item detail drawer */}
      <AnimatePresence>
        {detail && (
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 30 }}
            className="mk-surface rounded-2xl p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <SectionHead
                eyebrow="Source record · immutable import"
                title={`Purchase item ${detail.item.caseId}`}
                note={`${detail.item.itemCategory} · ${detail.item.spendParent} → ${detail.item.spendChild} · vendor ${detail.item.vendorCode} · subsidiary ${detail.item.companyCode} · order value ${fmtAmount(detail.item.amount)} anonymised dataset units`}
              />
              <button onClick={() => setDetail(null)} className="rounded-lg border border-[var(--mk-border)] p-1 text-[var(--mk-ink-soft)] hover:text-[var(--mk-ink)]"><X className="h-4 w-4" /></button>
            </div>
            <p className="mt-3 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-[var(--mk-ink-soft)]">
              <Clock className="h-3 w-3" /> Event timeline - {detail.events.length} source events
            </p>
            <div className="makos-scroll mt-2 max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
              {detail.events.map((e, i) => {
                const isGr = e.activity === 'Record Goods Receipt';
                const isIr = e.activity === 'Record Invoice Receipt';
                const isClear = e.activity === 'Clear Invoice';
                return (
                  <motion.div
                    key={e.id}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: Math.min(i * 0.03, 0.5) }}
                    className={cn(
                      'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2',
                      isIr ? 'border-rose-500/25 bg-rose-500/[0.05]' : isGr ? 'border-emerald-500/25 bg-emerald-500/[0.05]' : isClear ? 'border-amber-500/25 bg-amber-500/[0.05]' : 'border-[var(--mk-border)] bg-[var(--mk-raised)]'
                    )}
                  >
                    <span className="font-mono text-[10px] tabular-nums text-[var(--mk-ink-soft)]">{fmtDateTime(e.eventTime)}</span>
                    <span className="flex-1 text-[12.5px] font-medium text-[var(--mk-ink)]">{e.activity}</span>
                    <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--mk-ink-soft)]">
                      {e.actorKind === 'batch' ? <Cpu className="h-3 w-3" /> : <User className="h-3 w-3" />}
                      {e.actorCode ? <span>{e.actorCode} · {e.actorKind === 'batch' ? 'source batch process' : 'anonymised source actor'}</span> : 'No actor recorded'}
                    </span>
                    {e.cumNet !== null && <span className="font-mono text-[11px] tabular-nums text-[var(--mk-ink)]">{fmtAmount(e.cumNet)} units</span>}
                    <OriginChip origin="REAL_SOURCE" label="real" />
                  </motion.div>
                );
              })}
            </div>
            <button onClick={onOpenCase} className="mt-3 flex items-center gap-2 rounded-xl border border-[var(--mk-accent)]/50 bg-[var(--mk-accent)]/10 px-3.5 py-2 text-[12px] font-semibold text-[var(--mk-accent)] transition-colors hover:bg-[var(--mk-accent)]/20">
              <Database className="h-3.5 w-3.5" />
              Send this item to a MAKOS assessment →
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
