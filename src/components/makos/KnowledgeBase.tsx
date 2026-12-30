'use client';

/**
 * KnowledgeBase - Venus knowledge plane. Document library, ingestion dialog,
 * hybrid (fused) retrieval search with score bars.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { BookOpen, FilePlus2, Library, Search, SearchX, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type { KnowledgeDoc, KnowledgeSearchResult } from '@/types/makos';
import { addKnowledgeDoc, deleteKnowledgeDoc, getKnowledgeDocs, searchKnowledge } from './api';
import { EmptyState, ErrorLine, FadeIn, KernelLabel, Panel, QUIET_EASE, Spinner, StatusDot, ViewHeader } from './shared';
import { PlaneBadge } from './PlaneBadge';
import { accent } from './theme';

const DOC_STATUS_ACCENT: Record<KnowledgeDoc['status'], 'emerald' | 'amber' | 'vermilion'> = {
  indexed: 'emerald',
  processing: 'amber',
  error: 'vermilion',
};

/* --------------------- provenance (company data universe) -------------------- */

/** doc.source prefix → provenance class. Unrecognized sources stay neutral. */
type SourceKind = 'policy' | 'report' | 'registry' | 'internal' | 'other';

type DocFilter = SourceKind | 'all';

const SOURCE_KIND_CHIP: Record<
  Exclude<SourceKind, 'other'>,
  { label: string; accent: 'amber' | 'emerald' | 'vermilion' | 'rose' }
> = {
  policy: { label: 'Policy', accent: 'amber' },
  report: { label: 'Report', accent: 'emerald' },
  registry: { label: 'Registry', accent: 'rose' },
  internal: { label: 'Internal', accent: 'vermilion' },
};

const DOC_FILTERS: { id: DocFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'policy', label: 'Policies' },
  { id: 'report', label: 'Reports' },
  { id: 'registry', label: 'Registry' },
  { id: 'internal', label: 'Internal' },
  { id: 'other', label: 'Other' },
];

function sourceKind(source: unknown): SourceKind {
  const s = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (s.startsWith('company.policy')) return 'policy';
  if (s.startsWith('company.report')) return 'report';
  if (s.startsWith('company.registry')) return 'registry';
  if (s.startsWith('company.internal')) return 'internal';
  return 'other';
}

/** Typed provenance chip - renders nothing for neutral/missing sources. */
function SourceChip({ source }: { source: unknown }) {
  const kind = sourceKind(source);
  if (kind === 'other') return null;
  const chip = SOURCE_KIND_CHIP[kind];
  return (
    <span
      className={cn(
        'shrink-0 rounded-md border px-1.5 py-px text-[10px] font-medium',
        accent(chip.accent).chip
      )}
    >
      {chip.label}
    </span>
  );
}

/** Search hits may carry provenance when the API exposes it (optional, defensive). */
type SearchHit = KnowledgeSearchResult & { source?: unknown; docSource?: unknown };

