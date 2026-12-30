'use client';

// ═══════════════════════════════════════════════════════════════════════════
// action-deck.tsx — Mars · Action Deck.
// Jailed file workspace + organizer · guarded JS sandbox · browser lane ·
// document/website generation · VLM perception.
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  FolderTree, Play, Loader2, Globe2, Wand2, Eye, FolderUp,
  FileText, FileCode2, FileJson2, FileImage, FileArchive, File as FileIcon, Folder,
  Trash2, Save,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  makos, formatBytes, timeAgo,
  type FileEntryView, type SandboxView, type BrowserView,
  type GeneratedView, type PerceptionView,
} from '@/lib/makos-client';
import { Section, Stat, EmptyState, Mono } from './legacy-shared';

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  documents: FileText,
  spreadsheets: FileJson2,
  code: FileCode2,
  images: FileImage,
  archives: FileArchive,
  reports: FileText,
  data: FileJson2,
  sites: Globe2,
  misc: FileIcon,
};

export function ActionDeck() {
  return (
    <div className="space-y-5">
      <Section
        title="Action Deck"
        subtitle="Mars plane — jailed files, guarded execution, browser lane, generation and perception."
        plane="mars"
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Sandbox" value="JS · 5s wall" plane="mars" hint="no network / fs / process" />
          <Stat label="File jail" value="storage/mars" plane="mars" hint="traversal-proof" />
          <Stat label="Generation" value="MD · HTML" plane="mars" hint="reports & websites" />
          <Stat label="Perception" value="VLM" plane="mars" hint="screenshot understanding" />
        </div>
      </Section>

      <Tabs defaultValue="files" className="w-full">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-[var(--mk-raised)] p-1">
          <TabsTrigger value="files" className="gap-1.5 text-xs">Workspace</TabsTrigger>
          <TabsTrigger value="sandbox" className="gap-1.5 text-xs">Sandbox</TabsTrigger>
          <TabsTrigger value="browser" className="gap-1.5 text-xs">Browser</TabsTrigger>
          <TabsTrigger value="generate" className="gap-1.5 text-xs">Generate</TabsTrigger>
          <TabsTrigger value="perceive" className="gap-1.5 text-xs">Perceive</TabsTrigger>
        </TabsList>

        <TabsContent value="files" className="mt-4">
          <FilesPanel />
        </TabsContent>
        <TabsContent value="sandbox" className="mt-4">
          <SandboxPanel />
        </TabsContent>
        <TabsContent value="browser" className="mt-4">
          <BrowserPanel />
        </TabsContent>
        <TabsContent value="generate" className="mt-4">
          <GeneratePanel />
        </TabsContent>
        <TabsContent value="perceive" className="mt-4">
          <PerceivePanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// ── Files panel ─────────────────────────────────────────────────────────────

function FilesPanel() {
  const [entries, setEntries] = useState<FileEntryView[]>([]);
  const [fileContent, setFileContent] = useState<{ path: string; content: string } | null>(null);
  const [newPath, setNewPath] = useState('');
  const [newContent, setNewContent] = useState('');
  const [organizeResult, setOrganizeResult] = useState<{ moved: number; folders: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const result = await makos.files();
      setEntries(result.entries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to list files');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openFile = useCallback(async (path: string) => {
    try {
      const result = await makos.fileOp('read', path);
      if (result.ok) setFileContent({ path, content: result.content ?? '' });
      else setError(result.error ?? 'Read failed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Read failed');
    }
  }, []);

  const writeFile = useCallback(async () => {
    if (!newPath.trim()) return;
    setBusy(true);
    try {
      const result = await makos.fileOp('write', newPath, newContent);
      if (!result.ok) throw new Error(result.error ?? 'Write failed');
      setNewPath('');
      setNewContent('');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Write failed');
    } finally {
      setBusy(false);
    }
  }, [newPath, newContent, refresh]);

  const deleteFile = useCallback(
    async (path: string) => {
      await makos.fileOp('delete', path);
      if (fileContent?.path === path) setFileContent(null);
      await refresh();
    },
    [fileContent, refresh]
  );

  const organize = useCallback(async () => {
    setBusy(true);
    try {
      const result = await makos.organize();
      setOrganizeResult({ moved: result.moved.length, folders: result.createdFolders });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Organize failed');
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Section
        title="Mars workspace"
        subtitle="Every path resolves inside the jail — traversal attempts are structurally rejected."
        plane="mars"
        actions={
          <Button variant="outline" size="sm" className="gap-2" onClick={() => void organize()} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderUp className="h-3.5 w-3.5" />}
            Organize
          </Button>
        }
      >
        {organizeResult && (
          <div className="mb-3 rounded-lg border border-plane-mars/30 bg-plane-mars/10 px-3 py-2 text-[11px] text-plane-mars">
            Organizer moved {organizeResult.moved} file(s) into: {organizeResult.folders.join(', ') || '—'}
          </div>
        )}
        {entries.length === 0 ? (
          <EmptyState glyph="▲" title="Workspace is empty" hint="Generated reports, datasets and sites land here — or write a file below." />
        ) : (
          <div className="makos-scroll max-h-96 space-y-1 overflow-y-auto pr-1">
            {entries.map((entry) => {
              const Icon = entry.type === 'directory' ? Folder : CATEGORY_ICONS[entry.category ?? 'misc'] ?? FileIcon;
              return (
                <div
                  key={entry.path}
                  className={cn(
                    'group flex cursor-pointer items-center gap-2.5 rounded-lg border border-border/50 px-3 py-2 transition-colors hover:border-plane-mars/40 hover:bg-plane-mars/5',
                    entry.type === 'file' && 'cursor-pointer'
                  )}
                  onClick={() => entry.type === 'file' && void openFile(entry.path)}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', entry.type === 'directory' ? 'text-plane-mercury' : 'text-plane-mars')} />
                  <span className="truncate font-mono text-[11px]">{entry.name}</span>
                  {entry.category && (
                    <span className="rounded-full bg-plane-mars/10 px-2 py-0.5 text-[9px] text-plane-mars">{entry.category}</span>
                  )}
                  <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                    {entry.type === 'directory' ? '—' : formatBytes(entry.size)} · {timeAgo(entry.modifiedAt)}
                  </span>
                  {entry.type === 'file' && (
                    <button
                      className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation();
                        void deleteFile(entry.path);
                      }}
                      aria-label="Delete file"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <div className="space-y-4">
        <Section title="Write a file" plane="mars" subtitle="Path is jail-relative — slashes create folders.">
          <div className="space-y-2">
            <Input
              value={newPath}
              onChange={(e) => setNewPath(e.target.value)}
              placeholder="notes/mission-log.md"
              className="border-border/70 bg-[var(--mk-input)] font-mono text-xs"
            />
            <Textarea
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Mission log — what happened, what was decided…"
              className="min-h-[110px] border-border/70 bg-[var(--mk-input)] font-mono text-xs"
            />
            <Button size="sm" onClick={() => void writeFile()} disabled={!newPath.trim() || busy} className="gap-2">
              <Save className="h-3.5 w-3.5" /> Write
            </Button>
          </div>
        </Section>

        {fileContent && (
          <Section
            title={`Reader · ${fileContent.path}`}
            plane="mars"
            actions={
              <Button variant="outline" size="sm" onClick={() => setFileContent(null)}>
                Close
              </Button>
            }
          >
            <pre className="makos-scroll max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-border/60 bg-[var(--mk-input)] p-3 font-mono text-[11px] leading-relaxed">
              {fileContent.content.slice(0, 8000)}
            </pre>
          </Section>
        )}
      </div>
    </div>
  );
}

// ── Sandbox panel ───────────────────────────────────────────────────────────

const DEFAULT_CODE = `// MAKOS sandbox — guarded JavaScript
// Safe stdlib: __range, __sum, __avg, __min, __max, __round, __stats
const orders = [
  { channel: 'web', amount: 1200 },
  { channel: 'app', amount: 3400 },
  { channel: 'web', amount: 800 },
  { channel: 'partner', amount: 5100 },
];

const byChannel = {};
for (const o of orders) {
  byChannel[o.channel] = __round((byChannel[o.channel] ?? 0) + o.amount, 2);
}
console.log('Revenue by channel:', byChannel);
console.log('Total:', __stats(orders.map(o => o.amount)));

return { channels: byChannel, count: orders.length };`;

function SandboxPanel() {
  const [code, setCode] = useState(DEFAULT_CODE);
  const [result, setResult] = useState<SandboxView | null>(null);
  const [running, setRunning] = useState(false);

  const run = useCallback(async () => {
    setRunning(true);
    setResult(null);
    try {
      setResult(await makos.sandbox(code));
    } catch (err) {
      setResult({
        language: 'javascript', code, logs: [],
        error: err instanceof Error ? err.message : 'Execution failed',
        durationMs: 0, timedOut: false,
      });
    } finally {
      setRunning(false);
    }
  }, [code]);

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Section title="Sandbox editor" plane="mars" subtitle="Strict mode · 18 shadowed globals · hard timeout · static danger scan.">
        <Textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
          className="min-h-[260px] border-border/70 bg-[var(--mk-input)] font-mono text-xs leading-relaxed"
        />
        <div className="mt-2 flex items-center gap-2">
          <Button size="sm" onClick={() => void run()} disabled={running} className="gap-2">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Execute guarded
          </Button>
          <span className="text-[10px] text-muted-foreground">try <Mono>fetch(...)</Mono> — it is denied</span>
        </div>
      </Section>

      <Section title="Execution output" plane="mars">
        {!result ? (
          <EmptyState glyph="▶" title="No execution yet" hint="Run code to see captured console, result and timing." />
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-[10px]">
              <span className={cn('rounded-full px-2 py-0.5 font-semibold uppercase', result.error ? 'bg-destructive/15 text-destructive' : 'bg-plane-venus/15 text-plane-venus')}>
                {result.error ? 'error' : 'ok'}
              </span>
              <span className="text-muted-foreground">{result.durationMs}ms{result.timedOut ? ' · TIMED OUT' : ''}</span>
            </div>
            {result.logs.length > 0 && (
              <div className="makos-scroll max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border/60 bg-[var(--mk-input)] p-2.5">
                {result.logs.map((log, i) => (
                  <div key={i} className="font-mono text-[11px]">
                    <span
                      className={cn(
                        'mr-2',
                        log.level === 'error' ? 'text-destructive' : log.level === 'warn' ? 'text-plane-mercury' : 'text-muted-foreground'
                      )}
                    >
                      [{log.level}]
                    </span>
                    <span className="text-foreground/90">{log.message}</span>
                  </div>
                ))}
              </div>
            )}
            {result.error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive">
                {result.error}
              </div>
            )}
            {result.result !== null && result.result !== undefined && (
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-widest text-muted-foreground">return value</div>
                <pre className="makos-scroll max-h-56 overflow-auto rounded-lg border border-plane-venus/25 bg-[var(--mk-input)] p-3 font-mono text-[11px] text-plane-venus">
                  {JSON.stringify(result.result, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Section>
    </div>
  );
}

// ── Browser panel ───────────────────────────────────────────────────────────

function BrowserPanel() {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<BrowserView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const navigate = useCallback(async () => {
    if (!url.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      setState(await makos.browser(url.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Navigation failed');
    } finally {
      setLoading(false);
    }
  }, [url, loading]);

  return (
    <div className="space-y-4">
      <Section title="Browser lane" plane="mars" subtitle="Navigate → structured state (title, headings, links, excerpt). Pages can be ingested into Venus via the mesh.">
        <div className="flex gap-2">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void navigate()}
            placeholder="https://en.wikipedia.org/wiki/Database"
            className="border-border/70 bg-[var(--mk-input)]"
          />
          <Button onClick={() => void navigate()} disabled={!url.trim() || loading} className="gap-2 whitespace-nowrap">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe2 className="h-4 w-4" />}
            Navigate
          </Button>
        </div>
        {error && <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
      </Section>

      {state && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <Section title={state.title} plane="mars" subtitle={`${state.url} · ${state.contentChars.toLocaleString()} chars extracted`}>
            <div className="grid gap-4 md:grid-cols-[1fr_280px]">
              <div>
                <div className="mb-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">Excerpt</div>
                <p className="rounded-lg border border-border/60 bg-[var(--mk-sunken)] p-3 text-xs leading-relaxed text-muted-foreground">
                  {state.excerpt || '—'}
                </p>
                {state.headings.length > 0 && (
                  <>
                    <div className="mb-1.5 mt-3 text-[10px] uppercase tracking-widest text-muted-foreground">Outline</div>
                    <div className="flex flex-wrap gap-1.5">
                      {state.headings.slice(0, 12).map((h, i) => (
                        <span key={i} className="rounded-full border border-border/60 px-2 py-0.5 text-[10px] text-foreground/80">{h}</span>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <div>
                <div className="mb-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">Links ({state.links.length})</div>
                <div className="makos-scroll max-h-56 space-y-1 overflow-y-auto pr-1">
                  {state.links.slice(0, 20).map((link, i) => (
                    <a
                      key={i}
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate rounded-md border border-transparent px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:border-plane-mars/30 hover:text-plane-mars"
                      title={link.href}
                    >
                      ↗ {link.text}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </Section>
        </motion.div>
      )}
    </div>
  );
}

// ── Generate panel ──────────────────────────────────────────────────────────

function GeneratePanel() {
  const [brief, setBrief] = useState('');
  const [kind, setKind] = useState<'report' | 'document' | 'website'>('report');
  const [title, setTitle] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState<GeneratedView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const generate = useCallback(async () => {
    if (!brief.trim() || generating) return;
    setGenerating(true);
    setError(null);
    try {
      setGenerated(await makos.generate(brief, kind, title.trim() || undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed');
    } finally {
      setGenerating(false);
    }
  }, [brief, kind, title, generating]);

  const download = useCallback(() => {
    if (!generated) return;
    const blob = new Blob([generated.content], { type: generated.format === 'html' ? 'text/html' : 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = generated.filename;
    a.click();
    URL.revokeObjectURL(url);
  }, [generated]);

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Section title="Generation brief" plane="mars" subtitle="Reports and documents become markdown; websites become complete single-file HTML (warm dark theme).">
        <div className="space-y-2">
          <div className="flex gap-1.5">
            {(['report', 'document', 'website'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setKind(k)}
                className={cn(
                  'flex-1 rounded-lg border px-3 py-1.5 text-[11px] font-medium capitalize transition-colors',
                  kind === k ? 'border-plane-mars/50 bg-plane-mars/15 text-plane-mars' : 'border-border/60 text-muted-foreground hover:text-foreground'
                )}
              >
                {k}
              </button>
            ))}
          </div>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (optional)"
            className="border-border/70 bg-[var(--mk-input)]"
          />
          <Textarea
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder={kind === 'website'
              ? 'A landing page for an AI analytics product — hero, features, pricing, footer…'
              : 'A quarterly business review covering revenue, retention and risks…'}
            className="min-h-[130px] border-border/70 bg-[var(--mk-input)]"
          />
          <Button onClick={() => void generate()} disabled={!brief.trim() || generating} className="gap-2">
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            Generate {kind}
          </Button>
          {error && <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        </div>
      </Section>

      <Section title="Output" plane="mars">
        {!generated ? (
          <EmptyState glyph="✦" title="Nothing generated yet" hint="Generated artifacts are saved to the Mars workspace and auto-ingested into knowledge (mesh edge mars→venus)." />
        ) : generating ? null : (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-medium text-foreground">{generated.title}</span>
              <Mono>{generated.filename}</Mono>
              <span className="text-muted-foreground">{formatBytes(generated.sizeBytes)}</span>
              <Button size="sm" variant="outline" className="ml-auto gap-1.5 text-[11px]" onClick={download}>
                <Save className="h-3 w-3" /> Download
              </Button>
            </div>
            {generated.format === 'html' ? (
              <iframe
                title="Website preview"
                srcDoc={generated.content}
                sandbox="allow-same-origin"
                className="h-[420px] w-full rounded-xl border border-border/60 bg-white"
              />
            ) : (
              <pre className="makos-scroll max-h-[420px] overflow-auto whitespace-pre-wrap rounded-xl border border-border/60 bg-[var(--mk-input)] p-3 text-[11px] leading-relaxed">
                {generated.content.slice(0, 12000)}
              </pre>
            )}
          </motion.div>
        )}
      </Section>
    </div>
  );
}

// ── Perceive panel ──────────────────────────────────────────────────────────

function PerceivePanel() {
  const [question, setQuestion] = useState('');
  const [perception, setPerception] = useState<PerceptionView | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const analyze = useCallback(async (base64: string) => {
    setAnalyzing(true);
    setError(null);
    try {
      setPerception(await makos.perceive(base64, 'image/png', question.trim() || undefined));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Perception failed');
    } finally {
      setAnalyzing(false);
    }
  }, [question]);

  const onFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        setImagePreview(dataUrl);
        const base64 = dataUrl.split(',')[1];
        void analyze(base64);
      };
      reader.readAsDataURL(file);
    },
    [analyze]
  );

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Section title="Visual perception" plane="mars" subtitle="Feed a screenshot or UI image — the VLM identifies elements, suggests actions, transcribes text.">
        <div className="space-y-3">
          <Input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Optional focus: what should I click to export?"
            className="border-border/70 bg-[var(--mk-input)]"
          />
          <label
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
              'border-border/70 hover:border-plane-mars/50 hover:bg-plane-mars/5'
            )}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) onFile(file);
            }}
          >
            {imagePreview ? (
              <img src={imagePreview} alt="Uploaded interface capture" className="max-h-48 rounded-lg border border-border/60" />
            ) : (
              <>
                <Eye className="h-6 w-6 text-plane-mars" />
                <span className="text-xs text-muted-foreground">Drop a screenshot or click to upload</span>
                <span className="text-[10px] text-muted-foreground/70">PNG · JPG · UI captures</span>
              </>
            )}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onFile(file);
                e.target.value = '';
              }}
            />
          </label>
          {analyzing && (
            <div className="flex items-center gap-2 text-xs text-plane-mars">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> VLM analyzing interface…
            </div>
          )}
          {error && <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        </div>
      </Section>

      <Section title="Perceived state" plane="mars">
        {!perception ? (
          <EmptyState glyph="👁" title="No perception yet" hint="Upload an image to see the element map and suggested actions." />
        ) : (
          <div className="space-y-3">
            <p className="rounded-lg border border-border/60 bg-[var(--mk-sunken)] p-3 text-xs leading-relaxed text-muted-foreground">
              {perception.description}
            </p>
            {perception.elements.length > 0 && (
              <div>
                <div className="mb-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">Elements</div>
                <div className="space-y-1">
                  {perception.elements.map((el, i) => (
                    <div key={i} className="flex items-center gap-2 rounded-lg border border-border/50 px-2.5 py-1.5 text-[11px]">
                      <span className="rounded bg-plane-mars/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-plane-mars">{el.kind}</span>
                      <span className="truncate text-foreground/90">{el.label}</span>
                      <span className="ml-auto font-mono text-[10px] text-muted-foreground">{(el.confidence * 100).toFixed(0)}%</span>
                      {el.action && <span className="text-[10px] text-plane-venus">→ {el.action}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {perception.suggestedActions.length > 0 && (
              <div>
                <div className="mb-1.5 text-[10px] uppercase tracking-widest text-muted-foreground">Suggested next actions</div>
                <ol className="space-y-1">
                  {perception.suggestedActions.map((action, i) => (
                    <li key={i} className="rounded-lg border border-plane-venus/20 bg-plane-venus/5 px-2.5 py-1.5 text-[11px] text-foreground/90">
                      {i + 1}. {action}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </Section>
    </div>
  );
}
