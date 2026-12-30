'use client';

/**
 * DataStudio - Mercury data plane. Sources, SQL console (internal engine,
 * read-only SELECT), datasets browser with schema + preview.
 */
import * as React from 'react';
import { Database, FileSpreadsheet, HardDriveDownload, Play, Plus, RefreshCw, Table2, Trash2, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import type { DataSource, DatasetMeta, QueryResult } from '@/types/makos';
import {
  createDataSource,
  deleteDataSource,
  getDataSources,
  getDatasets,
  previewTable,
  runQuery,
  syncDataSource,
  uploadExcelSource,
} from './api';
import { CONNECTOR_CATALOG, CONNECTOR_CATEGORY_LABEL, templateFor, type ExtendedConnectorType } from './connectors';
import { EmptyState, ErrorLine, FadeIn, KernelLabel, Panel, Spinner, StatusDot, ViewHeader } from './shared';
import { PlaneBadge } from './PlaneBadge';
import { useMakosStore } from './store';
import { accent } from './theme';

const SOURCE_STATUS_ACCENT: Record<string, 'emerald' | 'amber' | 'vermilion' | 'rose'> = {
  connected: 'emerald',
  registered: 'amber',
  error: 'vermilion',
  syncing: 'rose',
  synced: 'amber',
};

/** Read a File as a raw base64 string (chunked btoa - no data-url prefix). */
async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function DataStudio() {
  return (
    <div className="flex h-full flex-col">
      <ViewHeader
        icon={Database}
        title="Data Studio"
        subtitle="Connected sources, live datasets and a read-only SQL console"
        accentName="rose"
        right={<PlaneBadge plane="mercury" />}
      />
      <Tabs defaultValue="sources" className="mt-4 flex min-h-0 flex-1 flex-col">
        <TabsList className="h-9 w-fit gap-0.5 rounded-lg border border-white/[0.05] bg-white/[0.02] p-1">
          <TabsTrigger value="sources" className="focus-quiet h-7 rounded-md px-3 text-[13px] text-zinc-400 transition-colors hover:text-zinc-200 data-[state=active]:bg-white/[0.06] data-[state=active]:text-zinc-100">Sources</TabsTrigger>
          <TabsTrigger value="sql" className="focus-quiet h-7 rounded-md px-3 text-[13px] text-zinc-400 transition-colors hover:text-zinc-200 data-[state=active]:bg-white/[0.06] data-[state=active]:text-zinc-100">SQL Console</TabsTrigger>
          <TabsTrigger value="datasets" className="focus-quiet h-7 rounded-md px-3 text-[13px] text-zinc-400 transition-colors hover:text-zinc-200 data-[state=active]:bg-white/[0.06] data-[state=active]:text-zinc-100">Datasets</TabsTrigger>
        </TabsList>
        <TabsContent value="sources" className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
          <SourcesTab />
        </TabsContent>
        <TabsContent value="sql" className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
          <SqlConsole />
        </TabsContent>
        <TabsContent value="datasets" className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
          <DatasetsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* --------------------------------- sources --------------------------------- */

function SourcesTab() {
  const { toast } = useToast();
  const [sources, setSources] = React.useState<DataSource[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [syncingId, setSyncingId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      setError(null);
      setSources(await getDataSources());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Mercury link failure');
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const remove = async (src: DataSource) => {
    try {
      await deleteDataSource(src.id);
      toast({ title: 'Source disconnected', description: src.name });
      await load();
    } catch (e) {
      toast({
        title: 'Disconnect failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    }
  };

  const sync = async (src: DataSource) => {
    if (syncingId) return;
    setSyncingId(src.id);
    try {
      const res = await syncDataSource(src.id);
      toast({
        title: res.ok ? 'Source synced' : 'Sync failed',
        description: `${res.message}${res.tables ? ` · ${res.tables} tables` : ''}${res.rowCount !== undefined ? ` · ${res.rowCount} rows` : ''} · ${res.durationMs}ms`,
        variant: res.ok ? undefined : 'destructive',
      });
      await load();
    } catch (e) {
      toast({
        title: 'Sync failed',
        description: e instanceof Error ? e.message : 'unknown error',
        variant: 'destructive',
      });
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <KernelLabel>{sources ? `${sources.length} sources connected` : 'Loading sources…'}</KernelLabel>
        <Button
          size="sm"
          onClick={() => setDialogOpen(true)}
          className="focus-quiet h-8 gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-[13px] font-medium text-zinc-200 shadow-none transition-colors hover:border-white/20 hover:bg-white/[0.06]"
        >
          <Plus className="size-3.5" />
          Connect source
        </Button>
      </div>

      {error && <ErrorLine>{error}</ErrorLine>}

      {sources === null && !error && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {sources?.map((src, i) => {
          const statusAcc = SOURCE_STATUS_ACCENT[src.status];
          const a = accent(statusAcc);
          return (
            <FadeIn key={src.id} index={i}>
              <Panel hover className="flex h-full flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Database className="size-4 shrink-0 text-zinc-500" />
                    <p className="truncate text-[14px] font-medium text-zinc-200" title={src.name}>
                      {src.name}
                    </p>
                  </div>
                  <button
                    onClick={() => void remove(src)}
                    className="focus-quiet shrink-0 rounded-md p-1.5 text-zinc-600 transition-colors hover:bg-white/5 hover:text-[#ff8a70]"
                    aria-label={`Disconnect ${src.name}`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
                    {src.type}
                  </span>
                  <span
                    className={cn(
                      'flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
                      a.chip
                    )}
                  >
                    <StatusDot name={statusAcc} pulse={src.status === 'syncing'} />
                    {src.status}
                  </span>
                  <span
                    className={cn(
                      'rounded-md border px-1.5 py-0.5 text-[11px] font-medium',
                      src.engine === 'internal'
                        ? 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-300'
                        : 'border-white/[0.07] bg-white/[0.03] text-zinc-500'
                    )}
                  >
                    {src.engine === 'internal' ? 'Live' : 'Registered'}
                  </span>
                  {((src as { engine: string }).engine === 'bridge' || (src as { status: string }).status === 'synced') && (
                    <span className="rounded-md border border-amber-400/25 bg-amber-400/[0.07] px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                      Bridge
                    </span>
                  )}
                </div>
                <div className="mt-auto grid grid-cols-2 gap-x-3 gap-y-1 pt-3 text-[12px] text-zinc-500">
                  <span>Tables <span className="font-mono tabular-nums text-zinc-300">{src.tables?.length ?? ' - '}</span></span>
                  <span>Rows <span className="font-mono tabular-nums text-zinc-300">{src.rowCount?.toLocaleString() ?? ' - '}</span></span>
                  <span>Size <span className="font-mono tabular-nums text-zinc-300">{src.sizeKb ? `${src.sizeKb} KB` : ' - '}</span></span>
                  <span className="truncate" title={src.lastSyncAt ?? ''}>
                    Sync <span className="font-mono tabular-nums text-zinc-300">{src.lastSyncAt ? new Date(src.lastSyncAt).toLocaleTimeString() : ' - '}</span>
                  </span>
                </div>
                {src.message && (
                  <p className="mt-2 truncate text-[11.5px] text-zinc-600" title={src.message}>
                    {src.message}
                  </p>
                )}
                {src.engine !== 'internal' && (
                  <div className="mt-2 flex items-center justify-end border-t border-white/[0.05] pt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void sync(src)}
                      disabled={syncingId !== null}
                      className="focus-quiet h-7 gap-1.5 rounded-md border border-amber-400/25 bg-amber-400/[0.08] px-2.5 text-[12px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
                    >
                      {syncingId === src.id ? <Spinner /> : <RefreshCw className="size-3" />}
                      Sync
                    </Button>
                  </div>
                )}
              </Panel>
            </FadeIn>
          );
        })}
      </div>

      {sources?.length === 0 && (
        <Panel hover={false} className="border-dashed">
          <EmptyState
            icon={HardDriveDownload}
            title="No sources connected"
            description="Connect a database or upload a workbook - its data becomes queryable in Mercury."
            action={
              <button
                type="button"
                onClick={() => setDialogOpen(true)}
                className="focus-quiet inline-flex items-center gap-2 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-3.5 py-2 text-[13px] font-medium text-amber-200 transition-colors hover:bg-amber-400/[0.14]"
              >
                <Plus className="size-3.5" aria-hidden /> Connect a source
              </button>
            }
          />
        </Panel>
      )}

      <ConnectSourceDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onCreated={() => void load()}
      />
    </div>
  );
}

function ConnectSourceDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const { toast } = useToast();
  const [type, setType] = React.useState<ExtendedConnectorType>('sqlite');
  const [name, setName] = React.useState('');
  const [config, setConfig] = React.useState<Record<string, string>>({});
  const [excelFile, setExcelFile] = React.useState<File | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const template = templateFor(type);

  React.useEffect(() => {
    setConfig({});
    setExcelFile(null);
    setFormError(null);
  }, [type]);

  const submit = async () => {
    if (!name.trim()) {
      setFormError('Name required.');
      return;
    }
    if (type === 'excel') {
      if (!excelFile) {
        setFormError('Select or drop a .xlsx file first.');
        return;
      }
      setSubmitting(true);
      setFormError(null);
      try {
        const fileBase64 = await fileToBase64(excelFile);
        const src = await uploadExcelSource(name.trim(), fileBase64);
        toast({
          title: 'Excel workbook ingested',
          description: `${src.name} · ${src.engine === 'internal' ? 'Live on the internal engine' : 'Registered'}`,
        });
        setName('');
        setExcelFile(null);
        onOpenChange(false);
        onCreated();
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Excel upload failed';
        setFormError(msg);
        toast({ title: 'Excel upload failed', description: msg, variant: 'destructive' });
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const src = await createDataSource(name.trim(), type, config);
      toast({
        title: 'Source linked',
        description: `${src.name} · ${src.engine === 'internal' ? 'Live on the internal engine' : 'Registered'}`,
      });
      setName('');
      setConfig({});
      onOpenChange(false);
      onCreated();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Connection failed';
      setFormError(msg);
      toast({ title: 'Connect failed', description: msg, variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto border-white/[0.07] bg-[var(--mk-panel)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-zinc-100">
            <Wrench className="size-4 text-rose-400" />
            Connect a source
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-relaxed text-zinc-500">
            {template?.description ?? 'Register a data source with Mercury.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <KernelLabel>Source name</KernelLabel>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Regional Sales"
              className="h-9 rounded-lg border-white/[0.07] bg-white/[0.02] text-[13px] text-zinc-200 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40"
            />
          </div>

          <div className="space-y-1.5">
            <KernelLabel>Connector type</KernelLabel>
            <Select value={type} onValueChange={(v) => setType(v as ExtendedConnectorType)}>
              <SelectTrigger className="h-9 w-full rounded-lg border-white/[0.07] bg-white/[0.02] text-[13px] focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-white/[0.07] bg-[var(--mk-panel)]">
                {(['internal', 'relational', 'olap', 'document', 'warehouse', 'bigdata'] as const).map(
                  (cat) => (
                    <SelectGroup key={cat}>
                      <SelectLabel className="text-[11px] text-zinc-500">
                        {CONNECTOR_CATEGORY_LABEL[cat]}
                      </SelectLabel>
                      {CONNECTOR_CATALOG.filter((c) => c.category === cat).map((c) => (
                        <SelectItem key={c.type} value={c.type} className="text-[13px]">
                          {c.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )
                )}
              </SelectContent>
            </Select>
          </div>

          {type === 'excel' ? (
            <div className="space-y-1.5">
              <KernelLabel>Excel workbook (.xlsx)</KernelLabel>
              <ExcelDropZone file={excelFile} onFile={setExcelFile} />
            </div>
          ) : (
            template?.fields.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <KernelLabel>
                  {f.label}
                  {f.secret ? ' · secret' : ''}
                </KernelLabel>
                {f.key === 'csvData' || f.key === 'jsonData' ? (
                  <Textarea
                    value={config[f.key] ?? ''}
                    onChange={(e) => setConfig((c) => ({ ...c, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                    rows={6}
                    className="resize-y rounded-lg border-white/[0.07] bg-black/30 font-mono text-[12px] text-zinc-300 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40"
                  />
                ) : (
                  <Input
                    value={config[f.key] ?? ''}
                    onChange={(e) => setConfig((c) => ({ ...c, [f.key]: e.target.value }))}
                    placeholder={f.placeholder}
                    type={f.secret ? 'password' : 'text'}
                    className="h-9 rounded-lg border-white/[0.07] bg-white/[0.02] font-mono text-[13px] text-zinc-200 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40"
                  />
                )}
              </div>
            ))
          )}

          {formError && <ErrorLine>{formError}</ErrorLine>}
        </div>

        <DialogFooter>
          <Button
            onClick={() => void submit()}
            disabled={submitting}
            className="focus-quiet gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-3.5 text-[13px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
          >
            {submitting && <Spinner />}
            Link source
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------- excel dropzone ----------------------------- */

function ExcelDropZone({
  file,
  onFile,
}: {
  file: File | null;
  onFile: (f: File | null) => void;
}) {
  const [over, setOver] = React.useState(false);
  const [reject, setReject] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!/\.(xlsx|xls)$/i.test(f.name)) {
      setReject(`${f.name} - .xlsx/.xls workbooks only`);
      onFile(null);
      return;
    }
    setReject(null);
    onFile(f);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        handleFiles(e.dataTransfer.files);
      }}
      onClick={() => inputRef.current?.click()}
      className={cn(
        'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center transition-colors',
        over
          ? 'border-amber-400/50 bg-amber-400/[0.06]'
          : 'border-white/[0.12] bg-white/[0.02] hover:border-white/25'
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
      <FileSpreadsheet className="size-6 text-amber-400/70" />
      {file ? (
        <>
          <p className="max-w-full truncate font-mono text-[12px] text-zinc-300" title={file.name}>
            {file.name}
          </p>
          <p className="font-mono text-[11px] tabular-nums text-emerald-400/80">
            {(file.size / 1024).toFixed(1)} KB · ready to ingest
          </p>
        </>
      ) : (
        <>
          <p className="text-[13px] text-zinc-400">
            Drop an .xlsx workbook, or click to select
          </p>
          <p className="text-[12px] text-zinc-600">Parsed and materialized into the live store</p>
        </>
      )}
      {reject && <p className="text-[12px] text-[#ff8a70]">{reject}</p>}
    </div>
  );
}

/* ------------------------------- sql console ------------------------------- */

function SqlConsole() {
  const { toast } = useToast();
  const [sql, setSql] = React.useState('SELECT region, SUM(amount) AS revenue\nFROM ds_sales\nGROUP BY region\nORDER BY revenue DESC');
  const [result, setResult] = React.useState<QueryResult | null>(null);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [history, setHistory] = React.useState<string[]>([]);

  const run = async () => {
    const q = sql.trim();
    if (!q || running) return;
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      const res = await runQuery(q);
      setResult(res);
      setHistory((h) => [q, ...h.filter((x) => x !== q)].slice(0, 10));
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Query guard rejected';
      setError(msg);
      toast({ title: 'Query rejected', description: msg, variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-3">
      <Panel className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <KernelLabel>Mercury SQL · read-only</KernelLabel>
          <Button
            size="sm"
            onClick={() => void run()}
            disabled={running || !sql.trim()}
            className="focus-quiet h-8 gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-3 text-[13px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
          >
            {running ? <Spinner /> : <Play className="size-3" />}
            Run
          </Button>
        </div>
        <Textarea
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void run();
            }
          }}
          spellCheck={false}
          rows={5}
          className="resize-y rounded-lg border-white/[0.07] bg-black/30 font-mono text-[13px] leading-relaxed text-zinc-300 focus-visible:border-amber-400/50 focus-visible:ring-1 focus-visible:ring-amber-400/40"
        />
        <p className="mt-2 text-[12px] text-zinc-600">Ctrl/⌘ + Enter to run</p>
      </Panel>

      {history.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <KernelLabel className="mr-1">Recent</KernelLabel>
          {history.map((h, i) => (
            <button
              key={i}
              onClick={() => setSql(h)}
              className="focus-quiet max-w-[220px] truncate rounded-full border border-white/[0.07] bg-white/[0.02] px-3 py-1 font-mono text-[11px] text-zinc-400 transition-colors hover:border-white/[0.15] hover:text-zinc-200"
            >
              {h.replace(/\s+/g, ' ')}
            </button>
          ))}
        </div>
      )}

      {error && (
        <Panel hover={false} className="border-[#ff4d2e]/25 p-4">
          <KernelLabel className="text-[#ff8a70]/80">Query rejected</KernelLabel>
          <div className="mt-2">
            <ErrorLine>{error}</ErrorLine>
          </div>
        </Panel>
      )}

      {result && (
        <FadeIn>
          <Panel className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <KernelLabel>Results</KernelLabel>
              <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                {result.rowCount} rows · {result.durationMs} ms
              </span>
            </div>
            {result.rows.length === 0 ? (
              <EmptyState
                icon={Table2}
                title="No rows returned"
                description="The query ran successfully but matched no data. Loosen a filter, or check the table you are querying."
                className="py-8"
              />
            ) : (
            <div className="overflow-hidden rounded-lg border border-white/[0.06]">
              <div className="max-h-80 overflow-auto">
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 bg-[var(--mk-panel-2)]">
                    <tr>
                      {result.columns.map((c) => (
                        <th
                          key={c}
                          className="whitespace-nowrap border-b border-white/[0.07] px-3 py-2 text-left text-[12px] font-medium text-zinc-500"
                        >
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, i) => (
                      <tr key={i} className="transition-colors hover:bg-white/[0.02]">
                        {result.columns.map((c) => {
                          const v = row[c];
                          const isNum = typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)));
                          return (
                            <td
                              key={c}
                              className={cn(
                                'max-w-[240px] truncate whitespace-nowrap border-b border-white/[0.04] px-3 py-1.5 text-zinc-300',
                                isNum && 'text-right font-mono tabular-nums text-zinc-200'
                              )}
                              title={v === null || v === undefined ? '' : String(v)}
                            >
                              {v === null || v === undefined || v === '' ? ' - ' : String(v)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            )}
          </Panel>
        </FadeIn>
      )}
    </div>
  );
}

/* --------------------------------- datasets -------------------------------- */

function DatasetsTab() {
  const setView = useMakosStore((s) => s.setView);
  const setAgentDraft = useMakosStore((s) => s.setAgentDraft);
  const [datasets, setDatasets] = React.useState<DatasetMeta[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<DatasetMeta | null>(null);
  const [preview, setPreview] = React.useState<QueryResult | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [sources, setSources] = React.useState<DataSource[] | null>(null);

  React.useEffect(() => {
    (async () => {
      try {
        setDatasets(await getDatasets());
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Mercury link failure');
      }
    })();
    getDataSources()
      .then((s) => setSources(Array.isArray(s) ? s : []))
      .catch(() => setSources([]));
  }, []);

  const totalKb = (sources ?? []).reduce((sum, s) => sum + (s.sizeKb ?? 0), 0);

  React.useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(true);
    previewTable(selected.table, 20)
      .then((r) => {
        if (!cancelled) setPreview(r);
      })
      .catch((e) => {
        if (!cancelled) setPreviewError(e instanceof Error ? e.message : 'Preview failed');
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
      {/* dataset list */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <KernelLabel>{datasets ? `${datasets.length} datasets` : 'Loading datasets…'}</KernelLabel>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-600">
            {sources ? `${totalKb.toLocaleString()} KB · ${sources.length} sources` : ' - '}
          </span>
        </div>
        {error && <ErrorLine>{error}</ErrorLine>}
        {datasets === null && !error && (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        )}
        {datasets !== null && (
        <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-white/[0.05] bg-white/[0.015]">
          <div className="divide-y divide-white/[0.05]">
            {datasets?.map((d) => (
              <button
                key={d.id}
                onClick={() => setSelected(d)}
                className={cn(
                  'focus-quiet block w-full px-3 py-2.5 text-left transition-colors hover:bg-white/[0.02]',
                  selected?.id === d.id && 'bg-rose-400/[0.07]'
                )}
              >
                <span className="flex items-center gap-2">
                  <Table2
                    className={cn(
                      'size-3.5 shrink-0',
                      selected?.id === d.id ? 'text-rose-300/80' : 'text-zinc-500'
                    )}
                  />
                  <span className="truncate text-[13px] font-medium text-zinc-200">{d.name}</span>
                </span>
                <span className="mt-0.5 block truncate pl-[22px] font-mono text-[11px] tabular-nums text-zinc-600">
                  {d.table} · {d.rowCount.toLocaleString()} rows
                </span>
              </button>
            ))}
            {datasets?.length === 0 && (
              <EmptyState
                icon={Table2}
                title="No datasets yet"
                description="Connect a source and sync it - its tables become queryable datasets."
                className="py-10"
              />
            )}
          </div>
        </div>
        )}
      </div>

      {/* detail */}
      <div className="space-y-4">
        {!selected ? (
          <Panel hover={false} className="flex h-48 items-center justify-center">
            <EmptyState
              icon={Table2}
              title="Select a dataset"
              description="Its schema and a row preview appear here from the live engine."
              className="py-6"
            />
          </Panel>
        ) : (
          <>
            <Panel className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[15px] font-medium text-zinc-100">{selected.name}</p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-zinc-500">
                    {selected.table} · {selected.rowCount.toLocaleString()} rows · {selected.columns.length} columns
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setAgentDraft({
                      agentId: 'analyst',
                      message: `Analyze the "${selected.name}" dataset (${selected.table}). Give me an overview, key distributions, and one insight chart.`,
                    });
                    setView('agents');
                  }}
                  className="focus-quiet h-8 gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-3 text-[12px] font-medium text-amber-200 shadow-none transition-colors hover:bg-amber-400/[0.14]"
                >
                  Ask Analyst about this
                </Button>
              </div>
              {selected.description && (
                <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{selected.description}</p>
              )}
              <div className="mt-3 overflow-hidden rounded-lg border border-white/[0.06]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-white/[0.02]">
                      <th className="px-3 py-1.5 text-left text-[12px] font-medium text-zinc-500">Column</th>
                      <th className="px-3 py-1.5 text-left text-[12px] font-medium text-zinc-500">Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.columns.map((c) => (
                      <tr key={c.name} className="border-t border-white/[0.04]">
                        <td className="px-3 py-1.5 font-mono text-[12px] text-zinc-300">{c.name}</td>
                        <td className="px-3 py-1.5 font-mono text-[12px] text-zinc-500">{c.type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel className="p-4">
              <div className="mb-3 flex items-center justify-between">
                <KernelLabel>Preview · first 20 rows</KernelLabel>
                {preview && (
                  <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                    {preview.rowCount} rows · {preview.durationMs} ms
                  </span>
                )}
              </div>
              {previewLoading && <Skeleton className="h-40 w-full" />}
              {previewError && <ErrorLine>{previewError}</ErrorLine>}
              {preview && !previewLoading && preview.rows.length === 0 && (
                <EmptyState
                  icon={Table2}
                  title="No rows to preview"
                  description="This table exists but is currently empty."
                  className="py-8"
                />
              )}
              {preview && !previewLoading && preview.rows.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-white/[0.06]">
                  <div className="max-h-72 overflow-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--mk-panel-2)]">
                        <tr>
                          {preview.columns.map((c) => (
                            <th
                              key={c}
                              className="whitespace-nowrap border-b border-white/[0.07] px-3 py-2 text-left text-[12px] font-medium text-zinc-500"
                            >
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.map((row, i) => (
                          <tr key={i} className="transition-colors hover:bg-white/[0.02]">
                            {preview.columns.map((c) => {
                              const v = row[c];
                              const isNum = typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v)));
                              return (
                                <td
                                  key={c}
                                  className={cn(
                                    'max-w-[240px] truncate whitespace-nowrap border-b border-white/[0.04] px-3 py-1.5 text-zinc-300',
                                    isNum && 'text-right font-mono tabular-nums text-zinc-200'
                                  )}
                                  title={v === null || v === undefined ? '' : String(v)}
                                >
                                  {v === null || v === undefined || v === '' ? ' - ' : String(v)}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Panel>
          </>
        )}
      </div>
    </div>
  );
}
