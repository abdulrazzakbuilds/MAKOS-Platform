'use client';

// ═══════════════════════════════════════════════════════════════════════════
// data-studio.tsx — Mercury · Data Studio (data-surface design).
// Source registry + schema browser · natural-language analytics · SQL editor
// with read-only guard · result tables · chart visualization · query history
// + favorites (localStorage persistence).
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Database, Play, Loader2, Upload, Trash2, ChevronRight, Key, Sparkles, Wand2,
  History, Star, X, Share2, Link as LinkIcon, Bookmark, Save, Pin, Tag, Pencil,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  makos, formatDuration, timeAgo,
  type SourceView, type ChartSpecView, type SavedQueryView,
} from '@/lib/makos-client';
import { Section, Stat, ChartRenderer, DataTable, EmptyState, Mono, PlaneBadge, LoadingRows } from './legacy-shared';
import { useRoleScope } from './os/role-scope';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const SAMPLE_QUESTIONS = [
  'What is the monthly revenue trend across 2024 and 2025?',
  'Which product category generates the most revenue?',
  'Top 10 customers by lifetime value',
  'What is the refund rate by sales channel?',
];

// ── Query history + favorites (localStorage) ─────────────────────────────────────────

interface HistoryEntry {
  sql: string;
  sourceName: string;
  at: string;
  ok: boolean;
  rowCount?: number;
  durationMs?: number;
}

const HISTORY_KEY = 'makos.sql.history';
const FAVORITES_KEY = 'makos.sql.favorites';
const HISTORY_LIMIT = 25;

function loadHistory(): HistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: HistoryEntry[]) {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
  } catch {
    /* storage unavailable — history is best-effort */
  }
}

function loadFavorites(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function saveFavorites(entries: string[]) {
  try {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(entries.slice(0, 50)));
  } catch {
    /* storage unavailable */
  }
}

