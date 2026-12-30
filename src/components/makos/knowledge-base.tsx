'use client';

// ═══════════════════════════════════════════════════════════════════════════
// knowledge-base.tsx — Venus · Knowledge Base (knowledge-surface design).
// Document corpus · upload/URL/text ingestion · chunk & vector inspector ·
// hybrid retrieval playground with per-lane scores and citations.
// ═══════════════════════════════════════════════════════════════════════════

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpenText, Upload, Link2, FileText, Trash2, Loader2, Search,
  Layers, Sparkles, Plus, X, Settings2, RefreshCw, Save, Wand2,
  ChevronLeft, ChevronRight, BookOpen, Highlighter, BrainCircuit, ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  makos, formatBytes, timeAgo,
  type DocumentView,
} from '@/lib/makos-client';
import { Section, Stat, EmptyState, Mono, LoadingRows } from './legacy-shared';
import { SuperRagPanel } from './super-rag-panel';
import { useRoleScope } from './os/role-scope';
import { useOsStore } from './os/os-store';

/** Display helper — content passages are stored with light structural
 *  markup; on screen we show clean prose, never the markup symbols. */
export function displayPlain(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, '$1$2')
    .replace(/^>\s?/gm, '')
    .replace(/^```.*$/gm, '')
    .replace(/^[-*_]{3,}\s*$/gm, '')
    .replace(/^-{2,}\s*$/gm, '');
}

/** The unified intelligence band — the base architecture of the Knowledge
 *  surface (v0.19). One intelligence, one base: the company's knowledge,
 *  its knowledge map and its expert rules all resolve through the KEV
 *  decision model at the center, with retrieval, document context and the
 *  data pipelines working simultaneously behind it. Business language
 *  throughout — the engineering runs at the back and is never shown in
 *  front. Administrators may step behind it; everyone else simply receives
 *  the verified answer. */
function KevCoreBand({ onOpenArchitecture }: { onOpenArchitecture?: () => void }) {
  const flow = [
    { label: 'Company knowledge', hint: 'documents, data and facts as one' },
    { label: 'The knowledge map', hint: 'how it all connects' },
    { label: 'Company experts', hint: 'rules and judgement' },
    { label: 'KEV decision model', hint: 'the reasoning core', center: true },
    { label: 'Verified answer', hint: 'every claim traceable' },
  ];
  const working = [
    { label: 'Grounded retrieval', hint: 'the right passage, cited' },
    { label: 'Document context', hint: 'files read in full context' },
    { label: 'Live data pipelines', hint: 'the numbers as they are' },
  ];
  return (
    <div className="relative overflow-hidden rounded-2xl border border-plane-venus/25 bg-gradient-to-r from-plane-venus/[0.07] via-transparent to-plane-core/[0.07] px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-plane-venus">
          <BrainCircuit className="h-4 w-4" />
          One intelligence — the KEV decision model at the center of every answer
        </div>
        {onOpenArchitecture && (
          <button
            type="button"
            onClick={onOpenArchitecture}
            className="inline-flex items-center gap-1 rounded-lg border border-plane-venus/30 bg-plane-venus/[0.08] px-2.5 py-1 text-[11px] font-medium text-plane-venus transition-colors hover:bg-plane-venus/[0.16]"
          >
            View the architecture
            <ChevronRight className="h-3 w-3" />
          </button>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {flow.map((s, i) => (
          <Fragment key={s.label}>
            {i > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" aria-hidden />}
            <span
              className={
                s.center
                  ? 'inline-flex items-center gap-1.5 rounded-lg border border-plane-venus/60 bg-plane-venus/[0.14] px-3 py-1.5 text-[11.5px] font-semibold text-plane-venus shadow-[0_0_18px_-8px_var(--mk-accent)]'
                  : 'inline-flex items-center gap-1.5 rounded-lg border border-border bg-[var(--mk-raised)] px-2.5 py-1 text-[11.5px] text-foreground/90'
              }
            >
              {s.center && <ShieldCheck className="h-3.5 w-3.5" />}
              {s.label}
              <span className="text-[9.5px] font-normal text-muted-foreground">{s.hint}</span>
            </span>
          </Fragment>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border/60 pt-2">
        <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          Working as one, behind every answer
        </span>
        {working.map((w) => (
          <span
            key={w.label}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-[var(--mk-sunken)] px-2.5 py-[3px] text-[10.5px] text-foreground/80"
          >
            <span className="h-1 w-1 rounded-full bg-plane-venus/80" aria-hidden />
            {w.label}
            <span className="text-[9px] font-normal text-muted-foreground">{w.hint}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

interface RetrievalPlayground {
  hits: Array<{
    documentTitle: string;
    ordinal: number;
    score: number;
    vectorScore: number;
    keywordScore: number;
    content: string;
  }>;
  strategy: string;
  durationMs: number;
  corpus: { documents: number };
}

interface VenusSettingsView {
  chunkStrategy: string;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  reranking: boolean;
  embeddingModel: string;
  vectorStoreProvider: string;
  readyDocuments: number;
}

interface ChunkDetail {
  id: string;
  title: string;
  status: string;
  chunkCount: number;
  charCount: number;
  chunks: Array<{ id: string; ordinal: number; content: string; tokenCount: number; vectorPreview: number[]; vectorDim: number }>;
}

export function KnowledgeBase() {
  const [documents, setDocuments] = useState<DocumentView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<ChunkDetail | null>(null);
  const [query, setQuery] = useState('');
  const [retrieving, setRetrieving] = useState(false);
  const [playground, setPlayground] = useState<RetrievalPlayground | null>(null);
  const [ingesting, setIngesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Corpus filter state
  const [corpusSearch, setCorpusSearch] = useState('');
  const [corpusStatus, setCorpusStatus] = useState<'all' | 'ready' | 'failed'>('all');

  // ── Document Reader state (document-reader design) ─────────────────
  const [readerOpen, setReaderOpen] = useState(false);
  const [readerDoc, setReaderDoc] = useState<{
    id: string; title: string; status: string; sourceType: string;
    sourceUrl: string | null; extension: string; charCount: number;
    chunkCount: number; mimeType: string;
    metadata: Record<string, unknown>; createdAt: string;
  } | null>(null);
  const [readerChunks, setReaderChunks] = useState<Array<{
    id: string; ordinal: number; content: string;
    tokenCount: number; matches: number; queryTokens?: string[];
  }>>([]);
  const [readerQuery, setReaderQuery] = useState('');
  const [readerOffset, setReaderOffset] = useState(0);
  const [readerLimit] = useState(20);
  const [readerTotal, setReaderTotal] = useState(0);
  const [readerTotalMatches, setReaderTotalMatches] = useState(0);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerActiveChunkId, setReaderActiveChunkId] = useState<string | null>(null);
  // RAG settings state (re-chunk on change — knowledge-plane conventions)
  const [settings, setSettings] = useState<VenusSettingsView | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [rechunkingId, setRechunkingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [urlValue, setUrlValue] = useState('');
  const [textValue, setTextValue] = useState('');
  const [textTitle, setTextTitle] = useState('');

  const refresh = useCallback(async () => {
    try {
      const docs = await makos.documents();
      setDocuments(docs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load documents');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Load RAG settings once (workspace-scoped, per-workspace configuration)
  useEffect(() => {
    makos
      .venusSettings()
      .then((s) => setSettings(s))
      .catch(() => setSettings(null));
  }, []);

  const patchSettings = useCallback(
    (patch: Partial<VenusSettingsView>) => {
      setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
      setSettingsDirty(true);
    },
    []
  );

  const saveSettings = useCallback(
    async (rechunk: boolean) => {
      if (!settings || savingSettings) return;
      setSavingSettings(true);
      setError(null);
      try {
        const result = await makos.updateVenusSettings({
          chunkStrategy: settings.chunkStrategy,
          chunkSize: settings.chunkSize,
          chunkOverlap: settings.chunkOverlap,
          topK: settings.topK,
          reranking: settings.reranking,
          rechunk,
        });
        setSettings(result);
        setSettingsDirty(false);
        if (rechunk) {
          const totalNew = result.rechunked.reduce((a, r) => a + r.newChunkCount, 0);
          toast.success('Settings applied — corpus re-chunked', {
            description: `${result.rechunked.length} document${result.rechunked.length === 1 ? '' : 's'} re-embedded · ${totalNew} chunks on the new ${result.chunkStrategy} profile${result.rechunkFailed > 0 ? ` · ${result.rechunkFailed} failed` : ''}`,
          });
          await refresh();
          if (selected) {
            const updated = await makos.document(selected.id);
            setSelected(updated);
          }
        } else {
          toast.success('RAG settings saved', {
            description: `New documents will use ${result.chunkStrategy} · ${result.chunkSize}/${result.chunkOverlap} · top-${result.topK}.`,
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save settings');
      } finally {
        setSavingSettings(false);
      }
    },
    [settings, savingSettings, refresh, selected]
  );

  const rechunkOne = useCallback(
    async (id: string) => {
      if (rechunkingId) return;
      setRechunkingId(id);
      try {
        const result = await makos.rechunkDocument(id);
        toast.success('Document re-chunked', {
          description: `${result.title}: ${result.oldChunkCount} → ${result.newChunkCount} chunks (${result.strategy} · ${result.chunkSize}/${result.chunkOverlap}).`,
        });
        await refresh();
        const updated = await makos.document(id);
        setSelected(updated);
      } catch (err) {
        toast.error('Re-chunk failed', {
          description: err instanceof Error ? err.message : 'Unknown error',
        });
      } finally {
        setRechunkingId(null);
      }
    },
    [rechunkingId, refresh]
  );

  const ingestFile = useCallback(
    async (file: File) => {
      setIngesting(true);
      setError(null);
      try {
        await makos.uploadDocument(file);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setIngesting(false);
      }
    },
    [refresh]
  );

  const ingestUrl = useCallback(async () => {
    if (!urlValue.trim()) return;
    setIngesting(true);
    setError(null);
    try {
      await makos.ingestUrl(urlValue.trim());
      setUrlValue('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'URL ingestion failed');
    } finally {
      setIngesting(false);
    }
  }, [urlValue, refresh]);

  const ingestText = useCallback(async () => {
    if (!textValue.trim()) return;
    setIngesting(true);
    setError(null);
    try {
      await makos.ingestText(textTitle.trim() || 'Untitled note', textValue);
      setTextValue('');
      setTextTitle('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Text ingestion failed');
    } finally {
      setIngesting(false);
    }
  }, [textTitle, textValue, refresh]);

  const retrieve = useCallback(async () => {
    if (!query.trim() || retrieving) return;
    setRetrieving(true);
    setPlayground(null);
    try {
      const result = await makos.ragQuery(query.trim(), 5);
      setPlayground(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrieval failed');
    } finally {
      setRetrieving(false);
    }
  }, [query, retrieving]);

  const openDocument = useCallback(async (id: string) => {
    setSelected(null);
    try {
      const detail = await makos.document(id);
      setSelected(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open document');
    }
  }, []);

  const removeDocument = useCallback(
    async (id: string) => {
      await makos.deleteDocument(id);
      if (selected?.id === id) setSelected(null);
      if (readerDoc?.id === id) {
        setReaderOpen(false);
        setReaderDoc(null);
      }
      await refresh();
    },
    [refresh, selected, readerDoc]
  );

  // ── Document Reader handlers (document-reader design) ──────────────

  const loadReaderPage = useCallback(async (
    docId: string,
    offset: number,
    queryStr: string
  ) => {
    setReaderLoading(true);
    try {
      const result = await makos.readDocumentChunks(docId, {
        limit: readerLimit,
        offset,
        query: queryStr || undefined,
      });
      setReaderDoc(result.document);
      setReaderChunks(result.chunks);
      setReaderOffset(result.offset);
      setReaderTotal(result.total);
      setReaderTotalMatches(result.totalMatches);
      setReaderActiveChunkId(result.chunks[0]?.id ?? null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load document');
    } finally {
      setReaderLoading(false);
    }
  }, [readerLimit]);

  const openReader = useCallback(async (docId: string) => {
    setReaderOpen(true);
    setReaderQuery('');
    setReaderOffset(0);
    await loadReaderPage(docId, 0, '');
  }, [loadReaderPage]);

  const closeReader = useCallback(() => {
    setReaderOpen(false);
  }, []);

  const applyReaderQuery = useCallback(async () => {
    if (!readerDoc) return;
    setReaderOffset(0);
    await loadReaderPage(readerDoc.id, 0, readerQuery);
  }, [readerDoc, readerQuery, loadReaderPage]);

  const clearReaderQuery = useCallback(async () => {
    if (!readerDoc) return;
    setReaderQuery('');
    setReaderOffset(0);
    await loadReaderPage(readerDoc.id, 0, '');
  }, [readerDoc, loadReaderPage]);

  const readerNextPage = useCallback(async () => {
    if (!readerDoc) return;
    const next = readerOffset + readerLimit;
    if (next >= readerTotal) return;
    await loadReaderPage(readerDoc.id, next, readerQuery);
  }, [readerDoc, readerOffset, readerLimit, readerTotal, readerQuery, loadReaderPage]);

  const readerPrevPage = useCallback(async () => {
    if (!readerDoc || readerOffset === 0) return;
    const prev = Math.max(0, readerOffset - readerLimit);
    await loadReaderPage(readerDoc.id, prev, readerQuery);
  }, [readerDoc, readerOffset, readerLimit, readerQuery, loadReaderPage]);

  // Keyboard nav: ←/→ to walk chunks within the page, Shift+←/→ to walk pages
  useEffect(() => {
    if (!readerOpen || readerChunks.length === 0) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      // Ignore when typing in an input/textarea
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      e.preventDefault();
      const curIdx = readerChunks.findIndex((c) => c.id === readerActiveChunkId);
      if (e.key === 'ArrowRight') {
        if (curIdx < readerChunks.length - 1) {
          setReaderActiveChunkId(readerChunks[curIdx + 1].id);
        } else {
          void readerNextPage();
        }
      } else {
        if (curIdx > 0) {
          setReaderActiveChunkId(readerChunks[curIdx - 1].id);
        } else {
          void readerPrevPage();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [readerOpen, readerChunks, readerActiveChunkId, readerNextPage, readerPrevPage]);

  // Scroll the active chunk into view in the reader
  useEffect(() => {
    if (!readerOpen || !readerActiveChunkId) return;
    const el = document.querySelector(`[data-reader-chunk="${readerActiveChunkId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [readerOpen, readerActiveChunkId]);

  /** Highlight matches inside a chunk's content using the queryTokens. */
  const highlightContent = useCallback((content: string, tokens?: string[]) => {
    // Clean prose first — structural markup never reaches the reader.
    const plain = displayPlain(content);
    if (!tokens || tokens.length === 0) return plain;
    // Build a single combined regex of all query tokens (case-insensitive)
    const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = plain.split(re);
    return parts.map((part, i) =>
      tokens.some((t) => t.toLowerCase() === part.toLowerCase())
        ? `<mark class="makos-reader-mark" key="${i}">${part}</mark>`
        : part
    ).join('');
  }, []);

  const totalChunks = documents.reduce((a, d) => a + d.chunkCount, 0);
  const readyDocs = documents.filter((d) => d.status === 'ready').length;
  const failedDocs = documents.filter((d) => d.status === 'failed').length;

  // Corpus filter — search over title/extension/source + status chips
  const visibleDocuments = useMemo(() => {
    const q = corpusSearch.trim().toLowerCase();
    return documents.filter((doc) => {
      if (corpusStatus !== 'all' && doc.status !== corpusStatus) return false;
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.extension.toLowerCase().includes(q) ||
        doc.sourceType.toLowerCase().includes(q)
      );
    });
  }, [documents, corpusSearch, corpusStatus]);

  /* v0.18 — within-section abstraction: engineering panels (retrieval
     tuning, the playground, the passage inspector) are administrator
     surfaces. Every other role sees the business view: documents, grounded
     answers, citations — the engineering stays under the hood.
     v0.19 — the architecture door is admin-only too: the base intelligence
     (the reasoning core) stays behind the business view for everyone else. */
  const { tier } = useRoleScope();
  const engineeringVisible = tier === 'admin' || tier === 'owner';

  return (
    <div className="space-y-5">
      <KevCoreBand
        onOpenArchitecture={
          engineeringVisible
            ? () => useOsStore.getState().openApp('reasoning')
            : undefined
        }
      />
      {engineeringVisible && <SuperRagPanel />}
      <Section
        title="Knowledge Base"
        subtitle="Answers drawn straight from your company documents — every claim cited, nothing invented."
        plane="venus"
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.py,.js,.ts,.tsx,.java,.go,.rs,.sql,.log"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void ingestFile(file);
                e.target.value = '';
              }}
            />
            <Button variant="outline" size="sm" className="gap-2" onClick={() => fileRef.current?.click()} disabled={ingesting}>
              {ingesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload document
            </Button>
            <Dialog>
              <DialogTrigger asChild>
                <Button size="sm" className="gap-2">
                  <Plus className="h-3.5 w-3.5" /> Add source
                </Button>
              </DialogTrigger>
              <DialogContent className="border-border/70 bg-[var(--mk-raised)] sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle className="text-sm">Add knowledge source</DialogTitle>
                </DialogHeader>
                <Tabs defaultValue="url">
                  <TabsList className="w-full">
                    <TabsTrigger value="url" className="flex-1 text-xs">Web URL</TabsTrigger>
                    <TabsTrigger value="text" className="flex-1 text-xs">Raw text</TabsTrigger>
                  </TabsList>
                  <TabsContent value="url" className="space-y-3 pt-3">
                    <div className="flex gap-2">
                      <Input
                        value={urlValue}
                        onChange={(e) => setUrlValue(e.target.value)}
                        placeholder="https://example.com/article"
                        className="border-border/70 bg-[var(--mk-input)]"
                      />
                      <Button size="sm" onClick={() => void ingestUrl()} disabled={!urlValue.trim() || ingesting} className="gap-1.5">
                        {ingesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                        Ingest
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Mars reads the page, extracts clean content, then Venus chunks and embeds it (mesh edge mars→venus).
                    </p>
                  </TabsContent>
                  <TabsContent value="text" className="space-y-3 pt-3">
                    <Input
                      value={textTitle}
                      onChange={(e) => setTextTitle(e.target.value)}
                      placeholder="Title (e.g. Q3 strategy notes)"
                      className="border-border/70 bg-[var(--mk-input)]"
                    />
                    <Textarea
                      value={textValue}
                      onChange={(e) => setTextValue(e.target.value)}
                      placeholder="Paste any text — policies, meeting notes, research…"
                      className="min-h-[140px] border-border/70 bg-[var(--mk-input)]"
                    />
                    <Button size="sm" onClick={() => void ingestText()} disabled={!textValue.trim() || ingesting} className="gap-1.5">
                      {ingesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                      Ingest text
                    </Button>
                  </TabsContent>
                </Tabs>
              </DialogContent>
            </Dialog>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Documents" value={documents.length} plane="venus" hint={`${readyDocs} ready`} />
          <Stat label="Chunks" value={totalChunks} plane="venus" hint="embedded vectors" />
          <Stat label="Embedder" value={settings?.embeddingModel ?? 'hybrid-v1'} plane="venus" hint="384-dim hashed TF" />
          <Stat
            label="Chunk profile"
            value={settings ? `${settings.chunkSize}/${settings.chunkOverlap}` : '—'}
            plane="venus"
            hint={settings ? `${settings.chunkStrategy} · top-${settings.topK}${settings.reranking ? ' · RRF' : ''}` : 'loading…'}
          />
        </div>
        {error && (
          <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>
        )}
      </Section>

      {/* ── RAG engine settings (administrator surface — v0.18 abstraction) ── */}
      {engineeringVisible && settings && (
        <Section
          title="RAG engine settings"
          plane="venus"
          className="makos-hud"
          subtitle={`The retrieval profile — ${settings.readyDocuments} ready document${settings.readyDocuments === 1 ? '' : 's'} follow the active strategy. Save and re-chunk to migrate the corpus.`}
          actions={
            <div className="flex items-center gap-2">
              {settingsDirty && (
                <span className="flex items-center gap-1 rounded-full bg-plane-venus/15 px-2 py-0.5 text-[10px] font-medium text-plane-venus">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-plane-venus opacity-60" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-plane-venus" />
                  </span>
                  unsaved changes
                </span>
              )}
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => void saveSettings(false)}
                disabled={!settingsDirty || savingSettings}
                title="Save without touching existing chunks — new documents will use this profile"
              >
                {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save only
              </Button>
              <Button
                size="sm"
                className={cn('gap-1.5', savingSettings && settings.readyDocuments > 0 && 'makos-stripes')}
                onClick={() => void saveSettings(true)}
                disabled={savingSettings || settings.readyDocuments === 0}
                title="Save and re-chunk every ready document onto the new profile"
              >
                {savingSettings ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                Save &amp; re-chunk corpus
              </Button>
            </div>
          }
        >
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
            {/* Strategy + reranking column */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <Settings2 className="h-3.5 w-3.5 text-plane-venus" />
                    Chunk strategy
                  </div>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">Recursive character split or paragraph-aware semantic merge.</p>
                </div>
                <Select
                  value={settings.chunkStrategy}
                  onValueChange={(v) => patchSettings({ chunkStrategy: v })}
                >
                  <SelectTrigger className="h-8 w-[130px] shrink-0 border-border/60 bg-[var(--mk-input)] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="border-border/70 bg-[var(--mk-raised)]">
                    <SelectItem value="character" className="text-xs">character</SelectItem>
                    <SelectItem value="semantic" className="text-xs">semantic</SelectItem>
                    <SelectItem value="token" className="text-xs">token</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-border/60 bg-[var(--mk-input-soft)] px-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-medium">Hybrid reranking</div>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">Fuse cosine + BM25 lanes with RRF before context assembly.</p>
                </div>
                <Switch
                  checked={settings.reranking}
                  onCheckedChange={(v) => patchSettings({ reranking: v })}
                  aria-label="Toggle hybrid reranking"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-xs font-medium">Retrieval top-K</div>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">Chunks injected per query (1–20).</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Slider
                    value={[settings.topK]}
                    min={1}
                    max={20}
                    step={1}
                    onValueChange={([v]) => patchSettings({ topK: v })}
                    className="w-24"
                    aria-label="Retrieval top-K"
                  />
                  <span className="w-6 text-right font-mono text-xs tabular-nums text-plane-venus">{settings.topK}</span>
                </div>
              </div>
            </div>

            {/* Chunk geometry column */}
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <div className="text-xs font-medium">Chunk size</div>
                  <span className="font-mono text-xs tabular-nums text-plane-venus">{settings.chunkSize} chars</span>
                </div>
                <Slider
                  value={[settings.chunkSize]}
                  min={200}
                  max={1000}
                  step={50}
                  onValueChange={([v]) => patchSettings({ chunkSize: v })}
                  className="mt-2"
                  aria-label="Chunk size in characters"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">Upper bound per chunk (embedder limit 1000).</p>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <div className="text-xs font-medium">Chunk overlap</div>
                  <span className="font-mono text-xs tabular-nums text-plane-venus">{settings.chunkOverlap} chars</span>
                </div>
                <Slider
                  value={[settings.chunkOverlap]}
                  min={0}
                  max={500}
                  step={10}
                  onValueChange={([v]) => patchSettings({ chunkOverlap: v })}
                  className="mt-2"
                  aria-label="Chunk overlap in characters"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">Carried context between neighbouring chunks.</p>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-plane-venus/20 bg-plane-venus/5 px-3 py-2 text-[10px] leading-relaxed text-muted-foreground">
                <Layers className="h-3.5 w-3.5 shrink-0 text-plane-venus" />
                <span>
                  Profile <Mono className="text-plane-venus">{settings.chunkStrategy} · {settings.chunkSize}/{settings.chunkOverlap}</Mono> · embedder <Mono>{settings.embeddingModel}</Mono> · store <Mono>{settings.vectorStoreProvider}</Mono>
                </span>
              </div>
            </div>
          </div>
        </Section>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        {/* ── Corpus ─────────────────────────────────── */}
        <Section
          title="Corpus"
          plane="venus"
          subtitle="Click a document to inspect its chunks and vectors."
        >
          {/* Corpus search + status filter */}
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={corpusSearch}
                onChange={(e) => setCorpusSearch(e.target.value)}
                placeholder="Filter by title, extension, source…"
                className="h-8 border-border/60 bg-[var(--mk-input)] pl-8 text-xs"
              />
              {corpusSearch && (
                <button
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  onClick={() => setCorpusSearch('')}
                  aria-label="Clear corpus filter"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border/60 bg-[var(--mk-input-soft)] p-0.5">
              {([
                { key: 'all', label: `All ${documents.length}` },
                { key: 'ready', label: `Ready ${readyDocs}` },
                { key: 'failed', label: `Failed ${failedDocs}` },
              ] as const).map((chip) => (
                <button
                  key={chip.key}
                  onClick={() => setCorpusStatus(chip.key)}
                  className={cn(
                    'rounded-md px-2 py-1 text-[10px] font-medium transition-all',
                    corpusStatus === chip.key
                      ? 'bg-plane-venus/15 text-plane-venus'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  aria-pressed={corpusStatus === chip.key}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {!loaded ? (
            <LoadingRows rows={4} />
          ) : documents.length === 0 ? (
            <EmptyState glyph="◈" title="Knowledge base is empty" hint="Upload documents, ingest a URL, or just chat — the mesh auto-ingests analyses and generated artifacts." />
          ) : visibleDocuments.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-8 text-xs text-muted-foreground">
              <Search className="h-3.5 w-3.5" />
              No documents match the current filter.
            </div>
          ) : (
            <div className="makos-scroll max-h-[430px] space-y-2 overflow-y-auto pr-1">
              {visibleDocuments.map((doc, i) => (
                <motion.div
                  key={doc.id}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: Math.min(i * 0.04, 0.4) }}
                  className={cn(
                    'group cursor-pointer rounded-xl border px-3 py-2.5 transition-all',
                    selected?.id === doc.id
                      ? 'border-plane-venus/40 bg-plane-venus/10 plane-glow-venus'
                      : 'border-border/60 hover:border-plane-venus/30 hover:bg-plane-venus/5'
                  )}
                  onClick={() => (engineeringVisible ? void openDocument(doc.id) : void openReader(doc.id))}
                  title={engineeringVisible ? 'Open the passage inspector' : 'Read the document'}
                >
                  <div className="flex items-center gap-2">
                    <BookOpenText className="h-3.5 w-3.5 shrink-0 text-plane-venus" />
                    <span className="truncate text-xs font-medium" title={doc.title}>{doc.title}</span>
                    <span
                      className={cn(
                        'ml-auto shrink-0 rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider',
                        doc.status === 'ready' ? 'bg-plane-venus/15 text-plane-venus' :
                        doc.status === 'failed' ? 'bg-destructive/15 text-destructive' :
                        'bg-plane-mercury/15 text-plane-mercury'
                      )}
                    >
                      {doc.status}
                    </span>
                    <button
                      className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeDocument(doc.id);
                      }}
                      aria-label="Delete document"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                    <Mono>.{doc.extension}</Mono>
                    <span>{doc.chunkCount} passages</span>
                    <span>{formatBytes(doc.sizeBytes)}</span>
                    <span>{timeAgo(doc.createdAt)}</span>
                    {doc.sourceType !== 'upload' && doc.sourceType !== 'text' && (
                      <span className="rounded-full bg-plane-core/10 px-2 py-0.5 text-plane-core">via {doc.sourceType} (mesh)</span>
                    )}
                  </div>
                  {doc.error && <div className="mt-1 text-[10px] text-destructive">{doc.error}</div>}
                </motion.div>
              ))}
            </div>
          )}
        </Section>

        {/* ── Retrieval playground (administrator surface) ────────── */}
        {engineeringVisible && (
        <Section title="Retrieval playground" plane="venus" subtitle="Hybrid search with per-lane telemetry — the same pipeline chat uses.">
          <div className="flex gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void retrieve()}
              placeholder="Search the corpus…"
              className="border-border/70 bg-[var(--mk-input)]"
            />
            <Button onClick={() => void retrieve()} disabled={!query.trim() || retrieving} className="gap-2 whitespace-nowrap">
              {retrieving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Retrieve
            </Button>
          </div>

          {playground && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-4 space-y-3">
              <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                <Mono>{playground.strategy}</Mono>
                <span>{playground.hits.length} hits · {playground.durationMs}ms · corpus {playground.corpus.documents} docs</span>
              </div>
              {playground.hits.map((hit, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.06 }}
                  className="rounded-xl border border-border/60 bg-[var(--mk-sunken)] p-3"
                >
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-plane-venus">{hit.documentTitle}</span>
                    <span className="text-[10px] text-muted-foreground">chunk #{hit.ordinal + 1}</span>
                    <div className="ml-auto flex items-center gap-1.5 font-mono text-[10px]">
                      <span className="rounded bg-plane-venus/10 px-1.5 py-0.5 text-plane-venus" title="Fused score">
                        {hit.score.toFixed(3)}
                      </span>
                      <span className="rounded bg-plane-core/10 px-1.5 py-0.5 text-plane-core" title="Vector lane (cosine)">
                        v {hit.vectorScore.toFixed(3)}
                      </span>
                      <span className="rounded bg-plane-mercury/10 px-1.5 py-0.5 text-plane-mercury" title="Keyword lane (BM25)">
                        k {hit.keywordScore.toFixed(2)}
                      </span>
                    </div>
                  </div>
                  <p className="line-clamp-4 whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">{displayPlain(hit.content)}</p>
                </motion.div>
              ))}
              {playground.hits.length === 0 && (
                <div className="rounded-xl border border-dashed border-border/60 px-4 py-8 text-center text-xs text-muted-foreground">
                  No relevant passages found — the system says so rather than guessing.
                </div>
              )}
            </motion.div>
          )}
        </Section>
        )}
      </div>

      {/* ── Passage inspector (administrator surface) ─────────────── */}
      {engineeringVisible && selected && (
        <Section
          title={`Passage inspector · ${selected.title}`}
          plane="venus"
          subtitle={`${selected.chunkCount} chunks · ${selected.charCount.toLocaleString()} chars · click-through vector telemetry`}
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 hover:border-plane-venus/50 hover:text-plane-venus"
                onClick={() => void openReader(selected.id)}
                disabled={selected.chunkCount === 0}
                title="Open the document reader — page through the full chunks with semantic highlight"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Read full
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 hover:border-plane-venus/50 hover:text-plane-venus"
                onClick={() => void rechunkOne(selected.id)}
                disabled={rechunkingId === selected.id || selected.chunkCount === 0}
                title="Re-chunk this document with the current workspace RAG settings"
              >
                {rechunkingId === selected.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Re-chunk
              </Button>
              <Button variant="outline" size="sm" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
          }
        >
          <div className="makos-scroll max-h-[480px] space-y-2 overflow-y-auto pr-1">
            {selected.chunks.map((chunk) => (
              <div key={chunk.id} className="rounded-xl border border-border/60 bg-[var(--mk-sunken)] p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Layers className="h-3 w-3 text-plane-venus" />
                  <span className="text-[11px] font-medium">chunk #{chunk.ordinal + 1}</span>
                  <span className="text-[10px] text-muted-foreground">~{chunk.tokenCount} tokens</span>
                  <div className="ml-auto flex items-center gap-0.5">
                    {chunk.vectorPreview.map((v, i) => (
                      <div
                        key={i}
                        className="makos-vector-bar w-1 rounded-full bg-plane-venus"
                        style={{
                          height: `${Math.max(3, Math.min(22, Math.abs(v) * 26))}px`,
                          opacity: 0.35 + Math.min(0.65, Math.abs(v) * 2.5),
                        }}
                        title={`dim[${i}] = ${v.toFixed(4)}`}
                      />
                    ))}
                    <span className="ml-1.5 font-mono text-[9px] text-muted-foreground">{chunk.vectorDim}-d</span>
                  </div>
                </div>
                <p className="line-clamp-3 whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">{displayPlain(chunk.content)}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2 text-[10px] text-muted-foreground">
            <Sparkles className="h-3 w-3 text-plane-venus" />
            Every passage carries its document header — source, location and revision — so any answer can be traced back to where it came from.
          </div>
        </Section>
      )}

      {/* ── Document Reader sheet (the full-text reader) ────────────── */}
      <Sheet open={readerOpen} onOpenChange={(open) => { if (!open) void closeReader(); }}>
        <SheetContent
          side="right"
          className="makos-reader-sheet w-full sm:max-w-2xl border-plane-venus/40 bg-[var(--mk-input)] p-0"
        >
          <SheetHeader className="border-b border-plane-venus/20 px-5 py-4">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-plane-venus" />
              <SheetTitle className="text-plane-venus">
                {readerDoc ? readerDoc.title : 'Document reader'}
              </SheetTitle>
            </div>
            <SheetDescription className="sr-only">
              Page through the document's chunks with semantic-match highlighting.
            </SheetDescription>
            {readerDoc && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                <Mono>.{readerDoc.extension}</Mono>
                <span>{readerDoc.chunkCount} chunks</span>
                <span>{readerDoc.charCount.toLocaleString()} chars</span>
                <span className="rounded-full bg-plane-venus/10 px-1.5 py-0.5 text-plane-venus">
                  {readerDoc.sourceType}
                </span>
                {readerDoc.sourceUrl && (
                  <span className="truncate">↗ {readerDoc.sourceUrl}</span>
                )}
              </div>
            )}
          </SheetHeader>

          {/* Semantic-search within document */}
          <div className="border-b border-plane-venus/20 bg-[var(--mk-input)] px-5 py-3">
            <div className="flex items-center gap-2">
              <Highlighter className="h-3.5 w-3.5 shrink-0 text-plane-venus" />
              <Input
                value={readerQuery}
                onChange={(e) => setReaderQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void applyReaderQuery()}
                placeholder="Highlight matches within the document…"
                className="h-8 border-plane-venus/30 bg-[var(--mk-input)] text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 border-plane-venus/30 text-xs text-plane-venus hover:bg-plane-venus/10"
                onClick={() => void applyReaderQuery()}
                disabled={readerLoading}
              >
                {readerLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
                Find
              </Button>
              {readerQuery && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 text-xs"
                  onClick={() => void clearReaderQuery()}
                >
                  <X className="h-3 w-3" />
                </Button>
              )}
            </div>
            {readerQuery && (
              <div className="mt-1.5 text-[10px] text-muted-foreground">
                {readerTotalMatches > 0 ? (
                  <span className="text-plane-venus">{readerTotalMatches} match{readerTotalMatches === 1 ? '' : 'es'} across this page</span>
                ) : (
                  <span>No matches on this page — try another query.</span>
                )}
              </div>
            )}
          </div>

          {/* Chunk reader — scrollable */}
          <div className="makos-scroll makos-reader-body flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {readerLoading ? (
              <LoadingRows rows={4} />
            ) : readerChunks.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-12 text-xs text-muted-foreground">
                <BookOpenText className="h-3.5 w-3.5" /> No chunks in this document.
              </div>
            ) : (
              <AnimatePresence mode="wait">
                {readerChunks.map((chunk, i) => {
                  const isActive = chunk.id === readerActiveChunkId;
                  const pageOrdinal = readerOffset + i + 1;
                  return (
                    <motion.article
                      key={chunk.id}
                      data-reader-chunk={chunk.id}
                      layout
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18, delay: Math.min(i * 0.03, 0.2) }}
                      onClick={() => setReaderActiveChunkId(chunk.id)}
                      className={cn(
                        'makos-reader-card cursor-pointer rounded-xl border px-4 py-3 transition-all',
                        isActive
                          ? 'border-plane-venus/50 bg-plane-venus/[0.06] plane-glow-venus'
                          : 'border-border/60 bg-[var(--mk-sunken)] hover:border-plane-venus/30'
                      )}
                    >
                      <header className="mb-2 flex items-center gap-2">
                        <span className={cn(
                          'flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold',
                          isActive ? 'bg-plane-venus/20 text-plane-venus' : 'bg-muted/30 text-muted-foreground'
                        )}>
                          {pageOrdinal}
                        </span>
                        <Layers className="h-3 w-3 text-plane-venus" />
                        <span className="text-[10px] text-muted-foreground">chunk #{chunk.ordinal + 1}</span>
                        <span className="text-[10px] text-muted-foreground">·</span>
                        <span className="text-[10px] text-muted-foreground">~{chunk.tokenCount} tokens</span>
                        {chunk.matches > 0 && (
                          <span className="ml-auto rounded-full bg-plane-venus/15 px-1.5 py-0.5 text-[9px] font-semibold text-plane-venus">
                            {chunk.matches} match{chunk.matches === 1 ? '' : 'es'}
                          </span>
                        )}
                      </header>
                      <p
                        className="makos-reader-text whitespace-pre-wrap text-[12px] leading-relaxed text-foreground/85"
                        dangerouslySetInnerHTML={{
                          __html: highlightContent(chunk.content, chunk.queryTokens),
                        }}
                      />
                    </motion.article>
                  );
                })}
              </AnimatePresence>
            )}
          </div>

          {/* Footer — pagination + prev/next */}
          <SheetFooter className="border-t border-plane-venus/20 bg-[var(--mk-input)] px-5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] text-muted-foreground">
                {readerOffset + 1}–{Math.min(readerOffset + readerChunks.length, readerTotal)} of {readerTotal} chunks
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 border-plane-venus/30 text-[11px] hover:bg-plane-venus/10"
                  onClick={() => void readerPrevPage()}
                  disabled={readerOffset === 0 || readerLoading}
                  title="Previous page (← arrow)"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 border-plane-venus/30 text-[11px] hover:bg-plane-venus/10"
                  onClick={() => void readerNextPage()}
                  disabled={readerOffset + readerLimit >= readerTotal || readerLoading}
                  title="Next page (→ arrow)"
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
