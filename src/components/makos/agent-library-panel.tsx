'use client';

/**
 * agent-library-panel.tsx — the Tool/Skill Library surface (v0.9.1).
 *
 * The professional library: 488 raw-extracted entries — 199 agent
 * personas you can HIRE straight into AI HQ (the original system prompt
 * becomes the job description, permissions and tools mapped from the
 * domain), 186 skill playbooks and 103 command workflows you can ATTACH
 * to existing employees like handing over the SOP.
 */

import * as React from 'react';
import {
  BookMarked,
  ChevronDown,
  ChevronRight,
  Library,
  Loader2,
  Search,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { makos } from '@/lib/makos-client';
import { Section } from './legacy-shared';

type EntryType = 'all' | 'agent' | 'skill' | 'command';

interface LibraryEntrySummary {
  type: string;
  id: string;
  name: string;
  category: string;
  description: string;
  model: string;
}

const TYPE_META: Record<string, { label: string; color: string; icon: typeof Library }> = {
  agent: { label: 'Agent', color: '#5eead4', icon: UserPlus },
  skill: { label: 'Skill', color: '#a78bfa', icon: Sparkles },
  command: { label: 'Command', color: '#f59e0b', icon: BookMarked },
};

export function AgentLibraryPanel({ onHired }: { onHired?: () => void }) {
  /* ── library state ── */
  const [stats, setStats] = React.useState<{
    total: number;
    agents: number;
    skills: number;
    commands: number;
    categories: number;
    source: string;
  } | null>(null);
  const [categories, setCategories] = React.useState<Array<{ name: string; count: number }>>([]);
  const [entries, setEntries] = React.useState<LibraryEntrySummary[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(false);
  const [type, setType] = React.useState<EntryType>('all');
  const [category, setCategory] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [offset, setOffset] = React.useState(0);

  /* ── preview modal ── */
  const [preview, setPreview] = React.useState<{
    type: string;
    id: string;
    name: string;
    category: string;
    plugin: string;
    description: string;
    model: string;
    content: string;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [hiring, setHiring] = React.useState(false);
  const [attaching, setAttaching] = React.useState(false);

  /* ── employees for attach ── */
  const [employees, setEmployees] = React.useState<Array<{ id: string; name: string }>>([]);

  const load = React.useCallback(
    async (opts: { reset?: boolean } = {}) => {
      setLoading(true);
      try {
        const nextOffset = opts.reset ? 0 : offset;
        const d = await makos.libraryList({
          search: search || undefined,
          type: type === 'all' ? undefined : type,
          category: category || undefined,
          limit: 24,
          offset: nextOffset,
        });
        setEntries((prev) => (opts.reset ? d.entries : [...prev, ...d.entries]));
        setTotal(d.total);
        setOffset(nextOffset + d.entries.length);
      } catch (err) {
        toast.error('Library load failed', {
          description: err instanceof Error ? err.message : 'unknown error',
        });
      } finally {
        setLoading(false);
      }
    },
    [search, type, category, offset]
  );

  React.useEffect(() => {
    makos
      .libraryStats()
      .then((d) => {
        setStats(d.stats);
        setCategories(d.categories);
      })
      .catch(() => undefined);
  }, []);

  // Debounced reload on filter changes (never on pagination offset)
  const loadRef = React.useRef(load);
  loadRef.current = load;
  React.useEffect(() => {
    const t = setTimeout(() => void loadRef.current({ reset: true }), 220);
    return () => clearTimeout(t);
  }, [search, type, category]);

  const openPreview = async (id: string) => {
    setPreviewLoading(true);
    setPreview({ type: '', id, name: '', category: '', plugin: '', description: '', model: '', content: '' });
    try {
      const d = await makos.libraryEntry(id);
      setPreview(d.entry);
      if (d.entry.type !== 'agent') {
        const hq = await makos.hqOverview().catch(() => null);
        if (hq) {
          setEmployees(
            hq.employees
              .filter((e) => e.status !== 'offboarded')
              .map((e) => ({ id: e.id, name: e.name }))
          );
        }
      }
    } catch {
      toast.error('Could not open the entry');
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const hire = async () => {
    if (!preview || hiring) return;
    setHiring(true);
    try {
      const d = await makos.libraryHire(preview.id);
      toast.success(`${d.name} joined the team`, {
        description: `${d.personaChars.toLocaleString()} chars of raw persona installed — find them in AI HQ.`,
      });
      setPreview(null);
      onHired?.();
    } catch (err) {
      toast.error('Hire failed', {
        description: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setHiring(false);
    }
  };

  const attach = async (employeeId: string) => {
    if (!preview || !employeeId || attaching) return;
    setAttaching(true);
    try {
      await makos.libraryAttach(preview.id, employeeId);
      const emp = employees.find((e) => e.id === employeeId);
      toast.success(`Playbook attached to ${emp?.name ?? 'employee'}`, {
        description: `"${preview.name}" is now part of their operating brief.`,
      });
      setPreview(null);
    } catch (err) {
      toast.error('Attach failed', {
        description: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setAttaching(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* ── library header ── */}
      <Section
        title="Tool / Skill Library"
        subtitle={
          stats
            ? `The professional library — ${stats.total} raw-extracted entries: ${stats.agents} agent personas (hire them), ${stats.skills} skill playbooks and ${stats.commands} command workflows (brief them), across ${stats.categories} domains.`
            : 'The professional library — the raw agent, skill and command library.'
        }
        plane="core"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <LibraryStat label="Entries" value={stats?.total} color="var(--mk-accent)" />
          <LibraryStat label="Agents" value={stats?.agents} color="#5eead4" />
          <LibraryStat label="Skills" value={stats?.skills} color="#a78bfa" />
          <LibraryStat label="Commands" value={stats?.commands} color="#f59e0b" />
          <LibraryStat label="Domains" value={stats?.categories} color="#38bdf8" />
        </div>

        {/* filters */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-white/[0.08] bg-white/[0.02] p-0.5">
            {(['all', 'agent', 'skill', 'command'] as EntryType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors',
                  type === t ? 'text-black' : 'text-zinc-400 hover:text-zinc-200'
                )}
                style={type === t ? { background: 'var(--mk-accent)' } : undefined}
              >
                {t === 'all' ? 'All' : `${t}s`}
              </button>
            ))}
          </div>
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" aria-hidden />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search the library — try 'typescript', 'security', 'seo'…"
              className="h-8 w-full rounded-lg border border-white/[0.08] bg-white/[0.02] pl-8 pr-2 text-[12px] text-zinc-200 outline-none placeholder:text-zinc-600 focus:border-teal-300/40"
              aria-label="Search the library"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-8 max-w-[180px] rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 text-[11.5px] text-zinc-300 outline-none"
            aria-label="Filter by category"
          >
            <option value="" className="bg-zinc-900">all domains</option>
            {categories.map((c) => (
              <option key={c.name} value={c.name} className="bg-zinc-900">
                {c.name} ({c.count})
              </option>
            ))}
          </select>
          <span className="ml-auto font-mono text-[10px] text-zinc-500">
            {total} match{total === 1 ? '' : 'es'}
          </span>
        </div>
      </Section>

      {/* ── entry grid ── */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((e) => {
          const meta = TYPE_META[e.type] ?? TYPE_META.agent;
          const Icon = meta.icon;
          return (
            <button
              key={e.id}
              type="button"
              onClick={() => void openPreview(e.id)}
              className="group relative rounded-xl border border-white/[0.06] bg-white/[0.025] p-3 text-left transition-all hover:border-white/[0.14] hover:bg-white/[0.05]"
            >
              <div className="flex items-center gap-2">
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                  style={{
                    color: meta.color,
                    background: `color-mix(in oklab, ${meta.color} 13%, transparent)`,
                  }}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                <span className="truncate text-[12.5px] font-semibold text-zinc-100">
                  {e.name.replace(/-/g, ' ')}
                </span>
                {e.model && (
                  <span className="ml-auto shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[8.5px] uppercase text-zinc-500">
                    {e.model}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <span
                  className="rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider"
                  style={{
                    color: meta.color,
                    background: `color-mix(in oklab, ${meta.color} 10%, transparent)`,
                  }}
                >
                  {meta.label}
                </span>
                <span className="truncate text-[10px] text-zinc-500">{e.category}</span>
              </div>
              <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
                {e.description || '(no description — open to read the raw prompt)'}
              </p>
            </button>
          );
        })}
      </div>

      {/* load more */}
      {entries.length < total && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-4 py-2 text-[12px] text-zinc-300 transition-colors hover:bg-white/[0.05] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
            {loading ? 'loading…' : `Load more (${entries.length}/${total})`}
          </button>
        </div>
      )}
      {entries.length === 0 && !loading && (
        <p className="py-8 text-center text-[12.5px] text-zinc-500">
          No entries match — try a different search or clear the domain filter.
        </p>
      )}

      {/* ── preview modal ── */}
      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-label="Library entry preview"
          onClick={(e) => e.target === e.currentTarget && setPreview(null)}
        >
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[var(--mk-panel)] shadow-2xl">
            {previewLoading || !preview.name ? (
              <div className="flex items-center justify-center gap-2 p-10 text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> loading entry…
              </div>
            ) : (
              <>
                <div className="flex items-start gap-3 border-b border-white/[0.07] p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider"
                        style={{
                          color: TYPE_META[preview.type]?.color,
                          background: `color-mix(in oklab, ${TYPE_META[preview.type]?.color ?? '#5eead4'} 12%, transparent)`,
                        }}
                      >
                        {TYPE_META[preview.type]?.label ?? preview.type}
                      </span>
                      <span className="text-[10.5px] text-zinc-500">{preview.category}</span>
                      {preview.model && (
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono text-[8.5px] uppercase text-zinc-500">
                          {preview.model}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 text-[15px] font-semibold text-zinc-100">
                      {preview.name.replace(/-/g, ' ')}
                    </h3>
                    {preview.description && (
                      <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">{preview.description}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100"
                    aria-label="Close preview"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </div>

                {/* raw prompt */}
                <div className="makos-scroll flex-1 overflow-y-auto p-4">
                  <h4 className="mb-2 text-[10.5px] font-medium uppercase tracking-[0.14em] text-zinc-500">
                    Raw definition — from {preview.plugin}
                  </h4>
                  <pre className="whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5 font-mono text-[11px] leading-relaxed text-zinc-300">
                    {preview.content}
                  </pre>
                </div>

                {/* actions */}
                <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] p-3.5">
                  <span className="font-mono text-[9.5px] text-zinc-600">
                    {preview.type === 'agent'
                      ? 'Hiring installs this raw prompt as the employee persona.'
                      : 'Attaching briefs an existing employee with this playbook.'}
                  </span>
                  {preview.type === 'agent' ? (
                    <button
                      type="button"
                      onClick={() => void hire()}
                      disabled={hiring}
                      className="flex h-9 shrink-0 items-center gap-2 rounded-xl px-4 text-[12.5px] font-semibold text-black transition-colors hover:opacity-90 disabled:opacity-50"
                      style={{ background: 'var(--mk-accent)' }}
                    >
                      {hiring ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                      ) : (
                        <UserPlus className="h-4 w-4" aria-hidden />
                      )}
                      {hiring ? 'hiring…' : 'Hire into AI HQ'}
                    </button>
                  ) : (
                    <select
                      value=""
                      disabled={attaching || employees.length === 0}
                      onChange={(e) => e.target.value && void attach(e.target.value)}
                      className="h-9 shrink-0 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 text-[12px] text-zinc-200 outline-none disabled:opacity-50"
                      aria-label="Attach playbook to employee"
                    >
                      <option value="" className="bg-zinc-900">
                        {attaching ? 'attaching…' : employees.length ? 'Attach to…' : 'no employees'}
                      </option>
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id} className="bg-zinc-900">
                          {emp.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function LibraryStat({ label, value, color }: { label: string; value?: number; color: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
      <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${color}44, ${color})` }} />
      <div className="text-[9px] uppercase tracking-[0.14em] text-zinc-500">{label}</div>
      <div className="mt-0.5 font-mono text-[16px] font-semibold" style={{ color }}>
        {value ?? '…'}
      </div>
    </div>
  );
}