export function DataStudio() {
  /* v0.18 — within-section abstraction: the SQL console, the schema
     browser and the query history are engineering surfaces for the
     administrators; every other role gets the plain-language surface. */
  const { tier } = useRoleScope();
  const engineeringVisible = tier === 'admin' || tier === 'owner';
  const [sources, setSources] = useState<SourceView[]>([]);
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const [activeSource, setActiveSource] = useState<SourceView | null>(null);
  const [question, setQuestion] = useState('');
  const [sql, setSql] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [running, setRunning] = useState(false);
  const [analysis, setAnalysis] = useState<{
    sql: string;
    narrative: string;
    chart: ChartSpecView | null;
    columns: string[];
    rows: Record<string, unknown>[];
    rowCount: number;
    durationMs: number;
  } | null>(null);
  const [queryResult, setQueryResult] = useState<{
    columns: string[];
    rows: Record<string, unknown>[];
    rowCount: number;
    durationMs: number;
    chart: ChartSpecView | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedTable, setExpandedTable] = useState<string | null>(null);
  // Query history + favorites
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [historyTab, setHistoryTab] = useState<'recent' | 'favorites'>('recent');
  const fileRef = useRef<HTMLInputElement>(null);

  // ── Server-side saved queries (saved-queries pattern) ─────────────────
  const [savedQueries, setSavedQueries] = useState<SavedQueryView[]>([]);
  const [savedQueriesLoaded, setSavedQueriesLoaded] = useState(false);
  const [savedQuerySaving, setSavedQuerySaving] = useState(false);
  const [savedQueryRunningId, setSavedQueryRunningId] = useState<string | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SavedQueryView | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editSql, setEditSql] = useState('');
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  // Hydrate persisted query history + favorites on mount (deferred — avoids
  // set-state-in-effect lint while keeping the first paint instant).
  useEffect(() => {
    const t = setTimeout(() => {
      setHistory(loadHistory());
      setFavorites(loadFavorites());
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // ── Deep-link shared query parsing ─────────────────────────────────────────
  // Reads #sql=ENCODED on mount and hydrates the SQL console from a shared link.
  const [sharedQuery, setSharedQuery] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      if (typeof window === 'undefined') return;
      const hash = window.location.hash;
      const match = hash.match(/(?:^|#)sql=([^&]+)/);
      if (match) {
        try {
          const sql = decodeURIComponent(match[1]);
          if (sql.trim()) {
            setSql(sql);
            setSharedQuery(sql);
            toast.info('Loaded shared query', { description: 'From a deep-link in the URL' });
          }
        } catch {
          /* bad encoding — ignore */
        }
      }
    }, 50);
    return () => clearTimeout(t);
  }, []);

  /** Build a shareable deep-link for a SQL query and copy it to clipboard. */
  const shareQuery = useCallback(async (sql: string) => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}${window.location.pathname}#sql=${encodeURIComponent(sql)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Shareable link copied', { description: 'Paste it anywhere — the SQL will load automatically.' });
    } catch {
      // Clipboard unavailable — fallback to a textarea selection.
      setSharedQuery(url);
      toast.error('Clipboard unavailable', { description: 'Copy the URL from the banner below.' });
    }
  }, []);

  const clearSharedQuery = useCallback(() => {
    setSharedQuery(null);
    if (typeof window !== 'undefined' && window.location.hash.includes('sql=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  const pushHistory = useCallback((entry: HistoryEntry) => {
    setHistory((prev) => {
      // Deduplicate consecutive identical SQL, newest first
      const next = [entry, ...prev.filter((h) => !(h.sql === entry.sql && h.ok === entry.ok))].slice(0, HISTORY_LIMIT);
      saveHistory(next);
      return next;
    });
  }, []);

  const toggleFavorite = useCallback((targetSql: string) => {
    setFavorites((prev) => {
      const next = prev.includes(targetSql)
        ? prev.filter((s) => s !== targetSql)
        : [targetSql, ...prev].slice(0, 50);
      saveFavorites(next);
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const list = await makos.sources();
      setSources(list);
      setActiveSource((prev) => list.find((s) => s.id === prev?.id) ?? list[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sources');
    } finally {
      setSourcesLoaded(true);
    }
  }, []);

  const refreshSavedQueries = useCallback(async () => {
    try {
      const result = await makos.savedQueries();
      setSavedQueries(result.queries);
    } catch (err) {
      // Non-fatal — saved-queries panel just stays empty
      console.warn('saved-queries load failed', err);
    } finally {
      setSavedQueriesLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshSavedQueries();
  }, [refresh, refreshSavedQueries]);

  const analyze = useCallback(async () => {
    if (!activeSource || !question.trim() || analyzing) return;
    setAnalyzing(true);
    setError(null);
    setAnalysis(null);
    try {
      const result = await makos.analyze(activeSource.id, question);
      setAnalysis(result);
      // NL analytics also lands in query history — the generated SQL is reusable
      pushHistory({
        sql: result.sql,
        sourceName: activeSource.name,
        at: new Date().toISOString(),
        ok: true,
        rowCount: result.rowCount,
        durationMs: result.durationMs,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  }, [activeSource, question, analyzing, pushHistory]);

  const runSql = useCallback(async () => {
    if (!activeSource || !sql.trim() || running) return;
    setRunning(true);
    setError(null);
    setQueryResult(null);
    try {
      const result = await makos.sqlQuery(activeSource.id, sql);
      setQueryResult(result);
      pushHistory({
        sql,
        sourceName: activeSource.name,
        at: new Date().toISOString(),
        ok: true,
        rowCount: result.rowCount,
        durationMs: result.durationMs,
      });
    } catch (err) {
      pushHistory({
        sql,
        sourceName: activeSource.name,
        at: new Date().toISOString(),
        ok: false,
      });
      setError(err instanceof Error ? err.message : 'Query failed');
    } finally {
      setRunning(false);
    }
  }, [activeSource, sql, running, pushHistory]);

  const uploadFile = useCallback(
    async (file: File) => {
      try {
        await makos.uploadSource(file);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Upload failed');
      }
    },
    [refresh]
  );

  const removeSource = useCallback(
    async (id: string) => {
      await makos.deleteSource(id);
      await refresh();
    },
    [refresh]
  );

  // ── Saved-query handlers (saved-queries pattern) ──────────────────────

  const saveCurrentAsQuery = useCallback(async () => {
    if (!sql.trim()) {
      toast.error('Nothing to save', { description: 'Write SQL in the console first.' });
      return;
    }
    setSavedQuerySaving(true);
    try {
      const created = await makos.createSavedQuery({
        name: `Query · ${new Date().toLocaleString()}`,
        sqlText: sql,
        dataSourceId: activeSource?.id ?? null,
      });
      setSavedQueries((prev) => [created, ...prev.filter((q) => q.id !== created.id)]);
      toast.success('Saved query created', { description: 'Find it in the Saved library below — edit to add tags.' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save query');
    } finally {
      setSavedQuerySaving(false);
    }
  }, [sql, activeSource]);

  const openEditDialog = useCallback((q: SavedQueryView) => {
    setEditTarget(q);
    setEditName(q.name);
    setEditDesc(q.description);
    setEditTags(q.tags.join(', '));
    setEditSql(q.sqlText);
    setEditDialogOpen(true);
  }, []);

  const saveEdit = useCallback(async () => {
    if (!editTarget) return;
    if (!editName.trim()) {
      toast.error('Name required');
      return;
    }
    if (!editSql.trim()) {
      toast.error('SQL required');
      return;
    }
    setSavedQuerySaving(true);
    try {
      await makos.updateSavedQuery(editTarget.id, {
        name: editName.trim(),
        description: editDesc,
        tags: editTags.split(',').map((t) => t.trim()).filter(Boolean),
        sqlText: editSql,
      });
      await refreshSavedQueries();
      setEditDialogOpen(false);
      toast.success('Saved query updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavedQuerySaving(false);
    }
  }, [editTarget, editName, editDesc, editTags, editSql, refreshSavedQueries]);

  const togglePin = useCallback(async (q: SavedQueryView) => {
    try {
      await makos.updateSavedQuery(q.id, { pinned: !q.pinned });
      await refreshSavedQueries();
      toast.success(q.pinned ? 'Unpinned' : 'Pinned to top');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to toggle pin');
    }
  }, [refreshSavedQueries]);

  const deleteSaved = useCallback(async (id: string) => {
    try {
      await makos.deleteSavedQuery(id);
      setSavedQueries((prev) => prev.filter((q) => q.id !== id));
      toast.success('Saved query deleted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  const runSaved = useCallback(async (q: SavedQueryView) => {
    setSavedQueryRunningId(q.id);
    setError(null);
    setQueryResult(null);
    try {
      const result = await makos.runSavedQuery(q.id);
      setQueryResult({
        columns: result.columns,
        rows: result.rows,
        rowCount: result.rowCount,
        durationMs: result.durationMs,
        chart: result.chart,
      });
      setSql(result.sql);
      pushHistory({
        sql: result.sql,
        sourceName: q.name,
        at: new Date().toISOString(),
        ok: true,
        rowCount: result.rowCount,
        durationMs: result.durationMs,
      });
      toast.success(`Ran "${q.name}"`, { description: `${result.rowCount} rows · ${formatDuration(result.durationMs)}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Run failed';
      setError(msg);
      toast.error(msg);
    } finally {
      setSavedQueryRunningId(null);
      // Refresh to bump runCount + lastRunAt displays
      void refreshSavedQueries();
    }
  }, [pushHistory, refreshSavedQueries]);

  const loadSavedIntoConsole = useCallback((q: SavedQueryView) => {
    setSql(q.sqlText);
    toast.success('Loaded into console', { description: q.name });
  }, []);

  return (
    <div className="space-y-5">
      {/* ── Header stats ─────────────────────────────── */}
      <Section
        title="Data Studio"
        subtitle="Ask your data questions in plain language — charts and answers, read-only by design."
        plane="mercury"
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void uploadFile(file);
                e.target.value = '';
              }}
            />
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" /> Register CSV/JSON
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Sources" value={sources.length} plane="mercury" hint="connected databases" />
          <Stat
            label="Tables"
            value={sources.reduce((a, s) => a + s.tables.length, 0)}
            plane="mercury"
            hint="introspected schemas"
          />
          <Stat
            label="Rows addressable"
            value={sources.reduce((a, s) => a + s.tables.reduce((b, t) => b + t.rowCount, 0), 0).toLocaleString()}
            plane="mercury"
            hint="across all tables"
          />
          <Stat label="Guard" value="READ-ONLY" plane="venus" hint="DML/DDL rejected" />
        </div>
        {error && (
          <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
      </Section>

      <div className="grid gap-5 xl:grid-cols-[340px_1fr]">
        {/* ── Source registry + schema browser ────────── */}
        <div className="space-y-4">
          <Section title="Sources" plane="mercury" className="p-4">
            {!sourcesLoaded ? (
              <LoadingRows rows={3} />
            ) : sources.length === 0 ? (
              <EmptyState glyph="◇" title="No sources yet" hint="Register a CSV/JSON file or ask the Command Center to connect data." />
            ) : (
              <div className="space-y-2">
                {sources.map((source) => (
                  <div
                    key={source.id}
                    className={cn(
                      'group cursor-pointer rounded-xl border px-3 py-2.5 transition-all',
                      activeSource?.id === source.id
                        ? 'border-plane-mercury/40 bg-plane-mercury/10 plane-glow-mercury'
                        : 'border-border/60 hover:border-plane-mercury/30 hover:bg-plane-mercury/5'
                    )}
                    onClick={() => setActiveSource(source)}
                  >
                    <div className="flex items-center gap-2">
                      <Database className="h-3.5 w-3.5 shrink-0 text-plane-mercury" />
                      <span className="truncate text-xs font-medium">{source.name}</span>
                      <span
                        className={cn(
                          'ml-auto rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider',
                          source.status === 'connected' ? 'bg-plane-venus/15 text-plane-venus' : 'bg-destructive/15 text-destructive'
                        )}
                      >
                        {source.status}
                      </span>
                      <button
                        className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          void removeSource(source.id);
                        }}
                        aria-label="Remove source"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-muted-foreground">
                      <Mono>{source.dialect}</Mono>
                      <span>{source.tables.length} tables</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          {activeSource && engineeringVisible && (
            <Section title="Schema" plane="mercury" subtitle={activeSource.name} className="p-4">
              <div className="makos-scroll max-h-80 space-y-1.5 overflow-y-auto pr-1">
                {activeSource.tables.map((table) => (
                  <div key={table.name} className="rounded-lg border border-border/50">
                    <button
                      className="flex w-full items-center gap-2 px-3 py-2 text-left"
                      onClick={() => setExpandedTable(expandedTable === table.name ? null : table.name)}
                    >
                      <motion.span animate={{ rotate: expandedTable === table.name ? 90 : 0 }} transition={{ duration: 0.2 }}>
                        <ChevronRight className="h-3 w-3 text-muted-foreground" />
                      </motion.span>
                      <span className="font-mono text-xs text-plane-mercury">{table.name}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">{table.rowCount} rows</span>
                    </button>
                    <AnimatePresenceCollapsed expanded={expandedTable === table.name}>
                      <div className="space-y-1 px-3 pb-2.5">
                        {table.columns.map((col) => (
                          <div key={col.name} className="flex items-center gap-2 text-[11px]">
                            <Key className={cn('h-2.5 w-2.5', col.isPrimaryKey ? 'text-plane-mercury' : 'opacity-0')} />
                            <span className="font-mono text-foreground/90">{col.name}</span>
                            <span className="ml-auto font-mono text-[10px] text-muted-foreground">{col.type}</span>
                          </div>
                        ))}
                        <button
                          className="mt-1 w-full rounded-md border border-plane-mercury/25 bg-plane-mercury/5 py-1 text-[10px] text-plane-mercury transition-colors hover:bg-plane-mercury/15"
                          onClick={() => {
                            setSql(`SELECT *\nFROM ${table.name}\nLIMIT 20`);
                          }}
                        >
                          load into SQL editor →
                        </button>
                      </div>
                    </AnimatePresenceCollapsed>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>

        {/* ── Analytics workbench ─────────────────────── */}
        <div className="space-y-4">
          <Section
            title="Ask your data"
            subtitle="Ask in plain language — the system frames the question, runs it safely, and explains what it found."
            plane="mercury"
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void analyze()}
                placeholder={activeSource ? `Ask about ${activeSource.name}…` : 'Connect a source first'}
                disabled={!activeSource}
                className="border-border/70 bg-[var(--mk-input)]"
              />
              <Button onClick={() => void analyze()} disabled={!activeSource || !question.trim() || analyzing} className="gap-2 whitespace-nowrap">
                {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                Analyze
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SAMPLE_QUESTIONS.map((q) => (
                <button
                  key={q}
                  onClick={() => setQuestion(q)}
                  className="rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground transition-colors hover:border-plane-mercury/40 hover:text-plane-mercury"
                >
                  {q}
                </button>
              ))}
            </div>

            {analyzing && (
              <div className="mt-4 flex items-center gap-3 rounded-xl border border-plane-mercury/25 bg-plane-mercury/5 px-4 py-3 text-xs text-plane-mercury">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Framing the question · running it safely · explaining the findings…</span>
              </div>
            )}

            {analysis && (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-4 space-y-4">
                <div className="rounded-xl border border-border/60 bg-[var(--mk-input)] p-3">
                  <div className="mb-1.5 flex items-center gap-2 text-[10px] uppercase tracking-widest text-muted-foreground">
                    <Sparkles className="h-3 w-3 text-plane-mercury" /> answer · {analysis.rowCount} rows · {formatDuration(analysis.durationMs)}
                  </div>
                  {engineeringVisible && <pre className="makos-scroll overflow-x-auto font-mono text-[11px] leading-relaxed text-plane-mercury">{analysis.sql}</pre>}
                </div>
                <div className="makos-md rounded-xl border border-border/60 bg-[var(--mk-raised)] px-4 py-3 text-sm">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{analysis.narrative}</ReactMarkdown>
                </div>
                {analysis.chart && (
                  <div className="makos-panel-inset p-4">
                    <ChartRenderer spec={analysis.chart} />
                  </div>
                )}
                <DataTable columns={analysis.columns} rows={analysis.rows} maxHeight={280} />
              </motion.div>
            )}
          </Section>

            {engineeringVisible && (
          <Section
            title="SQL console"
            subtitle="For the administrator — direct, read-only execution with the guard rail. Business roles ask in plain language instead."
            plane="mercury"
          >
            {sharedQuery && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-2 flex items-start gap-2 rounded-lg border border-plane-mercury/40 bg-plane-mercury/10 px-3 py-2 text-[11px] text-plane-mercury"
              >
                <LinkIcon className="mt-0.5 h-3 w-3 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Shared query loaded</div>
                  {sharedQuery.startsWith('http') ? (
                    <input
                      readOnly
                      value={sharedQuery}
                      onFocus={(e) => e.currentTarget.select()}
                      className="mt-1 w-full truncate rounded border border-border/60 bg-[var(--mk-input)] px-2 py-1 font-mono text-[10px] text-foreground"
                    />
                  ) : (
                    <div className="mt-0.5 font-mono text-[10px] opacity-80 line-clamp-2">{sharedQuery.replace(/\s+/g, ' ').slice(0, 120)}</div>
                  )}
                </div>
                <button
                  onClick={clearSharedQuery}
                  className="shrink-0 rounded p-0.5 hover:bg-plane-mercury/20"
                  aria-label="Dismiss shared query banner"
                  title="Dismiss"
                >
                  <X className="h-3 w-3" />
                </button>
              </motion.div>
            )}
            <div className="space-y-2">
              <Textarea
                value={sql}
                onChange={(e) => setSql(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void runSql();
                }}
                placeholder="-- ⌘/Ctrl+Enter to run (SELECT only)
SELECT category, SUM(unit_price) AS value
FROM products
GROUP BY category
ORDER BY value DESC"
                className="min-h-[110px] border-border/70 bg-[var(--mk-input)] font-mono text-xs"
                spellCheck={false}
              />
              <div className="flex items-center gap-2">
                <Button onClick={() => void runSql()} disabled={!activeSource || !sql.trim() || running} className="gap-2">
                  {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  Execute
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void saveCurrentAsQuery()}
                  disabled={!sql.trim() || savedQuerySaving}
                  className="gap-1.5 text-[11px]"
                  title="Save this SQL as a named, tagged, recallable query in the library below"
                >
                  {savedQuerySaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Bookmark className="h-3 w-3" />} Save
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void shareQuery(sql)}
                  disabled={!sql.trim()}
                  className="gap-1.5 text-[11px]"
                  title="Copy shareable deep-link with this SQL encoded in the URL hash"
                >
                  <Share2 className="h-3 w-3" /> Share
                </Button>
                <span className="text-[10px] text-muted-foreground">⌘/Ctrl + Enter</span>
              </div>
            </div>
            {queryResult && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-4 space-y-3">
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <PlaneBadge plane="mercury" size="sm" />
                  {queryResult.rowCount} rows · {formatDuration(queryResult.durationMs)}
                  {queryResult.chart && <span>· chart attached</span>}
                </div>
                {queryResult.chart && (
                  <div className="makos-panel-inset p-4">
                    <ChartRenderer spec={queryResult.chart} height={240} />
                  </div>
                )}
                <DataTable columns={queryResult.columns} rows={queryResult.rows} maxHeight={280} />
              </motion.div>
            )}
          </Section>
            )}

          {/* ── Query history + favorites (engineering) ───────────── */}
          {engineeringVisible && (
          <Section
            title="Query history"
            subtitle="Every executed statement — console + generated analytics — persisted locally. Star the useful ones."
            plane="mercury"
            actions={
              history.length > 0 && historyTab === 'recent' ? (
                <button
                  className="flex items-center gap-1 rounded-lg border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground transition-colors hover:text-destructive"
                  onClick={() => {
                    setHistory([]);
                    saveHistory([]);
                  }}
                >
                  <X className="h-3 w-3" /> clear
                </button>
              ) : undefined
            }
          >
            <div className="mb-3 flex items-center gap-1 rounded-lg border border-border/60 bg-[var(--mk-input-soft)] p-0.5 w-fit">
              <button
                onClick={() => setHistoryTab('recent')}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-all',
                  historyTab === 'recent' ? 'bg-plane-mercury/15 text-plane-mercury' : 'text-muted-foreground hover:text-foreground'
                )}
                aria-pressed={historyTab === 'recent'}
              >
                <History className="h-3 w-3" /> Recent {history.length > 0 && <span className="opacity-60">({history.length})</span>}
              </button>
              <button
                onClick={() => setHistoryTab('favorites')}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition-all',
                  historyTab === 'favorites' ? 'bg-plane-mercury/15 text-plane-mercury' : 'text-muted-foreground hover:text-foreground'
                )}
                aria-pressed={historyTab === 'favorites'}
              >
                <Star className="h-3 w-3" /> Favorites {favorites.length > 0 && <span className="opacity-60">({favorites.length})</span>}
              </button>
            </div>

            {historyTab === 'recent' ? (
              history.length === 0 ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-6 text-xs text-muted-foreground">
                  <History className="h-3.5 w-3.5" /> No queries yet — run something in the console above.
                </div>
              ) : (
                <div className="makos-scroll max-h-64 space-y-1.5 overflow-y-auto pr-1">
                  {history.map((entry, i) => (
                    <motion.div
                      key={`${entry.at}-${i}`}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: Math.min(i * 0.03, 0.25) }}
                      className="group flex items-center gap-2 rounded-lg border border-border/50 px-3 py-2 transition-colors hover:border-plane-mercury/30 hover:bg-plane-mercury/5"
                    >
                      <span
                        className={cn('h-1.5 w-1.5 shrink-0 rounded-full', entry.ok ? 'bg-plane-venus' : 'bg-destructive')}
                        title={entry.ok ? 'succeeded' : 'failed'}
                      />
                      <button
                        className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-foreground/90 transition-colors hover:text-plane-mercury"
                        title={`${entry.sql}\n
Click to load into the console`}
                        onClick={() => setSql(entry.sql)}
                      >
                        {entry.sql.replace(/\s+/g, ' ').slice(0, 90)}
                      </button>
                      <span className="hidden shrink-0 text-[10px] text-muted-foreground sm:inline" title={entry.sourceName}>
                        {entry.sourceName.slice(0, 14)}
                      </span>
                      {entry.ok && entry.durationMs !== undefined && (
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{formatDuration(entry.durationMs)}</span>
                      )}
                      <span className="shrink-0 text-[10px] text-muted-foreground">{timeAgo(entry.at)}</span>
                      <button
                        className={cn(
                          'shrink-0 rounded p-1 transition-all hover:scale-110',
                          favorites.includes(entry.sql) ? 'text-plane-mercury' : 'text-muted-foreground opacity-0 group-hover:opacity-100'
                        )}
                        onClick={() => toggleFavorite(entry.sql)}
                        aria-label={favorites.includes(entry.sql) ? 'Remove favorite' : 'Add favorite'}
                        title={favorites.includes(entry.sql) ? 'Unstar' : 'Star'}
                      >
                        <Star className={cn('h-3 w-3', favorites.includes(entry.sql) && 'fill-current')} />
                      </button>
                    </motion.div>
                  ))}
                </div>
              )
            ) : favorites.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-6 text-xs text-muted-foreground">
                <Star className="h-3.5 w-3.5" /> Star queries in Recent to pin them here.
              </div>
            ) : (
              <div className="makos-scroll max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {favorites.map((favSql, i) => (
                  <motion.div
                    key={`${favSql.slice(0, 32)}-${i}`}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: Math.min(i * 0.03, 0.25) }}
                    className="group flex items-center gap-2 rounded-lg border border-plane-mercury/20 bg-plane-mercury/5 px-3 py-2 transition-colors hover:border-plane-mercury/40"
                  >
                    <Star className="h-3 w-3 shrink-0 fill-current text-plane-mercury" />
                    <button
                      className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-foreground/90 transition-colors hover:text-plane-mercury"
                      title={`${favSql}\n\nClick to load into the console`}
                      onClick={() => setSql(favSql)}
                    >
                      {favSql.replace(/\s+/g, ' ').slice(0, 90)}
                    </button>
                    <button
                      className="shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-all hover:scale-110 hover:text-plane-mercury group-hover:opacity-100"
                      onClick={() => void shareQuery(favSql)}
                      aria-label="Copy shareable link"
                      title="Copy shareable deep-link"
                    >
                      <Share2 className="h-3 w-3" />
                    </button>
                    <button
                      className="shrink-0 rounded p-1 text-muted-foreground transition-all hover:scale-110 hover:text-destructive"
                      onClick={() => toggleFavorite(favSql)}
                      aria-label="Remove favorite"
                      title="Remove"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </motion.div>
                ))}
              </div>
            )}
          </Section>
          )}

          {/* ── Saved queries (server-side library) ───────────── */}
          <Section
            title="Saved queries"
            subtitle="Your saved questions — named, tagged and re-runnable from any browser."
            plane="mercury"
            actions={
              savedQueries.length > 0 ? (
                <span className="makos-tabular text-[11px] text-muted-foreground">
                  {savedQueries.length} saved · {savedQueries.filter((q) => q.pinned).length} pinned
                </span>
              ) : undefined
            }
          >
            {(() => {
              const allTags = Array.from(new Set(savedQueries.flatMap((q) => q.tags))).sort();
              const visibleQueries = tagFilter
                ? savedQueries.filter((q) => q.tags.includes(tagFilter))
                : savedQueries;
              return (
                <>
                  {allTags.length > 0 && (
                    <div className="mb-3 flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => setTagFilter(null)}
                        className={cn(
                          'rounded-md border px-2 py-0.5 text-[10px] transition-colors',
                          tagFilter === null
                            ? 'border-plane-mercury/40 bg-plane-mercury/15 text-plane-mercury'
                            : 'border-border/60 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        all {savedQueries.length}
                      </button>
                      {allTags.map((tag) => (
                        <button
                          key={tag}
                          onClick={() => setTagFilter(tag === tagFilter ? null : tag)}
                          className={cn(
                            'flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] transition-colors',
                            tagFilter === tag
                              ? 'border-plane-mercury/40 bg-plane-mercury/15 text-plane-mercury'
                              : 'border-border/60 text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <Tag className="h-2.5 w-2.5" /> {tag}
                        </button>
                      ))}
                    </div>
                  )}

                  {!savedQueriesLoaded ? (
                    <LoadingRows rows={3} />
                  ) : savedQueries.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-8 text-xs text-muted-foreground">
                      <Bookmark className="h-3.5 w-3.5" /> No saved questions yet — ask one above, then save it here for the whole team.
                    </div>
                  ) : visibleQueries.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-8 text-xs text-muted-foreground">
                      <Tag className="h-3.5 w-3.5" /> No saved questions tagged "{tagFilter}".
                    </div>
                  ) : (
                    <div className="makos-scroll max-h-80 space-y-1.5 overflow-y-auto pr-1">
                      <AnimatePresence mode="popLayout">
                        {visibleQueries.map((q, i) => (
                          <motion.div
                            key={q.id}
                            layout
                            initial={{ opacity: 0, y: -6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{ duration: 0.22, delay: Math.min(i * 0.025, 0.2) }}
                            className={cn(
                              'group flex flex-col gap-1.5 rounded-lg border px-3 py-2.5 transition-colors',
                              q.pinned
                                ? 'border-plane-mercury/40 bg-plane-mercury/[0.06]'
                                : 'border-border/50 hover:border-plane-mercury/30 hover:bg-plane-mercury/5'
                            )}
                          >
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => void togglePin(q)}
                                className={cn(
                                  'shrink-0 rounded p-1 transition-all hover:scale-110',
                                  q.pinned ? 'text-plane-mercury' : 'text-muted-foreground/60 opacity-0 group-hover:opacity-100'
                                )}
                                aria-label={q.pinned ? 'Unpin' : 'Pin to top'}
                                title={q.pinned ? 'Unpin' : 'Pin to top'}
                              >
                                <Pin className={cn('h-3 w-3', q.pinned && 'fill-current')} />
                              </button>
                              <button
                                className="min-w-0 flex-1 truncate text-left text-xs font-medium text-foreground/90 transition-colors hover:text-plane-mercury"
                                title={q.name}
                                onClick={() => loadSavedIntoConsole(q)}
                              >
                                {q.name}
                              </button>
                              {q.runCount > 0 && (
                                <span className="shrink-0 rounded-full bg-plane-mercury/10 px-1.5 py-0.5 font-mono text-[9px] text-plane-mercury">
                                  ×{q.runCount}
                                </span>
                              )}
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                {q.lastRunAt ? timeAgo(q.lastRunAt) : 'never run'}
                              </span>
                            </div>
                            {q.description && (
                              <p className="pl-6 text-[11px] text-muted-foreground line-clamp-1">{q.description}</p>
                            )}
                            <div className="flex items-center gap-1.5 pl-6">
                              <button
                                onClick={() => loadSavedIntoConsole(q)}
                                className="font-mono text-[10px] text-muted-foreground transition-colors hover:text-plane-mercury truncate flex-1 text-left"
                                title={q.sqlText}
                              >
                                {q.sqlText.replace(/\s+/g, ' ').slice(0, 100)}
                              </button>
                            </div>
                            {q.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 pl-6">
                                {q.tags.map((t) => (
                                  <span key={t} className="rounded border border-border/40 px-1.5 py-0 text-[9px] text-muted-foreground">
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="flex items-center gap-1 pl-6 opacity-0 transition-opacity group-hover:opacity-100">
                              <button
                                onClick={() => void runSaved(q)}
                                disabled={savedQueryRunningId === q.id}
                                className="flex items-center gap-1 rounded border border-plane-mercury/30 px-2 py-0.5 text-[10px] text-plane-mercury transition-colors hover:bg-plane-mercury/10 disabled:opacity-50"
                                title="Run this query now"
                              >
                                {savedQueryRunningId === q.id ? (
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <Play className="h-2.5 w-2.5" />
                                )}
                                run
                              </button>
                              <button
                                onClick={() => openEditDialog(q)}
                                className="flex items-center gap-1 rounded border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                                title="Edit name, tags, SQL"
                              >
                                <Pencil className="h-2.5 w-2.5" /> edit
                              </button>
                              <button
                                onClick={() => void deleteSaved(q.id)}
                                className="flex items-center gap-1 rounded border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:text-destructive"
                                title="Delete this saved query"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          </motion.div>
                        ))}
                      </AnimatePresence>
                    </div>
                  )}
                </>
              );
            })()}
          </Section>
        </div>
      </div>
      {/* ── Saved-query edit dialog ─────────────── */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="max-w-2xl border-plane-mercury/30 bg-[var(--mk-sunken)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-plane-mercury">
              <Bookmark className="h-4 w-4" /> Edit saved query
            </DialogTitle>
            <DialogDescription>
              Rename, tag, or refactor the SQL. Tags are comma-separated.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <label className="text-[11px] font-medium text-muted-foreground">Name</label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                placeholder="e.g. Quarterly revenue trend"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-muted-foreground">Description (optional)</label>
              <Input
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="What this query answers"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-muted-foreground">Tags (comma-separated)</label>
              <Input
                value={editTags}
                onChange={(e) => setEditTags(e.target.value)}
                placeholder="revenue, quarterly, kpi"
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-muted-foreground">SQL</label>
              <Textarea
                value={editSql}
                onChange={(e) => setEditSql(e.target.value)}
                placeholder="SELECT ..."
                className="mt-1 min-h-[140px] border-border/70 bg-[var(--mk-input)] font-mono text-xs"
                spellCheck={false}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setEditDialogOpen(false)} disabled={savedQuerySaving}>
              Cancel
            </Button>
            <Button onClick={() => void saveEdit()} disabled={savedQuerySaving} className="gap-1.5">
              {savedQuerySaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AnimatePresenceCollapsed({
  expanded,
  children,
}: {
  expanded: boolean;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      initial={false}
      animate={{ height: expanded ? 'auto' : 0, opacity: expanded ? 1 : 0 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      style={{ overflow: 'hidden' }}
    >
      {children}
    </motion.div>
  );
}