export function KnowledgeBase() {
  const { toast } = useToast();
  const [docs, setDocs] = React.useState<KnowledgeDoc[] | null>(null);
  const [docsError, setDocsError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [docFilter, setDocFilter] = React.useState<DocFilter>('all');

  // search state
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<KnowledgeSearchResult[] | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);

  const loadDocs = React.useCallback(async () => {
    try {
      setDocsError(null);
      const list = await getKnowledgeDocs();
      setDocs(Array.isArray(list) ? list : []);
    } catch (e) {
      setDocsError(e instanceof Error ? e.message : 'Venus link failure');
    }
  }, []);

  React.useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const search = async () => {
    const q = query.trim();
    if (!q || searching) return;
    setSearching(true);
    setSearchError(null);
    setResults(null);
    try {
      const res = await searchKnowledge(q, 8);
      setResults(Array.isArray(res?.results) ? res.results : []);
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : 'Retrieval failure');
    } finally {
      setSearching(false);
    }
  };

  const removeDoc = async (doc: KnowledgeDoc) => {
    try {
      await deleteKnowledgeDoc(doc.id);
      toast({ title: 'Document deleted', description: doc.title });
      await loadDocs();
    } catch (e) {
      toast({
        title: 'Delete failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    }
  };

  const resultList = React.useMemo(
    () => (Array.isArray(results) ? results : []),
    [results]
  );
  const visibleDocs = React.useMemo(() => {
    const list = Array.isArray(docs) ? docs : [];
    if (docFilter === 'all') return list;
    return list.filter((d) => sourceKind(d?.source) === docFilter);
  }, [docs, docFilter]);

  return (
    <div className="flex h-full flex-col overflow-y-auto pr-1">
      <ViewHeader
        icon={Library}
        title="Knowledge Base"
        subtitle="Search every indexed document - hybrid keyword and semantic retrieval"
        accentName="emerald"
        right={<PlaneBadge plane="venus" />}
      />

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* search panel */}
        <Panel className="p-4">
          <div className="flex items-center gap-2">
            <Search className="size-4 text-zinc-500" />
            <KernelLabel>Semantic search</KernelLabel>
          </div>
          <div className="mt-3 flex gap-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void search()}
              placeholder="Search indexed documents…"
              className="h-9 rounded-lg border-white/[0.07] bg-white/[0.02] text-[13px] text-zinc-200 placeholder:text-zinc-600 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40"
            />
            <Button
              size="sm"
              onClick={() => void search()}
              disabled={searching || !query.trim()}
              className="focus-quiet h-9 gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3.5 text-[13px] font-medium text-emerald-200 shadow-none transition-colors hover:bg-emerald-400/[0.14]"
            >
              {searching ? <Spinner /> : <Search className="size-3.5" />}
              Search
            </Button>
          </div>

          {searchError && (
            <div className="mt-3">
              <ErrorLine>{searchError}</ErrorLine>
            </div>
          )}

          <div className="mt-3 space-y-2">
            {results === null && !searching && !searchError && (
              <EmptyState
                icon={Search}
                title="Nothing searched yet"
                description="Matching passages from every indexed document will appear here."
                className="py-8"
              />
            )}
            <div className="space-y-2">
              {resultList.map((r, i) => {
                const hit: SearchHit = r;
                return (
                  <FadeIn
                    key={r.chunkId}
                    index={i}
                    className="rounded-lg border border-l-2 border-l-emerald-400/40 border-white/[0.05] bg-white/[0.02] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <SourceChip source={hit.docSource ?? hit.source} />
                        <span className="truncate text-[13px] font-medium text-zinc-200">{r.docTitle}</span>
                      </span>
                      <span className="shrink-0 rounded-md border border-emerald-400/25 bg-emerald-400/[0.07] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300/90">
                        {r.method}
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-3 text-[13px] leading-relaxed text-zinc-400">
                      <Highlighted text={r.text} query={query} />
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.min(100, r.score * 100)}%` }}
                          transition={{ duration: 0.4, ease: QUIET_EASE, delay: i * 0.04 }}
                          className="h-full rounded-full bg-emerald-400/60"
                        />
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                        {r.score.toFixed(3)}
                      </span>
                    </div>
                  </FadeIn>
                );
              })}
            </div>
            {results !== null && resultList.length === 0 && (
              <EmptyState
                icon={SearchX}
                title="No matches"
                description="Nothing in the library matched this query. Try different terms, or add the document you had in mind."
                className="py-8"
              />
            )}
          </div>
        </Panel>

        {/* docs library */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Library className="size-4 text-zinc-500" />
              <KernelLabel>
                {docs
                  ? docFilter === 'all'
                    ? `${docs.length} documents indexed`
                    : `${visibleDocs.length} of ${docs.length} · ${DOC_FILTERS.find((f) => f.id === docFilter)?.label ?? ''}`
                  : 'Loading documents…'}
              </KernelLabel>
            </div>
            <Button
              size="sm"
              onClick={() => setDialogOpen(true)}
              className="focus-quiet h-8 gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3 text-[13px] font-medium text-emerald-200 shadow-none transition-colors hover:bg-emerald-400/[0.14]"
            >
              <FilePlus2 className="size-3.5" />
              Add document
            </Button>
          </div>

          {docsError && <ErrorLine>{docsError}</ErrorLine>}

          {/* provenance filter row */}
          <div className="flex flex-wrap items-center gap-1.5">
            {DOC_FILTERS.map((f) => {
              const isActive = docFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDocFilter(f.id)}
                  aria-pressed={isActive}
                  className={cn(
                    'focus-quiet rounded-full border px-2.5 py-1 text-[12px] transition-colors',
                    isActive
                      ? 'border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-200'
                      : 'border-white/[0.07] bg-white/[0.02] text-zinc-500 hover:border-white/[0.15] hover:text-zinc-300'
                  )}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {docs === null && !docsError && (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16" />
              ))}
            </div>
          )}

          <div className="max-h-[56vh] space-y-2 overflow-y-auto pr-1">
            {visibleDocs.map((doc, i) => {
              const acc = DOC_STATUS_ACCENT[doc.status];
              return (
                <FadeIn key={doc.id} index={i}>
                  <Panel hover className="flex items-center gap-3 p-3">
                    <BookOpen className="size-4 shrink-0 text-zinc-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-zinc-200" title={doc.title}>
                        {doc.title}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-500">
                        <SourceChip source={doc.source} />
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-px font-medium',
                            accent(acc).chip
                          )}
                        >
                          <StatusDot name={acc} pulse={doc.status === 'processing'} />
                          {doc.status}
                        </span>
                        <span className="rounded-md border border-white/[0.07] bg-white/[0.02] px-1.5 py-px font-mono text-[10px] tabular-nums text-zinc-400">
                          {doc.chunkCount} chunks
                        </span>
                        {doc.source ? (
                          <span className="max-w-[160px] truncate font-mono text-[10px] text-zinc-600">{doc.source}</span>
                        ) : null}
                        <span className="text-zinc-600">
                          {doc.createdAt ? new Date(doc.createdAt).toLocaleDateString() : ' - '}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => void removeDoc(doc)}
                      className="focus-quiet shrink-0 rounded-md p-1.5 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                      aria-label={`Delete ${doc.title}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </Panel>
                </FadeIn>
              );
            })}
            {visibleDocs.length === 0 && (docs?.length ?? 0) > 0 && (
              <Panel hover={false} className="border-dashed">
                <EmptyState
                  icon={BookOpen}
                  title="No documents in this class"
                  description="Adjust or clear the filter above to see the rest of the library."
                  className="py-8"
                />
              </Panel>
            )}
            {docs?.length === 0 && (
              <Panel hover={false} className="border-dashed">
                <EmptyState
                  icon={BookOpen}
                  title="No documents yet"
                  description="Add your first document - it will be chunked, embedded and searchable across the knowledge base."
                  action={
                    <button
                      type="button"
                      onClick={() => setDialogOpen(true)}
                      className="focus-quiet inline-flex items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3.5 py-2 text-[13px] font-medium text-emerald-200 transition-colors hover:bg-emerald-400/[0.14]"
                    >
                      <FilePlus2 className="size-3.5" aria-hidden /> Add a document
                    </button>
                  }
                />
              </Panel>
            )}
          </div>
        </div>
      </div>

      <AddDocDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onAdded={() => {
          void loadDocs();
          toast({ title: 'Document indexed', description: 'Chunked and embedded into the knowledge base.' });
        }}
      />
    </div>
  );
}

