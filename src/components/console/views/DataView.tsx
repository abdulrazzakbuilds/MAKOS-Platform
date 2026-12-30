'use client';

/**
 * Data - the Mercury studio.
 * Connected ledgers, schemas, natural-language questions that compile
 * to guarded SQL and come back as results, charts and narrative -
 * the data-intelligence foundation, native and read-only.
 */
import * as React from 'react';
import { motion } from 'framer-motion';
import { Database, Loader2, Play, Sparkles, Table2 } from 'lucide-react';
import { Panel, PanelHeader, SectionLabel, Btn, StateBadge, Empty, Loading, Dot } from '../primitives';
import { getDataSources, previewTable } from '@/components/makos/api';
import { mercuryAnalyze, type MercuryAnalysis } from '../clients';
import { fmtAgo, fmtBytes } from '../store';
import type { DataSource, QueryResult } from '@/types/makos';
import { cn } from '@/lib/utils';

export function DataView() {
  const [sources, setSources] = React.useState<DataSource[] | null>(null);
  const [sourceId, setSourceId] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<QueryResult | null>(null);

  /* Ask state */
  const [q, setQ] = React.useState('');
  const [analysis, setAnalysis] = React.useState<MercuryAnalysis | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    getDataSources()
      .then((list) => {
        setSources(list);
        const first = list.find((s) => s.status === 'connected');
        if (first) setSourceId(first.id);
      })
      .catch(() => setSources([]));
  }, []);

  /* Preview the first table when a source is picked */
  React.useEffect(() => {
    if (!sourceId) return;
    setPreview(null);
    const src = sources?.find((s) => s.id === sourceId);
    const table = src?.tables?.[0]?.name;
    if (table) {
      previewTable(table, 12)
        .then(setPreview)
        .catch(() => setPreview(null));
    }
  }, [sourceId, sources]);

  const ask = async () => {
    if (!q.trim() || !sourceId || asking) return;
    setAsking(true);
    setErr(null);
    setAnalysis(null);
    try {
      setAnalysis(await mercuryAnalyze(sourceId, q.trim()));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setAsking(false);
    }
  };

  const source = sources?.find((s) => s.id === sourceId);
  const connected = sources?.filter((s) => s.status === 'connected') ?? [];

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-6 md:px-8">
      {/* Header */}
      <div className="mb-5">
        <h2 className="text-[20px] font-semibold tracking-tight text-foreground">Data</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Connected ledgers and the natural-language query studio - read-only, guarded, cited.
        </p>
      </div>

      {/* Source picker strip */}
      {sources === null ? (
        <Loading label="Loading sources" />
      ) : (
        <div className="console-scroll console-scroll mask-fade-x mb-4 flex gap-2 overflow-x-auto pb-1">
          {connected.map((s) => (
            <button
              key={s.id}
              onClick={() => setSourceId(s.id)}
              className={cn(
                'console-focus flex shrink-0 items-center gap-2 rounded-md border px-3 py-2 text-left transition-colors',
                sourceId === s.id
                  ? 'border-primary/50 bg-accent text-accent-foreground'
                  : 'border-border bg-card text-foreground hover:border-primary/30'
              )}
              aria-pressed={sourceId === s.id}
            >
              <Database className={cn('h-3.5 w-3.5', sourceId === s.id ? 'text-primary' : 'text-muted-foreground')} />
              <span className="max-w-[180px] truncate text-[12.5px] font-medium">{s.name}</span>
              <span className="font-mono text-[10.5px] text-muted-foreground">
                {s.tables?.length ?? 0}T
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Ask row */}
      <div className="panel mb-4 flex items-center gap-1 p-1 pl-2 shadow-sm">
        <Sparkles className="ml-1 h-4 w-4 shrink-0 text-primary" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && ask()}
          placeholder={
            source ? `Ask ${source.name} anything - it compiles to guarded SQL…` : 'Pick a source first…'
          }
          aria-label="Data question"
          disabled={!sourceId}
          className="console-focus h-11 min-w-0 flex-1 bg-transparent px-2.5 text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
        />
        <Btn variant="primary" size="md" onClick={ask} disabled={!q.trim() || !sourceId || asking}>
          {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          Ask
        </Btn>
      </div>

      {err && (
        <div className="mb-4 rounded-md border border-red-300 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {err}
        </div>
      )}

      {/* Analysis result */}
      {analysis && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="mb-4 grid gap-4"
        >
          <Panel>
            <PanelHeader
              title="Compiled SQL"
              desc={`${analysis.rowCount} rows · ${Math.round(analysis.durationMs)}ms · read-only guard passed`}
              actions={
                <button
                  className="console-focus text-[12px] font-medium text-primary hover:underline"
                  onClick={() => navigator.clipboard?.writeText(analysis.sql)}
                >
                  Copy
                </button>
              }
            />
            <pre className="console-scroll overflow-x-auto px-4 py-3 font-mono text-[12px] leading-relaxed text-foreground">
              {analysis.sql}
            </pre>
          </Panel>
          <Panel>
            <PanelHeader title="Results" desc={source?.name} />
            <div className="console-scroll max-h-[440px] overflow-auto">
              <table className="datatable">
                <thead>
                  <tr>
                    {analysis.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {analysis.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => {
                        const num = typeof cell === 'number';
                        return (
                          <td key={j} className={num ? 'text-right tabular-nums' : ''}>
                            {num ? (cell as number).toLocaleString() : String(cell ?? ' - ')}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          {analysis.narrative && (
            <Panel>
              <PanelHeader title="What the data says" />
              <div className="prose-answer whitespace-pre-wrap px-4 py-3.5 text-foreground">
                {analysis.narrative}
              </div>
            </Panel>
          )}
        </motion.div>
      )}

      {/* Schema & preview */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Panel>
          <PanelHeader
            title={source ? `Schema - ${source.name}` : 'Schema'}
            desc={
              source
                ? `${source.tables?.length ?? 0} tables · ${source.rowCount?.toLocaleString() ?? 0} rows · ${fmtBytes(source.sizeKb ?? 0)}`
                : undefined
            }
            actions={source && <StateBadge state={source.status} />}
          />
          {!source ? (
            <Empty icon={<Database className="h-4 w-4" />} title="No source selected" />
          ) : (
            <div className="console-scroll max-h-[440px] overflow-y-auto">
              <table className="datatable">
                <thead>
                  <tr>
                    <th>Table</th>
                    <th className="w-20 text-right">Rows</th>
                    <th>Columns</th>
                    <th className="w-20 text-right">Sync</th>
                  </tr>
                </thead>
                <tbody>
                  {(source.tables ?? []).map((t) => (
                    <tr key={t.name}>
                      <td className="font-mono text-[12px] font-medium text-foreground">{t.name}</td>
                      <td className="text-right tabular-nums">{(t.rowCount ?? 0).toLocaleString()}</td>
                      <td className="max-w-[280px] truncate text-[11.5px] text-muted-foreground">
                        {(t.columns ?? []).map((c) => c.name).join(', ')}
                      </td>
                      <td className="text-right text-muted-foreground">{source.lastSyncAt ? fmtAgo(source.lastSyncAt) : ' - '}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel>
          <PanelHeader
            title="Preview"
            desc={preview ? `${preview.columns.length} columns · ${preview.rowCount} rows` : 'First table sample'}
          />
          {!preview ? (
            <Empty icon={<Table2 className="h-4 w-4" />} title="No preview available" />
          ) : (
            <div className="console-scroll max-h-[440px] overflow-auto">
              <table className="datatable">
                <thead>
                  <tr>
                    {preview.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(preview.rows ?? []).map((row, i) => (
                    <tr key={i}>
                      {preview.columns.map((c) => {
                        const cell = row[c];
                        const num = typeof cell === 'number';
                        return (
                          <td key={c} className={num ? 'text-right tabular-nums' : ''}>
                            {num ? (cell as number).toLocaleString() : String(cell ?? ' - ')}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
