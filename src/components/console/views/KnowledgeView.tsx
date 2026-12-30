'use client';

/**
 * Knowledge — the Venus workspace.
 * Governed documents in, grounded answers out. Ingestion, corpus,
 * retrieval with citations — the grounded-knowledge foundation, native.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import {
  FileStack,
  FileText,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Panel, PanelHeader, SectionLabel, Btn, Empty, Loading, StateBadge, Dot } from '../primitives';
import { getKnowledgeDocs, addKnowledgeDoc, deleteKnowledgeDoc, searchKnowledge } from '@/components/makos/api';
import { venusQuery, type VenusAnswer } from '../clients';
import { fmtAgo } from '../store';
import type { KnowledgeDoc, KnowledgeSearchResult } from '@/types/makos';

type Tab = 'ask' | 'corpus';

export function KnowledgeView() {
  const [tab, setTab] = React.useState<Tab>('ask');

  /* Ask state */
  const [q, setQ] = React.useState('');
  const [answer, setAnswer] = React.useState<VenusAnswer | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [askErr, setAskErr] = React.useState<string | null>(null);

  /* Corpus state */
  const [docs, setDocs] = React.useState<KnowledgeDoc[] | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [title, setTitle] = React.useState('');
  const [content, setContent] = React.useState('');
  const [hits, setHits] = React.useState<KnowledgeSearchResult[] | null>(null);
  const [query, setQuery] = React.useState('');

  const loadDocs = React.useCallback(async () => {
    try {
      setDocs(await getKnowledgeDocs());
    } catch {
      setDocs([]);
    }
  }, []);

  React.useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  const ask = async () => {
    if (!q.trim() || asking) return;
    setAsking(true);
    setAskErr(null);
    setAnswer(null);
    try {
      setAnswer(await venusQuery(q.trim()));
    } catch (e) {
      setAskErr((e as Error).message);
    } finally {
      setAsking(false);
    }
  };

  const submitDoc = async () => {
    if (!title.trim() || !content.trim()) return;
    setAdding(true);
    try {
      await addKnowledgeDoc(title.trim(), content.trim(), 'operator');
      setTitle('');
      setContent('');
      await loadDocs();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setAdding(false);
    }
  };

  const runSearch = async () => {
    if (!query.trim()) return;
    try {
      const res = await searchKnowledge(query.trim(), 6);
      setHits(res.results);
    } catch {
      setHits([]);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold tracking-tight text-foreground">Knowledge</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            The governed corpus — policies, reports, registry. Answers cite it or say they can't.
          </p>
        </div>
        <div className="flex rounded-md border border-border bg-sunken p-0.5" role="tablist" aria-label="Knowledge tabs">
          {(
            [
              ['ask', 'Ask'],
              ['corpus', `Corpus (${docs?.length ?? '…'})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`console-focus rounded px-3 py-1 text-[12.5px] font-medium transition-colors ${
                tab === id ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'ask' ? (
        <div className="space-y-4">
          {/* Question */}
          <div className="panel flex items-center gap-1 p-1 pl-2 shadow-sm">
            <Search className="ml-1 h-4 w-4 shrink-0 text-primary" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && ask()}
              placeholder="Ask the knowledge base — every answer is grounded and cited…"
              aria-label="Knowledge question"
              className="console-focus h-11 min-w-0 flex-1 bg-transparent px-2.5 text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
            />
            <Btn variant="primary" size="md" onClick={ask} disabled={!q.trim() || asking}>
              {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Ask
            </Btn>
          </div>

          {/* Answer */}
          {asking && !answer && (
            <div className="flex items-center gap-2 px-1 text-[13px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              Retrieving from the corpus…
            </div>
          )}
          {askErr && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
              {askErr}
            </div>
          )}
          {answer && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
              <Panel>
                <PanelHeader
                  title="Grounded answer"
                  desc={`${answer.citations.length} citation${answer.citations.length === 1 ? '' : 's'} · ${answer.usedContext} context chunk${answer.usedContext === 1 ? '' : 's'} used`}
                />
                <div className="px-4 py-3.5">
                  <div className="prose-answer whitespace-pre-wrap text-foreground">{answer.answer}</div>
                </div>
                {answer.citations.length > 0 && (
                  <div className="border-t border-border">
                    <div className="px-4 pt-3">
                      <SectionLabel>Sources</SectionLabel>
                    </div>
                    <ul className="divide-y divide-border/60">
                      {answer.citations.map((c, i) => (
                        <li key={i} className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="kbd">{i + 1}</span>
                            <span className="truncate text-[12.5px] font-medium text-foreground">
                              {c.documentTitle}
                            </span>
                            <span className="ml-auto font-mono text-[10.5px] text-muted-foreground">
                              {(c.score * 100).toFixed(0)}%
                            </span>
                          </div>
                          <p className="mt-1.5 line-clamp-2 pl-8 text-[12px] leading-relaxed text-muted-foreground">
                            {c.content}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Panel>
            </motion.div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
          {/* Corpus list */}
          <div className="min-w-0 space-y-4">
            {docs === null ? (
              <Loading label="Loading corpus" />
            ) : docs.length === 0 ? (
              <Panel>
                <Empty
                  icon={<FileStack className="h-4 w-4" />}
                  title="Corpus is empty"
                  hint="Add your first document — policies, reports, anything the organisation should know."
                />
              </Panel>
            ) : (
              <Panel>
                <PanelHeader title="Documents" desc="The indexed corpus with chunk counts." />
                <div className="console-scroll max-h-[560px] overflow-y-auto">
                  <table className="datatable">
                    <thead>
                      <tr>
                        <th>Document</th>
                        <th>Source</th>
                        <th className="w-20 text-right">Chunks</th>
                        <th className="w-24 text-right">Added</th>
                        <th className="w-16" aria-label="status" />
                        <th className="w-10" aria-label="remove" />
                      </tr>
                    </thead>
                    <tbody>
                      {docs.map((d) => (
                        <tr key={d.id}>
                          <td className="font-medium text-foreground">{d.title}</td>
                          <td className="font-mono text-[11.5px] text-muted-foreground">{d.source}</td>
                          <td className="text-right tabular-nums">{d.chunkCount}</td>
                          <td className="text-right text-muted-foreground">{fmtAgo(d.createdAt)}</td>
                          <td>
                            <StateBadge state={d.status} />
                          </td>
                          <td>
                            <button
                              onClick={async () => {
                                await deleteKnowledgeDoc(d.id).catch(() => {});
                                loadDocs();
                              }}
                              className="console-focus rounded p-1 text-muted-foreground transition-colors hover:text-red-600"
                              aria-label={`Delete ${d.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </div>

          {/* Side: ingest + retrieval test */}
          <div className="space-y-4">
            <Panel>
              <PanelHeader title="Ingest document" desc="Chunked, indexed and citation-ready immediately." />
              <div className="space-y-2.5 p-3.5">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Document title"
                  aria-label="Document title"
                  className="console-focus h-9 w-full rounded-md border border-border bg-card px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Paste the document content…"
                  aria-label="Document content"
                  rows={6}
                  className="console-focus console-scroll w-full resize-y rounded-md border border-border bg-card px-3 py-2 text-[13px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <Btn
                  variant="primary"
                  className="w-full"
                  onClick={submitDoc}
                  disabled={!title.trim() || !content.trim() || adding}
                >
                  {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Ingest into corpus
                </Btn>
              </div>
            </Panel>

            <Panel>
              <PanelHeader title="Retrieval test" desc="Raw hybrid search — what the engine finds." />
              <div className="flex gap-1.5 p-3.5 pb-0">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                  placeholder="Query the index…"
                  aria-label="Retrieval query"
                  className="console-focus h-8 min-w-0 flex-1 rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground/70"
                />
                <Btn size="sm" onClick={runSearch} disabled={!query.trim()}>
                  <Search className="h-3.5 w-3.5" />
                </Btn>
              </div>
              {hits && (
                <ul className="mt-2.5 max-h-64 divide-y divide-border/60 overflow-y-auto console-scroll">
                  {hits.length === 0 && (
                    <li className="px-3.5 py-3 text-[12.5px] text-muted-foreground">No chunks matched.</li>
                  )}
                  {hits.map((h, i) => (
                    <li key={i} className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
                        <span className="truncate text-[12px] font-medium text-foreground">{h.docTitle}</span>
                        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                          {(h.score * 100).toFixed(0)}% · {h.method}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-3 text-[11.5px] leading-relaxed text-muted-foreground">
                        {h.text}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