/* ------------------------------ sub-components ----------------------------- */

function Highlighted({ text, query }: { text: string; query: string }) {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
  if (terms.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, i) =>
        terms.includes(part.toLowerCase()) ? (
          <mark key={i} className="rounded-sm bg-emerald-400/20 px-0.5 text-emerald-200">
            {part}
          </mark>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

function AddDocDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onAdded: () => void;
}) {
  const { toast } = useToast();
  const [title, setTitle] = React.useState('');
  const [content, setContent] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const submit = async () => {
    if (!title.trim() || !content.trim()) {
      setFormError('Title and content are required.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await addKnowledgeDoc(title.trim(), content.trim());
      setTitle('');
      setContent('');
      onOpenChange(false);
      onAdded();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Ingestion failed';
      setFormError(msg);
      toast({ title: 'Failed to add document', description: msg, variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto border-white/[0.07] bg-[var(--mk-panel)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-zinc-100">
            <BookOpen className="size-4 text-emerald-400/90" />
            Add a document
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-zinc-500">
            Content is chunked, embedded and indexed into the knowledge base.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <KernelLabel>Title</KernelLabel>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. MAKOS Platform Overview"
              className="h-9 rounded-lg border-white/[0.07] bg-white/[0.02] text-[13px] text-zinc-200 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40"
            />
          </div>
          <div className="space-y-1.5">
            <KernelLabel>Content</KernelLabel>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Paste knowledge - specs, memos, research notes…"
              rows={8}
              className={cn('resize-y rounded-lg border-white/[0.07] bg-white/[0.02] text-[13px] text-zinc-200 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40')}
            />
          </div>
          {formError && <ErrorLine>{formError}</ErrorLine>}
        </div>
        <DialogFooter>
          <Button
            onClick={() => void submit()}
            disabled={submitting}
            className="focus-quiet gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-400/[0.08] px-3.5 text-[13px] font-medium text-emerald-200 shadow-none transition-colors hover:bg-emerald-400/[0.14]"
          >
            {submitting && <Spinner />}
            Add and index
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
